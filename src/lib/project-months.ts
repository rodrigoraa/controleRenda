import { sum, addMonths, monthOf } from "./finance";
import type { Movement, Instrument } from "./ledger";

export type MonthProjection = {
  month: string;
  opening: number | null;
  closing: number | null;
  lowest: number | null;
  lowestOn: string;
  items: { id: string; description: string; date: string; due?: string; amount: number; certainty: "confirmed" | "planned" | "estimated" }[];
  incomplete: boolean;
  manualExpenses: { credit: number; cash: number };
  inflows: number;
  outflows: number;
};

type CalculatedBill = {
  id: string;
  cardId: string;
  due: string;
  outstanding: number;
  estimated: boolean;
  requiresReview: boolean;
};

function buildEvents(
  rows: Movement[],
  bills: CalculatedBill[],
  _billsAwaitingReview: CalculatedBill[],
  selectedAccounts: { id: string }[],
  instruments: Map<string, Instrument>,
  today: string,
  withReimbursements: boolean,
) {
  const events: { id: string; description: string; date: string; due?: string; amount: number; certainty: "confirmed" | "planned" | "estimated" }[] = [];

  for (const row of rows) {
    if (row.status === "posted" && row.date <= today) continue;
    if (row.kind === "bill-payment" || (row.kind === "reimbursement" && !withReimbursements)) continue;
    if (row.kind === "unclassified" && row.direction === 1) continue;
    const account = instruments.get(row.instrumentId);
    if (row.origin === "bank" && row.status === "pending" && account?.kind === "account" &&
        account.balanceOn && row.date <= account.balanceOn && row.date <= today) continue;
    const amount = sum(selectedAccounts, (account: { id: string }) => {
      if (row.kind === "transfer" && row.toInstrumentId === account.id) return row.amount;
      if (row.instrumentId !== account.id) return 0;
      if (row.direction !== undefined) return row.amount * row.direction;
      return row.amount * (["income", "refund", "reimbursement"].includes(row.kind) ? 1 : -1);
    });
    if (!amount || (amount > 0 && row.date < today)) continue;
    events.push({
      id: row.id,
      description: row.description,
      date: row.date < today ? today : row.date,
      amount,
      certainty: row.status === "posted" ? "confirmed" : row.status === "planned" ? "planned" : "estimated"
    });
  }

  for (const bill of bills.filter((item) => item.outstanding > 0 && !item.requiresReview)) {
    events.push({
      id: bill.id,
      description: `Fatura · ${instruments.get(bill.cardId)?.name ?? "Cartão"}`,
      date: bill.due < today ? today : bill.due,
      due: bill.due,
      amount: -bill.outstanding,
      certainty: bill.estimated ? "estimated" : "confirmed"
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
  return events;
}

export function projectMonths(
  available: number | null,
  events: ReturnType<typeof buildEvents>,
  billsAwaitingReview: CalculatedBill[],
  manualExpensesByMonth: Map<string, { credit: number; cash: number }>,
  today: string,
  horizon: 3 | 6 | 12,
): MonthProjection[] {
  const month = monthOf(today);
  const months: MonthProjection[] = [];
  let running = available;

  for (let index = 0; index < horizon; index++) {
    const period = addMonths(month, index);
    const items = events.filter((item) => monthOf(item.date) === period);
    const opening = running;
    const incomplete = billsAwaitingReview.some((bill) => monthOf(bill.due) <= period);
    if (incomplete) running = null;
    let lowest = running;
    let lowestOn = index ? period + "-01" : today;
    for (const item of items) {
      if (running === null) break;
      running += item.amount;
      if (lowest === null || running < lowest) {
        lowest = running;
        lowestOn = item.date;
      }
    }
    months.push({
      month: period,
      opening,
      closing: running,
      lowest,
      lowestOn,
      items,
      incomplete,
      manualExpenses: manualExpensesByMonth.get(period) ?? { credit: 0, cash: 0 },
      inflows: sum(items, (item: { amount: number }) => Math.max(0, item.amount)),
      outflows: sum(items, (item: { amount: number }) => Math.max(0, -item.amount))
    });
  }
  return months;
}

export { buildEvents };