import { useMemo } from "react";
import { Badge, Button, UnstyledButton } from "@mantine/core";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CreditCard,
  Landmark,
  Wallet,
} from "lucide-react";
import {
  bankNames,
  type BankOverview,
  type BankPurchaseOwner,
} from "../lib/bank-feed";
import {
  addMonths,
  dateLabel,
  localDate,
  money,
  monthLabel,
  monthOf,
  summarize,
} from "../lib/finance";
import { personName } from "../lib/people";
import type { Person, State, Summary } from "../lib/types";
import { AttentionPreview } from "./Planning";
import "../ui/financial-overview.css";

const bankDate = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

export function FinancialOverview({
  state,
  monthToolbar,
  summary,
  month,
  today,
  bankRead,
  bankError,
  people,
  attentionCount,
  attentionStatus,
  onlyBankPurchases,
  onBalance,
  onPlan,
  onAttention,
  onCard,
  onEntries,
  onDemo,
}: {
  state: State;
  monthToolbar?: React.ReactNode;
  summary: Summary;
  month: string;
  today: string;
  bankRead: BankOverview | null;
  bankError: boolean;
  people?: Person[];
  attentionCount: number;
  attentionStatus?: string;
  onlyBankPurchases: boolean;
  onMonthChange?: (month: string) => void;
  onBalance: () => void;
  onPlan: () => void;
  onAttention: () => void;
  onCard: () => void;
  onEntries: () => void;
  onDemo?: () => void;
}) {
  const currentMonth = monthOf(today);
  const nextMonth = addMonths(month, 1);

  const currentSummary = useMemo(
    () =>
      month === currentMonth ? summary : summarize(state, currentMonth, today),
    [state, month, currentMonth, today, summary],
  );
  const nextSummary = useMemo(
    () => summarize(state, nextMonth, today),
    [state, nextMonth, today],
  );

  const banks = bankRead?.enabled ? bankRead.banks : [];
  const cashAccounts = banks.flatMap(({ accounts }) =>
    accounts.filter(({ kind }) => kind !== "credit"),
  );
  const balances = cashAccounts.flatMap(({ balance }) =>
    balance === null ? [] : [balance],
  );
  const bankBalance = balances.length
    ? balances.reduce((sum, balance) => sum + balance, 0)
    : null;
  const balance = currentSummary.available;

  const linkedBills = banks.flatMap(({ accounts, institution }) =>
    accounts.flatMap((account, accountIndex) =>
      account.bills
        .filter(({ due }) => monthOf(due) === month)
        .map((bill, index) => ({
          ...bill,
          id: `${institution}-${accountIndex}-${index}`,
          name: bankNames[institution],
          purchases: account.transactions.filter(
            ({ purchaseKey, billKey }) =>
              purchaseKey && bill.billKey && billKey === bill.billKey,
          ),
        })),
    ),
  );

  const connectedParts = new Map<BankPurchaseOwner, number>();
  for (const { purchases } of linkedBills) {
    for (const purchase of purchases) {
      const owner = purchase.owner ?? "unknown";
      connectedParts.set(
        owner,
        (connectedParts.get(owner) ?? 0) + purchase.amount,
      );
    }
  }
  const connectedOwners = [...connectedParts].sort(([a], [b]) => {
    const order = (owner: BankPurchaseOwner) =>
      owner === "me" ? 0 : owner === "mother" ? 1 : owner === "unknown" ? 3 : 2;
    return order(a) - order(b);
  });

  const partialBalance =
    balances.length < cashAccounts.length ||
    banks.some(
      ({ institution, status }) =>
        institution !== "mercado-pago" && status !== "ready",
    );
  const providerTimes = banks.flatMap(({ accounts, providerUpdatedAt }) =>
    accounts.some(({ kind, balance }) => kind !== "credit" && balance !== null)
      ? [providerUpdatedAt]
      : [],
  );
  const oldestProviderTime = providerTimes.every((value) => value !== null)
    ? [...providerTimes].sort()[0]
    : null;
  const oldestProviderDay = oldestProviderTime
    ? localDate(new Date(oldestProviderTime))
    : null;
  const lastCashDay =
    oldestProviderDay && oldestProviderDay < today ? oldestProviderDay : today;
  const bankCashCoverage =
    !bankError &&
    !partialBalance &&
    cashAccounts.length > 0 &&
    oldestProviderDay &&
    monthOf(oldestProviderDay) >= currentMonth &&
    cashAccounts.every(
      ({ cashFlow }) => cashFlow && cashFlow.from <= `${currentMonth}-01`,
    );
  const bankMovements = bankCashCoverage
    ? cashAccounts.reduce(
        (totals, { cashFlow }) => {
          for (const [date, amounts] of Object.entries(cashFlow!.days)) {
            if (monthOf(date) !== currentMonth || date > lastCashDay) continue;
            totals.inflows += amounts.inflows;
            totals.outflows += amounts.outflows;
            totals.transferInflows += amounts.transfers?.inflows ?? 0;
            totals.transferOutflows += amounts.transfers?.outflows ?? 0;
          }
          return totals;
        },
        { inflows: 0, outflows: 0, transferInflows: 0, transferOutflows: 0 },
      )
    : null;

  const invoice = summary.invoice;
  const showBankCards = bankRead?.enabled && bankRead.status === "ready";

  const manualParts = [
    { name: "Eu", amount: invoice.me },
    { name: "Minha mãe", amount: invoice.mother },
    ...invoice.otherParts,
    ...(invoice.unknown > 0
      ? [{ name: "A identificar", amount: invoice.unknown }]
      : []),
  ];

  const connectedCards = banks.flatMap(({ accounts, institution }) => {
    const name = bankNames[institution];
    const counts = { credit: 0, checking: 0, savings: 0 };
    for (const { kind } of accounts) counts[kind]++;

    const positions = { credit: 0, checking: 0, savings: 0 };
    const details = accounts.map((account, index) => {
      const { kind } = account;
      const isCredit = kind === "credit";
      const position = ++positions[kind];
      const accountName = kind === "checking" ? "Conta corrente" : "Poupança";
      const title = isCredit ? name : `${name} (${accountName})`;
      const suffix =
        counts[kind] > 1 ? ` · ${isCredit ? "Cartão " : ""}${position}` : "";
      const bills = isCredit
        ? account.bills.filter(({ due }) => monthOf(due) === month)
        : [];
      const billedAmount = bills.length
        ? bills.reduce((total, bill) => total + bill.amount, 0)
        : null;
      return {
        id: `${institution}-${index}`,
        kind,
        name: title + suffix,
        amount: isCredit ? billedAmount : account.balance,
        isCredit,
        amountLabel: isCredit
          ? `Fatura de ${monthLabel(month)}`
          : "Saldo disponível",
        emptyLabel: isCredit
          ? (account.limited ? "Fatura indisponível" : "Sem fatura no mês")
          : "Saldo indisponível",
        due: bills.length === 1 ? bills[0].due : null,
      };
    });
    const hasPair = counts.checking === 1 && counts.credit === 1;
    const standalone = details
      .filter(({ kind }) => !hasPair || kind === "savings")
      .map((detail) => ({ id: detail.id, name: detail.name, details: [detail] }));

    if (!hasPair) return standalone;

    const pair = details
      .filter(({ kind }) => kind !== "savings")
      .sort((a, b) => Number(a.isCredit) - Number(b.isCredit));
    return [{ id: institution, name, details: pair }, ...standalone];
  });

  return (
    <div className="financial-overview">
      {/* =========================================================================
          1. QUANTO TENHO HOJE? — um único destaque, sem repetir o saldo
          ========================================================================= */}
      <section className="panel fo-hero" aria-labelledby="fo-balance">
        <div className="fo-hero-body">
          <h2 id="fo-balance" className="fo-hero-label">
            <Wallet size={20} aria-hidden="true" /> Saldo disponível hoje
          </h2>
          <strong
            className={`fo-hero-amount ${balance < 0 ? "negative" : "positive"}`}
          >
            {money(balance)}
          </strong>
          <p>
            Saldo confirmado no orçamento. Inclui o saldo inicial ou o último
            ajuste.
          </p>
        </div>
        <div className="fo-card-box-action">
          <UnstyledButton className="text-button" onClick={onBalance}>
            Informar saldo de hoje
          </UnstyledButton>
        </div>
      </section>

      {monthToolbar && (
        <div className="fo-month-toolbar-slot">{monthToolbar}</div>
      )}

      {/* =========================================================================
          2. QUANTO FALTA PAGAR DA FATURA DESTE MÊS?
          A divisão por responsável fica recolhida em "Quem deve pagar".
          ========================================================================= */}
      <section className="panel fo-invoice" aria-labelledby="fo-card">
        <div className="fo-card-box-header">
          <Badge variant="light" color="indigo" size="sm" className="fo-type-pill">
            <CreditCard size={13} aria-hidden="true" /> CRÉDITO
          </Badge>
          <span className="fo-nature-label">DESPESAS DA FATURA</span>
        </div>
        <div className="fo-card-box-body">
          <h2 id="fo-card" className="fo-card-title">
            {state.settings.cardName}
          </h2>
          <small className="fo-card-meta">
            Vencimento: dia {state.settings.invoiceDay}
          </small>
        </div>
        <div className="fo-card-box-amount">
          <span className="fo-amount-tag">
            Fatura de {monthLabel(month)}
          </span>
          <strong className="fo-card-value expense">
            {money(invoice.total)}
          </strong>
          <div className="fo-card-status">
            {invoice.total === 0 ? (
              <Badge variant="light" color="gray" size="xs">
                Sem gastos
              </Badge>
            ) : invoice.outstanding === 0 ? (
              <Badge variant="light" color="green" size="xs">
                ✓ Fatura paga
              </Badge>
            ) : invoice.paid > 0 ? (
              <Badge variant="light" color="yellow" size="xs">
                Falta {money(invoice.outstanding)}
              </Badge>
            ) : (
              <Badge variant="light" color="red" size="xs">
                Aberta para pagamento
              </Badge>
            )}
          </div>
          <p className="fo-invoice-remaining">
            Falta pagar <strong>{money(invoice.outstanding)}</strong>
          </p>
        </div>

        <details className="fo-details-inline">
          <summary>Quem deve pagar</summary>
          <dl className="fo-parts">
            <div className="fo-total">
              <dt>Total da fatura</dt>
              <dd>{money(invoice.total)}</dd>
            </div>
            {invoice.total > 0 &&
              manualParts.map(({ name, amount }) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{money(amount)}</dd>
                </div>
              ))}
          </dl>
        </details>

        <div className="fo-card-box-action">
          <UnstyledButton className="text-button" onClick={onCard}>
            Ver compras e pagamentos <ArrowRight size={16} />
          </UnstyledButton>
        </div>
      </section>

      {/* =========================================================================
          NESTE MÊS — só entradas e saídas confirmadas; o saldo não se repete aqui
          ========================================================================= */}
      <section
        className="panel fo-forecast-current-month"
        aria-labelledby="fo-current-month-heading"
      >
        <div className="fo-current-month-header">
          <h2 id="fo-current-month-heading">
            Neste mês ({monthLabel(currentMonth)})
          </h2>
        </div>
        <div className="fo-next-month-metrics-grid">
          <div
            className="fo-next-tile income"
            role="group"
            aria-labelledby="fo-confirmed-inflows"
          >
            <span className="fo-next-label" id="fo-confirmed-inflows">
              <ArrowDownLeft size={16} aria-hidden="true" /> Entradas confirmadas
              no orçamento
            </span>
            <strong className="fo-next-amount positive">
              {money(currentSummary.confirmedInflows)}
            </strong>
          </div>
          <div
            className="fo-next-tile expense"
            role="group"
            aria-labelledby="fo-confirmed-outflows"
          >
            <span className="fo-next-label" id="fo-confirmed-outflows">
              <ArrowUpRight size={16} aria-hidden="true" /> Saídas confirmadas no
              orçamento
            </span>
            <strong className="fo-next-amount negative">
              {money(currentSummary.confirmedOutflows)}
            </strong>
          </div>
        </div>
        <div className="fo-period-note">
          {bankRead?.enabled && !bankMovements && (
            <p>Extrato bancário incompleto para o mês atual.</p>
          )}
          <UnstyledButton className="text-button" onClick={onEntries}>
            Ver lançamentos <ArrowRight size={16} />
          </UnstyledButton>
        </div>
      </section>

      {/* =========================================================================
          3. QUANTO SOBRA NO FIM DO PRÓXIMO MÊS?
          ========================================================================= */}
      <section
        className="panel fo-forecast-next-month"
        aria-labelledby="fo-forecast"
      >
        <div className="fo-next-month-header">
          <div>
            <h2 id="fo-forecast">Previsão do próximo mês</h2>
            <p>{monthLabel(nextMonth)}</p>
          </div>
        </div>
        <div className="fo-next-month-metrics-grid">
          <div className="fo-next-tile income">
            <span className="fo-next-label">
              <ArrowDownLeft size={16} aria-hidden="true" /> O que vai entrar
            </span>
            <strong className="fo-next-amount positive">
              {money(nextSummary.inflows)}
            </strong>
          </div>
          <div className="fo-next-tile expense">
            <span className="fo-next-label">
              <ArrowUpRight size={16} aria-hidden="true" /> O que vai sair
            </span>
            <strong className="fo-next-amount negative">
              {money(nextSummary.outflows)}
            </strong>
          </div>
          <div
            role="group"
            aria-labelledby="fo-next-closing"
            className={`fo-next-tile total ${nextSummary.closing < 0 ? "negative" : "positive"}`}
          >
            <span id="fo-next-closing" className="fo-next-label">
              <Wallet size={16} aria-hidden="true" /> Saldo previsto no fim do
              mês
            </span>
            <strong
              className={`fo-next-amount ${nextSummary.closing < 0 ? "negative" : "positive"}`}
            >
              {money(nextSummary.closing)}
            </strong>
            <small>Inclui o saldo previsto do mês anterior.</small>
          </div>
        </div>
        <div className="fo-period-note">
          <UnstyledButton className="text-button" onClick={onPlan}>
            Ver próximos dias <ArrowRight size={16} />
          </UnstyledButton>
        </div>
      </section>

      {/* =========================================================================
          PENDÊNCIAS
          ========================================================================= */}
      <AttentionPreview
        total={attentionCount}
        status={attentionStatus}
        action={onlyBankPurchases ? "Identificar compras" : "Ver pendências"}
        onOpen={onAttention}
      />

      {/* =========================================================================
          DETALHES SECUNDÁRIOS — recolhidos por padrão, nada é removido
          ========================================================================= */}
      <details className="panel fo-details">
        <summary>Cartões e contas conectadas</summary>
        {bankBalance !== null && (
          <div
            className="fo-bank-balance"
            role="group"
            aria-labelledby="fo-bank-balance"
          >
            <span id="fo-bank-balance">Saldo total nas contas conectadas</span>
            <strong>{money(bankBalance)}</strong>
            {bankError && <small>Exibindo o último saldo recebido.</small>}
            {oldestProviderTime ? (
              <small>
                Dados dos bancos até{" "}
                <time dateTime={oldestProviderTime}>
                  {bankDate.format(new Date(oldestProviderTime))}
                </time>
              </small>
            ) : (
              <small>Horário da atualização bancária indisponível.</small>
            )}
            {partialBalance && (
              <small>Saldo parcial. Algumas contas podem estar indisponíveis.</small>
            )}
          </div>
        )}
        {bankRead?.enabled &&
          bankRead.status === "ready" &&
          bankBalance === null &&
          !bankError && (
            <p className="fo-card-meta">
              Nenhum saldo bancário disponível nesta consulta.
            </p>
          )}
        <div className="fo-all-cards-grid">
          {connectedCards.map((card) => {
            const combined = card.details.length > 1;
            const creditOnly = !combined && card.details[0].isCredit;
            const variant = combined
              ? "combined"
              : creditOnly
                ? "credit"
                : "debit";

            return (
              <section
                key={card.id}
                aria-labelledby={`fo-card-${card.id}`}
                className={`fo-card-box ${variant}`}
              >
                <div className="fo-card-title-row">
                  {creditOnly ? (
                    <CreditCard size={18} aria-hidden="true" />
                  ) : (
                    <Landmark size={18} aria-hidden="true" />
                  )}
                  <h3 id={`fo-card-${card.id}`} className="fo-card-title">
                    {card.name}
                  </h3>
                </div>
                {card.details.map((detail) => (
                  <div key={detail.id} className="fo-connected-card-detail">
                    <div className="fo-card-box-header">
                      <Badge
                        variant="light"
                        color={detail.isCredit ? "indigo" : "finance"}
                        size="sm"
                        className="fo-type-pill"
                      >
                        {detail.isCredit ? (
                          <CreditCard size={13} aria-hidden="true" />
                        ) : (
                          <Wallet size={13} aria-hidden="true" />
                        )}
                        {detail.isCredit ? " CRÉDITO" : " DÉBITO"}
                      </Badge>
                      <span className="fo-nature-label">
                        {detail.isCredit ? "DESPESAS DA FATURA" : "SALDO EM CONTA"}
                      </span>
                    </div>
                    <div className="fo-card-box-amount">
                      <span className="fo-amount-tag">{detail.amountLabel}</span>
                      {detail.amount === null ? (
                        <strong className="fo-card-meta">
                          {detail.emptyLabel}
                        </strong>
                      ) : (
                        <strong
                          className={`fo-card-value ${detail.isCredit || detail.amount < 0 ? "expense" : "positive"}`}
                        >
                          {money(detail.amount)}
                        </strong>
                      )}
                      {detail.due && (
                        <small className="fo-card-meta">
                          Vencimento em {dateLabel(detail.due)}
                        </small>
                      )}
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </details>

      {bankMovements && (
        <details className="panel fo-details">
          <summary>Movimentações nas contas conectadas</summary>
          <section aria-labelledby="fo-bank-movements">
            <div className="fo-next-month-header">
              <div>
                <h2 id="fo-bank-movements">Movimentações nas contas conectadas</h2>
                <p>Extratos do mês atual até {dateLabel(lastCashDay)}</p>
              </div>
            </div>
            <div className="fo-next-month-metrics-grid">
              <div className="fo-next-tile income">
                <span className="fo-next-label">Outras entradas</span>
                <strong className="fo-next-amount positive">
                  {money(bankMovements.inflows)}
                </strong>
              </div>
              <div className="fo-next-tile expense">
                <span className="fo-next-label">Outras saídas</span>
                <strong className="fo-next-amount negative">
                  {money(bankMovements.outflows)}
                </strong>
              </div>
              <div
                className="fo-next-tile total"
                role="group"
                aria-labelledby="fo-bank-transfers"
              >
                <span className="fo-next-label" id="fo-bank-transfers">
                  Pix e transferências
                </span>
                <small>Recebidos {money(bankMovements.transferInflows)}</small>
                <small>Enviados {money(bankMovements.transferOutflows)}</small>
              </div>
            </div>
          </section>
        </details>
      )}

      {showBankCards && linkedBills.length > 0 && (
        <details className="panel fo-details">
          <summary>Faturas dos bancos</summary>
          <section
            className="fo-panel fo-connected-bills"
            aria-labelledby="fo-connected"
          >
            <h2 id="fo-connected">Faturas dos bancos</h2>
            <dl className="fo-parts">
              {linkedBills.length > 1 && (
                <div className="fo-total">
                  <dt>Total no mês</dt>
                  <dd>
                    {money(
                      linkedBills.reduce((sum, bill) => sum + bill.amount, 0),
                    )}
                  </dd>
                </div>
              )}
              {linkedBills.map(({ id, name, due, amount }) => (
                <div key={id}>
                  <dt>
                    {name} <small>· Vence em {dateLabel(due)}</small>
                  </dt>
                  <dd>{money(amount)}</dd>
                </div>
              ))}
            </dl>
            {connectedOwners.length > 0 && (
              <>
                <h3>Compras recentes vinculadas à fatura</h3>
                <dl className="fo-parts">
                  {connectedOwners.map(([owner, value]) => (
                    <div key={owner}>
                      <dt>
                        {owner === "other"
                          ? "Outra pessoa (sem nome)"
                          : personName(people, owner)}
                      </dt>
                      <dd>{money(value)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
          </section>
        </details>
      )}

      {onDemo && (
        <Button className="fo-demo" variant="subtle" onClick={onDemo}>
          Explorar exemplo
        </Button>
      )}
    </div>
  );
}
