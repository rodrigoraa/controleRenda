# Controle Financeiro V2

## Arquitetura

O PostgreSQL persiste instrumentos, faturas, movimentações e decisões de revisão. A API `/api/ledger` entrega uma visão financeira comum para Início, Movimentações, Cartões e Futuro. O motor puro em `src/lib/ledger.ts` calcula os indicadores e a simulação em centavos. O frontend recebe os mesmos dados para todos os cálculos. O calendário financeiro usa `America/Cuiaba` no navegador e no servidor.

O login, os cookies, a verificação de origem e o vínculo entre sessão e conta exibida continuam na API existente. `LedgerRepository` faz leituras em uma transação de snapshot e serializa gravações concorrentes com um bloqueio por orçamento. A API de cadastro usa um ID enviado pelo cliente para que a repetição do mesmo envio preserve a compra. Pedidos de conciliação conferem novamente o alvo antes de gravar.

| Dados de origem | Caminho na V2 |
| --- | --- |
| `users`, `sessions`, `budgets` e `budget_people` | Mesmo cadastro, autenticação, orçamento e pessoas. |
| Saldo inicial, referência manual e cartão genérico | Conta e cartão legados com IDs reservados. O usuário pode confirmar um vínculo com um instrumento existente ou manter operações separadas. |
| `entries`, `occurrence_overrides`, `skipped_occurrences`, `settled_occurrences` | O adaptador preserva ocorrências, ajustes, exclusões, recorrência, confirmações, parcelas, categoria e responsável. A geração de recorrências cobre o horizonte de projeção. |
| `invoice_payments` e `reimbursements` | São lidos como eventos de caixa distintos. O mês, a data, o valor e o responsável histórico continuam no banco. |
| `bank_purchase_queue`, `bank_purchase_owners`, `bank_review_keys` e vínculos por chave | Mantêm o histórico, proprietários e dispensas. Uma chave reaparecida é lida uma única vez. Itens antigos sem conta comprovada aparecem para revisão no instrumento legado. |
| `ledger_instruments` | Contas e cartões com identidade, seleção, saldo de referência ou calendário da fatura, situação de sincronização e eventual vínculo legado. |
| `ledger_movements` | Compras e parcelas, receitas, despesas, transferências, pagamentos, repasses e estornos. Origem, status, instrumento, data, valor e dono têm integridade no banco. Metadados dependentes do tipo são validados no serviço. |
| `ledger_bills` | Identidade, vencimento, total e comprovantes fornecidos pelo banco. Totais estimados são calculados a partir das movimentações. |
| `ledger_decisions` | Responsáveis, grupos de parcelas, vínculos e classificações preservados entre sincronizações. |

O adaptador legado evita copiar um lançamento para uma segunda fonte editável. Correções feitas na V2 são persistidas nas tabelas novas e aplicadas à leitura unificada. As tabelas anteriores permanecem disponíveis para auditoria e reversão operacional.

A seleção da conta legada indica que ela participa do controle. Para somar o saldo legado aos saldos bancários, confirme também que o dinheiro pertence a uma conta independente. A migration 010 reabre confirmações antigas porque as duas ações enviavam o mesmo comando.

## Regras financeiras

- A conta manual usa o saldo informado como referência. A conta conectada usa a última referência válida disponível no provedor. Movimentos confirmados posteriores alteram o disponível. Pendências bancárias anteriores ao saldo disponível podem já estar bloqueadas pelo banco. A projeção evita a segunda dedução e o extrato conserva a pendência para conferência.
- Compras a crédito geram obrigações por vencimento, sem alterar o saldo bancário. Parcelas manuais distribuem centavos exatos. Compras conhecidas são reconhecidas no mês da compra e as parcelas entram no mês de vencimento. O legado registra a data da fatura e pode não ter a data original da compra.
- Um pagamento reduz a obrigação e afeta o caixa na conta pagadora. Um repasse confirmado entra em caixa e reduz o valor a receber. O modo conservador ignora repasses futuros. A comparação opcional inclui apenas repasses programados.
- A diferença entre fatura informada e compras identificadas aparece no detalhamento. O compromisso usa o total do banco para os componentes cobertos pela fatura, com os lançamentos adicionais ainda sem vínculo. Valor e data coincidentes entre comprovantes e pagamentos registrados ficam em revisão até a confirmação.
- Transferências entre contas selecionadas preservam o saldo consolidado e ficam fora de despesas e receitas. Uma transferência para uma conta excluída reduz o saldo disponível das contas selecionadas.
- Compras sem responsável entram nos compromissos, na revisão por pessoa e no gasto total quando aplicável. O gasto pessoal exige atribuição a **Eu**. O valor de terceiros é amortizado por pessoa e pode incluir compras no débito.
- A projeção parte do saldo de hoje, inclui obrigações vencidas no primeiro dia e carrega o saldo final para o mês seguinte. Uma renda prevista vencida fica no extrato e não financia a projeção. No mesmo dia, a projeção aplica saídas antes das entradas para apontar risco de saldo negativo.

## Pluggy e conciliação

O leitor existente consulta MeuPluggy ao iniciar e a cada 15 minutos. O escopo mantém Nubank e Banco do Brasil para conta e cartão, e Mercado Pago para cartão. A V2 importa as linhas válidas da consulta antes do corte visual legado e usa hashes das chaves da conta, da transação e da fatura. Saldos indisponíveis preservam o último valor válido com alerta. Chaves de registros dispensados continuam excluídas.

- O polling preserva a janela de 32 dias, até três páginas e até seis contas por instituição. A consulta parcial não comprova ausência. Um pendente ausente de uma janela completa entra para revisão, sem exclusão automática. Mudanças ou exclusões antigas fora da janela exigem revisão. A entrega não configura webhooks do provedor.
- Sem ID estável entre uma compra manual e outra bancária, o sistema sugere candidatos por instrumento, valor e período e pede revisão. Um novo Item Pluggy pode trazer novos IDs. A primeira seleção de novos instrumentos da mesma instituição exige conferência quando uma conexão anterior desapareceu.
- Campos de cartão como vencimento, fechamento, faturas e parcelas variam por instituição. O Open Finance pode omitir o dia de fechamento, a soma de parcelas futuras e o identificador do grupo da compra. A V2 aceita agrupar parcelas conhecidas e completar parcelas futuras por valor e vencimento informados.
- Pagamentos confirmados no ciclo seguinte são vinculados à fatura anterior quando há dois ciclos mensais consecutivos. A operação bancária sem vínculo de fatura continua em revisão. O saldo do cartão nunca é incluído no dinheiro disponível.
- Uma fatura bancária vencida com saldo em aberto sem confirmação, ou duas faturas bancárias do mesmo cartão e vencimento, aparecem em revisão com o vencimento original. Até a resolução, são exibidos os compromissos conhecidos e a projeção aparece incompleta. Em Cartões, informe o saldo em aberto do banco, inclusive zero para faturas quitadas. A migration 011 guarda a conferência sem criar um pagamento no caixa.
- Transferências com uma referência Pix estável presente nas duas pontas podem ser identificadas automaticamente. Pix sem a identidade das pontas exige revisão para distinguir transferência, compra, repasse, estorno ou renda.

Documentação do provedor. [Contas e cartões](https://docs.pluggy.ai/en/docs/products/accounts) · [Transações e sincronização](https://docs.pluggy.ai/en/docs/products/transactions) · [Parcelas](https://docs.pluggy.ai/en/docs/products/credit-card-installments) · [Faturas e pagamentos](https://v2.docs.pluggy.ai/en/docs/products/credit-card-bills)

## Validação antes de produção

As migrations 007–009 são aditivas. A rotina de integração prepara um esquema PostgreSQL com 001–006, grava uma amostra do modelo anterior, aplica as novas migrations e comprova a leitura anterior e a V2. A amostra cobre renda recorrente, saldo atual de R$ 1.415,00, parcelas de R$ 300,01 e R$ 300,00, faturas, pagamento parcial, repasse e dispensa bancária. O saldo a receber na V2 é R$ 585,01.

Em um ensaio separado, `pg_dump` e `pg_restore` copiaram uma base sintética anterior à V2. O relatório SQL após a migração coincidiu com o relatório anterior. A amostra preservou três lançamentos, duas parcelas somando R$ 600,01, um pagamento de R$ 100,00, um repasse de R$ 50,00 e uma dispensa bancária. Os ensaios locais usaram PostgreSQL 18. O CI está configurado para PostgreSQL 16.

A suíte local passou com 187 testes de regras e interface e 43 testes de servidor. Tipagem, lint estático, build e validação do Compose também passaram. No Chromium local, a interface registrou uma compra de R$ 200,00 e simulou uma segunda compra de R$ 50,00. A simulação indicou o impacto sem registrar outra movimentação. A navegação foi verificada em 1440 px e 390 px.

Antes de instalar em produção, faça um dump com `sh scripts/backup.sh` e restaure o arquivo em um PostgreSQL isolado, com a mesma versão e função da aplicação. Rode `scripts/audit-ledger-migration.sql` em ambos os estágios da cópia.

```sh
pg_restore --no-owner --exit-on-error --dbname "$STAGING_DATABASE_URL" "$BACKUP_FILE"
psql "$STAGING_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/audit-ledger-migration.sql > antes.json.txt
DATABASE_URL="$STAGING_DATABASE_URL" npm run db:migrate
psql "$STAGING_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/audit-ledger-migration.sql > depois.json.txt
diff -u antes.json.txt depois.json.txt
```

Compare também a visão da aplicação para contas selecionadas, faturas atuais e futuras, pagamentos, parcelas, repasses e valores a receber. A migração preserva valores antigos. Diferenças de projeção podem resultar do novo tratamento de desconhecidos, repasses previstos e compromissos vencidos. Registre cada diferença observada antes de autorizar a atualização. Mantenha dumps, credenciais e os comparativos em armazenamento privado.

## Atualização e reversão

Após aprovação da validação em cópia, interrompa as gravações, faça um novo backup e confira o arquivo. Instale a revisão aprovada da branch, mantendo o volume do PostgreSQL. Suba apenas a aplicação com `docker compose up -d --build --no-deps app`. Use os mesmos arquivos Compose da instalação existente. O backend aplica as migrations sob bloqueio. Confira `/api/health`, autenticação, saldo, uma fatura atual e o estado da integração.

Para reverter a interface sem apagar o banco, defina `FINANCE_LEGACY_MODE=true` e recrie a aplicação. Lance um backup completo antes da troca. Os dados escritos só pela V2 continuam no PostgreSQL e voltam a aparecer ao reativá-la. A interface anterior lê os registros anteriores à V2. Se precisar restaurar o estado físico de um dump, use o [procedimento de backup e reversão do README](../README.md#backups). Preserve também uma cópia pós-atualização para recuperar as gravações feitas depois do corte.

A validação desta branch usa dados sintéticos locais. A comparação de um dump real e a aprovação de vínculos entre instrumentos legados e conectados continuam necessárias para a entrada em produção.

## Apagar lançamentos manuais e legados de um usuário

Use `scripts/reset-manual-finances.sql` para manter apenas as contas, cartões, faturas e movimentações importados. A operação apaga os lançamentos manuais e legados do e-mail informado, inclusive recorrências, repasses, pagamentos, saldos manuais e fila legada. Usuários, pessoas cadastradas, conexões, preferências das contas conectadas e identificadores bancários de revisão são preservados.

Faça um backup completo antes de aplicar. Passe `-v "account_email=$CONTA"` ao `psql` com `-X` e o arquivo na entrada padrão. Por padrão, o script mostra os quantitativos e termina com rollback. Acrescente `-v apply=on` para aplicar a exclusão. O script exige exatamente um orçamento e executa a limpeza em uma transação. O backup anterior pode recuperar os dados excluídos.

### Começar do zero com revisão de compras dos cartões

A migration 012 permite ativar esse modo para um usuário. Após atualizar o aplicativo, acrescente `-v cards_only=on` à prévia. Com `-v apply=on`, o script também apaga as movimentações importadas e preserva os cartões conectados, as faturas informadas e a configuração do MeuPluggy. As contas bancárias deixam de entrar no orçamento. O usuário pode cadastrar uma conta manual para receitas, despesas e pagamentos.

O corte é registrado no momento da limpeza. Compras anteriores ficam fora. Uma compra do dia da limpeza entra se o banco fornecer um horário posterior ao corte. Compras recebidas apenas com a data começam no dia seguinte.

Em **Cartões**, os totais informados ficam disponíveis para consulta. Em **Início**, uma compra nova aparece em **Compras pendentes dos cartões**. Use **Registrar no orçamento** para criar um lançamento manual ou **Ignorar** para retirá-la da fila. A revisão confere o valor atual e uma segunda confirmação da mesma compra preserva o lançamento já criado. Faturas e pendências de consulta ficam fora dos cálculos do orçamento.

Nesse modo, o cadastro oferece **Receita** e **Despesa**. Uma compra aprovada no cartão entra como previsão da fatura. Ao pagar, cadastre uma **Despesa** com a forma **Pagamento de fatura** e informe o cartão e o vencimento. Isso registra a saída efetiva e reduz o compromisso previsto da mesma fatura. Os indicadores de receitas e despesas do mês usam as entradas e saídas efetivas das contas selecionadas.
