import { sum, monthOf } from "./finance";
import type { Movement, Instrument } from "./ledger";

export function calculateSpending(
  rows: Movement[],
  instruments: Map<string, Instrument>,
  today: string,
  selectedAccounts: { id: string }[],
  pendingCardPurchases: Movement[] | undefined,
) {
  const currentMonth = monthOf(today);

  const spending = rows.filter((row) =>
    ["purchase", "expense", "refund"].includes(row.kind) &&
    row.date <= today &&
    monthOf(row.date) === currentMonth &&
    (row.status === "posted" || (row.status === "pending" && instruments.get(row.instrumentId)?.kind === "card"))
  );

  const spendingAmount = (row: Movement) => row.kind === "refund" ? -row.amount : row.amount;
  const spent = sum(spending, spendingAmount);
  const personal = sum(spending.filter((row) => row.owner === "me"), spendingAmount);
  const unassigned = sum(spending.filter((row) => row.owner === "unknown"), spendingAmount);

  const pendingOwner = rows.filter((row) =>
    row.kind === "purchase" && row.owner === "unknown" && row.status !== "planned"
  );

  const cashEntries = pendingCardPurchases === undefined ? [] : rows
    .filter((row) => row.status === "posted" && row.date <= today && monthOf(row.date) === currentMonth)
    .map((row) => ({ row, amount: sum(selectedAccounts, (account: { id: string }) => {
      if (row.kind === "transfer" && row.toInstrumentId === account.id) return row.amount;
      if (row.instrumentId !== account.id) return 0;
      if (row.direction !== undefined) return row.amount * row.direction;
      return row.amount * (["income", "refund", "reimbursement"].includes(row.kind) ? 1 : -1);
    }) }));

  const cashIncome = cashEntries.filter((entry: { amount: number }) => entry.amount > 0);
  const cashExpenses = cashEntries.filter((entry: { amount: number }) => entry.amount < 0);

  const receivables = calculateReceivables(rows, undefined, instruments, today);
  const receivable = sum(receivables, (item: { outstanding: number }) => item.outstanding);

  return {
    spending,
    spent,
    personal,
    unassigned,
    pendingOwner,
    receivable,
    cashMonth: {
      income: sum(cashIncome, (entry: { amount: number }) => entry.amount),
      expenses: sum(cashExpenses, (entry: { amount: number }) => -entry.amount),
      incomeRows: cashIncome.map(({ row }) => row),
      expenseRows: cashExpenses.map(({ row }) => row)
    }
  };
}

function calculateReceivables(
  rows: Movement[],
  _people: undefined,
  instruments: Map<string, Instrument>,
  today: string,
) {
  const personOwners = new Set(rows.map((row) => row.owner).filter((owner) => owner !== "unknown" && owner !== "me"));
  const receivables = [...personOwners].map((person) => {
    const purchases = rows.filter((row) => row.owner === person &&
      (row.date <= today || row.origin === "legacy" && row.kind === "purchase" && instruments.get(row.instrumentId)?.kind === "card") &&
      (row.status === "posted" || (row.status === "pending" && instruments.get(row.instrumentId)?.kind === "card")));
    const owed = sum(purchases.filter((row) => row.kind === "purchase" || row.kind === "refund"), (row) => row.kind === "refund" ? -row.amount : row.amount);
    const received = sum(purchases.filter((row) => row.kind === "reimbursement" && row.status === "posted"), (row) => row.amount);
    const items = purchases.filter((row) => ["purchase", "refund", "reimbursement"].includes(row.kind))
      .sort((a, b) => b.date.localeCompare(a.date));
    return { person, owed, received, outstanding: Math.max(0, owed - received), items };
  });
  return receivables;
}