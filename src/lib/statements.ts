import { normalize } from "./automation";
import { parseMoney, addDays } from "./finance";
import type { Ledger } from "./ledger";
export type StatementRow = { ref: string; date: string; description: string; value: number; purchase: boolean };
const fail = () => {
  throw new Error("Formato não reconhecido. Confira data, descrição e valor com sinal em todas as linhas.");
};
function line(raw: unknown[], index: number): StatementRow {
  const [when, text, amount, identifier, method] = raw;
  const date =
    when instanceof Date
      ? when.toISOString().slice(0, 10)
      : String(when)
          .trim()
          .replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$2-$1");
  const description = String(text ?? "").trim();
  if (typeof amount === "number" && !/^-?\d+(\.\d{1,2})?$/.test(String(amount))) return fail();
  const price = String(amount)
    .trim()
    .replace(/R\$\s*/, "");
  const cents = parseMoney(price.replace(/^[-+]/, ""));
  if (
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    !description ||
    description.length > 160 ||
    !cents
  )
    return fail();
  const purchase = ["CARTAO", "COMPRA", "COMPRA DEBITO", "COMPRA NO DEBITO", "POS"].includes(
    normalize(String(method ?? "")),
  );
  const ref = String(identifier ?? "").trim();
  return {
    date,
    description,
    value: price.startsWith("-") ? -cents : cents,
    ref: ref ? "id:" + ref : "row:" + index,
    purchase,
  };
}
export function parseOfx(input: string) {
  if (/<CURDEF>\s*(?!BRL)\w+/i.test(input)) return fail();
  const entries = input.split(/<STMTTRN>/i).slice(1);
  if (!entries.length) return fail();
  return entries.map((block, i) => {
    const tag = (name: string) => new RegExp("<" + name + ">([^<\\r\\n]+)", "i").exec(block)?.[1].trim() ?? "";
    const date = tag("DTPOSTED")
      .slice(0, 8)
      .replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    return line([date, tag("NAME") || tag("MEMO"), tag("TRNAMT"), tag("FITID"), tag("TRNTYPE")], i);
  });
}
export function parseTable(rows: unknown[][]) {
  const [head, ...rest] = rows;
  if (!head || !rest.length) return fail();
  const header = head.map((v) => normalize(String(v)));
  const col = (...names: string[]) => header.findIndex((v) => names.includes(v));
  const columns = [
    col("DATA", "DATE"),
    col("DESCRICAO", "HISTORICO", "DESCRIPTION", "ESTABELECIMENTO"),
    col("VALOR", "AMOUNT"),
    col("FITID", "ID"),
    col("OPERACAO", "MODALIDADE"),
  ];
  return rest
    .filter((row) => row.some((v) => v != null && v !== ""))
    .map((row, i) =>
      line(
        columns.map((c) => row[c]),
        i,
      ),
    );
}
export function parsePdfLines(lines: string[]) {
  const result: StatementRow[] = [];
  for (const text of lines) {
    if (!/^\d{2}\/\d{2}/.test(text)) continue;
    const match = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+([+-][\d.]+,\d{2})$/.exec(text);
    if (!match || /\d,\d{2}|\bSALDO\b/i.test(match[2])) return fail();
    result.push(line(match.slice(1), result.length));
  }
  if (!result.length) return fail();
  return result;
}
export function possibleDuplicates(ledger: Ledger, instrumentId: string, row: StatementRow) {
  return ledger.movements.filter(
    (r) =>
      !r.linkedTo &&
      r.status !== "cancelled" &&
      (!r.instrumentId || r.instrumentId === instrumentId) &&
      r.amount === Math.abs(row.value) &&
      r.date >= addDays(row.date, -3) &&
      r.date <= addDays(row.date, 3) &&
      (r.direction ?? (["refund", "income", "reimbursement"].includes(r.kind) ? 1 : -1)) === Math.sign(row.value),
  );
}
