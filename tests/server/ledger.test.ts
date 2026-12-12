import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPool, migrate } from "../../server/db";
import { createServer } from "../../server/app";
import { tokenHash } from "../../server/security";
import { LedgerRepository } from "../../server/ledger-repository";
import { PostgresRepository } from "../../server/repository";
import { createEmptyState } from "../../src/lib/validation";
import { splitPurchase } from "../../src/lib/finance";
import { calculateLedger, type Instrument, type Movement } from "../../src/lib/ledger";

const pool = createPool(process.env.TEST_DATABASE_URL!);
const repo = new LedgerRepository(pool);
const date = "2026-12-04";
const bank: Instrument = { id: "bank-account", kind: "account", name: "Nubank", institution: "nubank",
  included: true, balance: 240_000, balanceOn: date, balanceAt: "2026-12-04T16:00:00.000Z", sync: "ready" };
const pending: Movement = { id: "bank-purchase", instrumentId: bank.id, description: "Mercado",
  amount: 60_000, status: "pending", date, kind: "purchase", owner: "unknown", origin: "bank" };
const users: string[] = [];
async function user() {
  const id = randomUUID(), email = `${id}@ledger.test`;
  await pool.query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Teste','unused')", [id, email]);
  await pool.query("INSERT INTO budgets(user_id,initial_month) VALUES($1,'2026-12')", [id]);
  users.push(id);
  return { id, email };
}
beforeAll(() => migrate(pool));
afterAll(async () => {
  await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [users]);
  await pool.end();
});

it("sincroniza por chave estável, atualiza pendência e preserva a decisão e o último saldo", async () => {
  const { id, email } = await user();
  const other = await user();
  await repo.import(email, { instruments: [bank], movements: [pending], bills: [] });
  await repo.decide(id, date, pending.id, { owner: "mother" });
  const posted: Movement = { ...pending, status: "posted", occurredAt: "2026-12-04T12:00:00.000Z" };
  await repo.import(email, { instruments: [bank], movements: [posted], bills: [] });
  await repo.import(email, { instruments: [{ ...bank, balance: null, sync: "unavailable" }], movements: [posted], bills: [] });
  const state = await repo.read(id, date);
  expect(state.movements).toHaveLength(1);
  expect(state.movements[0]).toMatchObject({ status: "posted", owner: "mother" });
  expect(state.instruments.find((row) => row.id === bank.id)).toMatchObject({ balance: 240_000, sync: "unavailable" });
  expect(calculateLedger(state, date).available).toBe(240_000);
  expect((await repo.read(other.id, date)).movements).toEqual([]);
});

it("permite vincular ocorrência prevista ao débito efetivado sem repetir a saída", async () => {
  const { id, email } = await user();
  const cardless = { ...pending, id: "manual", origin: "manual", status: "planned" } as const;
  await repo.import(email, { instruments: [bank], movements: [], bills: [] });
  await repo.add(id, [cardless]);
  await repo.import(email, { instruments: [bank], movements: [{ ...pending, status: "posted" }], bills: [] });
  const unlinked = await repo.read(id, date);
  expect(unlinked.movements.find((row) => row.id === pending.id)?.candidates).toContain("manual");
  await repo.decide(id, date, pending.id, { linkedTo: "manual" });
  const data = calculateLedger(await repo.read(id, date), date);
  expect(data.spent).toBe(60_000);
  expect(data.months[0].closing).toBe(240_000);
});

it("corrige toda a recorrência e mantém a identidade e a confirmação das ocorrências", async () => {
  const { id } = await user();
  const today = "2027-02-10";
  const root: Movement = { id: "rent", instrumentId: "cash", kind: "expense", description: "Aluguel",
    origin: "manual", owner: "me", status: "posted", amount: 50_000, date: "2026-12-05",
    repeat: { every: 1, until: "2027-02-05" } };
  await repo.addInstrument(id, { id: "cash", kind: "account", name: "Conta", included: true, balance: 200_000 });
  await repo.add(id, [root]);
  await repo.decide(id, today, "rent:2027-01-05", { settledOn: "2027-01-07" });
  await repo.reschedule(id, today, "rent:2027-02-05", "2027-01-31", root.date);
  const ledger = await repo.read(id, today);
  expect(ledger.movements).toMatchObject([
    { id: root.id, date: "2027-01-31" },
    { id: "rent:2027-01-05", date: "2027-01-07", scheduledOn: "2027-02-28", status: "posted", seriesId: root.id },
    { id: "rent:2027-02-05", date: "2027-03-31", status: "planned", seriesId: root.id },
  ]);
  expect(ledger.movements).toHaveLength(3);
  const march = calculateLedger(ledger, today).months.find((month) => month.month === "2027-03");
  expect(march?.outflows).toBe(root.amount);
  await expect(repo.reschedule(id, today, root.id, "2027-01-13", root.date)).rejects.toThrow("mudou");
});

it("exige confirmação explícita antes de somar a conta legada ao saldo conectado", async () => {
  const { id, email } = await user();
  await repo.setManualBalance(id, "legacy-account", 255_079, date);
  await repo.import(email, { instruments: [{ ...bank, institution: "bb", balance: 214_547 }], movements: [], bills: [] });
  await repo.selectAccount(id, "legacy-account", true);
  expect(calculateLedger(await repo.read(id, date), date)).toMatchObject({ available: null, selectionRequired: true });
  await repo.selectAccount(id, "legacy-account", true, true);
  expect(calculateLedger(await repo.read(id, date), date).available).toBe(469_626);
  await repo.mergeLegacyInstrument(id, "legacy-account", bank.id);
  const linked = await repo.read(id, date);
  expect(calculateLedger(linked, date).available).toBe(214_547);
  expect(linked.instruments.find((item) => item.id === "legacy-account")).toMatchObject({ balance: 255_079, included: false });
});

it("sinaliza desaparecimento de pendência apenas numa janela completa e restaura a linha se reaparecer", async () => {
  const { id, email } = await user();
  await repo.import(email, { instruments: [bank], movements: [pending], bills: [] });
  await repo.import(email, { instruments: [{ ...bank, sync: "partial" }], movements: [], bills: [] });
  expect((await repo.read(id, date)).movements[0].review).toBeUndefined();
  await repo.import(email, { instruments: [{ ...bank, completeFrom: date }], movements: [], bills: [] });
  expect((await repo.read(id, date)).movements[0].review).toBe("missing");
  await repo.decide(id, date, pending.id, { cancelled: true });
  expect((await repo.read(id, date)).movements[0].status).toBe("cancelled");
  await repo.import(email, { instruments: [bank], movements: [{ ...pending, status: "posted" }], bills: [] });
  await repo.decide(id, date, pending.id, { cancelled: false });
  expect((await repo.read(id, date)).movements[0]).toMatchObject({ status: "posted" });
  expect((await repo.read(id, date)).movements[0].review).toBeUndefined();
});

it("classifica transferências próprias com referência Pix compartilhada, preservando os dois saldos", async () => {
  const { id, email } = await user();
  const second = { ...bank, id: "bank-account-2", institution: "bb" as const, balance: 110_000 };
  const debit = { ...pending, date, status: "posted", kind: "unclassified",
    direction: -1, transferRef: "authenticated-shared-reference" } as const;
  const credit = { ...debit, id: "transfer-credit", instrumentId: second.id, direction: 1 } as const;
  await repo.import(email, { instruments: [bank, second], movements: [debit, credit], bills: [] });
  const read = await repo.read(id, date);
  expect(read.movements.map((row) => row.kind)).toEqual(["transfer", "transfer"]);
  expect(read.movements[0]).not.toHaveProperty("transferRef");
  expect(calculateLedger(read, date)).toMatchObject({ available: 350_000, spent: 0 });
});

it("preserva a revisão do valor em aberto ao sincronizar e pede nova revisão se o total mudar", async () => {
  const { id, email } = await user();
  const other = await user();
  const card: Instrument = { id: "gold", kind: "card", name: "Gold", included: true, institution: "nubank" };
  const invoice = { id: "invoice", cardId: card.id, due: "2026-11-10", total: 245_771 };
  const batch = { instruments: [card], movements: [], bills: [invoice] };
  await repo.import(email, batch);
  expect(calculateLedger(await repo.read(id, date), date).billsAwaitingReview).toHaveLength(1);
  await expect(repo.reviewBillRemaining(other.id, invoice.id, 0, invoice.total, date)).rejects.toThrow("indisponível");
  await repo.reviewBillRemaining(id, invoice.id, 0, invoice.total, date);
  await repo.import(email, batch);
  expect(calculateLedger(await repo.read(id, date), date).bills[0]).toMatchObject({ outstanding: 0, reviewed: true });
  await repo.import(email, { ...batch, bills: [{ ...invoice, total: invoice.total + 100 }] });
  expect(calculateLedger(await repo.read(id, date), date).billsAwaitingReview).toHaveLength(1);
  await expect(repo.reviewBillRemaining(id, invoice.id, 0, invoice.total, date)).rejects.toThrow("mudou");
});

it("acompanha cartões e só inclui no orçamento compras aprovadas após o corte", async () => {
  const { id, email } = await user();
  const other = await user();
  const card: Instrument = { id: "gold", kind: "card", name: "Gold", included: true, institution: "nubank" };
  await pool.query("UPDATE budgets SET card_review_from='2026-12-02T15:00:00Z' WHERE user_id=$1", [id]);
  const fresh: Movement = { ...pending, id: "new-card-purchase", instrumentId: card.id, due: "2027-01-10" };
  const old = { ...fresh, id: "old-card-purchase", date: "2026-12-01" };
  const ignored = { ...fresh, id: "ignored-card-purchase" };
  const batch = { instruments: [bank, card], movements: [old, fresh, ignored, pending],
    bills: [{ id: "bill", cardId: card.id, due: "2026-12-10", total: 125_000 }] };
  await repo.import(email, batch);
  const before = await repo.read(id, date);
  expect(before.instruments.map((item) => item.id)).toEqual([card.id]);
  expect(before.bills[0].total).toBe(125_000);
  expect(before.movements).toEqual([]);
  expect(before.pendingCardPurchases?.map((row) => row.id).sort()).toEqual([ignored.id, fresh.id].sort());
  expect(calculateLedger(before, date).months[0].outflows).toBe(0);
  await expect(repo.reviewCardPurchase(other.id, fresh.id, "register", date, fresh.amount)).rejects.toThrow();
  await repo.reviewCardPurchase(id, ignored.id, "ignore", date);
  await Promise.all([repo.reviewCardPurchase(id, fresh.id, "register", date, fresh.amount),
    repo.reviewCardPurchase(id, fresh.id, "register", date, fresh.amount)]);
  await repo.import(email, batch);
  const after = await repo.read(id, date);
  expect(after.pendingCardPurchases).toEqual([]);
  expect(after.movements).toMatchObject([{ origin: "manual", amount: fresh.amount, instrumentId: card.id }]);
  expect(calculateLedger(after, date).months[1].outflows).toBe(fresh.amount);
  await repo.remove(id, date, after.movements[0].id, "single");
  await repo.import(email, batch);
  const resynced = await repo.read(id, date);
  expect(resynced.pendingCardPurchases).toEqual([]);
  expect(resynced.movements).toEqual([]);
});

it("isola a API v2 por conta autenticada e registra compra parcelada sem integração", async () => {
  const { id } = await user();
  const other = await user();
  const token = "c".repeat(43);
  const origin = "https://controle.example.test";
  await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(token), id]);
  const app = await createServer({
    NODE_ENV: "test", LOG_LEVEL: "silent", APP_ORIGIN: origin, DATABASE_URL: process.env.TEST_DATABASE_URL!,
    PORT: 3000, HOST: "127.0.0.1", TRUST_PROXY: "false", PG_POOL_MAX: 10,
  }, pool, undefined, repo);
  const headers = { cookie: `cr_session=${token}`, "x-controle-account": id, origin };
  try {
    expect((await app.inject({ url: "/api/ledger" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/ledger", headers: { ...headers, "x-controle-account": other.id } })).statusCode).toBe(401);
    const cardId = randomUUID();
    expect((await app.inject({ method: "POST", url: "/api/ledger/instruments", headers,
      payload: { id: cardId, kind: "card", name: "Meu cartão de teste", closingDay: 4, dueDay: 10 } })).statusCode).toBe(204);
    const payload = { id: randomUUID(), description: "Compra parcelada", kind: "purchase", paymentMethod: "credit",
      instrumentId: `manual:${cardId}`, amount: 90_001, date, due: "2026-12-10", owner: "mother", count: 3 };
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await app.inject({ method: "POST", url: "/api/ledger/movements", headers, payload });
      expect(response.statusCode, response.body).toBe(204);
    }
    const response = await app.inject({ url: "/api/ledger", headers });
    const first = response.json().movements.find((row: Movement) => row.installment?.index === 1);
    expect(response.json().movements).toHaveLength(3);
    const dateUrl = `/api/ledger/movements/${encodeURIComponent(first.id)}/date`;
    const changed = await app.inject({ method: "PUT", url: dateUrl, headers,
      payload: { date: "2026-12-03", expectedDate: date } });
    expect(changed.statusCode, changed.body).toBe(204);
    expect((await repo.read(id, date)).movements.map((row) => row.date)).toEqual(Array(3).fill("2026-12-03"));
    expect((await app.inject({ method: "PUT", url: `/api/ledger/movements/${encodeURIComponent(first.id)}/decision`, headers,
      payload: { owner: "me" } })).statusCode).toBe(204);
    expect((await repo.read(id, date)).movements.map((row) => row.owner)).toEqual(["me", "me", "me"]);
    expect((await app.inject({ method: "POST", url: "/api/ledger/people", headers,
      payload: { name: "Pessoa nova", movementId: first.id } })).statusCode).toBe(201);
    const updated = await repo.read(id, date);
    expect(updated.movements.map((row) => row.owner)).toEqual(Array(3).fill(updated.people![0].id));
    expect((await repo.read(other.id, date)).movements).toEqual([]);
    const remove = (movementId: string, scope: "single" | "purchase") => app.inject({
      method: "DELETE", url: `/api/ledger/movements/${encodeURIComponent(movementId)}?scope=${scope}`, headers,
    });
    expect((await remove(first.id, "single")).statusCode).toBe(204);
    expect((await repo.read(id, date)).movements).toHaveLength(2);
    expect((await remove(updated.movements[1].id, "purchase")).statusCode).toBe(204);
    expect((await remove(updated.movements[1].id, "purchase")).statusCode).toBe(204);
    expect((await repo.read(id, date)).movements).toEqual([]);
    expect((await app.inject({ method: "POST", url: "/api/ledger/movements", headers, payload })).statusCode).toBe(204);
    expect((await repo.read(id, date)).movements).toEqual([]);
  } finally {
    await app.close();
  }
});

it("registra uma compra recorrente em faturas mensais e rejeita recorrência com parcelas", async () => {
  const { id } = await user();
  const token = "r".repeat(43);
  const origin = "https://controle.example.test";
  await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(token), id]);
  const app = await createServer({
    NODE_ENV: "test", LOG_LEVEL: "silent", APP_ORIGIN: origin, DATABASE_URL: process.env.TEST_DATABASE_URL!,
    PORT: 3000, HOST: "127.0.0.1", TRUST_PROXY: "false", PG_POOL_MAX: 10,
  }, pool, undefined, repo);
  const headers = { cookie: `cr_session=${token}`, "x-controle-account": id, origin };
  try {
    const cardId = "recurring-card";
    await repo.addInstrument(id, { id: cardId, kind: "card", name: "Cartão", included: true, closingDay: 25, dueDay: 31 });
    const payload = { id: randomUUID(), description: "Assinatura", kind: "purchase", paymentMethod: "credit",
      instrumentId: cardId, amount: 5_299, date: "2027-01-28", owner: "mother", repeat: { every: 1, until: "2027-03-28" } };
    const register = (count: number) => app.inject({ method: "POST", url: "/api/ledger/movements", headers,
      payload: { ...payload, count } });
    expect((await register(2)).statusCode).toBe(409);
    expect((await register(1)).statusCode).toBe(204);
    expect((await register(1)).statusCode).toBe(204);
    const ledger = await repo.read(id, date);
    expect(ledger.movements.map(({ date, due, amount, owner, installment }) => ({ date, due, amount, owner, installment }))).toEqual([
      { date: "2027-01-28", due: "2027-02-28", amount: 5_299, owner: "mother", installment: undefined },
      { date: "2027-02-28", due: "2027-03-31", amount: 5_299, owner: "mother", installment: undefined },
      { date: "2027-03-28", due: "2027-04-30", amount: 5_299, owner: "mother", installment: undefined },
    ]);
    expect(calculateLedger(ledger, date).bills.map((bill) => bill.total)).toEqual([5_299, 5_299, 5_299]);
    await repo.remove(id, date, ledger.movements[1].id, "single");
    expect((await repo.read(id, date)).movements).toEqual([]);
  } finally {
    await app.close();
  }
});

it("exclui uma recorrência manual e protege a recorrência conciliada com o banco", async () => {
  const { id, email } = await user();
  const today = "2027-02-10";
  const rent: Movement = { id: "rent", instrumentId: bank.id, kind: "expense", description: "Aluguel",
    origin: "manual", owner: "me", status: "posted", amount: pending.amount, date,
    repeat: { every: 1 } };
  await repo.import(email, { instruments: [bank], movements: [{ ...pending, status: "posted" }], bills: [] });
  await repo.add(id, [rent, { ...rent, id: "phone", description: "Telefone", amount: 10_000 }]);
  await repo.decide(id, today, pending.id, { linkedTo: rent.id });
  await expect(repo.remove(id, today, pending.id, "single")).rejects.toThrow("indisponível");
  await expect(repo.remove(id, today, "rent:2027-02-04", "single")).rejects.toThrow("conciliados");
  await repo.remove(id, today, "phone:2027-02-04", "single");
  const ledger = await repo.read(id, today);
  expect(ledger.movements.find((row) => row.id === rent.id)?.linkedTo).toBe(pending.id);
  expect(ledger.movements.some((row) => row.id === "phone" || row.seriesId === "phone")).toBe(false);
});

it("exclui todas as parcelas legadas, inclusive fora da projeção atual, e preserva o pagamento", async () => {
  const { id } = await user();
  const budgets = new PostgresRepository(pool);
  const state = createEmptyState("2026-12");
  state.entries = splitPurchase({ id: "old", kind: "expense", method: "card", description: "Compra antiga",
    owner: "me", amount: 120_000, date, repeat: "none", category: "Compras" }, 24);
  state.payments = [{ id: "paid", month: "2026-12", amount: 5_000, date }];
  await budgets.saveBudget(id, state, 0);
  await repo.remove(id, date, "legacy:old-1:2026-12", "purchase");
  const ledger = await repo.read(id, "2028-12-04");
  expect(ledger.movements).toMatchObject([{ id: "legacy-payment:paid", amount: 5_000 }]);
  expect(ledger.movements).toHaveLength(1);
});

it("preserva os dados das migrações 001–006 ao atualizar uma cópia no PostgreSQL", async () => {
  const schema = `ledger_migration_${randomUUID().replaceAll("-", "")}`;
  const files = (await readdir("server/migrations")).filter((file) => /^00[1-6]_/.test(file));
  const migrations = await mkdtemp(join(tmpdir(), "controle-migrations-"));
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.searchParams.set("options", `-csearch_path=${schema}`);
  const stage = createPool(url.href);
  const old = new PostgresRepository(stage);
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);
    await Promise.all(files.map((file) => copyFile(join("server/migrations", file), join(migrations, file))));
    await migrate(stage, migrations);
    const user = await old.createAccount("migration@ledger.test", "Teste", "unused", "2026-12");
    const state = createEmptyState("2026-12");
    state.settings.openingBalance = 100_000;
    state.people = [{ id: "person_a", name: "Pessoa" }];
    state.entries = [
      { id: "salary", kind: "income", method: "account", owner: "me", amount: 50_000, date,
        repeat: "monthly", endMonth: "2027-02", description: "Renda", category: "Renda" },
      { id: "part-one", kind: "expense", method: "card", owner: "person_a", amount: 30_001,
        date: "2026-12-10", repeat: "none", description: "Compra", category: "Compras",
        installment: { index: 1, total: 2, group: "group" } },
      { id: "part-two", kind: "expense", method: "card", owner: "person_a", amount: 30_000,
        date: "2027-01-10", repeat: "none", description: "Compra", category: "Compras",
        installment: { index: 2, total: 2, group: "group" } },
    ];
    state.settled = { "salary:2026-12": { date } };
    state.payments = [{ id: "payment", month: "2026-12", amount: 10_000, date }];
    state.reimbursements = [{ id: "returned", month: "2026-12", amount: 1_500, date, personId: "person_a" }];
    const dismissed = "d".repeat(64);
    state.bankReviewKeys = [dismissed];
    await old.saveBudget(user.id, state, 0);
    await stage.query("INSERT INTO bank_purchase_owners(user_id,purchase_key,owner) VALUES($1,$2,'me')", [user.id, dismissed]);
    await stage.query(
      `INSERT INTO bank_purchase_queue(user_id,purchase_key,institution,method,purchase_date,description,amount)
       VALUES($1,$2,'nubank','account',$3,'Dispensada',1234)`, [user.id, dismissed, date],
    );
    const before = await old.readBudget(user.id);
    const v2Files = (await readdir("server/migrations")).filter((file) => /^00[7-9]_/.test(file));
    await Promise.all(v2Files.map((file) => copyFile(join("server/migrations", file), join(migrations, file))));
    await migrate(stage, migrations);
    await stage.query("UPDATE ledger_instruments SET selection_confirmed=true WHERE id='legacy-account'");
    await migrate(stage);
    const updated = new LedgerRepository(stage);
    expect(await old.readBudget(user.id)).toEqual(before);
    const ledger = await updated.read(user.id, date);
    expect(ledger.instruments.find((item) => item.id === "legacy-account")).toMatchObject({ included: true, selectionConfirmed: false });
    expect(ledger.movements.filter((row) => row.installment).map((row) => row.amount)).toEqual([30_001, 30_000]);
    expect(ledger.movements.filter((row) => row.kind === "income")).toHaveLength(3);
    expect(ledger.movements.some((row) => row.description === "Dispensada")).toBe(false);
    expect(calculateLedger(ledger, date)).toMatchObject({ available: 141_500, receivable: 58_501, bills: [
      { total: 30_001, paid: 10_000, outstanding: 20_001 }, { total: 30_000, paid: 0, outstanding: 30_000 },
    ] });
    expect((await stage.query("SELECT purchase_key FROM bank_purchase_owners")).rows).toEqual([{ purchase_key: dismissed }]);
  } finally {
    await stage.end();
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    for (const file of await readdir(migrations)) await unlink(join(migrations, file));
    await rmdir(migrations);
  }
});
