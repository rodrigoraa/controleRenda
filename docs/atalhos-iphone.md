# Apple Pay no Controle Renda pelo Atalhos do iPhone

Ao aproximar o iPhone para pagar, você pode enviar um **aviso provisório** ao Controle Renda. Abra **Início → Pendências → Compras a identificar** e toque na pessoa. Quando a compra chegar pelo banco, confirme o vínculo para aproveitar a identificação.

O aviso sozinho não altera o saldo, a fatura ou os valores a receber. Se uma compra aparecer apenas pelo banco, identifique a pessoa diretamente na linha bancária.

## 1. Confira os pré-requisitos

- O servidor precisa estar [atualizado](automacao.md#atualização-segura-e-reversão), com HTTPS e a interface financeira atual (`FINANCE_LEGACY_MODE=false`). O envio para o GitHub não atualiza o servidor.
- No iPhone, abra o Controle Renda pelo endereço que você usará no dia a dia. Confira se funciona também onde você pretende pagar, por exemplo pela rede celular.
- Para receber a movimentação oficial, conecte sua instituição seguindo o [guia do Pluggy Passport](open-finance.md). Você pode testar o envio do iPhone antes de conectar o banco.
- A [Apple documenta a opção Quando eu aproximar](https://support.apple.com/pt-br/guide/shortcuts/apd65c67538a/ios). Cartão físico e compras pela internet podem chegar apenas pelo banco. Os nomes das ações e os campos disponíveis variam com o iOS e o cartão.

Você vai criar **um atalho que envia os dados** e **uma automação que chama o atalho ao pagar**. Primeiro teste o envio. Assim fica mais fácil descobrir se um problema está no endereço, na chave ou nos dados da Carteira.

## 2. Gere uma chave para o iPhone

1. Entre no Controle Renda com a conta que receberá as compras.
2. Toque na engrenagem e abra **Configurações → Atalhos do iPhone**.
3. Em **Endereço para o atalho**, toque no ícone de copiar e guarde o endereço para a ação **Obter Conteúdo de URL**. Ele termina em `/api/captures`.
4. Em **Nome do dispositivo**, escreva, por exemplo, `iPhone pessoal`. Toque em **Gerar chave**.
5. Toque no ícone de copiar ao lado da chave e use-a no cabeçalho do atalho descrito abaixo. Copie-a antes de sair da tela. Ela aparece uma única vez. Depois de colá-la, volte ao sistema e toque em **Ocultar chave**.

> A chave permite enviar avisos para a sua conta. Quem abrir o editor do atalho poderá vê-la. Não compartilhe o atalho com a chave, não a coloque no endereço e não envie capturas de tela dela. Se perdê-la, revogue e gere outra. Nunca use a senha do banco ou o segredo do Pluggy.

## 3. Crie o atalho de envio

No app **Atalhos**, abra a aba **Atalhos**, toque em **+** e dê o nome **Enviar compra ao Controle Renda**. Use a busca de ações. Para ligar duas ações, toque no campo de destino, escolha **Selecionar Variável** e toque no resultado da ação anterior. Os nomes entre crases abaixo identificam variáveis ou textos que você vai preencher.

### 3.1. Prepare o valor em centavos

1. Adicione a ação **Número**. Para o primeiro teste, digite `1,23` se o teclado usa vírgula decimal. O valor esperado é um real e vinte e três centavos.
2. Adicione **Calcular**. Selecione o resultado de **Número**, a operação de multiplicação e `100`.
3. Adicione **Arredondar Número**. Selecione o resultado do cálculo e arredonde para a **unidade**, usando arredondamento normal.
4. Adicione **Definir Variável** e salve o resultado como `Centavos`. Para o teste, o resultado deve ser o número inteiro `123`.

### 3.2. Prepare a hora e o identificador

1. Adicione **Data** e escolha **Data Atual**. Essa será a hora do aviso.
2. Adicione **Formatar Data**. Escolha **ISO 8601** e inclua a hora e o fuso. Se precisar usar formato personalizado, use `yyyy-MM-dd'T'HH:mm:ssXXX`. Um resultado válido seria `2026-12-27T15:24:00-04:00`.
3. Use **Definir Variável** para guardar o resultado em `Instante`.
4. Se houver a ação **Gerar UUID**, use-a e salve o resultado em `Evento`. Se ela não existir, faça o seguinte com ações nativas.
   - Adicione **Formatar Data** e selecione novamente a **Data Atual** do primeiro passo. Use o formato personalizado `yyyyMMddHHmmssSSS`.
   - Adicione **Número Aleatório** entre `100000` e `999999`.
   - Adicione **Texto**. Insira a variável da data compacta, um hífen e a variável do número aleatório, sem espaços. Exemplo de resultado válido — `20261227152400123-583214`.
   - Salve o texto com **Definir Variável** em `Evento`.

Cada compra precisa de um identificador novo. Se repetir uma requisição que falhou, reutilize o mesmo identificador e o mesmo corpo. Executar o atalho inteiro outra vez gera outro aviso. Confira a fila antes de tentar de novo.

### 3.3. Configure a requisição

1. Adicione **URL** e cole o endereço exato exibido pelo Controle Renda, por exemplo `https://financas.exemplo.com/api/captures`. Troque o domínio pelo seu.
2. Adicione **Obter Conteúdo de URL**. Confira se a entrada é a URL da etapa anterior.
3. Expanda a ação pela seta ou por **Mostrar Mais** e selecione o método **POST**.
4. Em **Cabeçalhos**, adicione os dois campos da tabela.

| Chave | Valor |
|---|---|
| `Authorization` | `Bearer SUA_CHAVE` |
| `Content-Type` | `application/json` |

Substitua somente `SUA_CHAVE` pela chave do aparelho. Deixe um espaço depois de `Bearer`, sem aspas ou quebras de linha.

5. Em **Corpo da Solicitação**, escolha **JSON** e use **Adicionar novo campo** para cada linha. Respeite maiúsculas e minúsculas.

| Campo | Tipo no Atalhos | O que inserir |
|---|---|---|
| `eventId` | Texto | Variável `Evento` |
| `amount` | Número | Variável `Centavos`, sem R$ |
| `occurredAt` | Texto | Variável `Instante` |
| `source` | Texto | Texto fixo `wallet` |
| `merchant` | Texto | Texto fixo `TESTE ATALHO`, apenas para o teste |

Os três primeiros campos são obrigatórios. Insira as variáveis coloridas do Atalhos nos valores. Se digitar a palavra “Centavos” como texto, a compra será recusada.

Para conferir o formato, este é um exemplo do corpo que o Atalhos deve montar. Use a data e o identificador gerados no aparelho.

```json
{
  "eventId": "20261227152400123-583214",
  "amount": 123,
  "occurredAt": "2026-12-27T15:24:00-04:00",
  "source": "wallet",
  "merchant": "TESTE ATALHO"
}
```

## 4. Teste sem fazer uma compra

1. Toque no botão de executar ▶︎ no editor. Se o iPhone pedir permissão de rede, confira o domínio antes de permitir.
2. Em caso de sucesso o servidor retorna **204**, sem texto. Abra novamente o Controle Renda ou recarregue a página.
3. Em **Início → Pendências → Compras a identificar**, procure **TESTE ATALHO · R$ 1,23** com indicação de compra provisória.
4. Toque em **Dispensar aviso provisório**. Se já escolheu uma pessoa, abra **Movimentações** no mês do teste para encontrar a linha. Não vincule o teste a uma compra do banco.
5. **Antes de usar de verdade**, remova o campo `merchant` com o texto de teste e substitua o número fixo conforme a próxima seção.

## 5. Ligue o atalho à Carteira

### No atalho de envio

1. Volte ao editor de **Enviar compra ao Controle Renda**.
2. Na primeira ação **Número**, pressione o campo com `1,23`, escolha **Selecionar Variável → Entrada do Atalho**. Se o campo não permitir essa seleção, use **Obter Números da Entrada** com **Entrada do Atalho** e aponte o cálculo para o resultado dessa ação. Remova o número fixo.
3. Confira que **Calcular** ainda multiplica o valor recebido em reais por 100. Salve o atalho.

### Na automação pessoal

1. Na aba **Automação**, toque em **+** ou **Nova Automação**. Procure **Transação** e selecione **Quando eu aproximar**.
2. Selecione o cartão da Carteira. Se disponível, marque **Executar Imediatamente** e avance. Escolha uma automação em branco para configurar as ações.
3. Adicione **Executar Atalho** e selecione **Enviar compra ao Controle Renda**. Expanda a ação para encontrar **Entrada**.
4. Em **Entrada**, selecione a variável da transação fornecida pela automação. Toque nela e examine os detalhes disponíveis. Escolha o campo numérico **Valor**, **Quantia** ou **Amount**, se existir. Envie apenas o valor em reais. Evite extrair números do texto inteiro da transação, pois ele pode conter datas ou dígitos do cartão.
5. Se o iPhone permitir, acrescente uma condição **Se** antes de executar o atalho. Execute somente para um valor positivo em reais. Se o campo vier vazio, em centavos ou em moeda estrangeira, interrompa até conferir a unidade. Salve a automação.
6. Na próxima compra real, confira o valor no Controle Renda e no comprovante antes de identificar a pessoa.

**Se a Carteira não fornecer um valor confiável**, deixe a automação desativada e aguarde o banco. Para usar o atalho manualmente, substitua a primeira ação por **Solicitar Entrada**, com tipo **Número** e pergunta “Qual foi o valor em reais?”. Aponte **Calcular** para essa resposta.

## 6. Opcional — inclua o estabelecimento e o cartão

O modelo acima passa um único número ao atalho. Para enviar também o estabelecimento automaticamente, use um dicionário no lugar desse número.

1. Na automação, antes de **Executar Atalho**, adicione **Dicionário**. Crie `valor` do tipo Número com a quantia da transação e `loja` do tipo Texto com o estabelecimento, se a Carteira oferecer ambos.
2. Passe o dicionário como entrada de **Executar Atalho**.
3. No atalho de envio, use duas ações **Obter Valor do Dicionário**. Selecione **Entrada do Atalho** como origem em ambas. Use a chave `valor` no cálculo de centavos e a chave `loja` como valor de `merchant` no JSON. Se a loja não estiver disponível, omita esse campo para evitar enviar texto vazio.

Se a automação for exclusiva de um cartão, também pode adicionar estes campos de texto ao JSON.

| Campo | Como preencher |
|---|---|
| `card` | Apelido como `Nubank final 1234`. Nunca envie o número completo ou o código de segurança. |
| `method` | `credit` para crédito ou `debit` para débito, somente quando tiver certeza. |
| `instrumentId` | Copie o identificador em **Configurações → Atalhos do iPhone → Identificadores opcionais**. Para crédito escolha o cartão, para débito escolha a conta de origem. |

Se o cartão for múltiplo e você não souber a modalidade, omita `method` e `instrumentId`. O banco poderá esclarecer os dois. Um instrumento incorreto pode impedir a sugestão de vínculo.

## 7. Identifique e vincule a compra

1. Em **Início → Pendências → Compras a identificar**, escolha **Eu**, uma pessoa cadastrada ou **Outra pessoa**. Para corrigir a última escolha, toque em **Desfazer identificação**.
2. Quando a compra oficial chegar, procure **Vincular a…** na linha do banco. Confira valor, cartão, estabelecimento e horário. Toque para confirmar que se trata da mesma compra.
3. Se não encontrar a sugestão no Início, abra **Movimentações → Mostrar conciliações pendentes de qualquer período**. Em **Possível duplicidade**, escolha a movimentação e toque em **Vincular**. Se forem compras distintas, toque em **São diferentes**. Para corrigir um vínculo feito por engano, use **Desfazer conciliação**.
4. Confira que a compra oficial herdou o responsável. No débito, confira a conta. No crédito, confira a fatura. Se outra pessoa for responsável, abra **A receber de outras pessoas**.

O identificador criado pelo iPhone é independente do ID bancário. O vínculo entre essas fontes exige confirmação. A consulta periódica do Controle Renda roda a cada 15 minutos. A atualização da instituição pode demorar mais.

## 8. Resolva problemas ou desative o envio

| Sintoma | O que conferir |
|---|---|
| Não aparece “Atalhos do iPhone” | Confira a versão instalada, a interface atual e a atualização do servidor. |
| O teste funciona, mas a compra real não chega | Confira o cartão selecionado, as permissões de execução e se a variável da transação fornece uma quantia. |
| Chega sempre R$ 1,23 | A primeira ação ainda usa o número do teste. Troque por **Entrada do Atalho**. |
| Valor 100 vezes maior | A entrada pode já estar em centavos. Desative a automação até conferir o formato. |
| Erro 400 | Confira os três campos obrigatórios, o tipo Número de `amount`, o fuso, a hora do aparelho e campos opcionais vazios. |
| Erro 401 | Confira HTTPS, endereço, chave ativa, espaço depois de Bearer e compatibilidade de `instrumentId` com `method`. |
| Erro 404 | Confira se o servidor recebeu a nova versão e se o endereço termina em `/api/captures`. |
| Erro 409 | O mesmo identificador já foi enviado com dados diferentes. Confira o aviso existente antes de reenviar. |
| Erro 429 | Aguarde um minuto. O limite é de 30 chamadas por minuto por IP. |
| Dois avisos para a mesma compra | Confira se existem duas automações ativas. Dispense apenas o aviso provisório excedente. |

Para desativar, abra **Atalhos → Automação** e desabilite a automação. No Controle Renda, abra **Configurações → Atalhos do iPhone** e toque em **Revogar** ao lado do aparelho e depois em **Confirmar revogação**. Faça isso também se perder o iPhone ou expuser a chave. A revogação impede novos envios e preserva o histórico.
