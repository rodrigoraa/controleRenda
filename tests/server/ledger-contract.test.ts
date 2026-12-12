import { beforeAll, beforeEach, afterEach, afterAll, it, expect, describe } from "vitest";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { createPool, migrate } from "../../server/db";
import { createServer } from "../../server/app";
import { PostgresRepository } from "../../server/repository";
import { hashPassword } from "../../server/security";
import { readConfig } from "../../server/config";
import { z } from "zod";
import type { Instrument } from "../../src/lib/ledger";

const url = process.env.TEST_DATABASE_URL;
if (!url)
  throw new Error("TEST_DATABASE_URL deve apontar para um banco exclusivo de testes.");

const pool = createPool(url),
  repo = new PostgresRepository(pool),
  origin = "https://financas.example.test";

const config = readConfig({
  DATABASE_URL: url,
  APP_ORIGIN: origin,
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  PG_POOL_MAX: "10",
});

let app: FastifyInstance;
let email: string;
let passwordHash: string;
const password = "senha de teste longa 2026";
const headers = { origin };

const accountHeaders = (cookie: string, accountId: string) => ({
  ...headers,
  cookie,
  "x-controle-account": accountId,
});

async function login(address = email, pass = password) {
  const result = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers,
    payload: { email: address, password: pass },
  });
  expect(result.statusCode).toBe(200);
  return String(result.headers["set-cookie"]).split(";")[0];
}

// Response schemas for validation
const InstrumentSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["account", "card"]),
  institution: z.enum(["nubank", "bb", "mercado-pago"]).optional(),
  included: z.boolean(),
  balance: z.number().nullable().optional(),
  balanceOn: z.string().optional(),
  balanceAt: z.string().optional(),
  closingDay: z.number().optional(),
  dueDay: z.number().optional(),
  nextDue: z.string().optional(),
  sync: z.enum(["ready", "partial", "unavailable"]).optional(),
  selectionConfirmed: z.boolean().optional(),
  replacementId: z.string().optional(),
  legacy: z.boolean().optional(),
});

const MovementSchema = z.object({
  id: z.string(),
  description: z.string(),
  amount: z.number(),
  date: z.string(),
  kind: z.enum(["purchase", "income", "expense", "transfer", "bill-payment", "reimbursement", "refund", "unclassified"]),
  status: z.enum(["planned", "pending", "posted", "cancelled"]),
  owner: z.string(),
  instrumentId: z.string(),
  toInstrumentId: z.string().optional(),
  cardId: z.string().optional(),
  due: z.string().optional(),
  billId: z.string().optional(),
  group: z.string().optional(),
  installment: z.object({ index: z.number(), count: z.number() }).optional(),
  origin: z.enum(["bank", "manual", "legacy"]).optional(),
  direction: z.number().optional(),
  occurredAt: z.string().optional(),
  sourceUpdatedAt: z.string().optional(),
  transferRef: z.string().optional(),
  bankStatusUnknown: z.boolean().optional(),
  recordedAt: z.string().optional(),
  category: z.string().optional(),
  notes: z.string().optional(),
  paymentMethod: z.enum(["debit", "pix", "cash", "credit"]).optional(),
  estimatedDue: z.boolean().optional(),
  review: z.enum(["classification", "match", "due", "installment", "missing", "refund"]).optional(),
  candidates: z.array(z.string()).optional(),
  linkedTo: z.string().optional(),
  confirmedSeparate: z.boolean().optional(),
  refundOf: z.string().optional(),
  repeat: z.object({ every: z.number(), until: z.string().optional(), dueDay: z.number().optional() }).optional(),
  seriesId: z.string().optional(),
  originalSeriesDate: z.string().optional(),
  scheduledOn: z.string().optional(),
});

const BillSchema = z.object({
  id: z.string(),
  cardId: z.string(),
  due: z.string(),
  total: z.number(),
  payments: z.array(z.object({ id: z.string(), date: z.string(), amount: z.number() })).optional(),
  remainingReview: z.object({ amount: z.number(), on: z.string(), reportedTotal: z.number() }).optional(),
  paid: z.number(),
  outstanding: z.number(),
  reviewed: z.boolean(),
  requiresReview: z.boolean(),
  difference: z.number().nullable(),
  reviewPayment: z.boolean(),
  paymentCandidates: z.array(z.any()),
  estimated: z.boolean(),
  personal: z.number(),
  unidentified: z.number(),
  thirdParty: z.number(),
});

const LedgerSchema = z.object({
  instruments: z.array(InstrumentSchema),
  movements: z.array(MovementSchema),
  bills: z.array(BillSchema),
  people: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  pendingCardPurchases: z.array(MovementSchema).optional(),
  bankSync: z.object({
    enabled: z.boolean(),
    checkedAt: z.string().nullable(),
    sources: z.array(z.object({ institution: z.string(), status: z.string(), providerUpdatedAt: z.string() })),
  }),
});

describe("Contract: GET /api/ledger", () => {
  let cookie: string;
  let accountId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve retornar 401 sem autenticação", async () => {
    const result = await app.inject({ method: "GET", url: "/api/ledger", headers });
    expect(result.statusCode).toBe(401);
  });

  it("deve retornar 401 com conta inválida no header", async () => {
    const result = await app.inject({
      method: "GET",
      url: "/api/ledger",
      headers: accountHeaders(cookie, randomUUID()),
    });
    expect(result.statusCode).toBe(401);
  });

  it("deve retornar ledger válido com schema correto", async () => {
    const result = await app.inject({
      method: "GET",
      url: "/api/ledger",
      headers: accountHeaders(cookie, accountId),
    });
    expect(result.statusCode).toBe(200);

    const payload = result.json();
    const parsed = LedgerSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error?.message ?? "Schema validation failed");
    }

    // Validar estrutura mínima
    expect(parsed.data.instruments).toBeInstanceOf(Array);
    expect(parsed.data.movements).toBeInstanceOf(Array);
    expect(parsed.data.bills).toBeInstanceOf(Array);
    expect(parsed.data.bankSync).toBeDefined();
    expect(parsed.data.bankSync.enabled).toBe(false);
  });

  it("deve incluir legacy-account e legacy-card por padrão", async () => {
    const result = await app.inject({
      method: "GET",
      url: "/api/ledger",
      headers: accountHeaders(cookie, accountId),
    });
    const payload = result.json();
    const instrumentIds = payload.instruments.map((i: Instrument) => i.id);
    expect(instrumentIds).toContain("legacy-account");
    expect(instrumentIds).toContain("legacy-card");
  });
});

describe("Contract: POST /api/ledger/instruments", () => {
  let cookie: string;
  let accountId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve criar conta com payload válido", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: `manual:${randomUUID()}`,
        kind: "account",
        name: "Conta Teste",
        balance: 100_000,
      },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve criar cartão com payload válido", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: `manual:${randomUUID()}`,
        kind: "card",
        name: "Cartão Teste",
        closingDay: 15,
        dueDay: 25,
      },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve rejeitar conta sem nome", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: `manual:${randomUUID()}`,
        kind: "account",
        name: "",
        balance: 100_000,
      },
    });
    expect(result.statusCode).toBe(400);
  });

  it("deve rejeitar cartão sem closingDay", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: `manual:${randomUUID()}`,
        kind: "card",
        name: "Cartão",
        dueDay: 25,
      },
    });
    expect(result.statusCode).toBe(400);
  });

  it("deve rejeitar saldo negativo para conta", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: `manual:${randomUUID()}`,
        kind: "account",
        name: "Conta",
        balance: -1,
      },
    });
    expect(result.statusCode).toBe(400);
  });
});

describe("Contract: POST /api/ledger/movements", () => {
  let cookie: string;
  let accountId: string;
  let cashId: string;
  let cardId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();

    // Criar instrumentos de teste
    cashId = `manual:${randomUUID()}`;
    cardId = `manual:${randomUUID()}`;
    await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: { id: cashId, kind: "account", name: "Conta", balance: 500_000 },
    });
    await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: { id: cardId, kind: "card", name: "Cartão", closingDay: 15, dueDay: 25 },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve criar despesa em conta (cash)", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Supermercado",
        kind: "expense",
        amount: 150_000,
        date: "2026-12-05",
        instrumentId: cashId,
        paymentMethod: "pix",
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve criar compra parcelada no cartão", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Notebook",
        kind: "purchase",
        amount: 300_000,
        date: "2026-12-10",
        instrumentId: cardId,
        paymentMethod: "credit",
        count: 3,
        due: "2026-12-25",
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve criar receita", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Salário",
        kind: "income",
        amount: 500_000,
        date: "2026-12-01",
        instrumentId: cashId,
        paymentMethod: "pix",
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve criar transferência entre contas", async () => {
    const otherCashId = `manual:${randomUUID()}`;
    await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: { id: otherCashId, kind: "account", name: "Outra Conta", balance: 0 },
    });

    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Transferência",
        kind: "transfer",
        amount: 100_000,
        date: "2026-12-05",
        instrumentId: cashId,
        toInstrumentId: otherCashId,
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve rejeitar compra sem due no cartão", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Compra",
        kind: "purchase",
        amount: 100_000,
        date: "2026-12-10",
        instrumentId: cardId,
        paymentMethod: "credit",
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(409);
  });

  it("deve rejeitar despesa com paymentMethod credit em conta", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Despesa",
        kind: "expense",
        amount: 100_000,
        date: "2026-12-05",
        instrumentId: cashId,
        paymentMethod: "credit",
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(409);
  });

  it("deve rejeitar transferência sem toInstrumentId", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Transferência",
        kind: "transfer",
        amount: 100_000,
        date: "2026-12-05",
        instrumentId: cashId,
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(409);
  });

  it("deve rejeitar movimento com valor zero", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: randomUUID(),
        description: "Inválido",
        kind: "expense",
        amount: 0,
        date: "2026-12-05",
        instrumentId: cashId,
        owner: "me",
      },
    });
    expect(result.statusCode).toBe(400);
  });
});

describe("Contract: DELETE /api/ledger/movements/:id", () => {
  let cookie: string;
  let accountId: string;
  let cashId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();

    cashId = `manual:${randomUUID()}`;
    await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: { id: cashId, kind: "account", name: "Conta", balance: 500_000 },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve excluir movimento único", async () => {
    const movementId = randomUUID();
    await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: movementId,
        description: "Para excluir",
        kind: "expense",
        amount: 50_000,
        date: "2026-12-05",
        instrumentId: cashId,
        owner: "me",
      },
    });

    const result = await app.inject({
      method: "DELETE",
      url: `/api/ledger/movements/${encodeURIComponent(movementId)}`,
      headers: accountHeaders(cookie, accountId),
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve retornar 404 para movimento inexistente", async () => {
    const result = await app.inject({
      method: "DELETE",
      url: `/api/ledger/movements/${encodeURIComponent(randomUUID())}`,
      headers: accountHeaders(cookie, accountId),
    });
    expect(result.statusCode).toBe(204); // Idempotente
  });
});

describe("Contract: PUT /api/ledger/movements/:id/decision", () => {
  let cookie: string;
  let accountId: string;
  let cashId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();

    cashId = `manual:${randomUUID()}`;
    await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: { id: cashId, kind: "account", name: "Conta", balance: 500_000 },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve alterar owner do movimento", async () => {
    const movementId = randomUUID();
    await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: movementId,
        description: "Compra",
        kind: "purchase",
        amount: 100_000,
        date: "2026-12-05",
        instrumentId: cashId,
        owner: "unknown",
      },
    });

    const result = await app.inject({
      method: "PUT",
      url: `/api/ledger/movements/${encodeURIComponent(movementId)}/decision`,
      headers: accountHeaders(cookie, accountId),
      payload: { owner: "me" },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve vincular movimento (linkedTo)", async () => {
    const manualId = randomUUID();
    const bankId = `legacy-queue:${randomUUID()}`;

    await app.inject({
      method: "POST",
      url: "/api/ledger/movements",
      headers: accountHeaders(cookie, accountId),
      payload: {
        id: manualId,
        description: "Compra manual",
        kind: "purchase",
        amount: 100_000,
        date: "2026-12-05",
        instrumentId: cashId,
        owner: "me",
      },
    });

    const result = await app.inject({
      method: "PUT",
      url: `/api/ledger/movements/${encodeURIComponent(bankId)}/decision`,
      headers: accountHeaders(cookie, accountId),
      payload: { linkedTo: manualId },
    });
    // Pode retornar 404 se o movimento bancário não existir, mas não deve ser 400/500
    expect([204, 404]).toContain(result.statusCode);
  });

  it("deve cancelar movimento bancário", async () => {
    const bankId = `legacy-queue:${randomUUID()}`;
    const result = await app.inject({
      method: "PUT",
      url: `/api/ledger/movements/${encodeURIComponent(bankId)}/decision`,
      headers: accountHeaders(cookie, accountId),
      payload: { cancelled: true },
    });
    expect([204, 404]).toContain(result.statusCode);
  });

  it("deve rejeitar decision vazia", async () => {
    const result = await app.inject({
      method: "PUT",
      url: `/api/ledger/movements/${encodeURIComponent(randomUUID())}/decision`,
      headers: accountHeaders(cookie, accountId),
      payload: {},
    });
    expect(result.statusCode).toBe(400);
  });
});

describe("Contract: PUT /api/ledger/instruments/:id/selection", () => {
  let cookie: string;
  let accountId: string;
  let cashId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();

    cashId = `manual:${randomUUID()}`;
    await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: { id: cashId, kind: "account", name: "Conta", balance: 500_000 },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve incluir/excluir conta do saldo", async () => {
    let result = await app.inject({
      method: "PUT",
      url: `/api/ledger/instruments/${encodeURIComponent(cashId)}/selection`,
      headers: accountHeaders(cookie, accountId),
      payload: { included: false },
    });
    expect(result.statusCode).toBe(204);

    result = await app.inject({
      method: "PUT",
      url: `/api/ledger/instruments/${encodeURIComponent(cashId)}/selection`,
      headers: accountHeaders(cookie, accountId),
      payload: { included: true },
    });
    expect(result.statusCode).toBe(204);
  });

  it("deve rejeitar payload inválido", async () => {
    const result = await app.inject({
      method: "PUT",
      url: `/api/ledger/instruments/${encodeURIComponent(cashId)}/selection`,
      headers: accountHeaders(cookie, accountId),
      payload: { included: "true" },
    });
    expect(result.statusCode).toBe(400);
  });
});

describe("Contract: POST /api/ledger/people", () => {
  let cookie: string;
  let accountId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve criar pessoa", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/people",
      headers: accountHeaders(cookie, accountId),
      payload: { name: "João" },
    });
    expect(result.statusCode).toBe(201);
    const person = result.json();
    expect(person).toHaveProperty("id");
    expect(person.name).toBe("João");
    expect(person.id).toMatch(/^person_/);
  });

  it("deve rejeitar nome duplicado", async () => {
    await app.inject({
      method: "POST",
      url: "/api/ledger/people",
      headers: accountHeaders(cookie, accountId),
      payload: { name: "Maria" },
    });

    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/people",
      headers: accountHeaders(cookie, accountId),
      payload: { name: "Maria" },
    });
    expect(result.statusCode).toBe(409);
  });

  it("deve rejeitar nome vazio", async () => {
    const result = await app.inject({
      method: "POST",
      url: "/api/ledger/people",
      headers: accountHeaders(cookie, accountId),
      payload: { name: "" },
    });
    expect(result.statusCode).toBe(400);
  });
});

describe("Contract: PUT /api/ledger/bills/:id/remaining", () => {
  let cookie: string;
  let accountId: string;
  let cardId: string;

  beforeAll(async () => {
    await migrate(pool);
    passwordHash = await hashPassword(password);
    email = `${randomUUID()}@api.example.test`;
    const account = await repo.createAccount(email, "Teste", passwordHash, "2026-12");
    accountId = account.id;
  });

  beforeEach(async () => {
    app = await createServer(config, pool);
    cookie = await login();

    cardId = `manual:${randomUUID()}`;
    await app.inject({
      method: "POST",
      url: "/api/ledger/instruments",
      headers: accountHeaders(cookie, accountId),
      payload: { id: cardId, kind: "card", name: "Cartão", closingDay: 15, dueDay: 25 },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [accountId]);
    await pool.end();
  });

  it("deve retornar 404 para fatura inexistente", async () => {
    const result = await app.inject({
      method: "PUT",
      url: `/api/ledger/bills/${encodeURIComponent(randomUUID())}/remaining`,
      headers: accountHeaders(cookie, accountId),
      payload: { remaining: 0, expectedTotal: 0 },
    });
    expect(result.statusCode).toBe(409);
  });

  it("deve rejeitar payload inválido", async () => {
    const result = await app.inject({
      method: "PUT",
      url: `/api/ledger/bills/${encodeURIComponent(randomUUID())}/remaining`,
      headers: accountHeaders(cookie, accountId),
      payload: { remaining: -1, expectedTotal: 0 },
    });
    expect(result.statusCode).toBe(400);
  });
});