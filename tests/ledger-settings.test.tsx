import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "./render";
import { LedgerApp } from "../src/components/LedgerApp";
import type { Ledger } from "../src/lib/ledger";

vi.mock("../src/lib/read-statement", () => ({
  readStatement: async () => ({
    digest: "a".repeat(64),
    rows: [{ date: "2026-12-01", description: "Padaria", value: -1500, ref: "id:1", purchase: false }],
  }),
}));

afterEach(() => vi.unstubAllGlobals());

async function openApp() {
  const ledger: Ledger = {
    instruments: [
      { id: "a", name: "Conta principal", kind: "account", included: true, balance: 190050 },
      { id: "b", name: "Conta digital", kind: "account", included: false, institution: "nubank" },
      { id: "c", name: "Gold", kind: "card", included: true, dueDay: 5 },
    ],
    bankSync: { enabled: true, checkedAt: null, sources: [{ institution: "nubank", status: "reconnect", providerUpdatedAt: null }] },
    bills: [], movements: [], devices: [{ id: "d", name: "iPhone pessoal" }],
  };
  const writes = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    if (path === "/api/ledger") return Response.json(ledger);
    const body = init.body && JSON.parse(String(init.body));
    writes(path, init.method, body);
    if (path.endsWith("/statements")) return Response.json(body.selected ? { count: 1 } :
      { preview: [{ status: "new", candidates: [] }] });
    if (path.endsWith("/selection")) ledger.instruments[0].included = body.included;
    if (path.endsWith("/devices")) return Response.json({ token: "exemplo-temporario" });
    if (path.endsWith("/devices/d")) ledger.devices = [];
    return new Response(null, { status: 204 });
  }));
  const user = userEvent.setup();
  render(<LedgerApp user={{ id: "test", name: "Ana Silva", email: "teste@example.test" }} onLogout={async () => {}} />);
  await screen.findByText("Saldo disponível hoje");
  const click = (name: string | RegExp) => user.click(screen.getByRole("button", { name }));
  return { click, user, writes };
}

it("abre os ajustes por assunto e devolve o foco à opção de origem no celular", async () => {
  const { click, user, writes } = await openApp();
  await click("Configurações");
  const nav = screen.getByRole("navigation", { name: "Ajustes" });
  expect(within(nav).getAllByRole("button")).toHaveLength(9);
  expect(screen.queryByText("Novo lançamento")).not.toBeInTheDocument();
  expect(screen.queryByText("Conta principal")).not.toBeInTheDocument();
  await click("Contas e cartões");
  expect(screen.getByText("Gold")).toBeVisible();
  expect(screen.getByRole("switch", { name: "Incluir Conta principal no saldo" })).toBeChecked();
  await user.click(screen.getByRole("switch", { name: "Incluir Conta principal no saldo" }));
  expect(writes).toHaveBeenCalledWith("/api/ledger/instruments/a/selection", "PUT", { included: false });
  await click("Voltar a Configurações");
  expect(screen.getByRole("button", { name: "Contas e cartões" })).toHaveFocus();
  await click("Minha conta");
  expect(screen.getByRole("button", { name: "Alterar senha" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Sair da conta" })).toBeVisible();
});

it("abre a conexão bancária diretamente pelo aviso do Início", async () => {
  const { click, writes } = await openApp();
  await click(/Bancos ·/);
  expect(screen.getByRole("heading", { name: "Conexões bancárias" })).toBeVisible();
  await click("Consultar novamente");
  expect(writes).toHaveBeenCalledWith("/api/ledger/consult", "POST", undefined);
});

it("mantém instruções do iPhone recolhidas, oculta a chave ao sair e exige confirmação para revogar", async () => {
  const { user, click, writes } = await openApp();
  await click("Configurações");
  await click("Atalhos do iPhone");
  expect(screen.getByText("Como configurar no iPhone").closest("details")).not.toHaveAttribute("open");
  await user.type(screen.getByLabelText(/Nome do dispositivo/), "iPhone novo");
  await click("Gerar chave");
  expect(await screen.findByText("exemplo-temporario")).toBeVisible();
  await click("Voltar a Configurações");
  await click("Atalhos do iPhone");
  expect(screen.queryByText("exemplo-temporario")).not.toBeInTheDocument();
  await click("Revogar acesso de iPhone pessoal");
  expect(writes).toHaveBeenCalledTimes(1);
  await click("Cancelar");
  await click("Revogar acesso de iPhone pessoal");
  await click("Confirmar revogação");
  expect(writes).toHaveBeenLastCalledWith("/api/ledger/devices/d", "DELETE", undefined);
});

it("só mostra a confirmação de gravação depois de importar o extrato", async () => {
  const { user, click, writes } = await openApp();
  await click("Configurações");
  await click("Importar extrato");
  await user.upload(screen.getByLabelText("Selecionar extrato"), new File([""], "dezembro.csv", { type: "text/csv" }));
  expect(await screen.findByText("Prévia do extrato")).toBeVisible();
  expect(screen.getByText("dezembro.csv")).toBeVisible();
  expect(screen.queryByText("Alteração salva.")).not.toBeInTheDocument();
  await click("Confirmar importação (1)");
  expect(await screen.findByText("Alteração salva.")).toBeVisible();
  expect(screen.queryByText("Prévia do extrato")).not.toBeInTheDocument();
  expect(writes).toHaveBeenLastCalledWith("/api/ledger/statements", "POST",
    expect.objectContaining({ instrumentId: "a", selected: [0] }));
});
