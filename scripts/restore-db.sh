#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
verify_only=no
if [ "${1:-}" = --verify-only ]; then
    verify_only=yes
    shift
fi
file=${1:-}
if [ "$#" -ne 1 ] || [ ! -f "$file" ] || [ ! -s "$file" ]; then
    echo 'Uso: sh scripts/restore-db.sh [--verify-only] backups/arquivo.dump' >&2
    exit 1
fi
if [ "$verify_only" = no ]; then
    echo 'A restauração substituirá os dados atuais do banco. Faça um backup antes de continuar.'
    printf 'Digite RESTAURAR para confirmar: '
    if ! IFS= read -r confirmation || [ "$confirmation" != RESTAURAR ]; then
        echo 'Operação cancelada.' >&2
        exit 1
    fi
fi

database_sql() {
    database=$1
    shift
    docker compose exec -T db psql -X -U controle_admin -d "$database" -v ON_ERROR_STOP=1 "$@"
}

stamp=$(date -u +%Y%m%dT%H%M%SZ)
stage="controle_restore_${stamp}_$$"
rollback="controle_rollback_${stamp}_$$"
stage_created=no
restart_required=no

cleanup() {
    status=$?
    trap - EXIT HUP INT TERM
    if [ "$stage_created" = yes ]; then
        docker compose exec -T db dropdb -U controle_admin --if-exists "$stage" ||
            printf 'Não foi possível remover o banco temporário %s.\n' "$stage" >&2
    fi
    if [ "$restart_required" = yes ]; then
        docker compose up -d --wait app backups ||
            printf '%s\n' 'Não foi possível reiniciar a aplicação ou os backups.' >&2
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

live_oid=$(database_sql postgres -Atc "SELECT oid FROM pg_database WHERE datname = 'controle'")
if [ -z "$live_oid" ]; then
    printf '%s\n' 'Banco controle não encontrado.' >&2
    exit 1
fi

printf 'Restaurando no banco temporário %s.\n' "$stage"
docker compose exec -T db createdb -U controle_admin --owner=controle_app --template=template0 "$stage"
stage_created=yes
docker compose exec -T db pg_restore -U controle_admin -d "$stage" --role=controle_app \
    --no-owner --no-privileges --single-transaction --exit-on-error < "$file"

initial_migration=$(database_sql "$stage" -Atc "SELECT name FROM public.schema_migrations WHERE name = '001_initial.sql'")
if [ "$initial_migration" != 001_initial.sql ]; then
    printf '%s\n' 'O dump não contém o histórico de migrações do Controle Renda.' >&2
    exit 1
fi

docker compose run --rm --no-deps -T app node --input-type=module -e '
    const url = new URL(process.env.DATABASE_URL);
    url.pathname = "/" + process.argv[1];
    process.env.DATABASE_URL = url.href;
    await import("./dist-server/migrate.js");
' "$stage"

# Check the restored application schema and revoke every restored session before cutover.
database_sql "$stage" >/dev/null <<'SQL'
SELECT 1 FROM public.users LIMIT 0;
SELECT 1 FROM public.budgets LIMIT 0;
SELECT 1 FROM public.bank_purchase_queue LIMIT 0;
SELECT 1 FROM public.ledger_movements LIMIT 0;
SELECT 1 FROM public.ledger_bills LIMIT 0;
DELETE FROM public.sessions;
SQL

if [ "$verify_only" = yes ]; then
    docker compose exec -T db dropdb -U controle_admin "$stage"
    stage_created=no
    echo 'Restauração e migrações verificadas. Banco temporário removido.'
    exit 0
fi

restart_required=yes
docker compose stop app backups

# Serialize cutovers and verify that this is still the original active database.
switched=$(database_sql postgres -qAt -v live_oid="$live_oid" -v stage="$stage" -v rollback="$rollback" <<'SQL'
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(472930622) AS locked \gset
SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'controle' AND oid = :'live_oid'::oid) AS same_database \gset
\if :same_database
    ALTER DATABASE controle RENAME TO :"rollback";
    ALTER DATABASE :"rollback" ALLOW_CONNECTIONS false;
    ALTER DATABASE :"stage" RENAME TO controle;
    COMMIT;
    \echo yes
\else
    ROLLBACK;
\endif
SQL
)
if [ "$switched" != yes ]; then
    printf '%s\n' 'O banco ativo mudou durante a preparação. Restauração cancelada.' >&2
    exit 1
fi
stage_created=no
restart_required=no
printf 'Banco anterior preservado para reversão em %s.\n' "$rollback"
if ! docker compose up -d --wait app backups; then
    printf '%s\n' 'O banco foi restaurado, mas não foi possível reiniciar a aplicação ou os backups.' >&2
    exit 1
fi
printf '%s\n' 'Banco restaurado. Todas as contas precisarão entrar novamente.'
