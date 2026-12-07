import { describe, expect, it } from "vitest";
import { assignPurchaseOwner, balanceFor, calculateLedger, splitCents, type Ledger, type Movement } from "../src/lib/ledger";
import { legacyLedger } from "../src/lib/ledger-legacy";
import { createEmptyState } from "../src/lib/validation";

const today = "2026-12-04";
const cash = { id: "cash", name: "Conta", kind: "account", included: true, balance: 300_000, balanceOn: "2026-12-01" } as const;
const card = { id: "card", name: "Crédito", kind: "card", included: true } as const;
const base: Ledger = { instruments: [cash, card], bills: [], movements: [] };
const purchase = (fields: Partial<Movement> = {}): Movement => ({
  id: "purchase", description: "Mercado", kind: "purchase", date: today, amount: 60_000,
  status: "posted", owner: "unknown", instrumentId: "cash", ...fields,
});
const read = (...movements: Movement[]) => calculateLedger({ ...base, movements }, today, 3);

describe("controle unificado", () => {
  it("deduz débito uma vez e mantém compra sem dono fora do gasto pessoal e dos repasses", () => {
    const data = read(purchase());
    expect([data.available, data.spent, data.personal, data.unassigned, data.receivable])
      .toEqual([240_000, 60_000, 0, 60_000, 0]);
    expect(balanceFor({ ...cash, balance: 240_000, balanceOn: today }, [purchase()], today).amount).toBe(240_000);
  });

  it("deduz apenas a fatura futura, reduz a obrigação com pagamento antecipado e exclui pagamento dos gastos", () => {
    const tx = purchase({ instrumentId: "card", due: "2027-01-10", owner: "me" });
    const payment = purchase({ id: "payment", kind: "bill-payment", amount: 20_000, cardId: "card", due: "2027-01-10" });
    const data = read(tx, payment);
    expect(data.available).toBe(280_000);
    expect(data.personal).toBe(60_000);
    expect(data.bills[0]).toMatchObject({ total: 60_000, paid: 20_000, outstanding: 40_000 });
    expect(data.months.map((m) => m.closing)).toEqual([280_000, 240_000, 240_000]);
    expect(read(tx, { ...payment, amount: 60_000 }).bills[0].outstanding).toBe(0);
  });

  it("no modo de revisão conta a despesa só quando o pagamento sai da conta", () => {
    const futureDue = "2027-01-10";
    const tx = purchase({ instrumentId: "card", owner: "me", due: futureDue });
    const income = purchase({ id: "salary", kind: "income", amount: 25_000, owner: "me" });
    const ledger = { ...base, pendingCardPurchases: [], movements: [tx, income] };
    const before = calculateLedger(ledger, today, 3);
    expect(before.cashMonth).toMatchObject({ income: 25_000, expenses: 0 });
    expect(before.months[1].outflows).toBe(60_000);

    const payment = purchase({ id: "pay", kind: "bill-payment", cardId: "card", due: futureDue, amount: 60_000 });
    const after = calculateLedger({ ...ledger, movements: [...ledger.movements, payment] }, today, 3);
    expect(after.cashMonth).toMatchObject({ income: 25_000, expenses: 60_000 });
    expect(after.available).toBe(265_000);
    expect(after.months[1].outflows).toBe(0);
  });

  it("preserva centavos, atualiza o dono do grupo e deduz repasses parciais e integrais", () => {
    expect(splitCents(90_001, 3)).toEqual([30_001, 30_000, 30_000]);
    const group = splitCents(90_001, 3).map((amount, index) => purchase({
      id: String(index), amount, group: "group", instrumentId: "card", due: `2027-0${index + 1}-10`,
    }));
    const assigned = assignPurchaseOwner(group, "0", "mother");
    expect(assigned.map((row) => row.owner)).toEqual(["mother", "mother", "mother"]);
    const repayment = purchase({ id: "pix", kind: "reimbursement", owner: "mother", amount: 20_000 });
    const data = read(...assigned, repayment);
    expect([data.receivable, data.available]).toEqual([70_001, 320_000]);
    expect(read(...assigned, { ...repayment, amount: 90_001 }).receivable).toBe(0);
  });

  it("usa diferença do banco uma vez e ignora estorno cancelado", () => {
    const due = "2027-01-10";
    const data = calculateLedger({
      ...base, bills: [{ id: "bill", cardId: "card", due, total: 70_000 }],
      movements: [
        purchase({ instrumentId: "card", due, billId: "bill", origin: "bank" }),
        purchase({ id: "refund", instrumentId: "card", due, billId: "bill", amount: 5_000, kind: "refund", origin: "bank" }),
        purchase({ id: "void", instrumentId: "card", due, amount: 5_000, status: "cancelled" }),
      ],
    }, today, 3);
    expect(data.bills[0]).toMatchObject({ total: 70_000, difference: 15_000, outstanding: 70_000 });
    expect(data.months[1].closing).toBe(230_000);
  });

  it("evita somar comprovante bancário com registro manual do mesmo pagamento", () => {
    const due = "2027-01-10";
    const tx = purchase({ instrumentId: "card", due, billId: "bill", origin: "bank" });
    const payment = purchase({ id: "pay", kind: "bill-payment", amount: 20_000, cardId: "card", due });
    const data = calculateLedger({
      ...base, bills: [{ id: "bill", cardId: "card", due, total: 60_000,
        payments: [{ id: "bank-pay", date: today, amount: 20_000 }] }],
      movements: [tx, payment],
    }, today, 3);
    expect(data.bills[0]).toMatchObject({ paid: 20_000, outstanding: 40_000, reviewPayment: true });
    expect(data.available).toBe(280_000);
  });

  it("aplica pagamento bancário revisado à fatura escolhida por vencimento", () => {
    const due = "2027-01-10";
    const data = calculateLedger({
      ...base, bills: [{ id: "bill", cardId: "card", due, total: 60_000 }],
      movements: [purchase({ id: "matched-pay", origin: "bank", kind: "bill-payment",
        cardId: "card", due, amount: 20_000, direction: -1, estimatedDue: false })],
    }, today);
    expect(data.bills).toHaveLength(1);
    expect(data.bills[0]).toMatchObject({ paid: 20_000, outstanding: 40_000 });
  });

  it("prevê obrigações vencidas e risco diário sem contar receita atrasada", () => {
    const data = read(
      purchase({ id: "overdue", date: "2026-12-03", amount: 310_000, status: "planned" }),
      purchase({ id: "income", kind: "income", date: "2026-12-05", amount: 50_000, status: "planned" }),
      purchase({ id: "late", kind: "income", date: "2026-12-03", amount: 5_000, status: "planned" }),
    );
    expect(data.months[0]).toMatchObject({ opening: 300_000, outflows: 310_000, inflows: 50_000, closing: 40_000, lowest: -10_000 });
  });

  it("mantém fatura histórica do banco em revisão até confirmar o restante e preserva o vencimento", () => {
    const ledger: Ledger = { ...base, bills: [
      { id: "old", cardId: "card", due: "2026-10-10", total: 245_771 },
      { id: "current", cardId: "card", due: "2026-12-10", total: 42_503 },
    ] };
    const data = calculateLedger(ledger, today);
    expect(data.billsAwaitingReview.map(({ id, due }) => ({ id, due }))).toEqual([{ id: "old", due: "2026-10-10" }]);
    expect(data.months[0]).toMatchObject({ outflows: 42_503, closing: null });
    ledger.bills[0].remainingReview = { amount: 0, on: today, reportedTotal: 245_771 };
    expect(calculateLedger(ledger, today).months[0].closing).toBe(257_497);
    ledger.bills[0].remainingReview.amount = 12_345;
    expect(calculateLedger(ledger, today).months[0]).toMatchObject({
      closing: 245_152, items: expect.arrayContaining([expect.objectContaining({ id: "old", date: today, due: "2026-10-10", amount: -12_345 })]),
    });
  });

  it("mantém recebíveis de parcelas existentes e exclui ocorrências futuras de uma recorrência legada", () => {
    const state = createEmptyState("2026-11");
    state.entries = [
      { id: "recurring", description: "Assinatura", amount: 5_000, date: "2026-12-20", kind: "expense",
        method: "card", owner: "mother", category: "Assinatura", repeat: "monthly" },
      { id: "already-bought", description: "Compra parcelada", amount: 20_000, date: "2027-01-10", kind: "expense",
        method: "card", owner: "mother", category: "Compras", repeat: "none", installment: { index: 2, total: 2, group: "p" } },
    ];
    const data = calculateLedger(legacyLedger(state, today), today);
    expect(data.receivable).toBe(20_000);
    expect(data.months[1].outflows).toBe(25_000);
  });

  it("expande recorrências e inclui repasse futuro somente no cenário opcional", () => {
    const ledger = { ...base, movements: [
      purchase({ id: "salary", kind: "income", status: "planned", date: "2026-12-05", amount: 100_000,
        repeat: { every: 1, until: "2027-01-31" } }),
      purchase({ id: "internet", kind: "expense", status: "planned", date: "2026-12-07", amount: 10_000,
        repeat: { every: 1 } }),
      purchase({ id: "pix", kind: "reimbursement", status: "planned", date: "2026-12-08", amount: 5_000, owner: "mother" }),
    ] };
    expect(calculateLedger(ledger, today, 3).months.map((month) => month.closing)).toEqual([390_000, 480_000, 470_000]);
    expect(calculateLedger(ledger, today, 3, true).months.map((month) => month.closing)).toEqual([395_000, 485_000, 475_000]);
  });

  it("inclui o valor integral da compra recorrente uma vez em cada fatura", () => {
    const subscription = purchase({ id: "subscription", instrumentId: card.id, owner: "mother", amount: 4_299,
      date: "2026-12-05", due: "2026-12-31", billId: "first-statement", repeat: { every: 1, until: "2027-02-05" } });
    const ledger = { ...base, pendingCardPurchases: [], movements: [subscription] };
    const data = calculateLedger(ledger, today, 6);
    expect(data.bills.map(({ due, total, rows }) => ({ due, total, count: rows.length }))).toEqual([
      { due: "2026-12-31", total: 4_299, count: 1 },
      { due: "2027-01-31", total: 4_299, count: 1 },
      { due: "2027-02-28", total: 4_299, count: 1 },
    ]);
    expect(data.months.map((month) => month.outflows)).toEqual([4_299, 4_299, 4_299, 0, 0, 0]);
  });

  it("mantém pendência bancária com data futura na previsão e evita repetir bloqueio no saldo de referência", () => {
    const ledger: Ledger = { ...base,
      instruments: [{ ...cash, institution: "nubank", balance: 240_000, balanceOn: today, sync: "ready" }],
      movements: [purchase({ origin: "bank", status: "pending" }),
        purchase({ id: "scheduled", origin: "bank", status: "pending", date: "2026-12-07", amount: 20_000 })],
    };
    expect(calculateLedger(ledger, today, 3)).toMatchObject({ available: 240_000, months: [
      { closing: 220_000 }, { closing: 220_000 }, { closing: 220_000 },
    ] });
  });

  it("exige decidir a inclusão da conta legada quando há saldo conectado e pode representar a mesma conta", () => {
    const ledger: Ledger = { ...base, instruments: [{ ...cash, legacy: true }, { ...cash, id: "second", institution: "bb" }] };
    expect(calculateLedger(ledger, today).available).toBeNull();
    ledger.instruments[0].included = false;
    expect(calculateLedger(ledger, today).available).toBe(300_000);
  });

  it("mantém transferência própria fora dos gastos e marca saldo desconhecido ou antigo", () => {
    const second = { ...cash, id: "second", balance: 0 };
    const tx = purchase({ kind: "transfer", toInstrumentId: "second" });
    const data = calculateLedger({ ...base, instruments: [cash, second, card], movements: [tx] }, today, 3);
    expect(data.available).toBe(300_000);
    expect(data.spent).toBe(0);
    expect(data.accounts.map((a) => a.amount)).toEqual([240_000, 60_000]);
    expect(balanceFor({ ...cash, balance: null }, [], today).amount).toBeNull();
    expect(balanceFor({ ...cash, institution: "nubank", balanceOn: "2026-12-01" }, [], today).stale).toBe(true);
  });
});
