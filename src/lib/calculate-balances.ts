import { sum, monthOf } from "./finance";
import type { Instrument, Movement } from "./ledger";
import { balanceFor } from "./ledger";

export function calculateBalances(
  instruments: Instrument[],
  rows: Movement[],
  today: string,
) {
  const accounts = instruments
    .filter((item) => item.kind === "account")
    .map((account) => balanceFor(account, rows, today));

  const selected = accounts.filter((account) => account.included);
  const selectionRequired = selected.some((account) => account.institution) &&
    selected.some((account) => account.legacy && !account.selectionConfirmed && account.amount !== 0);
  const available = selectionRequired || selected.some((account) => account.amount === null)
    ? null : sum(selected, (account) => account.amount ?? 0);

  return { accounts, selected, selectionRequired, available };
}

export function calculateManualExpensesByMonth(
  activeRows: Movement[],
  instruments: Map<string, Instrument>,
) {
  const manualExpensesByMonth = new Map<string, { credit: number; cash: number }>();
  for (const row of activeRows) {
    const fromManualEntry = row.origin === "manual" || (row.origin === "legacy" && row.id.startsWith("legacy:"));
    if (!fromManualEntry || (row.kind !== "purchase" && row.kind !== "expense") || row.direction === 1) continue;
    const credit = instruments.get(row.instrumentId)?.kind === "card";
    const period = monthOf(credit ? row.due ?? row.date : row.date);
    const totals = manualExpensesByMonth.get(period) ?? { credit: 0, cash: 0 };
    if (credit) totals.credit += row.amount;
    else totals.cash += row.amount;
    manualExpensesByMonth.set(period, totals);
  }
  return manualExpensesByMonth;
}