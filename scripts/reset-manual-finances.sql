\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply false
\endif
\if :{?cards_only}
\else
  \set cards_only false
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE reset_target ON COMMIT DROP AS
SELECT b.id AS budget_id, b.user_id
FROM budgets b
JOIN users u ON u.id = b.user_id
WHERE u.email = lower(trim(:'account_email'));

DO $$
BEGIN
  IF (SELECT count(*) FROM reset_target) <> 1 THEN
    RAISE EXCEPTION 'O e-mail informado precisa identificar exatamente um orçamento.';
  END IF;
END
$$;

SELECT 1 AS reset_lock_acquired FROM budgets b JOIN reset_target t ON t.budget_id = b.id FOR UPDATE OF b \gset

CREATE TEMP TABLE reset_instruments ON COMMIT DROP AS
SELECT i.id FROM ledger_instruments i
JOIN reset_target t ON t.budget_id = i.budget_id
WHERE i.institution IS NULL OR (:'cards_only'::boolean AND i.kind <> 'card');

\if :cards_only
\else
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM ledger_movements m
    JOIN reset_target t ON t.budget_id = m.budget_id
    JOIN reset_instruments i ON i.id = m.instrument_id
    WHERE m.origin = 'bank'
  ) THEN
    RAISE EXCEPTION 'Há importações bancárias associadas a uma conta ou cartão manual. Revise os vínculos.';
  END IF;
END
$$;
\endif

SELECT
  (SELECT count(*) FROM ledger_movements m JOIN reset_target t USING (budget_id) WHERE m.origin = 'manual') AS manuais,
  (SELECT count(*) FROM entries e JOIN reset_target t USING (budget_id)) AS lancamentos_legados,
  (SELECT count(*) FROM invoice_payments p JOIN reset_target t USING (budget_id)) AS pagamentos_legados,
  (SELECT count(*) FROM reimbursements r JOIN reset_target t USING (budget_id)) AS repasses_legados,
  (SELECT count(*) FROM bank_purchase_queue q JOIN reset_target t USING (user_id)) AS fila_legada,
  (SELECT count(*) FROM reset_instruments) AS contas_e_cartoes_a_remover,
  (SELECT count(*) FROM ledger_movements m JOIN reset_target t USING (budget_id) WHERE m.origin = 'bank' AND :'cards_only'::boolean) AS movimentacoes_bancarias_a_remover,
  (SELECT count(*) FROM ledger_movements m JOIN reset_target t USING (budget_id) WHERE m.origin = 'bank' AND NOT :'cards_only'::boolean) AS movimentacoes_bancarias_preservadas;

\if :apply
  DELETE FROM ledger_movements m USING reset_target t
  WHERE m.budget_id = t.budget_id AND (m.origin = 'manual' OR :'cards_only'::boolean);

  DELETE FROM ledger_decisions d USING reset_target t
  WHERE d.budget_id = t.budget_id AND NOT EXISTS (
    SELECT 1 FROM ledger_movements m
    WHERE m.budget_id = d.budget_id AND m.id = d.movement_id
  );

  UPDATE ledger_decisions d
  SET decision = d.decision - ARRAY['kind', 'cardId', 'billId', 'due']
  FROM reset_target t
  WHERE d.budget_id = t.budget_id
    AND d.decision->>'cardId' IN (SELECT id FROM reset_instruments);

  UPDATE ledger_decisions d
  SET decision = d.decision - 'linkedTo'
  FROM reset_target t
  WHERE d.budget_id = t.budget_id AND d.decision ? 'linkedTo';

  UPDATE ledger_decisions d
  SET decision = d.decision - 'refundOf'
  FROM reset_target t
  WHERE d.budget_id = t.budget_id AND d.decision ? 'refundOf' AND NOT EXISTS (
    SELECT 1 FROM ledger_movements m
    WHERE m.budget_id = d.budget_id AND m.id = d.decision->>'refundOf'
  );

  DELETE FROM entries e USING reset_target t WHERE e.budget_id = t.budget_id;
  DELETE FROM invoice_payments p USING reset_target t WHERE p.budget_id = t.budget_id;
  DELETE FROM reimbursements r USING reset_target t WHERE r.budget_id = t.budget_id;
  DELETE FROM bank_purchase_queue q USING reset_target t WHERE q.user_id = t.user_id;
  DELETE FROM ledger_instruments i USING reset_target t
  WHERE i.budget_id = t.budget_id AND i.id IN (SELECT id FROM reset_instruments);

  UPDATE budgets b
  SET opening_balance = 0, balance_anchor_date = NULL, balance_anchor_amount = NULL, revision = revision + 1, updated_at = now(),
      card_review_from = CASE WHEN :'cards_only'::boolean THEN clock_timestamp() ELSE b.card_review_from END
  FROM reset_target t
  WHERE b.id = t.budget_id;
  COMMIT;
  \echo Limpeza concluida.
\else
  ROLLBACK;
  \echo Previa concluida. Os dados continuam intactos.
\endif
