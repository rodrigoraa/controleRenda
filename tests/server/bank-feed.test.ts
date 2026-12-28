import { afterEach, expect, it, vi } from "vitest";
import { createBankFeed, readBankConfig } from "../../server/bank-feed";

const itemId = "0945e07c-24f6-403f-8275-83d6b8782e41";
const accountId = "0945e07c-24f6-403f-8275-83d6b8782e42";
const config = {
  ownerEmail: "dono@example.test",
  clientId: "demo-id",
  clientSecret: "demo-secret",
  items: [{ id: itemId, institution: "mercado-pago", kind: "CREDIT" }],
} as const;
afterEach(() => vi.restoreAllMocks());

it("exige ativação explícita, um titular e IDs válidos sem revelar a configuração", () => {
  expect(readBankConfig({ PLUGGY_CLIENT_ID: "incompleto" })).toBeNull();
  expect(() =>
    readBankConfig({
      BANK_SYNC_ENABLED: "true",
      PLUGGY_CLIENT_SECRET: "valor-sensivel",
    }),
  ).toThrow("Configuração bancária incompleta");
  expect(
    readBankConfig({
      BANK_SYNC_ENABLED: "true",
      PLUGGY_CLIENT_ID: "demo-id",
      PLUGGY_CLIENT_SECRET: "demo-secret",
      PLUGGY_OWNER_EMAIL: "Dono@EXAMPLE.TEST",
      PLUGGY_MERCADO_PAGO_ITEM_ID: itemId,
    }),
  ).toEqual({ ...config, items: [{ ...config.items[0], kind: "ALL" }] });
});

it("lê as faturas e movimentações do cartão, sem expor IDs ou dados extras do provedor", async () => {
  const mocked = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, options) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://api.pluggy.ai");
      expect(options?.redirect).toBe("error");
      switch (url.pathname) {
        case "/auth":
          expect(options?.method).toBe("POST");
          return Response.json({ apiKey: "chave-transitoria" });
        case `/items/${itemId}`:
          return Response.json({
            id: itemId,
            status: "UPDATED",
            connector: { name: "MeuPluggy" },
            lastUpdatedAt: "2026-11-23T12:00:00Z",
          });
        case "/accounts":
          expect(url.searchParams.get("type")).toBe("CREDIT");
          return Response.json({
            results: [
              {
                id: accountId,
                itemId,
                type: "CREDIT",
                subtype: "CREDIT_CARD",
                currencyCode: "BRL",
                number: "dado-privado",
              },
              {
                id: "0945e07c-24f6-403f-8275-83d6b8782e43",
                itemId,
                type: "BANK",
                currencyCode: "BRL",
                balance: 1000,
              },
            ],
          });
        case "/v2/transactions":
          expect(url.searchParams.get("accountId")).toBe(accountId);
          return Response.json({
            results: [
              {
                id: "mov-1",
                description: "Compra",
                date: new Date().toISOString(),
                amount: -35.5,
                type: "DEBIT",
                status: "POSTED",
                currencyCode: "BRL",
                paymentData: { private: true },
                creditCardMetadata: { billId: "private-statement-id" },
              },
              {
                id: "fee-1",
                description: "Anuidade",
                date: new Date().toISOString(),
                amount: 10,
                type: "DEBIT",
                currencyCode: "BRL",
                creditCardMetadata: { feeType: "ANNUAL_FEE" },
              },
              {
                id: "credit-1",
                description: "Crédito rotativo",
                date: new Date().toISOString(),
                amount: 16,
                type: "DEBIT",
                currencyCode: "BRL",
                creditCardMetadata: { otherCreditsType: "REVOLVING_CREDIT" },
              },
            ],
            next: null,
          });
        case "/bills":
          return Response.json({
            results: [
              {
                id: "private-statement-id",
                dueDate: "2026-12-10",
                totalAmount: 100.25,
                totalAmountCurrencyCode: "BRL",
              },
            ],
          });
        default:
          throw new Error("Rota inesperada");
      }
    });
  const record = vi.fn(async () => {});
  const recordLedger = vi.fn(async () => {});
  const feed = createBankFeed(config, record, recordLedger);
  await Promise.all([feed.refresh(), feed.refresh()]);
  expect(mocked).toHaveBeenCalledTimes(5);
  expect(feed.forUser("outra@example.test")).toEqual({ enabled: false });
  const own = feed.forUser("dono@example.test");
  expect(own).toMatchObject({
    enabled: true,
    status: "ready",
    banks: [
      {
        institution: "mercado-pago",
        status: "ready",
        accounts: [
          {
            kind: "credit",
            balance: null,
            transactions: [
              {
                amount: 3550,
                direction: "DEBIT",
                description: "Compra",
                purchaseKey: expect.stringMatching(/^[a-f0-9]{64}$/),
              },
              { description: "Anuidade" },
              { description: "Crédito rotativo" },
            ],
            bills: [{ amount: 10025, due: "2026-12-10" }],
          },
        ],
      },
    ],
  });
  if (!own.enabled) throw new Error("Consulta do titular esperada");
  expect(
    own.banks[0].accounts[0].transactions
      .slice(1)
      .map(({ purchaseKey }) => purchaseKey),
  ).toEqual([undefined, undefined]);
  const card = own.banks[0].accounts[0];
  expect(card.bills[0].billKey).toMatch(/^[a-f0-9]{64}$/);
  expect(card.transactions[0].billKey).toBe(card.bills[0].billKey);
  expect(record).toHaveBeenCalledWith([
    expect.objectContaining({ description: "Compra", invoiceDate: "2026-12-10" }),
  ]);
  expect(recordLedger).toHaveBeenCalledOnce();
  expect(recordLedger).toHaveBeenCalledWith(expect.objectContaining({
    instruments: [expect.objectContaining({ id: expect.stringMatching(/^[a-f0-9]{64}$/), kind: "card", balance: null })],
    movements: [
      expect.objectContaining({ id: card.transactions[0].purchaseKey, kind: "purchase", amount: 3550, billId: card.bills[0].billKey }),
      expect.objectContaining({ kind: "expense", amount: 1000 }),
      expect.objectContaining({ kind: "expense", amount: 1600 }),
    ],
    bills: [expect.objectContaining({ id: card.bills[0].billKey, due: "2026-12-10", total: 10025 })],
  }), []);
  expect(JSON.stringify(own)).not.toMatch(
    /dado-privado|paymentData|chave-transitoria|0945e07c|private-statement-id/,
  );
});

it("não lê contas de um conector diferente de MeuPluggy e descarta a cópia após perder o acesso", async () => {
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ apiKey: "mock" }))
    .mockResolvedValueOnce(
      Response.json({
        id: itemId,
        status: "UPDATED",
        connector: { name: "MeuPluggy" },
      }),
    )
    .mockResolvedValueOnce(Response.json({ results: [] }))
    .mockResolvedValueOnce(Response.json({ apiKey: "mock" }))
    .mockResolvedValueOnce(
      Response.json({
        id: itemId,
        status: "UPDATED",
        connector: { name: "Conector direto" },
      }),
    );
  const feed = createBankFeed(config);
  await feed.refresh();
  expect(feed.forUser(config.ownerEmail)).toMatchObject({
    banks: [{ status: "empty" }],
  });
  await feed.refresh();
  expect(feed.forUser(config.ownerEmail)).toMatchObject({
    banks: [{ status: "unavailable", accounts: [] }],
  });
  expect(request).toHaveBeenCalledTimes(5);
});

it("calcula entradas e saídas das contas antes do corte do extrato visível", async () => {
  const now = new Date().toISOString();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    switch (new URL(String(input)).pathname) {
      case "/auth":
        return Response.json({ apiKey: "chave" });
      case `/items/${itemId}`:
        return Response.json({
          id: itemId,
          status: "UPDATED",
          connector: { name: "MeuPluggy" },
          lastUpdatedAt: now,
        });
      case "/accounts":
        return Response.json({
          results: [
            {
              id: accountId,
              itemId,
              type: "BANK",
              currencyCode: "BRL",
              balance: 100,
            },
          ],
        });
      case "/v2/transactions":
        return Response.json({
          results: [
            {
              id: "pix",
              amount: -2,
              type: "DEBIT",
              status: "POSTED",
              date: now,
              description: "Pix",
              currencyCode: "BRL",
              operationType: "PIX",
            },
            ...Array.from({ length: 27 }, (_, n) => ({
              id: `debito-${n}`,
              amount: -1,
              type: "DEBIT",
              status: n === 0 ? "PENDING" : "POSTED",
              date: now,
              description: "Débito",
              currencyCode: "BRL",
              operationType: "CARTAO",
            })),
            {
              id: "credito",
              amount: 40,
              type: "CREDIT",
              date: now,
              description: "Entrada",
              currencyCode: "BRL",
            },
            {
              id: "pendente",
              amount: 80,
              type: "CREDIT",
              status: "PENDING",
              date: now,
              description: "Pendente",
              currencyCode: "BRL",
            },
          ],
        });
      default:
        throw new Error("Rota inesperada");
    }
  });
  const record = vi.fn(async () => {});
  const feed = createBankFeed({
    ...config,
    items: [{ id: itemId, institution: "nubank", kind: "ALL" }],
  }, record);
  await feed.refresh();
  const view = feed.forUser(config.ownerEmail);
  if (!view.enabled) throw new Error("Consulta do titular esperada");
  const account = view.banks[0].accounts[0];
  expect(account.transactions).toHaveLength(25);
  expect(account.cashFlow?.days[now.slice(0, 10)]).toEqual({
    inflows: 4000,
    outflows: 2600,
    transfers: { inflows: 0, outflows: 200 },
  });
  expect(account.transactions[0]).toMatchObject({
    description: "Pix",
    transactionKey: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(account.transactions[0].purchaseKey).toBeUndefined();
  expect(record).toHaveBeenCalledWith(
    Array.from({ length: 27 }, () =>
      expect.objectContaining({ method: "account", description: "Débito" }),
    ),
  );
  expect(record).toHaveBeenCalledWith(
    expect.arrayContaining([expect.objectContaining({ method: "account", awaitingBank: true })]),
  );
});

it("aceita Passport, separa expiração de indisponibilidade e não importa saldos fictícios", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url) =>
      String(url).endsWith("/auth")
        ? Response.json({ apiKey: "mock" })
        : Response.json({
            id: itemId,
            status: "UPDATED",
            connector: { name: "Pluggy Passport" },
            consentExpiresAt: "2020-01-01T00:00:00Z",
          }),
    );
  const persist = vi.fn(async () => {});
  const feed = createBankFeed(config, undefined, persist);
  await feed.refresh();
  expect(feed.forUser(config.ownerEmail)).toMatchObject({ banks: [{ status: "reconnect" }] });
  fetch.mockRejectedValueOnce(new Error("indisponível"));
  await feed.refresh();
  expect(feed.forUser(config.ownerEmail)).toMatchObject({ banks: [{ status: "unavailable" }] });
  expect(persist).toHaveBeenLastCalledWith({ instruments: [], bills: [], movements: [] }, ["mercado-pago"]);
});

it("consulta criação separadamente, recupera compra antiga e verifica ausência do ID avisado pelo webhook", async () => {
  const now = new Date().toISOString();
  const missing = "ac8f3dcc-96ad-447a-b7df-dc6d359df3ae";
  const calls: URL[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname === "/auth") return Response.json({ apiKey: "mock" });
    if (url.pathname.startsWith("/items/"))
      return Response.json({
        id: itemId,
        status: "UPDATED",
        connector: { name: "Pluggy Passport" },
        lastUpdatedAt: now,
      });
    if (url.pathname === "/accounts")
      return Response.json({ results: [{ id: accountId, type: "BANK", currencyCode: "BRL", itemId, balance: 350 }] });
    const created = url.searchParams.has("createdAtFrom");
    return Response.json({
      results: url.searchParams.has("ids")
        ? []
        : [
            {
              id: created ? "old" : "recent",
              date: created ? "2025-02-01" : now,
              accountId,
              description: "Loja",
              amount: -12.34,
              currencyCode: "BRL",
              operationType: "CARTAO",
              status: "POSTED",
              type: "DEBIT",
            },
          ],
    });
  });
  const persist = vi.fn(async () => {});
  const feed = createBankFeed(
    { ...config, items: [{ id: itemId, institution: "mercado-pago", kind: "ALL" }] },
    undefined,
    persist,
  );
  const event = { itemId, accountId, event: "transactions/deleted", transactionIds: [missing] };
  expect(feed.acceptsEvent({ ...event, clientId: "errado" })).toBe(false);
  expect(feed.acceptsEvent(event)).toBe(true);
  await feed.refresh();
  expect(calls.filter((url) => url.pathname === "/v2/transactions")).toHaveLength(3);
  expect(calls.some((url) => url.searchParams.has("dateFrom") && url.searchParams.has("createdAtFrom"))).toBe(false);
  expect(persist).toHaveBeenCalledWith(
    expect.objectContaining({
      instruments: [expect.objectContaining({ balance: 35000, missing: [expect.any(String)] })],
      movements: [expect.objectContaining({ paymentMethod: "debit" }), expect.objectContaining({ date: "2025-02-01" })],
    }),
    [],
  );
});
