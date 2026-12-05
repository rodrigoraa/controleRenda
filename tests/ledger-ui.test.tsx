import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "./render";
import { LedgerApp } from "../src/components/LedgerApp";
import { localDate } from "../src/lib/finance";
import type { Ledger } from "../src/lib/ledger";

afterEach(() => vi.unstubAllGlobals());

it("põe a compra conectada no início, identifica o responsável e mostra quatro áreas", async () => {
  const ledger: Ledger = {
    instruments: [{ id: "account", kind: "account", name: "Conta", included: true, balance: 300_000 }],
    bills: [],
    movements: [{ id: "automatic", instrumentId: "account", description: "Compra conectada", kind: "purchase",
      status: "posted", owner: "unknown", amount: 25_000, date: localDate(), origin: "bank" }],
  };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "PUT") {
      expect(path).toBe("/api/ledger/movements/automatic/decision");
      const { owner } = JSON.parse(String(init.body));
      ledger.movements[0].owner = owner;
      return new Response(null, { status: 204 });
    }
    return Response.json(ledger);
  }));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  const nav = await screen.findByRole("navigation", { name: "Áreas principais" });
  expect(within(nav).getAllByRole("button").map((button) => button.textContent)).toEqual(["Início", "Movimentações", "Cartões", "Futuro"]);
  await user.selectOptions(screen.getByLabelText("Responsável por Compra conectada"), "mother");
  await screen.findByText("Nenhuma compra a identificar.");
  expect(screen.getAllByText(/250,00/).length).toBeGreaterThan(0);
  await user.click(within(nav).getByRole("button", { name: "Futuro" }));
  expect(screen.getByRole("heading", { name: "Simular compra" })).toBeInTheDocument();
});

it("encaminha uma fatura vencida para revisão e atualiza o painel quando ela é confirmada como quitada", async () => {
  const ledger: Ledger = {
    instruments: [
      { id: "account", kind: "account", name: "Conta", included: true, balance: 300_000 },
      { id: "gold", kind: "card", name: "Gold", included: true },
    ],
    bills: [{ id: "old", cardId: "gold", due: "2026-10-10", total: 245_771 }],
    movements: [],
  };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "PUT") {
      expect(path).toBe("/api/ledger/bills/old/remaining");
      expect(JSON.parse(String(init.body))).toEqual({ remaining: 0, expectedTotal: 245_771 });
      ledger.bills[0].remainingReview = { amount: 0, on: localDate(), reportedTotal: 245_771 };
      return new Response(null, { status: 204 });
    }
    return Response.json(ledger);
  }));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Conferir faturas" }));
  await user.click(screen.getByText("Restante em revisão"));
  await user.type(screen.getByRole("textbox", { name: /Valor em aberto no banco/ }), "0");
  await user.click(screen.getByRole("button", { name: "Confirmar valor em aberto" }));
  await screen.findByText("Alteração salva.");
  await user.click(screen.getByRole("button", { name: "Início" }));
  expect(screen.queryByRole("button", { name: "Conferir faturas" })).not.toBeInTheDocument();
});
