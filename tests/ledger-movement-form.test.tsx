import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { fireEvent, render, screen, waitFor, within } from "./render";
import { LedgerApp } from "../src/components/LedgerApp";
import type { Ledger } from "../src/lib/ledger";

afterEach(() => vi.unstubAllGlobals());

async function openMovementForm() {
  const ledger: Ledger = {
    instruments: [
      { id: "cash", kind: "account", name: "Conta", included: true },
      { id: "card", kind: "card", name: "Cartão", included: true, closingDay: 3, dueDay: 10 },
    ],
    bills: [], movements: [],
    people: [{ id: "person_ana", name: "Ana" }],
  };
  const save = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    if (path === "/api/ledger/movements" && init.method === "POST") {
      save(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    if (path === "/api/ledger/people" && init.method === "POST") {
      const { name } = JSON.parse(String(init.body));
      const person = { id: "person_cadastrada", name } as const;
      ledger.people!.push(person);
      return Response.json(person, { status: 201 });
    }
    return Response.json(ledger);
  }));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Novo lançamento" }));
  return { user, form: within(screen.getByRole("dialog")), save };
}

it("registra cinco parcelas iguais com o responsável escolhido", async () => {
  const { user, form, save } = await openMovementForm();
  await user.type(form.getByLabelText(/Descrição/), "Compra parcelada");
  await user.selectOptions(form.getByLabelText("Forma de pagamento"), "credit");
  await user.selectOptions(form.getByLabelText("Responsável"), "person_ana");
  const count = form.getByRole("spinbutton", { name: /Parcelas/ });
  await user.clear(count);
  await user.type(count, "5");
  await user.selectOptions(form.getByLabelText("Como informar o valor"), "installment");
  await user.type(form.getByRole("textbox", { name: /Valor de cada parcela/ }), "29,99");
  expect(form.getByRole("status")).toHaveTextContent(/Total da compra.*R\$\s149,95/);
  await user.click(form.getByRole("button", { name: "Salvar lançamento" }));
  await screen.findByText("Alteração salva.");
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    kind: "purchase", description: "Compra parcelada", amount: 14_995,
    count: 5, owner: "person_ana", instrumentId: "card", paymentMethod: "credit",
  }));
});

it("seleciona a pessoa cadastrada no formulário e a salva como responsável pela despesa à vista", async () => {
  const { user, form, save } = await openMovementForm();
  await user.selectOptions(form.getByLabelText("Tipo de lançamento"), "expense");
  await user.type(form.getByLabelText(/Descrição/), "Mercado");
  await user.type(form.getByRole("textbox", { name: /Valor/ }), "15,90");
  await user.click(form.getByRole("button", { name: "Adicionar pessoa" }));
  await user.type(form.getByLabelText("Nome da pessoa"), "Bia");
  await user.click(form.getByRole("button", { name: /^Cadastrar$/ }));
  await waitFor(() => expect(form.getByLabelText("Responsável")).toHaveValue("person_cadastrada"));
  expect(form.queryByLabelText("Como informar o valor")).not.toBeInTheDocument();
  await user.click(form.getByRole("button", { name: "Salvar lançamento" }));
  await screen.findByText("Alteração salva.");
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    kind: "expense", description: "Mercado", amount: 1_590, owner: "person_cadastrada", instrumentId: "cash",
  }));
});

it("registra assinatura com o valor integral de cada cobrança no cartão", async () => {
  const { user, form, save } = await openMovementForm();
  await user.type(form.getByLabelText(/Descrição/), "Assinatura");
  await user.selectOptions(form.getByLabelText("Forma de pagamento"), "credit");
  const count = form.getByRole("spinbutton", { name: /Parcelas/ });
  await user.clear(count);
  await user.type(count, "5");
  await user.click(form.getByRole("checkbox", { name: "Compra recorrente" }));
  expect(form.queryByRole("spinbutton", { name: /Parcelas/ })).not.toBeInTheDocument();
  expect(form.queryByLabelText("Como informar o valor")).not.toBeInTheDocument();
  await user.selectOptions(form.getByLabelText("Responsável"), "person_ana");
  await user.type(form.getByRole("textbox", { name: /Valor de cada cobrança/ }), "29,99");
  fireEvent.change(form.getByLabelText(/Data da primeira compra/), { target: { value: "2026-12-07" } });
  fireEvent.change(form.getByLabelText("Data de encerramento"), { target: { value: "2027-04-07" } });
  await user.click(form.getByRole("button", { name: "Salvar lançamento" }));
  await screen.findByText("Alteração salva.");
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    kind: "purchase", description: "Assinatura", amount: 2_999, count: 1,
    date: "2026-12-07", instrumentId: "card", paymentMethod: "credit", owner: "person_ana",
    repeat: { every: 1, until: "2027-04-07" },
  }));
});
