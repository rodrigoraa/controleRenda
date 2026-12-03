import { expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "./render";
import App from "../src/App";
import type { State } from "../src/lib/types";
import { createEmptyState } from "../src/lib/validation";

it("registra na conta o repasse recebido de uma pessoa pela fatura", async () => {
  const state = createEmptyState("2026-11");
  state.people = [{ id: "person_ana", name: "Ana" }];
  state.entries.push({
    id: "mercado",
    kind: "expense",
    method: "card",
    owner: "person_ana",
    description: "Mercado",
    date: "2026-11-05",
    amount: 12000,
    repeat: "none",
    category: "Outros",
  });
  const initial = { state, snapshot: "0", error: null };
  const save = vi.fn(async (next: State) => ({
    ...initial,
    state: next,
    snapshot: "1",
  }));
  render(
    <App
      today="2026-11-10"
      persistence={{ initial, load: async () => initial, save }}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: "Cartão compartilhado" }),
  );
  await user.click(
    screen.getByText("Registrar repasse de outra pessoa", { exact: true }),
  );
  await user.click(screen.getByRole("button", { name: "Ana" }));
  const dialog = screen.getByRole("dialog", {
    name: "Registrar repasse de Ana",
  });
  const amount = within(dialog).getByLabelText(/valor recebido/i);
  await user.clear(amount);
  await user.type(amount, "40,00");
  await user.click(
    within(dialog).getByRole("button", { name: "Confirmar recebimento" }),
  );
  const saved = save.mock.calls[0][0];
  expect(saved.entries).toHaveLength(1);
  expect(saved.reimbursements).toMatchObject([{
    personId: "person_ana",
    month: "2026-11",
    amount: 4000,
    date: "2026-11-10",
  }]);
  expect(screen.getByText(/Recebido: R\$\s*40,00/)).toBeInTheDocument();
  expect(screen.getByText(/Falta receber: R\$\s*80,00/)).toBeInTheDocument();
  expect(saved.payments).toEqual([]);
});
