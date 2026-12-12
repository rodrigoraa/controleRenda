import { addMonths, dateInMonth, monthOf } from "./finance";
import type { BankResult, Institution } from "./bank-feed";
import type { Owner, Person } from "./types";
import { calculateBalances, calculateManualExpensesByMonth } from "./calculate-balances";
import { calculateBills } from "./calculate-bills";
import { calculateReceivables } from "./calculate-receivables";
import { projectMonths, buildEvents } from "./project-months";
import { calculateSpending } from "./calculate-spending";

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
  return row.origin === "manual" && row.status !== "cancelled" && (!row.linkedTo || !!row.repeat);
}

export function canDeleteMovement(row: Movement) {
  return (row.origin === "manual" || row.origin === "legacy" && !row.id.startsWith("legacy-queue:")) &&
    row.status !== "cancelled" && !row.linkedTo;
}
export type LedgerBill = {
  id: string; cardId: string; due: string; total: number;
  payments?: { id: string; date: string; amount: number }[];
  remainingReview?: { amount: number; on: string; reportedTotal: number };
};
export type Ledger = {
  instruments: Instrument[]; movements: Movement[]; bills: LedgerBill[]; people?: Person[];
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
  const activeRows = expandMovements(ledger.movements, through).filter((row) => row.status !== "cancelled");
  const rows = activeRows.filter((row) => !row.linkedTo);
  const instruments = new Map(ledger.instruments.map((item) => [item.id, item]));

  const manualExpensesByMonth = calculateManualExpensesByMonth(activeRows, instruments);
  const { accounts, selected, selectionRequired, available } = calculateBalances(ledger.instruments, rows, today);
  const { bills, billsAwaitingReview } = calculateBills(rows, ledger.bills, ledger.pendingCardPurchases, instruments, today);
  const receivables = calculateReceivables(rows, ledger.people, instruments, today);
  const events = buildEvents(rows, bills, billsAwaitingReview, selected, instruments, today, withReimbursements);
  const months = projectMonths(available, events, billsAwaitingReview, manualExpensesByMonth, today, horizon);
  const spendingResult = calculateSpending(rows, instruments, today, selected, ledger.pendingCardPurchases);

  return {
    available,
    accounts,
    bills,
    billsAwaitingReview,
    months,
    receivables,
    selectionRequired,
    ...spendingResult,
  };
}
