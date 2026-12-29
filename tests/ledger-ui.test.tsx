import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "./render";
import { createEmptyState } from "../src/lib/validation";
import { LedgerApp } from "../src/components/LedgerApp";
import { addMonths, dateLabel, monthLabel, monthOf } from "../src/lib/finance";
import { financialDate, installmentSchedule, type Ledger, type Movement } from "../src/lib/ledger";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("navega por mês e exibe apenas as receitas e despesas previstas do período", async () => {
  const today = financialDate();
  const month = monthOf(today);
  const next = addMonths(month, 1);
  const following = addMonths(month, 2);
  const ledger: Ledger = {
    instruments: [{ id: "cash", kind: "account", name: "Conta", included: true, balance: 100_000 }],
    bills: [],
    movements: [
      { id: "current-expense", instrumentId: "cash", kind: "expense", owner: "me", status: "planned",
        description: "Conta do mês atual", amount: 10_000, date: today },
      { id: "income", instrumentId: "cash", kind: "income", owner: "me", status: "planned",
        description: "Salário", amount: 80_000, date: `${next}-06`, repeat: { every: 1 } },
      { id: "rent", instrumentId: "cash", kind: "expense", owner: "me", status: "planned",
        description: "Aluguel", amount: 25_000, date: `${next}-10` },
      { id: "tax", instrumentId: "cash", kind: "expense", owner: "me", status: "planned",
        description: "Imposto", amount: 14_000, date: `${following}-10` },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  const previous = await screen.findByRole("button", { name: "Mês anterior" });
  const forward = screen.getByRole("button", { name: "Próximo mês" });
  expect(previous).toBeDisabled();
  expect(screen.getByRole("region", { name: "Saldo disponível hoje" })).toHaveTextContent(/R\$\s1\.000,00/);
  expect(screen.getByText("Meus gastos no mês")).toBeVisible();

  await user.click(forward);
  expect(screen.getByRole("heading", { name: monthLabel(next) })).toBeVisible();
  const balance = screen.getByRole("region", { name: `Saldo previsto no fim de ${monthLabel(next)}` });
  expect(balance).toHaveTextContent(/R\$\s1\.450,00/);
  expect(within(balance).getByText(/Saldo inicial/)).toHaveTextContent(/R\$\s900,00/);
  expect(screen.getByText("Receitas previstas").parentElement).toHaveTextContent(/R\$\s800,00/);
  expect(screen.getByText("Despesas previstas").parentElement).toHaveTextContent(/R\$\s250,00/);
  expect(screen.queryByText("Aluguel")).not.toBeInTheDocument();
  expect(screen.queryByText("Imposto")).not.toBeInTheDocument();

  await user.click(forward);
  expect(screen.getByRole("heading", { name: monthLabel(following) })).toBeVisible();
  expect(screen.getByText("Despesas previstas").parentElement).toHaveTextContent(/R\$\s140,00/);
  await user.click(screen.getByRole("button", { name: "Futuro" }));
  expect(screen.getByRole("heading", { name: monthLabel(following) })).toBeVisible();
  expect(screen.getAllByText("Imposto")).toHaveLength(1);
  expect(screen.getAllByText("Salário")).toHaveLength(1);
  expect(screen.queryByText("Aluguel")).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Horizonte da projeção"), "3");
  expect(screen.getByRole("button", { name: "Próximo mês" })).toBeDisabled();
  await user.selectOptions(screen.getByLabelText("Horizonte da projeção"), "12");
  expect(screen.getByRole("button", { name: "Próximo mês" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Mês anterior" }));
  expect(screen.getByRole("heading", { name: monthLabel(next) })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Início" }));
  await user.click(screen.getByRole("button", { name: "Mês anterior" }));
  expect(screen.getByRole("region", { name: "Saldo disponível hoje" })).toHaveTextContent(/R\$\s1\.000,00/);
  expect(screen.getByText("Meus gastos no mês")).toBeVisible();
});

it("filtra a origem no extrato e separa caixa, cartão e previsões sem duplicar gastos no Início", async () => {
  const today = financialDate();
  const next = addMonths(monthOf(today), 1);
  const ledger: Ledger = {
    instruments: [
      { id: "cash", kind: "account", name: "Conta", included: true, balance: 100_000 },
      { id: "card", kind: "card", name: "Cartão", included: true },
    ],
    bills: [],
    movements: [
      { id: "credit", origin: "manual", instrumentId: "card", kind: "purchase", owner: "me", status: "posted",
        description: "Compra para a próxima fatura", amount: 3_450, date: today, due: `${next}-10` },
      { id: "recurring", origin: "manual", instrumentId: "cash", kind: "expense", owner: "me", status: "posted",
        description: "Despesa recorrente", amount: 2_525, date: today, repeat: { every: 1 } },
      { id: "legacy:expense", origin: "legacy", instrumentId: "cash", kind: "expense", owner: "me", status: "planned",
        description: "Despesa cadastrada na versão anterior", amount: 1_000, date: `${next}-11` },
      { id: "bank", origin: "bank", instrumentId: "cash", kind: "purchase", owner: "me", status: "posted",
        description: "Compra importada", amount: 7_000, date: today },
      { id: "cancelled", origin: "manual", instrumentId: "cash", kind: "expense", owner: "me", status: "cancelled",
        description: "Despesa cancelada", amount: 5_000, date: today },
      { id: "payment", origin: "manual", instrumentId: "cash", cardId: "card", kind: "bill-payment", owner: "me",
        status: "planned", description: "Pagamento da fatura", amount: 3_450, date: `${next}-10`, due: `${next}-10` },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByText("Meus gastos no mês");
  expect(screen.queryByText("Gastos manuais do mês")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", {name: "Movimentações"}));
  const totals = screen.getByRole("status");
  expect(totals).toHaveTextContent("Saídas realizadasR$ 95,25");
  await user.selectOptions(screen.getByLabelText("Origem"), "manual");
  expect(totals).toHaveTextContent("Saídas realizadasR$ 25,25");
  expect(totals).toHaveTextContent("Gastos no crédito após estornos · R$ 34,50");
  expect(screen.queryByText("Compra importada")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", {name: "Próximo mês"}));
  expect(totals).toHaveTextContent("Saídas previstas · R$ 34,50");
  await user.selectOptions(screen.getByLabelText("Origem"), "legacy");
  expect(totals).toHaveTextContent("Saídas previstas · R$ 10,00");
});

it("percorre meses passados e futuros em Movimentações com o mesmo seletor do Início", async () => {
  const month = monthOf(financialDate());
  const previous = addMonths(month, -1);
  const next = addMonths(month, 1);
  const ledger: Ledger = {
    instruments: [{ id: "cash", kind: "account", name: "Conta", included: true }],
    bills: [],
    movements: [
      { id: "past", instrumentId: "cash", date: `${previous}-05`, kind: "expense", description: "Despesa anterior",
        amount: 100, owner: "me", status: "posted" },
      { id: "present", instrumentId: "cash", date: `${month}-05`, kind: "expense", description: "Despesa atual",
        amount: 200, owner: "me", status: "posted" },
      { id: "future", instrumentId: "cash", date: `${next}-05`, kind: "expense", description: "Despesa futura",
        amount: 300, owner: "me", status: "planned" },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByRole("group", { name: "Navegação por mês" });
  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  const navigator = within(screen.getByRole("group", { name: "Navegação por mês" }));
  expect(screen.queryByLabelText("Período", { exact: true })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Tipo", { exact: true }), "expense");
  expect(screen.getByText("Despesa atual")).toBeVisible();
  await user.click(navigator.getByRole("button", { name: "Mês anterior" }));
  expect(screen.getByRole("heading", { name: monthLabel(previous) })).toBeVisible();
  expect(screen.getByText("Despesa anterior")).toBeVisible();
  expect(screen.queryByText("Despesa atual")).not.toBeInTheDocument();
  await user.click(navigator.getByRole("button", { name: "Próximo mês" }));
  await user.click(navigator.getByRole("button", { name: "Próximo mês" }));
  expect(screen.getByRole("heading", { name: monthLabel(next) })).toBeVisible();
  expect(screen.getByLabelText("Tipo", { exact: true })).toHaveValue("expense");
  expect(screen.getByText("Despesa futura")).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: /conciliações pendentes de qualquer período/ }));
  expect(navigator.getByRole("button", { name: "Mês anterior" })).toBeDisabled();
  await user.click(screen.getByRole("checkbox", { name: /conciliações pendentes de qualquer período/ }));
  expect(screen.getByText("Despesa futura")).toBeVisible();
});

it("calcula as entradas, saídas e variação antes de paginar e recalcula ao filtrar", async () => {
  const month = monthOf(financialDate());
  const ledger: Ledger = {
    instruments: [{ id: "cash", kind: "account", name: "Conta", included: true }],
    bills: [],
    movements: [
      ...Array.from({ length: 31 }, (_, index): Movement => ({
        id: `expense-${index}`, instrumentId: "cash", date: `${month}-01`, kind: "expense",
        description: `Despesa ${index + 1}`, amount: 101, owner: "me", status: "posted",
      })),
      { id: "income", instrumentId: "cash", date: `${month}-01`, kind: "income", description: "Receita",
        amount: 220, owner: "me", status: "posted" },
      { id: "past", instrumentId: "cash", date: `${addMonths(month, -1)}-05`, kind: "expense",
        description: "Despesa em conciliação", amount: 9_900, owner: "me", status: "posted", review: "match" },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByRole("group", { name: "Navegação por mês" });
  await user.click(screen.getByRole("button", { name: "Movimentações" }));

  const total = screen.getByRole("status");
  expect(screen.queryByText("Total dos resultados")).not.toBeInTheDocument();
  expect(total).toHaveTextContent("Entradas realizadasR$ 2,20");
  expect(total).toHaveTextContent("Saídas realizadasR$ 31,31");
  expect(total).toHaveTextContent("Variação de caixa-R$ 29,11");
  await user.selectOptions(screen.getByLabelText("Tipo", { exact: true }), "expense");
  expect(total).toHaveTextContent(/R\$\s31,31/);
  expect(screen.queryByText("Despesa 31")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Ver mais movimentações" }));
  expect(screen.getByText("Despesa 31")).toBeVisible();
  expect(total).toHaveTextContent(/R\$\s31,31/);

  await user.click(screen.getByRole("checkbox", { name: /conciliações pendentes de qualquer período/ }));
  expect(total).toHaveTextContent(/R\$\s99,00/);
  await user.selectOptions(screen.getByLabelText("Tipo", { exact: true }), "income");
  expect(screen.getByText("Nenhuma movimentação.")).toBeVisible();
  expect(total).toHaveTextContent(/R\$\s0,00/);
});

it("mostra cada parcela no extrato do mês em que vence, mesmo com a mesma data de compra", async () => {
  const month = monthOf(financialDate());
  const purchasedOn = `${month}-05`;
  const installments = installmentSchedule(26_184, 3, `${month}-10`, 10);
  const ledger: Ledger = {
    instruments: [{ id: "card", kind: "card", name: "Gold", included: true }],
    bills: [],
    movements: installments.map((part) => ({ ...part, id: `purchase:${part.installment.index}`,
      group: "purchase", instrumentId: "card", description: "Compra parcelada", date: purchasedOn,
      kind: "purchase", origin: "manual", owner: "me", status: "posted" })),
  };
  const corrected = `${month}-06`;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "PUT") {
      expect(path).toBe("/api/ledger/movements/purchase%3A3/date");
      expect(JSON.parse(String(init.body))).toEqual({ date: corrected, expectedDate: purchasedOn });
      ledger.movements = ledger.movements.map((row) => ({ ...row, date: corrected }));
      return new Response(null, { status: 204 });
    }
    return Response.json(ledger);
  }));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByRole("button", { name: "Novo lançamento" });
  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  for (const { due, installment } of installments) {
    if (installment.index > 1) await user.click(screen.getByRole("button", { name: "Próximo mês" }));
    const row = screen.getByText("Compra parcelada").closest("li");
    expect(row).toHaveTextContent(`Vencimento ${dateLabel(due)} · Gold · Parcela ${installment.index}/3`);
    expect(row).toHaveTextContent(/R\$\s87,28/);
  }
  await user.click(screen.getByRole("button", { name: /Editar data de Compra parcelada/ }));
  const dialog = within(screen.getByRole("dialog", { name: "Editar data" }));
  const date = dialog.getByLabelText(/Data do lançamento/);
  expect(date).toHaveValue(purchasedOn);
  await user.clear(date);
  await user.type(date, corrected);
  await user.click(dialog.getByRole("button", { name: "Salvar data" }));
  await screen.findByText("Alteração salva.");
  expect(screen.getByRole("heading", { name: monthLabel(addMonths(month, 2)) })).toBeVisible();
  expect(screen.getByText(/Parcela 3\/3/)).toBeVisible();
});

it("edita a data inicial da série a partir de uma ocorrência e abre o novo período", async () => {
  const month = monthOf(financialDate());
  const original = `${addMonths(month, -1)}-12`;
  const corrected = `${addMonths(month, -2)}-18`;
  const ledger: Ledger = {
    instruments: [{ id: "cash", kind: "account", name: "Conta", included: true, balance: 30_000 }],
    bills: [],
    movements: [
      { id: "rent", instrumentId: "cash", kind: "expense", amount: 5_000, description: "Aluguel",
        origin: "manual", owner: "me", status: "posted", date: original, repeat: { every: 1 } },
      { id: `rent:${month}-12`, seriesId: "rent", instrumentId: "cash", kind: "expense", amount: 5_000,
        description: "Aluguel", origin: "manual", owner: "me", status: "planned", date: `${month}-12` },
    ],
  };
  const fetcher = vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "PUT") {
      expect(path).toBe("/api/ledger/movements/rent/date");
      expect(JSON.parse(String(init.body))).toEqual({ date: corrected, expectedDate: original });
      ledger.movements[0].date = corrected;
      return new Response(null, { status: 204 });
    }
    return Response.json(ledger);
  });
  vi.stubGlobal("fetch", fetcher);
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByText("Nenhuma compra a identificar.");
  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  await user.click(screen.getByRole("button", { name: /Editar data.*Aluguel/ }));
  const dialog = within(screen.getByRole("dialog", { name: "Editar data" }));
  const input = dialog.getByLabelText(/Data inicial da recorrência/);
  expect(input).toHaveValue(original);
  await user.clear(input);
  await user.type(input, corrected);
  await user.click(dialog.getByRole("button", { name: "Salvar data" }));
  await screen.findByText("Aluguel", { selector: ".ledger-row-title strong" });
  expect(screen.getByRole("heading", { name: monthLabel(corrected.slice(0, 7)) })).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("confirma a exclusão de uma compra parcelada e permite tentar novamente se o servidor falhar", async () => {
  const date = financialDate();
  const ledger: Ledger = {
    instruments: [{ id: "card", kind: "card", name: "Cartão", included: true }],
    bills: [],
    movements: [{
      id: "purchase:1", instrumentId: "card", kind: "purchase", origin: "manual",
      status: "posted", owner: "me", amount: 2_500, description: "Tênis", date,
      group: "purchase", installment: { index: 1, count: 2 },
    }],
  };
  let attempts = 0;
  const fetcher = vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "DELETE") {
      expect(path).toBe("/api/ledger/movements/purchase%3A1?scope=purchase");
      if (++attempts === 1) return Response.json({ message: "Servidor ocupado." }, { status: 500 });
      ledger.movements = [];
      return new Response(null, { status: 204 });
    }
    return Response.json(ledger);
  });
  vi.stubGlobal("fetch", fetcher);
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  await screen.findByRole("button", { name: "Novo lançamento" });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  const remove = screen.getByRole("button", { name: /Excluir Tênis/ });
  await user.click(remove);
  const dialog = () => within(screen.getByRole("dialog", { name: "Excluir lançamento" }));
  await user.click(dialog().getByRole("button", { name: "Cancelar" }));
  expect(attempts).toBe(0);
  await user.click(remove);
  expect(dialog().getByRole("radio", { name: "Somente esta parcela" })).toBeChecked();
  await user.click(dialog().getByRole("radio", { name: "Todas as parcelas" }));
  await user.click(dialog().getByRole("button", { name: "Excluir" }));
  expect(await dialog().findByRole("alert")).toHaveTextContent("Servidor ocupado.");
  await user.click(dialog().getByRole("button", { name: "Excluir" }));
  await screen.findByText("Nenhuma movimentação.");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByText("Tênis")).not.toBeInTheDocument();
  expect(attempts).toBe(2);
});

it("mostra todos os cartões cadastrados, inclusive sem fatura ou vinculados a outro cartão", async () => {
  const ledger: Ledger = {
    instruments: [
      { id: "account", kind: "account", name: "Conta corrente", included: true },
      { id: "manual", kind: "card", name: "Cartão viagem", included: false, closingDay: 20, dueDay: 27 },
      { id: "connected", kind: "card", name: "Cartão principal", included: true, institution: "nubank" },
      { id: "linked", kind: "card", name: "Cartão antigo", included: false, replacementId: "connected" },
    ],
    bills: [], movements: [],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByText("Nenhuma compra a identificar.");
  await user.click(screen.getByRole("button", { name: "Cartões" }));

  const manual = screen.getByRole("heading", { name: "Cartão viagem" }).closest(".ledger-card-face");
  expect(manual).toHaveTextContent("Fecha dia 20");
  expect(manual).toHaveTextContent("Vence dia 27");
  expect(screen.getByRole("heading", { name: "Cartão principal" }).closest(".ledger-card-face")).toHaveTextContent("Nubank");
  expect(screen.getByRole("heading", { name: "Cartão antigo" }).closest(".ledger-card-face")).toBeVisible();
  expect(screen.getByText("Vinculado a Cartão principal")).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Conta corrente" })).not.toBeInTheDocument();
});

it("mostra a compra e a fatura bancária sem registrar a compra duas vezes", async () => {
  const due = `${addMonths(monthOf(financialDate()), 1)}-10`;
  const ledger: Ledger = {
    instruments: [{ id: "gold", kind: "card", name: "Gold", included: true, institution: "nubank" }],
    bills: [{ id: "reported", cardId: "gold", due, total: 125_000 }],
    movements: [{ id: "pending", instrumentId: "gold", description: "Compra do cartão", kind: "purchase",
      origin: "bank", billId: "reported", status: "posted", owner: "unknown", amount: 3_450, date: financialDate(), due }],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByText("Compras a identificar · 1");
  expect(screen.queryByText("Registrar no orçamento")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Cartões" }));
  expect(screen.getByText(/Fatura atual/)).toHaveTextContent("R$ 1.250,00");
  expect(screen.getByText("A identificar", { selector: "dt" }).parentElement).toHaveTextContent("R$ 34,50");
});

it("vincula o pagamento à fatura pelo tipo de lançamento", async () => {
  const ledger: Ledger = {
    instruments: [
      { id: "cash", kind: "account", name: "Conta", included: true, balance: 30_000 },
      { id: "gold", kind: "card", name: "Gold", included: true },
    ],
    bills: [], movements: [],
  };
  const fetcher = vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "POST") {
      expect(path).toBe("/api/ledger/movements");
      expect(JSON.parse(String(init.body))).toMatchObject({ kind: "bill-payment", instrumentId: "cash", cardId: "gold",
        amount: 10_000, due: financialDate() });
      return new Response(null, { status: 204 });
    }
    return Response.json(ledger);
  });
  vi.stubGlobal("fetch", fetcher);
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Novo lançamento" }));
  const form = within(screen.getByRole("dialog"));
  const type = form.getByLabelText("Tipo de lançamento");
  await user.selectOptions(type, "bill-payment");
  await user.type(form.getByRole("textbox", { name: /Descrição/ }), "Pagamento Gold");
  await user.type(form.getByRole("textbox", { name: /Valor/ }), "100,00");
  const due = form.getByLabelText(/Vencimento da fatura/);
  await user.type(due, financialDate());
  await user.click(form.getByRole("button", { name: "Salvar lançamento" }));
  await screen.findByText("Alteração salva.");
});

it("destaca o saldo selecionado e recolhe os detalhes e a projeção no Início", async () => {
  const ledger: Ledger = {
    instruments: [
      { id: "account", kind: "account", name: "Conta principal", included: true, balance: 300_000 },
      { id: "reserve", kind: "account", name: "Reserva", included: false, balance: 87_000 },
    ],
    bills: [],
    movements: [],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  const balance = await screen.findByRole("region", { name: "Saldo disponível hoje" });
  expect(within(balance).getAllByText(/R\$\s3\.000,00/)[0]).toBeVisible();
  const accounts = within(balance).getByText("Ver saldos por conta", { selector: "summary" });
  expect(accounts.closest("details")).not.toHaveAttribute("open");
  await user.click(accounts);
  expect(within(balance).getByText("Reserva")).toBeVisible();
  expect(within(balance).getByText(/Fora da projeção/)).toBeVisible();

  expect(screen.queryByText("Evolução do saldo")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Ver projeção completa" }));
  expect(screen.getByRole("img", { name: "Evolução do saldo projetado mês a mês" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Futuro", level: 1 })).toBeVisible();
  expect(screen.getByLabelText("Horizonte da projeção")).toBeVisible();
});

it("põe a compra conectada no início, identifica o responsável e mostra quatro áreas", async () => {
  const ledger: Ledger = {
    instruments: [{ id: "account", kind: "account", name: "Conta", included: true, balance: 300_000 }],
    bills: [],
    movements: [{ id: "automatic", instrumentId: "account", description: "Compra conectada", kind: "purchase",
      status: "posted", owner: "unknown", amount: 25_000, date: financialDate(), origin: "bank" }],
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
  // Já é novembro em UTC, mas ainda é outubro em Cuiabá.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-01T01:30:00Z"));
  expect(financialDate()).toBe("2026-10-31");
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
      ledger.bills[0].remainingReview = { amount: 0, on: financialDate(), reportedTotal: 245_771 };
      return new Response(null, { status: 204 });
    }
    return Response.json(ledger);
  }));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Conferir faturas" }));
  expect(screen.getByText("Restante em revisão").closest("details")).toHaveAttribute("open");
  await user.type(screen.getByRole("textbox", { name: /Valor em aberto no banco/ }), "0");
  await user.click(screen.getByRole("button", { name: "Confirmar valor em aberto" }));
  await screen.findByText("Alteração salva.");
  await user.click(screen.getByRole("button", { name: "Início" }));
  expect(screen.queryByRole("button", { name: "Conferir faturas" })).not.toBeInTheDocument();
});

it("identifica em um toque e desfaz sem registrar uma segunda compra", async () => {
  const ledger: Ledger = {
    instruments: [{ id: "cash", name: "Conta", kind: "account", included: true, balance: 20000 }],
    bills: [],
    people: [{ id: "person_pai", name: "Pai" }],
    movements: [
      {
        id: "pos",
        instrumentId: "cash",
        date: financialDate(),
        description: "Loja",
        paymentMethod: "debit",
        amount: 3000,
        kind: "purchase",
        owner: "unknown",
        status: "posted",
        origin: "bank",
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      if (init.method === "PUT") {
        expect(path).toBe("/api/ledger/movements/pos/decision");
        const body = JSON.parse(String(init.body));
        expect(body.expectedOwner).toBe(ledger.movements[0].owner);
        ledger.movements[0].owner = body.owner;
        return new Response(null, { status: 204 });
      }
      return Response.json(ledger);
    }),
  );
  const user = userEvent.setup();
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  await user.click(await screen.findByRole("button", { name: "Pai" }));
  await screen.findByText("Nenhuma compra a identificar.");
  expect(ledger.movements[0].owner).toBe("person_pai");
  await user.click(screen.getByRole("button", { name: "Desfazer identificação" }));
  await screen.findByRole("button", { name: "Pai" });
  expect(ledger.movements[0].owner).toBe("unknown");
});

it("centraliza avisos sem repetir o atalho de compras e abre as revisões de qualquer mês", async () => {
  const today = financialDate();
  const ledger: Ledger = {
    instruments: [{ id: "cash", name: "Conta", kind: "account", included: true, balance: 30_000 }],
    bills: [],
    movements: [
      { id: "unknown", instrumentId: "cash", date: today, kind: "purchase", owner: "unknown",
        description: "Padaria", amount: 1_000, status: "posted" },
      { id: "duplicate", instrumentId: "cash", date: "2020-01-01", kind: "expense", owner: "me",
        description: "Academia", amount: 2_000, status: "posted", review: "match" },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  const panel = await screen.findByRole("region", { name: "Pendências" });
  expect(screen.getAllByText(/Compras a identificar/)).toHaveLength(1);
  expect(within(panel).getByText("Possíveis duplicidades · 1")).toBeVisible();
  await user.click(within(panel).getByRole("button", { name: "Abrir revisões" }));
  expect(screen.getByRole("checkbox", { name: /conciliações pendentes/ })).toBeChecked();
  expect(screen.getByText("Academia")).toBeVisible();
  expect(screen.getByRole("button", { name: "São diferentes" })).toBeVisible();
  expect(screen.queryByText("Padaria")).not.toBeInTheDocument();
});

it("mantém a previsão do Início independente da simulação de repasses", async () => {
  const today = financialDate();
  const ledger: Ledger = {
    instruments: [{ id: "cash", name: "Conta", kind: "account", included: true, balance: 20_000 }],
    bills: [],
    movements: [
      { id: "bill", instrumentId: "cash", date: today, kind: "expense", owner: "me",
        description: "Manutenção", amount: 30_000, status: "planned" },
      { id: "pix", instrumentId: "cash", date: today, kind: "reimbursement", owner: "mother",
        description: "Pix combinado", amount: 15_000, status: "planned" },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(ledger)));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }} onLogout={async () => {}} />);
  const user = userEvent.setup();
  expect(await screen.findByText(/Risco de saldo negativo em/)).toHaveTextContent("-R$ 100,00");
  await user.click(screen.getByRole("button", { name: "Ver projeção completa" }));
  expect(screen.getAllByText("Manutenção")).toHaveLength(1);
  await user.click(screen.getByLabelText("Incluir repasses programados"));
  expect(screen.getByText("Saldo final").parentElement).toHaveTextContent("R$ 50,00");
  await user.click(screen.getByRole("button", { name: "Início" }));
  expect(screen.getByText("Saldo previsto no fim do mês").parentElement).toHaveTextContent("-R$ 100,00");
});

it("só lê o orçamento anterior ao revisar a importação e confirma com a revisão exibida", async () => {
  const previous = createEmptyState("2026-10");
  const local = createEmptyState("2026-11");
  const calls: string[] = [];
  let payload;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    if (path === "/api/ledger") return Response.json({ instruments: [], bills: [], movements: [] });
    if (path !== "/api/budget") throw new Error("Requisição inesperada");
    calls.push(init.method!);
    if (init.method === "GET") return Response.json({ state: previous, revision: 7, financeV2: true });
    payload = JSON.parse(String(init.body));
    return Response.json({ state: local, revision: 8, financeV2: true });
  }));
  render(<LedgerApp user={{ id: "test", name: "Teste", email: "teste@example.test" }}
    legacyBudget={local} onLogout={async () => {}} />);
  const user = userEvent.setup();
  await screen.findByText("Saldo disponível hoje");
  await user.click(screen.getByRole("button", { name: "Configurações" }));
  await user.click(screen.getByRole("button", { name: "Dados e backups" }));
  await user.click(screen.getByText("Importar dados da versão anterior"));
  expect(calls).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Revisar dados antigos deste navegador" }));
  const confirm = await screen.findByRole("button", { name: "Confirmar importação legada" });
  expect(calls).toEqual(["GET"]);
  await user.click(confirm);
  expect(calls).toEqual(["GET", "PUT"]);
  expect(payload).toEqual({ state: local, revision: 7 });
});
