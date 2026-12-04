# Controle financeiro v2

**Objetivo:** oferecer um controle pessoal com movimentações manuais e bancárias no mesmo domínio, responsabilidade por compra e previsão de caixa.

**Stack:** TypeScript, React, Mantine, Fastify, PostgreSQL e Vitest.

## Auditoria

- `Application.tsx` abre o orçamento depois de autenticar e vincula cada requisição à conta exibida. O repositório usa revisão otimista e grava o orçamento em uma transação.
- `types.ts` e `finance.ts` modelam uma conta, um cartão e parcelas na data da fatura. Pagamentos, repasses e confirmações ficam em listas distintas. O saldo de referência pertence ao orçamento inteiro. O resumo atual trata dono desconhecido como gasto pessoal e prevê parte dos repasses automaticamente.
- `App.tsx` coordena armazenamento, formulários e navegação. `FinancialOverview` agrega valores conectados à parte. `BankConnections`, `Planning` e as telas de lançamentos apresentam pendências relacionadas em lugares diferentes.
- `server/bank-feed.ts` lê MeuPluggy, limita janela, páginas e resultados visíveis, e armazena a leitura em memória. `server/bank-purchase-queue.ts` persiste parte dos débitos. A identificação de dono avança na tabela de identificação, sem registrar a despesa automaticamente. IDs de compras e faturas já são hashes estáveis por conta.
- As migrations 001–006 criam autenticação, orçamento, lançamentos, ajustes, exclusões, confirmações, pagamentos, repasses, pessoas, identificações bancárias, fila e marcações de saldo. A bateria atual cobre regras históricas, sessão, conflito, acessibilidade, PostgreSQL e consultas simuladas.

## Decisões e execução

1. Criar o motor em `src/lib/ledger.ts`, com dinheiro em centavos, contas/cartões por ID, status explícito, projeções de caixa conservadoras e detalhamento de obrigações. Testar aritmética e transições antes de conectar a interface.
2. Criar a migration aditiva 007 e a persistência de instrumentos, faturas e movimentações. O adaptador `ledger-legacy.ts` incorpora recorrências, ajustes, exclusões, parcelas, confirmações, pagamentos e repasses históricos à leitura v2. As tabelas existentes continuam disponíveis para rollback. Usar IDs legados reservados, manter a conta e o cartão legados separados e preservar exclusões bancárias e chaves vinculadas.
3. Adaptar o feed para transmitir a leitura completa ao serviço de conciliação, preservando o limite da resposta antiga. Usar as chaves existentes. Guardar o último saldo válido, sem inferir cancelamento por ausência em consultas parciais. Encaminhar candidatos a revisão e preservar decisões manuais nas consultas seguintes.
4. Expor leitura e comandos individuais na API autenticada. Serializar mudanças concorrentes por orçamento, conferir o titular e validar referências antes de gravar.
5. Construir Início, Movimentações, Cartões e Futuro. Manter configurações em área secundária. Testar lançamentos, identificação e projeção em interface.
6. Rodar todo o conjunto, tipagem, build e diff. Aplicar a migration em PostgreSQL isolado a partir de dados anteriores, comparar totais e documentar deploy, limites da Pluggy e rollback. Repetir em cópia autorizada dos dados reais antes de produção.

## Casos que exigem atenção

- Uma conta legada com saldo e uma conta conectada podem representar o mesmo dinheiro. Exibir o conflito e pedir seleção explícita.
- Um crédito de Pix pode ser repasse, renda ou transferência. Preservar a movimentação e encaminhar a classificação para revisão.
- IDs de transação podem mudar se for criado outro item Pluggy. Sem vínculo comprovado, não reconciliar automaticamente.
- O vencimento da fatura e a compra têm datas distintas. Se a instituição omitir a atribuição, sinalizar vencimento estimado ou indisponível.
- Os pagamentos em `Bill N+1` podem quitar `Bill N`. Não associar ao próprio objeto de fatura nem combinar com a saída no extrato sem vínculo.
