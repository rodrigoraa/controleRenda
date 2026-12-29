# Controle pelo celular

A interface prioriza o uso diário no telefone e mantém a navegação pelo computador.

## Versão atual

- **Início** mostra o saldo, o risco de faltar dinheiro e o resumo mensal. Em **Pendências**, identifique compras ou abra a revisão de uma fatura ou movimentação. As pendências de todos os meses ficam no mês atual.
- **Movimentações** reúne o extrato e os filtros. Use **Origem → Manual** para consultar os lançamentos feitos por você. O resumo separa o dinheiro que entrou ou saiu da conta, os gastos no crédito e as previsões.
- **Cartões** mostra os valores em aberto e os pagamentos de cada fatura.
- **Futuro** reúne o gráfico, a agenda mensal e a simulação de compras. Toque em **Ver fatura** para abrir os detalhes do cartão. A simulação com repasses programados mantém o saldo previsto no Início inalterado.

### Configurações

Toque na engrenagem e escolha um assunto. No celular, a seta **Configurações** volta à lista. No computador, a lista fica ao lado da opção aberta.

- Toque no seu **nome** para alterar a senha ou sair da conta.
- Em **Meu dinheiro**, gerencie contas, cartões, pessoas e conexões bancárias. O interruptor ao lado do saldo define se a conta entra nas projeções.
- Em **Automação**, configure os [Atalhos do iPhone](atalhos-iphone.md), as regras de categoria e os avisos.
- Em **Dados**, confira o extrato antes de confirmar a importação ou exporte as movimentações para consulta. O backup completo continua no servidor.

## Referência da versão anterior

As instruções a seguir valem para instalações com `FINANCE_LEGACY_MODE=true`. A barra inferior dessa versão contém cinco atalhos.

- **Visão Geral:** saldo de hoje, entradas, saídas, faturas e previsão para o mês seguinte.
- **Lançamentos:** busca, filtros e cartões com os detalhes de cada movimentação.
- **Novo:** botão central sempre acessível para registrar receita ou despesa. Ao abrir pela página do cartão, o formulário já seleciona cartão de crédito.
- **Bancos:** saldos e extratos das contas conectadas, com atribuição das compras. Sem conta de acesso, a barra mostra **Cartão** neste espaço.
- **Mais:** Planejar, Cartão compartilhado, Pendências, Simular compra e Configurações e dados.

Nas listas, use o seletor de responsável para identificar uma compra. Toque em Pendente para confirmar uma movimentação, no lápis para editar e na lixeira para solicitar exclusão.

Em compras parceladas, o responsável escolhido no cadastro vale para todas as parcelas. Ao mudar o responsável pela lista ou pelo lápis, a alteração vale para todas as parcelas da mesma compra, inclusive as já cadastradas. Datas e valores continuam individuais; pagamentos da fatura e repasses registrados são preservados.

Se uma compra antiga aparece como **Minha mãe** em dezembro e **Eu** em janeiro, abra janeiro e selecione **Minha mãe** nessa parcela uma vez. O sistema corrige o responsável das demais parcelas dessa compra; não é necessário excluir ou cadastrar novamente.

## Excluir uma compra parcelada inteira

Em **Lançamentos** ou **Cartão**, toque na lixeira da compra. Escolha **Todas as parcelas desta compra** e toque em **Excluir todas as parcelas**. A compra será removida de todos os meses, inclusive se alguma parcela teve sua data alterada. Para apagar apenas um mês, mantenha **Somente esta parcela**. Cancelar fecha a janela sem excluir.

Pagamentos de fatura e repasses já registrados são mantidos: excluir a compra não desfaz o dinheiro movimentado. Confira o histórico se a compra incorreta também levou a registrar um pagamento ou repasse incorreto.

## Filtrar e ordenar lançamentos

No telefone, toque em **Filtros e ordenação** para abrir os controles. O botão informa quantos filtros estão ativos; recolher os controles mantém os filtros aplicados. No computador, eles aparecem abertos.

Os controles podem ser combinados no mês selecionado:

- **Situação:** todas, pendente ou pago/recebido. No crédito, a compra fica pendente enquanto a fatura não estiver integralmente paga.
- **Responsável dos lançamentos:** Eu, Minha mãe, A identificar ou uma pessoa cadastrada.
- **Ordenar por:** maior valor, menor valor, data mais antiga ou mais recente.
- **Valor mínimo/máximo:** intervalo inclusivo, em reais. Você pode preencher apenas um dos limites.

A busca e os filtros rápidos de receitas/despesas também podem ser combinados com esses controles. Use **Só recorrentes** para ver receitas e contas mensais. Neste filtro, **Encerrar** cancela as ocorrências futuras. **Limpar filtros** restaura a lista completa. O orçamento e as previsões consideram todos os lançamentos cadastrados.

As listas mostram até **20 lançamentos por página**. Use as setas no fim da lista para avançar; o intervalo informa sua posição. Alterar a busca, os filtros ou o mês reinicia a página.

## Adicionar outra pessoa

No formulário de compra no cartão, toque em **Adicionar pessoa**, informe o nome e toque em **Cadastrar pessoa**. O nome fica selecionado no formulário, sem perder os dados já preenchidos. Na lista, a opção **Adicionar pessoa…** no seletor cadastra e atribui a pessoa à compra. Em compras parceladas, a atribuição vale para todas as parcelas.

As pessoas ficam salvas no seu orçamento e aparecem nos seletores e filtros dos outros aparelhos. O cadastro identifica quem comprou e não cria uma conta de acesso. Em **Cartão compartilhado → Registrar repasse de outra pessoa**, confira quanto já foi recebido e quanto falta. Informe o valor e a data para registrar a entrada na conta manual e no histórico da fatura. Repasses antigos cadastrados como receita continuam em **Lançamentos**.

Para corrigir uma data, toque no lápis, altere **Data prevista** ou **Data na fatura** e salve. Ao mudar o mês, o sistema abre o mês de destino. Se o lançamento já foi confirmado, você também pode corrigir a **Data do recebimento** ou **Data do pagamento**, que informa quando o dinheiro realmente entrou ou saiu.

A correção afeta somente o lançamento escolhido: as demais parcelas e as próximas ocorrências mensais mantêm as datas cadastradas. No cartão, pagamentos da fatura e repasses já registrados permanecem no mês original.

## Entender o resumo

Em **Visão Geral**, o seletor muda o mês das faturas e das previsões. **Saldo disponível hoje** mostra o saldo confirmado da conta manual. As entradas e saídas confirmadas ao lado mostram os movimentos do mês atual. O saldo também considera o saldo inicial ou o último ajuste. Veja o total informado pelos bancos em **Meus Cartões e Contas**.

As entradas e saídas confirmadas vêm do orçamento manual. Com extrato bancário completo para o mês, a tela também mostra as movimentações das contas conectadas, com Pix e transferências classificados pelo banco em um grupo próprio. Use **Pendências** para registrar as compras no orçamento. Em **Bancos**, você pode corrigir o responsável de uma compra.

Entre em **Planejar** para ver as datas dos próximos pagamentos e o saldo previsto no fim de cada mês. Receitas vencidas sem confirmação ficam nas pendências e voltam à previsão quando você atualiza a data ou confirma o recebimento.

## Saldo de hoje e renda a partir do próximo mês

1. Em **Visão Geral → Conta manual → Ajustar saldo da conta manual**, digite o valor que aparece no seu banco. O sistema grava a data de referência do saldo.
2. Compras e receitas com data anterior ao ajuste já fazem parte desse saldo, mesmo se você só registrar depois. Ao lançar um movimento de conta do mesmo dia que aconteceu mais tarde, marque **O dinheiro entrou ou saiu depois que informei o saldo**.
3. Para cadastrar salário, bolsa ou outro pagamento mensal, toque em **Novo → Receita**, preencha o valor de um mês e selecione **Todo mês**. Ajuste o dia do recebimento e toque em **A partir do próximo mês**. Confira a primeira data mostrada e salve.
4. Veja o saldo previsto no fim de cada mês. O saldo no fim do mês inclui o dinheiro trazido dos meses anteriores. As rendas futuras só entram no saldo de hoje quando você confirma que recebeu.

Exemplo: R$ 380,03 na conta hoje, fatura de novembro de R$ 425,56 e renda de R$ 2.221 a partir de dezembro. Sem outras movimentações, novembro termina em −R$ 45,53; dezembro tem resultado de +R$ 2.221 e termina com saldo de R$ 2.175,47.

Se uma renda recorrente foi cadastrada em novembro, mas só deveria começar em dezembro, exclua **somente a ocorrência de novembro** pela lixeira e confirme. Dezembro e os meses seguintes continuam cadastrados; não crie outra renda mensal igual.

O campo **Saldo no início desse mês**, nas configurações, continua disponível para quem prefere controlar desde o começo do mês. Para informar o valor que está no banco agora, use **Informar saldo de hoje**.

Os formulários se ajustam à área visível do navegador. Os campos mantêm tamanho de texto adequado para celular e os botões de salvar ficam acessíveis enquanto o restante do formulário rola. Os controles principais têm área de toque de pelo menos 44 pixels.

## Imagens de exemplo

Os valores abaixo são fictícios, do modo de exemplo.

- [Resumo no celular](imagens/celular-resumo.png)
- [Cartão compartilhado](imagens/celular-cartao.png)
- [Novo gasto](imagens/celular-novo-gasto.png)

## Atualizar a instalação com Cloudflare Tunnel

Na pasta da instalação:

```bash
cd /var/www/controleRenda
sh scripts/backup.sh
git pull --ff-only
docker compose -f compose.yaml -f compose.tunnel.yaml up -d --build
```

Recarregue a página no celular após a atualização.

A revisão de lógica também exige recarregar as outras abas abertas: o servidor agora verifica se a conta exibida corresponde à sessão atual antes de ler ou gravar o orçamento. Veja o [relatório da auditoria](auditoria-logica-2026-11-09.md).

O cadastro de pessoas usa uma nova migração de banco, aplicada automaticamente ao iniciar o servidor. Backups anteriores continuam podendo ser importados.

Se aparecer **Atualizar página**, use esse botão para carregar a versão atual. Uma falha temporária durante a verificação de acesso mantém a tela aberta; uma sessão realmente expirada ou a mudança de conta pede login com uma mensagem. Veja a [correção de sessão de 10 de novembro](correcao-sessao-2026-11-10.md).

## Verificação anterior à migração Mantine

A revisão visual mais recente está descrita em [Interface Mantine](interface-mantine-2026-11-10.md).

- Suíte completa: 173 testes aprovados, incluindo 30 testes com PostgreSQL real.
- TypeScript e builds da interface e do servidor aprovados.
- Chromium automatizado: larguras de 320, 360, 390, 430, 768, 844 e 1280 pixels; a largura 844 foi testada em paisagem com 390 pixels de altura.
- Login verificado em 320, 390 e 1280 pixels.
- Fluxos de inclusão, edição, atribuição à mãe, navegação e recorrências executados em cada largura.
- Conferidos ausência de rolagem horizontal da página e controles principais com pelo menos 44 pixels nas telas móveis.
- Formulário também verificado com altura reduzida a 440 pixels, simulando a redução de área útil pelo teclado.
- Correção de datas verificada em 320, 390 e 1280 pixels: troca de mês, reabertura após salvar, data de recebimento, recorrências e parcelas.
- Saldo atual e renda iniciada no próximo mês verificados em 320, 390 e 1280 pixels, incluindo reabertura e comparação dos valores previstos. Formulários também conferidos com 440 pixels de altura.
- Compras em 10 parcelas verificadas em 320, 390 e 1280 pixels: responsável no cadastro, troca pela lista e pelo lápis, virada do ano, preservação de valores individuais e reabertura após salvar.
- Filtros combinados, cadastro de pessoas pelo formulário/lista, atribuição das 10 parcelas e exclusão da compra inteira verificados em 320, 390 e 1280 pixels. A exclusão também foi conferida com 440 pixels de altura; nomes de 60 caracteres foram verificados em 320 pixels.
- A auditoria de lógica conferiu conflitos entre abas, confirmações, pagamentos/repasses e troca de conta em 320, 390 e 1280 pixels com Fastify e PostgreSQL reais.
- A recuperação de sessão foi conferida nas mesmas larguras, com respostas atrasadas e falhas controladas, preservando o rascunho e exigindo login em caso de expiração real ou outra conta.
- Testes anteriores de layout usaram API simulada. Todos os cenários usaram dados fictícios e banco separado; não foram usados dados ou credenciais da instalação real.

A simulação de navegador não substitui o teste em aparelho físico; Safari/iOS não foi executado nesta conferência.
