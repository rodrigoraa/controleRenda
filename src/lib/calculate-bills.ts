import { sum } from "./finance";
import type { Instrument, Movement } from "./ledger";
import type { LedgerBill } from "./ledger";

export function calculateBills(
  rows: Movement[],
  bills: LedgerBill[],
  pendingCardPurchases: Movement[] | undefined,
  instruments: Map<string, Instrument>,
  today: string,
) {
  const invoiceRows = new Map<string, {
    id: string; cardId: string; due: string; reported?: number;
    payments?: LedgerBill["payments"]; remainingReview?: LedgerBill["remainingReview"]; rows: Movement[]
  }>();
  const reportedByDue = new Map<string, string[]>();

  for (const bill of pendingCardPurchases === undefined ? bills : []) {
    invoiceRows.set(bill.id, {
      id: bill.id, cardId: bill.cardId, due: bill.due, reported: bill.total,
      payments: bill.payments, remainingReview: bill.remainingReview, rows: []
    });
    const key = `${bill.cardId}:${bill.due}`;
    reportedByDue.set(key, [...(reportedByDue.get(key) ?? []), bill.id]);
  }

  for (const row of rows) {
    const cardId = row.cardId ?? row.instrumentId;
    if (instruments.get(cardId)?.kind !== "card") continue;
    if (row.kind === "bill-payment" && (!row.due && !row.billId || row.review === "classification")) continue;
    const reference = row.billId && invoiceRows.get(row.billId);
    const due = (reference ? reference.due : row.due) ?? today;
    const dueKey = `${cardId}:${due}`;
    const matched = reportedByDue.get(dueKey);
    const confirmedPayment = row.kind === "bill-payment" && row.estimatedDue === false;
    const id = row.billId ?? ((row.origin !== "bank" || confirmedPayment) && matched?.length === 1 ? matched[0] : dueKey);
    const group = invoiceRows.get(id) ?? { id, cardId, due, rows: [] };
    group.rows.push(row);
    invoiceRows.set(id, group);
  }

  const calculatedBills = [...invoiceRows.values()].map((bill) => {
    const charges = bill.rows.filter((row) => row.kind !== "bill-payment");
    const net = (row: Movement) => row.amount * (row.kind === "refund" || row.direction === 1 ? -1 : 1);
    const known = sum(charges.filter((row) => row.origin === "bank" && row.billId === bill.id), net);
    const additional = sum(charges, net) - known;
    const total = Math.max(0, (bill.reported ?? known) + additional);
    const payments = (bill.payments ?? []).filter((payment: { date: string; amount: number }) => payment.date <= today);
    const recordedPayments = bill.rows.filter((row) => row.kind === "bill-payment" && row.status === "posted" && row.date <= today);
    const overlap = recordedPayments.filter((row) => !row.confirmedSeparate && payments.some((payment: { date: string; amount: number }) =>
      payment.amount === row.amount && payment.date === row.date));
    const appliedPayments = [...payments, ...recordedPayments.filter((row) => !overlap.includes(row))];
    const paid = sum(appliedPayments, (payment: { amount: number }) => payment.amount);
    const review = bill.remainingReview;
    const reviewed = !!review && review.on <= today && review.reportedTotal === bill.reported;
    const outstanding = reviewed
      ? Math.max(0, review.amount - sum(appliedPayments.filter((payment: { date: string }) => payment.date > review.on), (payment: { amount: number }) => payment.amount))
      : Math.max(0, total - paid);
    const sameDue = reportedByDue.get(`${bill.cardId}:${bill.due}`) ?? [];
    const requiresReview = bill.reported !== undefined && !reviewed && outstanding > 0 &&
      (bill.due < today || sameDue.length > 1);
    return {
      ...bill, total, paid, outstanding, reviewed, requiresReview,
      difference: bill.reported === undefined ? null : bill.reported - known,
      reviewPayment: overlap.length > 0, paymentCandidates: overlap,
      estimated: bill.reported === undefined || charges.some((row) => row.estimatedDue),
      personal: sum(charges.filter((row) => row.kind === "purchase" && row.owner === "me"), net),
      unidentified: sum(charges.filter((row) => row.kind === "purchase" && row.owner === "unknown"), net),
      thirdParty: sum(charges.filter((row) => row.kind === "purchase" && !["me", "unknown"].includes(row.owner)), net),
    };
  }).sort((a, b) => a.due.localeCompare(b.due));

  const billsAwaitingReview = calculatedBills.filter((bill) => bill.requiresReview);

  return { bills: calculatedBills, billsAwaitingReview };
}