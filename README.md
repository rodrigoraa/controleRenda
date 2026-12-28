# Controle Renda

Sistema financeiro pessoal em português, com **login, PostgreSQL e instalação no seu servidor Linux**. Mostra quanto dinheiro está disponível, o que falta pagar e quanto deve sobrar nos próximos meses.

[Como configurar o Apple Pay no iPhone e usar no Controle Renda](docs/atalhos-iphone.md)

[Automação, extratos, avisos e atualização segura](docs/automacao.md)

## Funcionalidades

- Quatro áreas principais: **Início**, **Movimentações**, **Cartões** e **Futuro**.
- Contas e cartões individualizados, com controle manual ou [Pluggy Passport](docs/open-finance.md).
- Compras bancárias e manuais no mesmo extrato, com revisão de possíveis duplicidades e identificação de responsáveis.
- Faturas, parcelas em centavos, pagamentos, repasses e receitas e despesas recorrentes.
- Projeções de 3, 6 ou 12 meses, com menor saldo por mês e simulador de compras.
- Login privado, troca de senha, logout e revogação de sessões.
- Dados no PostgreSQL, acessíveis em diferentes aparelhos. A interface atualiza ao voltar à aba ou a cada minuto enquanto a página está visível.
- Proteção contra sobrescrever uma revisão mais nova em outro aparelho ou aba.
- Importação do orçamento legado e de backups JSON anteriores, com confirmação.
- Backup automático do PostgreSQL e scripts de backup e restauração.

## Instalar no servidor Linux

Requisitos: **Git, OpenSSL, Docker Engine e Docker Compose v2**. A instalação do Docker para cada distribuição está em [docs.docker.com/engine/install](https://docs.docker.com/engine/install/).

Aponte o DNS do domínio ou subdomínio para o IP do servidor. Para o HTTPS automático, deixe as portas **80 e 443** disponíveis para o Caddy.

```bash
git clone https://github.com/rodrigoraa/controleRenda.git
cd controleRenda
sh scripts/configure.sh
docker compose -f compose.yaml -f compose.https.yaml up -d --build
```

O configurador pede o domínio (por exemplo, `financas.seudominio.com`) e gera `.env` com duas senhas aleatórias independentes para o banco. Nenhuma senha é exibida. O arquivo é privado, ignorado pelo Git e preservado se o configurador for executado novamente.

O Caddy configura o certificado HTTPS automaticamente. O aplicativo aplica as migrações do banco ao iniciar.

Crie sua conta pelo terminal:

```bash
docker compose exec app npm run user:create
```

Informe nome, e-mail e senha de pelo menos 12 caracteres. A senha fica oculta. Abra **`https://SEU_DOMINIO`** e entre com essa conta. Não existe cadastro público.

Verifique a instalação:

```bash
docker compose -f compose.yaml -f compose.https.yaml ps
docker compose logs --tail=100 app
curl -f https://SEU_DOMINIO/api/health
```

A verificação de saúde deve responder `{"status":"ok"}`. O servidor Linux usa somente Docker para executar a aplicação; não precisa instalar Node.js no host.

### Se já existe Nginx, Traefik ou outro proxy

Use somente o compose principal, mantendo seu proxy atual:

```bash
docker compose up -d --build
```

A aplicação fica em `127.0.0.1:3000` (ajustável em `APP_PORT`). Configure o proxy para encaminhar seu domínio HTTPS para essa porta. `APP_ORIGIN` precisa ser exatamente a URL pública, sem barra final. O PostgreSQL não publica uma porta no host.

Exemplo do bloco `location` em um servidor HTTPS do Nginx:

```nginx
location / {
    client_max_body_size 6m;
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

A aplicação confia em um único salto de proxy e só está exposta na interface local e na rede interna do compose. O proxy deve substituir cabeçalhos de IP recebidos do cliente, como no exemplo. Preserve essa restrição ao mudar a instalação.

## Uso inicial

1. Em **Configurações**, cadastre as contas e os cartões manuais ou confira a integração. Selecione as contas que entram no saldo disponível.
2. Use **Novo lançamento** para registrar compras, receitas, despesas previstas, repasses, transferências e pagamentos. Em **Mais opções**, informe categoria, observações e recorrência.
3. Em **Início → Pendências**, identifique compras e abra revisões de movimentações e faturas de qualquer mês. Compras sincronizadas já participam do controle.
4. Em **Movimentações**, filtre por **Origem** para ver apenas os lançamentos manuais ou separar banco, extrato importado, avisos provisórios e versão anterior. O resumo considera todos os resultados filtrados, inclusive os que ainda estão fora da tela.
5. Em **Cartões**, confira as faturas. Em **Futuro**, veja o gráfico, consulte os compromissos de cada mês e simule uma compra. A opção de incluir repasses programados vale apenas nessa tela.

A **variação de caixa** soma as entradas realizadas, desconta as saídas realizadas e inclui o efeito líquido das transferências. Uma transferência entre duas contas incluídas no saldo se anula no conjunto e aparece com o sinal correspondente ao filtrar uma das contas. Gastos no crédito e previsões aparecem à parte. O pagamento da fatura afeta o caixa uma vez, na conta pagadora. As parcelas aparecem no extrato pelo mês de vencimento.

Em **Configurações → Dados e backups → Importar dados da versão anterior**, revise o orçamento deste navegador ou de um arquivo JSON anterior. A confirmação substitui apenas o orçamento da versão anterior.

## Conta e senha

Troque a senha em **Configurações → Minha conta**. A troca encerra as outras sessões. Sessões também expiram em 14 dias.

Se esquecer a senha, o administrador pode redefini-la no servidor:

```bash
docker compose exec app npm run user:reset-password
```

A redefinição pede e-mail e nova senha oculta e revoga todas as sessões. Recuperação por e-mail não é necessária para esta instalação privada e não está configurada.

## Backups

- **Exportação pela interface:** gera um JSON das movimentações para consulta. Arquivos legados da versão anterior podem ser importados pela interface.
- **Backup completo do PostgreSQL:** inclui usuários, orçamentos, movimentações v2, faturas e decisões. Use-o para recuperar o servidor.

O serviço `backups` gera um dump consistente ao iniciar e a cada 24 horas, mantém aproximadamente 14 dias e tenta novamente após cinco minutos se falhar. Os arquivos ficam no volume Docker `backup_data`.

Para gerar uma cópia manual na pasta `backups/` do servidor:

```bash
sh scripts/backup.sh
```

Copie esses arquivos para um local privado fora do servidor. Os volumes locais não protegem contra perda do próprio servidor.

Para listar os backups automáticos e copiar um deles:

```bash
docker compose exec backups ls -lt /backups
mkdir -p backups
docker compose cp backups:/backups/NOME_DO_ARQUIVO.dump backups/
```

Para testar um dump de origem confiável sem parar os serviços nem substituir o banco ativo, use a opção abaixo. Ela exige espaço para uma segunda base no mesmo servidor. O script restaura os dados em uma base temporária, aplica as migrações da imagem, confere as tabelas principais e remove a base temporária.

```bash
docker compose build app &&
sh scripts/restore-db.sh --verify-only backups/NOME_DO_ARQUIVO.dump
```

Para restaurar um dump, prepare a imagem da versão que será executada após a restauração:

```bash
docker compose build app
sh scripts/restore-db.sh backups/NOME_DO_ARQUIVO.dump
```

Após a confirmação `RESTAURAR`, o script carrega o dump em um banco temporário, aplica as migrações da imagem e revoga as sessões do backup. A aplicação e os backups continuam em execução durante essa preparação. Depois da validação, o script para os serviços, troca os nomes dos bancos em uma transação e reinicia os serviços. O banco anterior fica preservado com conexões desativadas sob o nome `controle_rollback_…` exibido no terminal. Execute uma restauração ou reversão por vez para evitar reinicializações simultâneas dos serviços.

Se a preparação falhar, o banco ativo continua atendendo. Se a troca falhar, o script tenta reiniciar os serviços no banco ativo. Para voltar ao banco anterior após uma troca concluída, substitua `NOME_DO_BANCO_ANTERIOR` pelo nome exibido pelo script. A reversão também preserva o banco que estava ativo:

```bash
anterior=NOME_DO_BANCO_ANTERIOR
atual="controle_revertido_$(date -u +%Y%m%dT%H%M%SZ)"
docker compose stop app backups &&
docker compose exec -T db psql -X -U controle_admin -d postgres -v ON_ERROR_STOP=1 \
  -v anterior="$anterior" -v atual="$atual" <<'SQL' && docker compose up -d --wait app backups
BEGIN;
ALTER DATABASE controle RENAME TO :"atual";
ALTER DATABASE :"atual" ALLOW_CONNECTIONS false;
ALTER DATABASE :"anterior" RENAME TO controle;
ALTER DATABASE controle ALLOW_CONNECTIONS true;
COMMIT;
SQL
```

Mantenha também uma cópia privada do `.env`. Não use `docker compose down -v` para atualizar: essa opção remove os volumes de dados.

## Atualizar

Para instalar esta refatoração em uma instalação existente, siga a [validação da cópia e o procedimento de reversão](docs/controle-financeiro-v2.md#validação-antes-de-produção). Em atualizações rotineiras já aprovadas, use os comandos abaixo.

```bash
sh scripts/backup.sh
```

Guarde uma cópia protegida fora do servidor. Substitua o nome abaixo pelo arquivo recém-gerado. Se a verificação falhar, investigue antes de atualizar os serviços.

```bash
git pull --ff-only &&
chmod 755 scripts/init-db.sh scripts/backup-loop.sh &&
docker compose build app &&
sh scripts/restore-db.sh --verify-only backups/NOME_DO_ARQUIVO.dump &&
docker compose -f compose.yaml -f compose.https.yaml up -d --wait --no-build
```

Se usa um proxy existente, execute a última linha sem `-f compose.https.yaml`. Migrações são versionadas, verificadas por checksum e executadas sob bloqueio para evitar aplicação simultânea.

## Desenvolvimento e testes

Requer Node.js **22.12+** e PostgreSQL 16. Configure um banco de desenvolvimento e outro exclusivo de testes. Exemplos abaixo usam credenciais fictícias: substitua pelos dados dos seus bancos locais.

```bash
export DATABASE_URL='postgresql://usuario:senha@127.0.0.1:5432/controle_dev'
export APP_ORIGIN='http://localhost:5173'
export TEST_DATABASE_URL='postgresql://usuario:senha@127.0.0.1:5432/controle_test'
npm ci
npm run db:migrate
npm run build
npm run user:create
npm run dev
```

O Vite serve a interface na porta 5173 e encaminha `/api` para o backend na porta 3000. Não use `npm run preview` como servidor de produção: a instalação real usa `npm start` ou Docker, que atendem a API e o frontend no mesmo endereço.

```bash
npm test              # testes da interface, regras financeiras e API com PostgreSQL real
npm run test:unit     # somente os testes que não dependem de PostgreSQL
npm run test:server   # integração: exige TEST_DATABASE_URL
npm run typecheck     # tipos no navegador e no servidor
npm run lint          # verificações estáticas de parâmetros e símbolos não usados
npm run build         # TypeScript + frontend + backend
```

**TEST_DATABASE_URL deve apontar para um banco exclusivo de testes.** A suíte cria contas de teste e um esquema temporário para validar a migração a partir da versão anterior. O GitHub Actions fornece PostgreSQL separado e executa a suíte completa e o build.

## Como as previsões funcionam

As previsões usam valores em centavos e partem do saldo disponível hoje. O saldo final de cada mês passa para o próximo. Compras no crédito compõem a fatura. O pagamento da fatura afeta o caixa. O cenário principal exclui repasses de terceiros ainda não recebidos. Em **Futuro**, inclua repasses programados para comparar os cenários e conferir o menor saldo em cada mês.

## Estrutura

- `server/`: API, autenticação, repositório PostgreSQL, migrações e administração de contas.
- `src/Application.tsx`: sessão e acesso à aplicação.
- `src/components/LedgerApp.tsx`: indicadores, extrato, faturas e projeções.
- `src/lib/ledger.ts`: regras financeiras, parcelas, saldo e projeções v2.
- `src/lib/ledger-legacy.ts`: leitura do orçamento anterior no modelo unificado.
- `src/App.tsx` e `src/lib/finance.ts`: interface e regras do modo legado.
- `src/lib/validation.ts`: validação compartilhada entre navegador e servidor.
- `src/lib/api.ts`: comunicação autenticada e controle de revisão.
- `src/lib/storage.ts`: compatibilidade para leitura/migração da versão local anterior.
- `scripts/`: configuração, backup e restauração.
- `tests/`: regras financeiras, interface e integração com PostgreSQL real.

As senhas são derivadas com scrypt; tokens de sessão são aleatórios e só seu hash fica no banco. Cookies usam HttpOnly, SameSite e Secure no domínio HTTPS. A API valida origem e dados, limita tentativas de login e isola cada orçamento pelo usuário autenticado. A conta do banco usada pela aplicação não é superusuária.

Consulte a [arquitetura, a migração e os limites da integração](docs/controle-financeiro-v2.md).

## Uso no celular

A navegação inferior reúne as quatro áreas. Use **Novo lançamento** para cadastrar uma compra e **Início → Pendências** para escolher a pessoa. Consulte o [guia de uso pelo celular](docs/uso-no-celular.md).

## Sistema visual

A interface usa **Mantine**, com tema compartilhado, fontes locais, formulários acessíveis e navegação para celular. Os indicadores podem ser expandidos para mostrar sua composição.

- [Como usar no celular](docs/uso-no-celular.md)
- [Revisão da interface e verificação](docs/interface-mantine-2026-11-10.md)
- [Design e tokens](DESIGN.md) · [Contratos de interação](UX-CONTRACT.md)
