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
