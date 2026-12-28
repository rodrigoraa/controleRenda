import { cashEffect, type Instrument, type Movement } from "./ledger";

export const originLabels = {
  manual: "Manual",
  bank: "Banco",
  file: "Extrato importado",
  capture: "Aviso provisório",
  legacy: "Versão anterior",
};

export function movementOrigin(row: Movement): keyof typeof originLabels {
  if (row.provisional) return "capture";
  if (row.batch) return "file";
  return row.origin ?? "manual";
}

// The statement shows flows in the filtered period, not a balance reconstructed
// from the last bank snapshot. Count a card payment only on its account side.
export function summarizeStatement(rows: Movement[], instruments: Instrument[], today: string, filter = "") {
  const cards = new Set(instruments.filter(item => item.kind === "card").map(item => item.id));
  const accounts = instruments.filter(item => item.kind === "account" && (filter ? item.id === filter : item.included));
  let incoming = 0, outgoing = 0, transfers = 0, credit = 0;
  let plannedIn = 0, plannedOut = 0, plannedCredit = 0, pending = 0, excluded = 0;
  let hasTransfers = false;
  for (const row of rows) {
    if (row.linkedTo || row.status === "cancelled" || row.provisional) continue;
    if (row.status === "pending") {
      pending++;
      continue;
    }
    const planned = row.status === "planned" || row.date > today;
    if (cards.has(row.instrumentId)) {
      if (row.kind !== "bill-payment") {
        const amount = -cashEffect(row, row.instrumentId);
        if (planned) plannedCredit += amount;
        else credit += amount;
      }
      continue;
    }
    if (!accounts.some(a => a.id === row.instrumentId || a.id === row.toInstrumentId)) {
      excluded++;
      continue;
    }
    const amount = accounts.reduce((sum, account) => sum + cashEffect(row, account.id), 0);
    if (planned) {
      if (amount > 0) plannedIn += amount;
      else plannedOut -= amount;
    } else if (row.kind === "transfer") {
      // Manual transfers are a single row. Bank transfers can have two signed legs.
      transfers += amount;
      hasTransfers = true;
    } else if (amount > 0) incoming += amount;
    else outgoing -= amount;
  }
  return { incoming, outgoing, transfers, hasTransfers, net: incoming - outgoing + transfers,
    credit, plannedIn, plannedOut, plannedCredit, pending, excluded };
}
