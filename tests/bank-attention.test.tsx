import { afterEach, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "./render";
import App from "../src/App";
import { createEmptyState } from "../src/lib/validation";
import type { BankOverview, BankPurchaseOwner } from "../src/lib/bank-feed";
import type { State } from "../src/lib/types";

const initial = {
  state: createEmptyState("2026-11"),
  snapshot: "0",
  error: null,
};
const account = {
  user: { id: "account-id", name: "Rodrigo", email: "rodrigo@example.test" },
  onLogout: async () => {},
};
const key = "a".repeat(64);

function bankView(owner: BankPurchaseOwner): BankOverview {
  return {
    enabled: true,
    status: "ready",
    checkedAt: "2026-11-10T15:00:00Z",
    banks: [
      {
        institution: "nubank",
        status: "ready",
        providerUpdatedAt: "2026-11-10T12:00:00Z",
        accounts: [
          {
            kind: "credit",
            balance: null,
            limited: false,
            bills: [],
            transactions: [
              {
                date: "2026-11-08",
                description: "Mercado",
                amount: 8000,
                direction: "DEBIT",
                status: "POSTED",
                purchaseKey: key,
                owner,
              },
            ],
          },
        ],
      },
    ],
  };
}

function renderBudget(strict = false) {
  const save = vi.fn(async (_state: State) => initial);
  const app = (
    <App
      account={account}
      today="2026-11-10"
      persistence={{ initial, load: async () => initial, save }}
    />
  );
  render(strict ? <StrictMode>{app}</StrictMode> : app);
  return { save, user: userEvent.setup() };
}

afterEach(() => vi.unstubAllGlobals());

it.each([false, true])("registra o débito e respeita a pendência do banco (%s)", async (awaitingBank) => {
  const debitKey = "b".repeat(64);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    ...bankView("me"),
    pendingPurchases: [{
      purchaseKey: debitKey,
      institution: "nubank",
      method: "account",
      description: "Padaria",
      date: "2026-11-08",
      amount: 1500,
      awaitingBank,
    }],
  })));
  const { user, save } = renderBudget();
  save.mockImplementation(async (state) => ({ ...initial, state }));
  await user.click(screen.getByRole("button", { name: "Pendências" }));
  const queue = await screen.findByRole("region", { name: "Compras para registrar" });
  await user.click(within(queue).getByRole("button", { name: "Registrar compra Padaria" }));
  await user.click(screen.getByRole("button", { name: "Salvar lançamento" }));
  const [state] = save.mock.calls[0];
  const [entry] = state.entries;
  expect(entry).toMatchObject({
    description: "Padaria", date: "2026-11-08", amount: 1500, method: "account",
  });
  expect(state.settled[`${entry.id}:2026-11`]).toEqual(
    awaitingBank ? undefined : { date: "2026-11-08" },
  );
  expect(entry.bankPurchaseKey).toBe(debitKey);
  expect(screen.queryByRole("region", { name: "Compras para registrar" })).toBeNull();
});

it("registra crédito na fatura manual e permite dispensar o que já foi lançado", async () => {
  const duplicateKey = "d".repeat(64);
  const purchase = {
    purchaseKey: key, institution: "nubank", method: "card", description: "Mercado",
    date: "2026-11-08", invoiceDate: "2026-12-10", amount: 8000, owner: "mother",
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    ...bankView("mother"),
    pendingPurchases: [purchase, {
      ...purchase, purchaseKey: duplicateKey, description: "Compra já lançada",
    }],
  })));
  const { user, save } = renderBudget();
  save.mockImplementation(async (state) => ({ ...initial, state }));
  await user.click(screen.getByRole("button", { name: "Pendências" }));
  const queue = await screen.findByRole("region", { name: "Compras para registrar" });
  await user.click(within(queue).getByRole("button", { name: "Registrar compra Mercado" }));
  await user.click(screen.getByRole("button", { name: "Salvar lançamento" }));
  expect(save.mock.calls[0][0]).toMatchObject({
    entries: [{
      method: "card", owner: "mother", amount: 8000,
      date: "2026-12-10", bankPurchaseKey: key,
    }],
    settled: {},
  });
  await user.click(within(queue).getByRole("button", { name: "Dispensar compra Compra já lançada" }));
  expect(save.mock.calls[1][0].entries).toHaveLength(1);
  expect(save.mock.calls[1][0].bankReviewKeys).toEqual([duplicateKey]);
  expect(screen.queryByRole("region", { name: "Compras para registrar" })).toBeNull();
  await user.click(screen.getByText("Compras dispensadas"));
  await user.click(screen.getByRole("button", { name: "Restaurar compra Compra já lançada" }));
  expect(save.mock.calls[2][0].bankReviewKeys).toEqual([]);
  expect(await screen.findByRole("button", { name: "Registrar compra Compra já lançada" })).toBeInTheDocument();
});

it("permite registrar no extrato um débito sem classificação de compra", async () => {
  const transactionKey = "e".repeat(64);
  const credit = bankView("me");
  if (!credit.enabled) throw new Error("Banco conectado esperado");
  credit.banks[0].accounts.push({
    kind: "checking", balance: 90000, bills: [], limited: false,
    transactions: [{
      transactionKey, date: "2026-11-10", description: "Farmácia",
      direction: "DEBIT", status: "POSTED", amount: 4500,
    }],
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(credit)));
  const state = createEmptyState("2026-11");
  state.settings.balanceAnchor = { date: "2026-11-10", amount: 90000 };
  const budget = { ...initial, state };
  const save = vi.fn(async (next: State) => ({ ...budget, state: next }));
  const user = userEvent.setup();
  render(<App account={account} today="2026-11-10" persistence={{
    initial: budget, load: async () => budget, save,
  }} />);
  await user.click(screen.getByRole("button", { name: "Bancos" }));
  await user.click(await screen.findByText(/^Conta( 2)?$/, { selector: "summary span" }));
  await user.click(screen.getByRole("button", { name: "Registrar no orçamento Farmácia" }));
  await user.click(screen.getByLabelText("O dinheiro entrou ou saiu depois que informei o saldo"));
  await user.click(screen.getByRole("button", { name: "Salvar lançamento" }));
  const saved = save.mock.calls[0][0];
  const [entry] = saved.entries;
  expect(entry.bankPurchaseKey).toBe(transactionKey);
  expect(saved.settled[`${entry.id}:2026-11`]).toEqual({
    date: "2026-11-10", afterBalanceAnchor: true,
  });
  expect(await screen.findByText("Registrado no orçamento")).toBeInTheDocument();
});

it("reúne compras conectadas sem responsável e atualiza a contagem depois de salvar", async () => {
  let owner: BankPurchaseOwner = "unknown";
  const mockFetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === "PUT") {
      expect(url).toBe(`/api/banks/purchases/${key}/owner`);
      expect(options.headers).toMatchObject({
        "X-Controle-Account": account.user.id,
      });
      owner = JSON.parse(String(options.body)).owner;
      return Response.json({ owner });
    }
    expect(url).toBe("/api/banks");
    return Response.json(bankView(owner));
  });
  vi.stubGlobal("fetch", mockFetch);
  const { user, save } = renderBudget();
  const preview = screen.getByRole("region", { name: "Pendências" });
  expect(
    await within(preview).findByText("1 item para conferir"),
  ).toBeInTheDocument();
  await user.click(
    within(preview).getByRole("button", { name: "Identificar compras" }),
  );
  const bank = screen.getByRole("region", {
    name: "Compras dos bancos sem responsável",
  });
  expect(
    within(bank).getByText("Nubank", { exact: false }),
  ).toBeInTheDocument();
  await user.selectOptions(
    within(bank).getByRole("combobox", { name: "Responsável por Mercado" }),
    "mother",
  );
  expect(await screen.findByText("Tudo em dia por aqui.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Visão Geral" }));
  expect(screen.getByText("Nenhuma pendência agora")).toBeInTheDocument();
  expect(
    mockFetch.mock.calls.filter(([, options]) => options?.method === "GET"),
  ).toHaveLength(1);
  expect(save).not.toHaveBeenCalled();
});

it("sinaliza consulta bancária indisponível em Pendências", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({}, { status: 503 })),
  );
  const { user } = renderBudget();
  await user.click(screen.getByRole("button", { name: "Pendências" }));
  expect(
    await screen.findByText(
      "Não foi possível verificar as compras dos bancos.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText("Tudo em dia por aqui.")).not.toBeInTheDocument();
});

it("reaproveita uma consulta em andamento ao navegar para fora e voltar às telas bancárias", async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetchBanks = vi.fn(async () => {
    await pending;
    return Response.json(bankView("unknown"));
  });
  vi.stubGlobal("fetch", fetchBanks);
  const { user } = renderBudget(true);
  try {
    await user.click(screen.getByRole("button", { name: "Planejar" }));
    await user.click(screen.getByRole("button", { name: "Pendências" }));
  } finally {
    release();
  }
  expect(
    await screen.findByRole("region", {
      name: "Compras dos bancos sem responsável",
    }),
  ).toBeInTheDocument();
  expect(fetchBanks).toHaveBeenCalledTimes(1);
});
