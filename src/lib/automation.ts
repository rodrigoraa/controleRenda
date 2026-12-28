import type { Institution } from "./bank-feed";
import type { Ledger, Movement, calculateLedger } from "./ledger";
import { addDays } from "./finance";
import { personName } from "./people";

export type Rule = {
  id: string;
  pattern: string;
  category: string;
  institution?: Institution;
  method?: Movement["paymentMethod"];
};
export type Capture = {
  eventId: string;
  amount: number;
  occurredAt: string;
  merchant?: string;
  instrumentId?: string;
  card?: string;
  method?: "credit" | "debit";
  source: "wallet" | "sms" | "email";
};
export const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
const defaults = [
  ["POSTO", "Combustível"],
  ["SUPERMERCADO", "Alimentação"],
  ["FARMACIA", "Saúde"],
  ["NETFLIX", "Assinaturas"],
  ["ENERGISA", "Energia elétrica"],
];
export function classify(row: Movement, institution: Institution | undefined, rules: Rule[]) {
  const description = normalize(row.description);
  const rule = rules.find(
    (r) =>
      (!r.institution || r.institution === institution) &&
      (!r.method || r.method === row.paymentMethod) &&
      description.includes(normalize(r.pattern)),
  );
  return (
    rule?.category ??
    row.category ??
    defaults.find(([word]) => (" " + description + " ").includes(" " + word + " "))?.[1]
  );
}
type Summary = ReturnType<typeof calculateLedger>;
export function pixSuggestions(ledger: Ledger, summary: Summary) {
  return ledger.movements.flatMap((row) => {
    if (
      row.kind !== "unclassified" ||
      row.paymentMethod !== "pix" ||
      row.direction !== 1 ||
      row.status !== "posted" ||
      row.candidates?.length
    )
      return [];
    const candidates = summary.receivables.filter(
      (item) =>
        item.outstanding > 0 &&
        (" " + normalize(row.payer ?? row.description) + " ").includes(
          " " + normalize(personName(ledger.people, item.person)) + " ",
        ),
    );
    return candidates.length === 1 ? [{ row, person: candidates[0].person }] : [];
  });
}
export const alertLabels = {
  purchases: "Compras a identificar",
  bills: "Faturas próximas",
  repayments: "Repasses pendentes",
  balance: "Risco de saldo negativo",
  sync: "Falha ou dados incompletos",
  reconnect: "Renovar autorização",
};
export type AlertKey = keyof typeof alertLabels;
export function alerts(ledger: Ledger, summary: Summary, today: string) {
  const result: { key: AlertKey; ref: string }[] = [];
  function add(key: AlertKey, ref: string) {
    if (!ledger.muted?.includes(key)) result.push({ key, ref: key + ":" + ref });
  }
  for (const row of summary.pendingOwner) add("purchases", row.id);
  for (const bill of summary.bills)
    if (bill.outstanding && bill.due && bill.due <= addDays(today, 5)) add("bills", bill.id + bill.due);
  for (const item of summary.receivables) if (item.outstanding) add("repayments", item.person);
  if ((summary.months[0].lowest ?? 0) < 0) add("balance", today.slice(0, 7));
  for (const item of ledger.bankSync?.sources ?? [])
    if (item.status === "reconnect") add("reconnect", item.institution);
    else if (!["ready", "pending"].includes(item.status)) add("sync", item.institution);
  return result;
}
