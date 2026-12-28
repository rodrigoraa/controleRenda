import { expect, it } from "vitest";
import { alerts, classify, pixSuggestions } from "../src/lib/automation";
import { calculateLedger, type Ledger, type Movement } from "../src/lib/ledger";
import { parseTable, parseOfx, parsePdfLines } from "../src/lib/statements";

const today = "2026-12-27";
const row: Movement = {
  id: "debit",
  instrumentId: "debit",
  amount: 15000,
  date: today,
  description: "Farmácia",
  paymentMethod: "debit",
  owner: "mother",
  kind: "purchase",
  status: "posted",
};
const ledger: Ledger = {
  instruments: [
    { id: "debit", kind: "account", included: true, balance: 123400, balanceOn: today, name: "Conta" },
    { id: "card", kind: "card", included: true, name: "Cartão" },
  ],
  people: [{ id: "person_pai", name: "Pai" }],
  bills: [],
  movements: [
    row,
    { ...row, id: "credit", amount: 30000, instrumentId: "card", paymentMethod: "credit", due: "2027-01-08" },
    {
      ...row,
      id: "father",
      amount: 20000,
      owner: "person_pai",
      instrumentId: "card",
      paymentMethod: "credit",
      due: "2027-01-08",
    },
    { ...row, id: "pix", kind: "reimbursement", amount: 10000, paymentMethod: "pix", direction: 1 },
  ],
};
it("separa repasses e gastos, sem nova saída sobre o saldo atualizado", () => {
  const result = calculateLedger(ledger, today);
  expect(result).toMatchObject({ available: 123400, personal: 0, receivable: 55000 });
  expect(result.receivables).toMatchObject([
    { person: "mother", debit: 15000, credit: 30000, received: 10000, outstanding: 35000 },
    { person: "person_pai", outstanding: 20000 },
  ]);
  expect(result.months[1].closing).toBe(73400);
  const income: Movement = {
    ...row,
    id: "in",
    kind: "unclassified",
    description: "Pix recebido Pai",
    paymentMethod: "pix",
    direction: 1,
    owner: "unknown",
  };
  expect(pixSuggestions({ ...ledger, movements: [income] }, result)).toEqual([{ row: income, person: "person_pai" }]);
  expect(alerts({ ...ledger, muted: ["repayments"] }, result, today)).toEqual([]);
});
it("trata compra própria, estorno parcial, cancelamento e vencimento ausente", () => {
  const own: Movement = { ...row, owner: "me" };
  const refund: Movement = { ...own, id: "return", amount: 1800, kind: "refund", direction: 1 };
  const result = calculateLedger(
    { ...ledger, movements: [own, refund, { ...row, id: "cancel", status: "cancelled" }] },
    today,
  );
  expect(result).toMatchObject({ spent: 13200, personal: 13200, receivable: 0, bills: [] });
  const unknown = calculateLedger({ ...ledger, movements: [{ ...own, instrumentId: "card" }] }, today);
  expect(unknown.months[0].closing).toBeNull();
  expect(unknown.billsAwaitingReview[0].due).toBe("");
});
it("preserva centavos e referências dos arquivos, rejeita PDF ambíguo e normaliza acentos", () => {
  const table = parseTable([
    ["Data", "Descrição", "Valor"],
    ["27/12/2026", "Loja", "-1.234,56"],
  ]);
  expect(table[0].value).toBe(-123456);
  expect(
    parseOfx("<OFX><CURDEF>BRL<STMTTRN><DTPOSTED>20261227<NAME>Loja<TRNAMT>-20.55<FITID>ref<TRNTYPE>POS</STMTTRN>")[0],
  ).toMatchObject({ value: -2055, ref: "id:ref", purchase: true });
  expect(parsePdfLines(["27/12/2026 Loja -15,12"])[0].value).toBe(-1512);
  expect(() => parsePdfLines(["27/12/2026 Loja 15,12"])).toThrow();
  expect(classify(row, "nubank", [])).toBe("Saúde");
});

it("concilia o pagamento no cartão com a saída da conta, sem perder dois pagamentos iguais", () => {
  const payment: Movement = {
    ...row,
    kind: "bill-payment",
    cardId: "card",
    due: "2027-01-08",
    amount: 5000,
    owner: "me",
  };
  const data = calculateLedger(
    {
      ...ledger,
      movements: [
        ...ledger.movements,
        { ...payment, id: "p1" },
        { ...payment, id: "p2" },
        { ...payment, id: "p3", instrumentId: "card", direction: 1, origin: "bank" },
      ],
    },
    today,
  );
  expect(data.bills[0]).toMatchObject({ paid: 10000, outstanding: 40000, reviewPayment: true });
});
