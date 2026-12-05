import { addMonths, dateInMonth, monthOf, occurrences } from "./finance";
import type { Ledger, Movement } from "./ledger";
import type { State } from "./types";

export const legacyAccount = "legacy-account";
export const legacyCard = "legacy-card";

export function legacyLedger(state: State, today: string): Ledger {
  const through = [addMonths(monthOf(today), 11), ...state.payments.map((payment) => payment.month),
    ...Object.keys(state.settled).map((key) => key.slice(-7))].sort().at(-1)!;
  const movements: Movement[] = [];
  for (let month = state.settings.initialMonth; month <= through; month = addMonths(month, 1)) {
    for (const entry of occurrences(state, month)) {
      const card = entry.method === "card";
      movements.push({
        id: `legacy:${entry.key}`, origin: "legacy", description: entry.description,
        instrumentId: card ? legacyCard : legacyAccount, amount: entry.amount, owner: entry.owner,
        kind: card ? "purchase" : entry.kind,
        date: entry.settledOn ?? entry.date,
        status: entry.settledOn || (card && (entry.repeat === "none" || entry.date <= today)) ? "posted" : "planned",
        ...(card && { due: dateInMonth(month, state.settings.invoiceDay), estimatedDue: true }),
        ...(entry.category && { category: entry.category }),
        ...(entry.installment && {
          group: entry.installment.group,
          installment: { index: entry.installment.index, count: entry.installment.total },
        }),
        ...(entry.bankPurchaseKey && { candidates: [entry.bankPurchaseKey] }),
        ...(entry.settledAfterBalanceAnchor && { recordedAt: `${entry.settledOn}T23:59:59.000Z` }),
      });
    }
  }
  for (const payment of state.payments) {
    movements.push({
      id: `legacy-payment:${payment.id}`, origin: "legacy", instrumentId: legacyAccount,
      kind: "bill-payment", description: "Pagamento de fatura", status: "posted", owner: "me",
      cardId: legacyCard, due: dateInMonth(payment.month, state.settings.invoiceDay),
      date: payment.date, amount: payment.amount,
      ...(payment.afterBalanceAnchor && { recordedAt: `${payment.date}T23:59:59.000Z` }),
    });
  }
  for (const payment of state.reimbursements) {
    movements.push({
      id: `legacy-reimbursement:${payment.id}`, origin: "legacy", instrumentId: legacyAccount,
      kind: "reimbursement", description: "Repasse recebido", status: "posted", owner: payment.personId ?? "mother",
      date: payment.date, amount: payment.amount,
      ...(payment.afterBalanceAnchor && { recordedAt: `${payment.date}T23:59:59.000Z` }),
    });
  }
  const anchor = state.settings.balanceAnchor;
  return {
    people: state.people,
    bills: [],
    movements,
    instruments: [
      { id: legacyAccount, kind: "account", name: "Conta legada", legacy: true, included: true,
        balance: anchor?.amount ?? state.settings.openingBalance,
        ...(anchor && { balanceOn: anchor.date, balanceAt: `${anchor.date}T00:00:00.000Z` }) },
      { id: legacyCard, kind: "card", name: state.settings.cardName, legacy: true, included: true, dueDay: state.settings.invoiceDay },
    ],
  };
}
