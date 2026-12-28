import type { Rule, AlertKey } from "./automation";
import { addMonths, dateInMonth, monthOf } from "./finance";
import type { BankResult, Institution } from "./bank-feed";
import type { Owner, Person } from "./types";

export type Instrument = {
  id: string;
  name: string;
  kind: "account" | "card";
  institution?: Institution;
  included: boolean;
  balance?: number | null;
  balanceOn?: string;
  balanceAt?: string;
  closingDay?: number;
  dueDay?: number;
  nextDue?: string;
  sync?: "ready" | "partial" | "unavailable";
  completeFrom?: string;
  missing?: string[];
  legacy?: boolean;
  selectionConfirmed?: boolean;
  replacementId?: string;
};
export type MovementKind = "purchase" | "income" | "expense" | "transfer" | "bill-payment" | "reimbursement" | "refund" | "unclassified";
export type Movement = {
  id: string;
  description: string;
  amount: number;
  date: string;
  kind: MovementKind;
  status: "planned" | "pending" | "posted" | "cancelled";
  owner: Owner;
  instrumentId: string;
  toInstrumentId?: string;
  cardId?: string;
  due?: string;
  billId?: string;
  group?: string;
  installment?: { index: number; count: number };
  origin?: "bank" | "manual" | "legacy";
  direction?: 1 | -1;
  occurredAt?: string;
  provisional?: "wallet"|"sms"|"email";
  cardLabel?: string;
  payer?: string;
  matchedId?: string;
  batch?: string;
  sourceUpdatedAt?: string;
  transferRef?: string;
  bankStatusUnknown?: boolean;
  recordedAt?: string;
  category?: string;
  notes?: string;
  paymentMethod?: "debit" | "pix" | "cash" | "credit";
  estimatedDue?: boolean;
  review?: "classification" | "match" | "due" | "installment" | "missing" | "refund";
  candidates?: string[];
  linkedTo?: string;
  confirmedSeparate?: boolean;
  refundOf?: string;
  repeat?: { every: number; until?: string; dueDay?: number };
  seriesId?: string;
  originalSeriesDate?: string;
  scheduledOn?: string;
};

export function canEditMovementDate(row: Movement) {
  return !row.provisional && !row.batch && row.origin === "manual" && row.status !== "cancelled" && (!row.linkedTo || !!row.repeat);
}

export function canDeleteMovement(row: Movement) {
  return !row.provisional && !row.batch && (row.origin === "manual" || row.origin === "legacy" && !row.id.startsWith("legacy-queue:")) &&
    row.status !== "cancelled" && !row.linkedTo;
}
export type LedgerBill = {
  id: string; cardId: string; due: string; total: number;
  payments?: { id: string; date: string; amount: number }[];
  remainingReview?: { amount: number; on: string; reportedTotal: number };
};
export type Ledger = {
  instruments: Instrument[]; movements: Movement[]; bills: LedgerBill[]; people?: Person[];
  devices?: {id:string; name:string}[];
  rules?: Rule[];
  batches?: {id:string; count:number; created:string}[];
  muted?: AlertKey[];
  pushKey?: string;
  pendingCardPurchases?: Movement[];
  bankSync?: { enabled: boolean; checkedAt: string | null; sources: Pick<BankResult, "institution" | "status" | "providerUpdatedAt">[] };
};

const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);
const financeCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Cuiaba", year: "numeric", month: "2-digit", day: "2-digit",
});

export function financialDate(now = new Date()) {
  const parts = financeCalendar.formatToParts(now);
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)!.value).join("-");
}

export function splitCents(amount: number, count: number) {
  if (!Number.isSafeInteger(amount) || !Number.isInteger(count) || count < 1 || count > 120 || amount < count)
    throw new RangeError("Valor insuficiente para a quantidade de parcelas.");
  const base = Math.floor(amount / count);
  return Array.from({ length: count }, (_, index) => base + Number(index < amount % count));
}

export function installmentSchedule(amount: number, count: number, due: string, dueDay: number) {
  return splitCents(amount, count).map((value, index) => ({
    amount: value,
    due: index ? dateInMonth(addMonths(monthOf(due), index), dueDay) : due,
    installment: { index: index + 1, count },
  }));
}

export function firstDue(card: Instrument, date: string) {
  if (card.nextDue && date <= card.nextDue && !card.closingDay) return card.nextDue;
  if (!card.dueDay) return undefined;
  const month = monthOf(date);
  const due = dateInMonth(month, card.dueDay);
  if (!card.closingDay) return date <= due ? due : dateInMonth(addMonths(month, 1), card.dueDay);
  const close = dateInMonth(month, card.closingDay);
  const closingMonth = date <= close ? month : addMonths(month, 1);
  return dateInMonth(addMonths(closingMonth, Number(card.closingDay >= card.dueDay)), card.dueDay);
}

export function assignPurchaseOwner(rows: Movement[], id: string, owner: Owner) {
  const target = rows.find((row) => row.id === id && row.kind === "purchase");
  if (!target) return rows;
  return rows.map((row) =>
    row.kind === "purchase" && (row.id === id || (target.group && row.group === target.group))
      ? { ...row, owner }
      : row,
  );
}

function cashEffect(row: Movement, accountId: string) {
  if (row.kind === "transfer" && row.toInstrumentId === accountId) return row.amount;
  if (row.instrumentId !== accountId) return 0;
  if (row.direction !== undefined) return row.amount * row.direction;
  return row.amount * (["income", "refund", "reimbursement"].includes(row.kind) ? 1 : -1);
}

function afterReference(account: Instrument, row: Movement) {
  if (!account.balanceOn || row.date > account.balanceOn) return true;
  if (row.date < account.balanceOn) return false;
  const at = row.origin === "bank" ? row.occurredAt : row.recordedAt;
  return !!(at && account.balanceAt && at > account.balanceAt);
}

export function balanceFor(account: Instrument, rows: Movement[], today: string) {
  const stale = !!account.institution && (!account.balanceOn || account.balanceOn < today || account.sync !== "ready");
  if (account.balance == null || (account.balanceOn && account.balanceOn > today))
    return { ...account, amount: null, stale };
  const actual = rows.filter((row) => row.status === "posted" && row.date <= today && afterReference(account, row));
  return { ...account, amount: account.balance + sum(actual, (row) => cashEffect(row, account.id)), stale };
}

export function expandMovements(rows: Movement[], through: string) {
  const present = new Set(rows.map((row) => row.id));
  const generated = rows.flatMap((row) => {
    if (!row.repeat) return [];
    const repeats: Movement[] = [];
    const { every, until } = row.repeat;
    const anchor = row.scheduledOn ?? row.date;
    const original = row.originalSeriesDate ?? anchor;
    const firstBillDue = row.kind === "purchase" ? row.due : undefined;
    const dueDay = row.repeat.dueDay ?? Number(firstBillDue?.slice(-2));
    for (let n = every; n > 0 && n < 1_200; n += every) {
      const date = dateInMonth(addMonths(monthOf(anchor), n), Number(anchor.slice(-2)));
      const originalDate = dateInMonth(addMonths(monthOf(original), n), Number(original.slice(-2)));
      if (date > through || (until && originalDate > until)) break;
      // Decisions and bank links belong to the same occurrence after a date correction.
      const id = `${row.id}:${originalDate}`;
      if (present.has(id)) continue;
      const shiftedDue = firstBillDue && dateInMonth(addMonths(monthOf(firstBillDue), n), dueDay);
      const due = shiftedDue && shiftedDue < date ? dateInMonth(addMonths(monthOf(date), 1), dueDay) : shiftedDue;
      repeats.push({ ...row, id, date, status: "planned", repeat: undefined,
        ...(due && { due, billId: undefined }),
        scheduledOn: undefined, originalSeriesDate: undefined, seriesId: row.id });
    }
    return repeats;
  });
  return [...rows, ...generated];
}

export function calculateLedger(ledger: Ledger, today: string, horizon: 3 | 6 | 12 = 6, withReimbursements = false) {
  const month = monthOf(today);
  const through = dateInMonth(addMonths(month, horizon - 1), 31);
  const activeRows = expandMovements(ledger.movements.filter(row => !row.provisional), through).filter((row) => row.status !== "cancelled");
  const rows = activeRows.filter((row) => !row.linkedTo);
  const instruments = new Map(ledger.instruments.map((item) => [item.id, item]));
  const manualExpensesByMonth = new Map<string, { credit: number; cash: number }>();
  for (const row of activeRows) {
    const fromManualEntry = row.origin === "manual" || (row.origin === "legacy" && row.id.startsWith("legacy:"));
    if (row.batch || !fromManualEntry || (row.kind !== "purchase" && row.kind !== "expense") || row.direction === 1) continue;
    const credit = instruments.get(row.instrumentId)?.kind === "card";
    const period = monthOf(credit ? row.due ?? row.date : row.date);
    const totals = manualExpensesByMonth.get(period) ?? { credit: 0, cash: 0 };
    if (credit) totals.credit += row.amount;
    else totals.cash += row.amount;
    manualExpensesByMonth.set(period, totals);
  }
  const accounts = ledger.instruments.filter((item) => item.kind === "account").map((account) => balanceFor(account, rows, today));
  const selected = accounts.filter((account) => account.included);
  const selectionRequired = selected.some((account) => account.institution) &&
    selected.some((account) => account.legacy && !account.selectionConfirmed && account.amount !== 0);
  const available = selectionRequired || (accounts.length>0 && !selected.length) || selected.some((account) => account.amount === null)
    ? null : sum(selected, (account) => account.amount ?? 0);
  const invoiceRows = new Map<string, { id: string; cardId: string; due: string; reported?: number;
    payments?: LedgerBill["payments"]; remainingReview?: LedgerBill["remainingReview"]; rows: Movement[] }>();
  const reportedByDue = new Map<string, string[]>();
  for (const bill of ledger.pendingCardPurchases === undefined ? ledger.bills : []) {
    invoiceRows.set(bill.id, { id: bill.id, cardId: bill.cardId, due: bill.due, reported: bill.total, payments: bill.payments,
      remainingReview: bill.remainingReview, rows: [] });
    const key = `${bill.cardId}:${bill.due}`;
    reportedByDue.set(key, [...(reportedByDue.get(key) ?? []), bill.id]);
  }
  for (const row of rows) {
    const cardId = row.cardId ?? row.instrumentId;
    if (instruments.get(cardId)?.kind !== "card") continue;
    if (row.kind === "bill-payment" && (!row.due && !row.billId || row.review === "classification")) continue;
    const reference = row.billId && invoiceRows.get(row.billId);
    const due = (reference ? reference.due : row.due) ?? "";
    const dueKey = `${cardId}:${due}`;
    const matched = reportedByDue.get(dueKey);
    const confirmedPayment = row.kind === "bill-payment" && row.estimatedDue === false;
    const id = row.billId ?? ((row.origin !== "bank" || confirmedPayment) && matched?.length === 1 ? matched[0] : dueKey);
    const group = invoiceRows.get(id) ?? { id, cardId, due, rows: [] };
    group.rows.push(row);
    invoiceRows.set(id, group);
  }
  const bills = [...invoiceRows.values()].map((bill) => {
    const charges = bill.rows.filter((row) => row.kind !== "bill-payment");
    const net = (row: Movement) => row.amount * (row.kind === "refund" || row.direction === 1 ? -1 : 1);
    const known = sum(charges.filter((row) => row.origin === "bank" && row.billId === bill.id), net);
    const additional = sum(charges, net) - known;
    const total = Math.max(0, (bill.reported ?? known) + additional);
    const payments = (bill.payments ?? []).filter((payment) => payment.date <= today);
    const recordedPayments = bill.rows.filter((row) => row.kind === "bill-payment" && row.status === "posted" && row.date <= today);
    // A payment can appear on the account, the card and a provider receipt.
    // Pair across sources one-to-one. Equal payments on one account stay distinct.
    const accountPayments = recordedPayments.filter(row => instruments.get(row.instrumentId)?.kind === "account");
    const matchedCard = new Set<string>();
    for (const row of recordedPayments) {
      if (row.confirmedSeparate || instruments.get(row.instrumentId)?.kind !== "card") continue;
      const index=accountPayments.findIndex(other=>!other.confirmedSeparate && other.date===row.date && other.amount===row.amount);
      if (index>=0) {
        accountPayments.splice(index,1);
        matchedCard.add(row.id);
      }
    }
    const unmatched = payments.slice();
    const overlap = recordedPayments.filter((row) => {
      if (matchedCard.has(row.id)) return true;
      if (row.confirmedSeparate) return false;
      const index = unmatched.findIndex(payment => payment.amount === row.amount && payment.date === row.date);
      if (index < 0) return false;
      unmatched.splice(index, 1);
      return true;
    });
    const appliedPayments = [...payments, ...recordedPayments.filter((row) => !overlap.includes(row))];
    const paid = sum(appliedPayments, (payment) => payment.amount);
    const review = bill.remainingReview;
    const reviewed = !!review && review.on <= today && review.reportedTotal === bill.reported;
    const outstanding = reviewed
      ? Math.max(0, review.amount - sum(appliedPayments.filter((payment) => payment.date > review.on), (payment) => payment.amount))
      : Math.max(0, total - paid);
    const sameDue = reportedByDue.get(`${bill.cardId}:${bill.due}`) ?? [];
    const requiresReview = outstanding > 0 && (!bill.due || (bill.reported !== undefined && !reviewed &&
      (bill.due < today || sameDue.length > 1)));
    return {
      ...bill, total, paid, outstanding, reviewed, requiresReview,
      difference: bill.reported === undefined ? null : bill.reported - known,
      reviewPayment: overlap.length > 0, paymentCandidates: overlap,
      estimated: bill.reported === undefined || charges.some((row) => row.estimatedDue),
      personal: sum(charges.filter((row) => ["purchase","refund"].includes(row.kind) && row.owner === "me"), net),
      unidentified: sum(charges.filter((row) => row.kind === "purchase" && row.owner === "unknown"), net),
      thirdParty: sum(charges.filter((row) => ["purchase","refund"].includes(row.kind) && !["me", "unknown"].includes(row.owner)), net),
    };
  }).sort((a, b) => a.due.localeCompare(b.due));
  const billsAwaitingReview = bills.filter((bill) => bill.requiresReview);

  const people = new Set(rows.map((row) => row.owner).filter((owner) => owner !== "unknown" && owner !== "me"));
  const receivables = [...people].map((person) => {
    const purchases = rows.filter((row) => row.owner === person &&
      (row.date <= today || (row.origin === "legacy" || row.installment) && row.kind === "purchase" && instruments.get(row.instrumentId)?.kind === "card") &&
      (row.status === "posted" || (row.status === "pending" && instruments.get(row.instrumentId)?.kind === "card")));
    const owed = sum(purchases.filter((row) => row.kind === "purchase" || row.kind === "refund"), (row) => row.kind === "refund" ? -row.amount : row.amount);
    const received = sum(purchases.filter((row) => row.kind === "reimbursement" && row.status === "posted"), (row) => row.amount);
    const items = purchases.filter((row) => ["purchase", "refund", "reimbursement"].includes(row.kind))
      .sort((a, b) => b.date.localeCompare(a.date));
    const charges = items.filter(row => row.kind === "purchase");
    const credit = charges.filter(row => instruments.get(row.instrumentId)?.kind === "card");
    const byDue = new Map<string, number>();
    for (const row of credit) {
      const due = (row.billId && invoiceRows.get(row.billId)?.due) || row.due || "";
      byDue.set(due, (byDue.get(due) ?? 0) + row.amount);
    }
    return { person, owed, received, outstanding: Math.max(0, owed - received), items,
      total: sum(charges, row => row.amount), credit: sum(credit, row => row.amount),
      debit: sum(charges.filter(row => !credit.includes(row)), row => row.amount),
      future: sum(credit.filter(row => row.installment && row.due && row.due > today), row => row.amount),
      byDue: [...byDue].sort(([a], [b]) => a.localeCompare(b)) };
  });

  const events: { id: string; description: string; date: string; due?: string; amount: number; certainty: "confirmed" | "planned" | "estimated" }[] = [];
  for (const row of rows) {
    if (row.status === "posted" && row.date <= today) continue;
    if (row.kind === "bill-payment" || (row.kind === "reimbursement" && !withReimbursements)) continue;
    if (row.kind === "unclassified" && row.direction === 1) continue;
    const account = instruments.get(row.instrumentId);
    if (row.origin === "bank" && row.status === "pending" && account?.kind === "account" &&
        account.balanceOn && row.date <= account.balanceOn && row.date <= today) continue;
    const amount = sum(selected, (account) => cashEffect(row, account.id));
    if (!amount || (amount > 0 && row.date < today)) continue;
    events.push({ id: row.id, description: row.description, date: row.date < today ? today : row.date,
      amount, certainty: row.status === "posted" ? "confirmed" : row.status === "planned" ? "planned" : "estimated" });
  }
  for (const bill of bills.filter((item) => item.outstanding > 0 && !item.requiresReview)) {
    events.push({ id: bill.id, description: `Fatura · ${instruments.get(bill.cardId)?.name ?? "Cartão"}`,
      date: bill.due < today ? today : bill.due, due: bill.due, amount: -bill.outstanding, certainty: bill.estimated ? "estimated" : "confirmed" });
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
  let running = available;
  const months = Array.from({ length: horizon }, (_, index) => {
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
    return { month: period, opening, closing: running, lowest, lowestOn, items, incomplete,
      manualExpenses: manualExpensesByMonth.get(period) ?? { credit: 0, cash: 0 },
      inflows: sum(items, (item) => Math.max(0, item.amount)),
      outflows: sum(items, (item) => Math.max(0, -item.amount)) };
  });
  const spending = rows.filter((row) => ["purchase", "expense", "refund"].includes(row.kind) &&
    row.date <= today &&
    monthOf(row.date) === month && (row.status === "posted" ||
      (row.status === "pending" && instruments.get(row.instrumentId)?.kind === "card")));
  const spendingAmount = (row: Movement) => row.kind === "refund" ? -row.amount : row.amount;
  const cashEntries = ledger.pendingCardPurchases === undefined ? [] : rows
    .filter((row) => row.status === "posted" && row.date <= today && monthOf(row.date) === month)
    .map((row) => ({ row, amount: sum(selected, (account) => cashEffect(row, account.id)) }));
  const cashIncome = cashEntries.filter((entry) => entry.amount > 0 && entry.row.kind === "income");
  const cashExpenses = cashEntries.filter((entry) => entry.amount < 0);
  return { available, accounts, bills, billsAwaitingReview, months, receivables, selectionRequired,
    pendingOwner: [...ledger.movements.filter(row => row.provisional && !row.linkedTo && row.status !== "cancelled"), ...rows].filter((row) => row.kind === "purchase" && row.owner === "unknown" && row.status !== "planned"),
    spent: sum(spending, spendingAmount),
    personal: sum(spending.filter((row) => row.owner === "me"), spendingAmount),
    unassigned: sum(spending.filter((row) => row.owner === "unknown"), spendingAmount),
    receivable: sum(receivables, (item) => item.outstanding),
    spending,
    cashMonth: { income: sum(cashIncome, (entry) => entry.amount), expenses: sum(cashExpenses, (entry) => -entry.amount),
      incomeRows: cashIncome.map(({ row }) => row), expenseRows: cashExpenses.map(({ row }) => row) },
  };
}
