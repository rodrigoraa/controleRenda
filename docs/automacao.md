# Automação do Controle Renda

## O que mudou

A instalação mantém Fastify, PostgreSQL, React, Mantine, Docker e a autenticação existente. O processo Fastify já iniciava o leitor bancário. A V2 já tinha saldo de referência, recorrência, faturas, parcelas, pagamentos, repasses, simulação, pessoas, decisões por orçamento e projeções de 3, 6 e 12 meses. A interface legada continua separada. A automação deste guia usa a V2, com FINANCE_LEGACY_MODE=false.

A auditoria encontrou restrição de crédito no Mercado Pago, uma fila exclusiva que descartava contas e faturas do cálculo, atribuição a Eu na conversão manual de compras sem dono e um botão que apenas relia o banco local. A versão atual inclui as duas modalidades, preserva as decisões por ID e permite consultar novamente o Passport. O horário de consulta do servidor não indica a hora de atualização do banco.

A migration 014 adiciona budgets.automation_from com o corte antigo da revisão exclusiva e seis tabelas por orçamento. capture_devices armazena o hash das chaves, purchase_captures guarda eventos provisórios, category_rules guarda regras, statement_batches identifica lotes e alert_preferences e push_devices guardam preferências e assinaturas. Não há limpeza de históricos. No modo antigo, as compras já aprovadas com IDs manual:bank são associadas ao registro oficial. Ignoradas e excluídas permanecem dispensadas. Compras anteriores ao corte ficam fora da nova coleta nesse orçamento. No dia do corte, só entram as que têm horário posterior verificável. Contas recém-conectadas nesse modo começam fora do saldo. Revise as caixas de seleção em Configurações para não somar duas vezes a mesma conta. Faturas oficiais podem incluir valores anteriores ao corte e compras dispensadas.

As regras de cálculo e classificação ficam em src/lib/ledger.ts e src/lib/automation.ts. LedgerRepository aplica as decisões com bloqueio do orçamento e transação. Uma futura integração autenticada pode consultar read e calculateLedger, simular em uma cópia em memória e usar decide para atribuir uma compra. Toda consulta deve partir do usuário autenticado. Não há dependência de MCP ou IA.

## Uso diário

1. Siga o [manual do Pluggy Passport](open-finance.md). Confira os produtos disponíveis para cada instituição.
2. Abra **Início → Pendências → Compras a identificar**. Toque em Eu, Minha mãe ou em uma pessoa cadastrada. **Outra pessoa** cria o cadastro e já atribui. **Desfazer identificação** devolve a última compra à fila. Em Movimentações é possível mudar a pessoa ou voltar a A identificar. Um grupo de parcelas confirmado compartilha a atribuição.
3. Em Movimentações, confira as conciliações de qualquer período. Escolha **Vincular** quando duas fontes descrevem a mesma operação ou **São diferentes** para manter ambas. Use **Desfazer conciliação** para um vínculo manual recente. Um horário ou estabelecimento parecido não prova identidade. Até revisar, lançamentos independentes podem elevar o gasto exibido. Avisos de iPhone têm tratamento especial e nunca movimentam dinheiro sozinhos.
4. Em **Categoria**, corrija a classificação. **Lembrar para as próximas compras** cria uma regra por descrição e, se disponíveis, banco e modalidade. Em Configurações, edite o texto para um trecho estável, como FARMÁCIA. Uma regra não muda o responsável. A categoria explícita fica preservada. Regras novas não reescrevem automaticamente o histórico.
5. Em **A receber de outras pessoas**, abra uma pessoa para consultar débitos, créditos, vencimentos, parcelas a vencer, recebimentos e histórico. Registre em **Novo lançamento → Repasse** a quantia efetivamente recebida. Se o Pix já estiver no extrato, classifique essa linha como Repasse ou confirme a sugestão quando o nome coincidir com um único devedor. Para um apelido sem correspondência, confirme manualmente. Não cadastre o mesmo recebimento duas vezes.

Exemplo conferido com dados sintéticos — R$ 150 no débito e R$ 300 no crédito da mãe, R$ 200 no crédito do pai e R$ 100 devolvidos pela mãe deixam R$ 350 e R$ 200 em aberto. Os R$ 550 não são saldo disponível. Se a pessoa devolver o restante, registre outro repasse. Crédito reduz o caixa no pagamento da fatura, débito já refletido no saldo bancário não é descontado outra vez.

O vencimento calculado pode ser estimado quando há calendário. Sem uma data defensável, a fatura permanece em revisão e a projeção fica incompleta. Confira também totais oficiais vencidos, estornos, pagamentos parciais e compras com status ausente. A vinculação de parcelas exige confirmação no mesmo cartão. A aplicação não inventa parcelas bancárias faltantes. Para uma parcela comprovada ainda ausente, informe valor, posição e vencimento em Movimentações.

## iPhone e Apple Pay

[Passo a passo no iPhone, com teste sem compra real e solução de problemas](atalhos-iphone.md)

A [Apple documenta o acionador Transação](https://support.apple.com/pt-br/guide/shortcuts/apd65c67538a/ios) para **Quando eu aproximar** com um cartão selecionado. Não garante dados de todas as compras, campos fixos, transações online ou cartão físico. O atalho é complementar.

1. Em HTTPS, abra **Configurações → Atalhos do iPhone**. Gere uma chave individual. Copie-a uma vez para o atalho privado, oculte-a e nunca compartilhe o atalho com a chave. Não use credenciais bancárias. Para desativar, revogue a chave no sistema e desative a automação no aparelho.
2. Em Atalhos → Automação → Nova automação → Transação, selecione o cartão e a execução imediata se disponível. Verifique os detalhes da entrada oferecidos pelo aparelho. Se não houver valor confiável em reais, use somente a sincronização bancária.
3. Gere um UUID por evento. Multiplique o valor em reais por 100 e arredonde para inteiro. Formate data e hora em ISO 8601 com fuso. Se faltar o instante real, use a hora da automação como referência provisória. Defina os campos opcionais apenas se conhecidos. Para um cartão múltiplo, omita method e instrumentId se a modalidade for incerta. O identificador opcional do instrumento consta na configuração.
4. Adicione **Obter Conteúdo de URL** com método POST para `https://SEU-DOMINIO/api/captures`, cabeçalho `Authorization: Bearer SUA_CHAVE` e corpo JSON. Substitua os valores do exemplo por variáveis. Não envie PAN, CVV, CPF, texto integral de mensagens ou extrato.

```json
{
  "eventId": "742a3361-e50d-41f6-a062-6177388c8cbc",
  "occurredAt": "2026-12-27T15:24:00-04:00",
  "amount": 15890,
  "merchant": "Supermercado Central",
  "card": "Final 1234",
  "method": "debit",
  "source": "wallet"
}
```

5. Os três primeiros campos são obrigatórios. method aceita debit ou credit. Uma entrega bem-sucedida retorna 204. Reenvie exatamente o mesmo evento, inclusive eventId. Outro corpo com o mesmo ID retorna 409. Há limite de 30 chamadas por minuto por IP e corpo de até 4 KB. Um novo UUID é outro aviso. Se a resposta for 401, verifique HTTPS, chave, instrumento e modalidade.
6. Escolha a pessoa no aviso provisório. Quando a compra oficial chegar, confirme **Vincular a…** na linha bancária. O vínculo aproveita a pessoa escolhida sem duplicar o lançamento. O UUID do atalho e o ID bancário são independentes. Se houver duas compras iguais, confira cartão, hora e comprovante antes de confirmar. Se o evento não corresponder a uma compra, dispense o aviso.

Os [acionadores de comunicação](https://support.apple.com/pt-br/guide/shortcuts/apdd711f9dff/ios) permitem filtrar mensagem e e-mail por remetente e outros critérios. Se o banco oferecer alertas gratuitos e a entrada trouxer dados consistentes, extraia localmente só os campos acima e use source igual a sms ou email. Não há leitura de notificações de outros apps, modelo universal de SMS, acesso à caixa postal ou parser específico de banco. Um alerta falsificado não confirma uma saída de dinheiro.

## Importação complementar

Em **Configurações → Importar extrato**, selecione uma conta ou cartão não legado e um arquivo em reais. O navegador extrai linhas e calcula o hash. Apenas os campos normalizados e o hash seguem ao seu servidor. O original não é arquivado. Limites de 5 MB e 1.000 movimentações. Confira as datas, a quantidade de linhas, os totais e os sinais antes de confirmar.

- OFX com STMTTRN, DTPOSTED, TRNAMT, NAME ou MEMO e, de preferência, FITID. POS indica compra.
- CSV e primeira aba XLSX com cabeçalho Data, Descrição, Valor e, opcionalmente, ID e Operação. Datas DD/MM/AAAA ou AAAA-MM-DD. Valor negativo para saída, positivo para entrada. COMPRA, CARTAO e POS são exemplos de indicação explícita. Sem tipo seguro, revise o lançamento. Não importe uma fatura com sinais invertidos.
- PDF de texto de até 60 páginas, com linhas como `27/12/2026 Padaria -12,90`. Sem OCR. Tabelas complexas ou documentos escaneados podem falhar ou ficar incompletos. Compare com o original e prefira OFX em caso de dúvida.

Já existentes são bloqueadas. Possíveis duplicidades começam desmarcadas. Sem ID original, a chave usa o hash do arquivo e a posição, preservando compras iguais em linhas diferentes. Em outro arquivo, revise sobreposições. **Desfazer importação** inativa só o lote. Havendo vínculos confirmados, desfaça-os antes. A reversão não apaga o histórico de decisões.

## Avisos

Em Configurações → Avisos, escolha os tipos. O painel sinaliza compras, faturas a até cinco dias ou atrasadas, repasses, risco de saldo negativo no mês, falhas e autorizações expiradas. Alertas de consistência continuam visíveis quando precisam de intervenção.

Para Web Push opcional, gere o par VAPID uma única vez em terminal privado com `./node_modules/.bin/web-push generate-vapid-keys`. Guarde VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e VAPID_SUBJECT (mailto de contato) no .env do servidor. Não publique a chave privada. Recrie apenas o app. Use HTTPS, adicione à Tela de Início no iPhone compatível, abra pelo ícone e toque em **Ativar neste aparelho**. Autorize o navegador. O servidor verifica condições a cada minuto e mantém referências de avisos ativos por assinatura. A tela bloqueada recebe uma mensagem genérica. Compras abrem /#identificar. A lista de serviços aceita Apple, FCM e Mozilla. A entrega depende do navegador, do sistema e da rede. Desative antes de trocar de conta em aparelho compartilhado.

## Atualização segura e reversão

1. Anote a revisão, imagem e arquivos Compose atuais. Preserve o .env privado e mantenha o mesmo nome de projeto e volumes. Revise as alterações em uma cópia. Use Node 22.13+ ou 24 atualizado e npm ci. Se recebeu um patch, use git apply --check antes de aplicá-lo sobre a revisão correspondente.
2. Faça backup com `sh scripts/backup.sh`. Verifique o dump com `docker compose exec -T db pg_restore --list < backups/SEU_ARQUIVO.dump`. Guarde uma cópia protegida fora do servidor. A exportação JSON não substitui esse backup. Restaure e ensaie a migração em PostgreSQL isolado, conforme [validação da V2](controle-financeiro-v2.md#validação-antes-de-produção). Não rode testes contra produção.
3. Para atualizar, interrompa gravações, faça novo backup e preserve a imagem anterior. Use os mesmos arquivos Compose da instalação. Com db ativo, execute `docker compose up -d --build --no-deps app`. O servidor aplica migrations versionadas em transações com bloqueio. Não execute reset-manual-finances.sql, down -v ou limpeza de volumes.
4. Confira /api/health, login, saldos, pessoas, uma fatura, repasses e decisões antigas. Configure o [Passport](open-finance.md) quando desejar. Confirme uma compra pequena no débito e uma no crédito por banco, depois valide o pagamento e o saldo. Revise sobreposições do período importado.
5. Em falha, interrompa as gravações e preserve um dump pós-atualização. Reponha a imagem e configuração anteriores, inicialmente com a sincronização desligada, e suba apenas app. A migration é aditiva, mas a versão antiga não interpreta novos lotes e decisões. Valide em cópia antes de reabrir. Para reversão integral, com a versão antiga preparada e após avaliar lançamentos posteriores, use `sh scripts/restore-db.sh backups/SEU_ARQUIVO.dump` conforme o README. O script pede confirmação, troca a base e preserva a anterior para reversão. A restauração retorna ao instante do backup. Reconcilie gravações posteriores e revogue chaves ou assinaturas reativadas por um backup antigo.

## Validação e limites

Testes com PostgreSQL isolado, respostas simuladas, arquivos de exemplo e Chromium não demonstram cobertura real de nenhum banco. Valide consentimento, nome do conector, IDs, datas, sinais, cobertura de cartões adicionais, estornos e a disponibilidade de webhooks. Confirme também os campos do Atalhos no aparelho e a entrega de Web Push. A instalação usa o servidor existente e bibliotecas abertas. Não requer pagamento adicional pelo software nem consulta serviços de IA.
