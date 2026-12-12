import { sum } from "./finance";
import type { Instrument, Movement } from "./ledger";
import type { Person, Owner } from "./types";

export function calculateReceivables(
  rows: Movement[],
  _people: Person[] | undefined,
  instruments: Map<string, Instrument>,
  today: string,
) {
  const personOwners = new Set(rows.map((row) => row.owner).filter((owner) => owner !== "unknown" && owner !== "me"));
  const receivables = [...personOwners].map((person: Owner) => {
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