# Pluggy Passport para uso pessoal

O [guia do Passport](https://meu.pluggy.ai/api-guide) indica leitura gratuita de dados próprios para uso pessoal. Consulte também o [guia de uso pessoal da API](https://docs.pluggy.ai/en/docs/guides/meu-pluggy-personal-use). Não habilite enriquecimento pago, trial ou iniciação de pagamentos. Cada instalação usa um titular bancário. Outras contas do Controle Renda não recebem as movimentações dele.

## Ativação

1. Entre no [Passport](https://meu.pluggy.ai), abra a Carteira e conecte Nubank, Banco do Brasil e/ou Mercado Pago. Confirme o consentimento no banco. Verifique separadamente conta em reais e cartão de crédito. Autorizar um produto não garante o outro.
2. Em **Acesso via API**, confirme seu CPF se solicitado, escolha um time pessoal do qual seja proprietário, selecione as conexões e use **Criar acesso**. Guarde Client ID e Client Secret. O segredo é exibido uma vez. Se adicionar outra instituição depois, inclua-a nessa seleção.
3. Em **Conexões na API**, aguarde **Disponível na API**. Copie o itemId correto de cada banco. A listagem via GET /v2/items não é a fonte para esse acesso. O nome da instituição na tela vem do mapeamento no servidor.
4. Mantenha HTTPS e um proxy confiável que substitua X-Forwarded-Proto. Edite o .env privado da instalação com permissões 600. Use o e-mail de um login já existente. Preencha somente os bancos autorizados, um item por instituição.

```dotenv
FINANCE_LEGACY_MODE=false
BANK_SYNC_ENABLED=true
PLUGGY_OWNER_EMAIL=
PLUGGY_CLIENT_ID=
PLUGGY_CLIENT_SECRET=
PLUGGY_NUBANK_ITEM_ID=
PLUGGY_BB_ITEM_ID=
PLUGGY_MERCADO_PAGO_ITEM_ID=
```

5. Após o [backup e a atualização](automacao.md), entre com o titular e abra **Configurações → Conexões bancárias**. Compare o saldo de cada conta e uma compra de cada modalidade com o extrato. Revise contas excluídas e a conta legada antes de somá-las. Se duas contas representam o mesmo dinheiro, selecione uma só ou vincule a legada.
6. Renovação é feita no banco ou no Passport. Para o antigo conector MeuPluggy do Dashboard, confira também a autorização anual em Applications → Demo → Connect Account → MeuPluggy. Confira novamente os IDs após renovar. Novos IDs podem gerar outro instrumento. Desative a leitura com BANK_SYNC_ENABLED=false e recrie somente o aplicativo. Para interromper o compartilhamento, revogue o consentimento no Passport ou no banco.

## Tempo e cobertura

A consulta roda no Fastify ao iniciar e a cada 15 minutos, inclusive com navegador fechado. **Consultar novamente** lê o que já chegou, com intervalo mínimo de um minuto. O app aberto relê o orçamento a cada minuto ou ao recuperar o foco. Consulta, última atualização do provedor e horário da compra são distintos. O sistema não força PATCH de atualização, não garante tempo real e respeita a espera de 429. A disponibilidade depende da instituição, produto, consentimento e ciclo do provedor.

O adaptador exige o item configurado e um conector pessoal MeuPluggy ou Pluggy Passport, fora de sandbox. Lê BANK e CREDIT em BRL. Em conta, CARTAO identifica compra. Pix, saques, tarifas e transferências não entram automaticamente como compras. No crédito, exclui operações conhecidas como pagamento, estorno e tarifa. Campos opcionais podem faltar. O app usa a descrição disponível, sem consultar enriquecimento Pro. Mostra apenas o final do cartão quando disponível. Não há garantia de que o emissor distinga cartão físico, virtual, Apple Pay ou compra online.

Usa GET /items/{id}, /accounts, /v2/transactions e /bills. Janela de 62 dias anteriores e consulta separada por criação dos últimos sete dias para lançamentos tardios. Limites locais de seis contas por item e três páginas de transações por consulta. Não importa automaticamente todo o histórico. Leituras incompletas pedem conferência. Fora dessas janelas ou após troca de IDs, compare o extrato. O script check-open-finance-coverage.mjs só verifica catálogo, sem comprovar acesso via Passport.

## Webhook opcional

Se o acesso oferecer cadastro de webhook com cabeçalho personalizado sem custo, configure PLUGGY_WEBHOOK_SECRET no servidor com um valor aleatório exclusivo de pelo menos 32 caracteres. Guarde-o em local seguro. Registre no provedor a URL HTTPS do sistema terminada em `/api/pluggy/events`, para eventos item e transactions. Configure o cabeçalho `Authorization: Bearer SEU_SEGREDO`. Não ponha segredos na URL. A opção webhookUrl isolada sem cabeçalhos não serve. Não foi confirmada a disponibilidade do cadastro para todos os acessos pessoais. Na ausência, deixe a variável vazia e use a consulta periódica.

O receptor valida a credencial, o item e o clientId quando informado. Só dispara uma releitura autenticada, sem aceitar valores do evento. Agrupa avisos próximos e pode consultar até 500 IDs de transações avisadas por conta por ciclo. A fila de avisos em memória pode se perder ao reiniciar. A recuperação periódica continua ativa. Um registro ausente pode reaparecer e deve ser revisado antes de confirmar cancelamento. O receptor usa o cabeçalho secreto, sem verificação de assinatura HMAC opcional.

Fontes oficiais consultadas em 27/12/2026 — [transações](https://docs.pluggy.ai/en/docs/products/transactions), [parcelas](https://docs.pluggy.ai/en/docs/products/credit-card-installments), [faturas](https://docs.pluggy.ai/en/docs/products/credit-card-bills), [limites](https://docs.pluggy.ai/en/docs/reference/rate-limits) e [segurança de webhooks](https://docs.pluggy.ai/en/docs/developer-tools/webhook-security).
