import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, NativeSelect, Switch, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
  Bell, Check, ChevronLeft, ChevronRight, CreditCard, Database, Download, FileInput, Landmark,
  Plus, RefreshCw, Smartphone, Tags, Users, Wallet,
} from "lucide-react";
import { fetchBudget, serverPersistence, type AuthUser } from "../lib/api";
import { bankNames } from "../lib/bank-feed";
import { dateLabel, parseMoney } from "../lib/finance";
import { financialDate, type calculateLedger, type Instrument, type Ledger } from "../lib/ledger";
import type { LoadedBudget } from "../lib/persistence";
import type { State } from "../lib/types";
import { parseBackup } from "../lib/validation";
import { AccountPanel } from "./AccountPanel";
import { Devices, Preferences, Rules, Statements, type SettingsActions } from "./AutomationSettings";
import { formatAmount, instrumentOptions, peopleOptions, type Write } from "./LedgerForms";
import "../ui/ledger-settings.css";

const groups = [
  { title: "Meu dinheiro", items: [
    { id: "accounts", label: "Contas e cartões", icon: Wallet },
    { id: "people", label: "Pessoas", icon: Users },
    { id: "banks", label: "Conexões bancárias", icon: Landmark },
  ] },
  { title: "Automação", items: [
    { id: "devices", label: "Atalhos do iPhone", icon: Smartphone },
    { id: "rules", label: "Regras de categoria", icon: Tags },
    { id: "alerts", label: "Avisos", icon: Bell },
  ] },
  { title: "Dados", items: [
    { id: "statements", label: "Importar extrato", icon: FileInput },
    { id: "data", label: "Dados e backups", icon: Database },
  ] },
] as const;
const items = groups.flatMap(group => [...group.items]);
export type SettingsSection = "profile" | (typeof items)[number]["id"];
type Overview = ReturnType<typeof calculateLedger>;
type SettingsProps = {
  user: AuthUser; onLogout: () => Promise<void>; ledger: Ledger; overview: Overview;
  write: Write; openInstrument: () => void; legacyBudget?: State | null; refresh: () => Promise<void>;
  section: SettingsSection | null; select: (section: SettingsSection | null) => void;
};

function initials(name: string) {
  const words = name.trim().split(/\s+/);
  return (words[0].slice(0, 1) + (words.length > 1 ? words.at(-1)!.slice(0, 1) : "")).toLocaleUpperCase("pt-BR");
}

export function SettingsView(props: SettingsProps) {
  const { user, ledger, section, select } = props;
  const wide = useMediaQuery("(min-width: 850px)", undefined, { getInitialValueInEffect: false });
  const active = section ?? (wide ? "accounts" : null);
  const menu = useRef<HTMLElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const previous = useRef(section);
  useLayoutEffect(() => {
    if (section) {
      detail.current?.focus({ preventScroll: true });
    } else if (previous.current) {
      const button = menu.current?.querySelector<HTMLButtonElement>(`[data-section="${previous.current}"]`);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: "nearest" });
    }
    previous.current = section;
  }, [section]);

  const devices = ledger.devices?.length ?? 0;
  const sources = ledger.bankSync?.enabled ? ledger.bankSync.sources : [];
  const needsReview = sources.some(s => s.status !== "ready" && s.status !== "pending");
  const hints: Partial<Record<SettingsSection, string | number>> = {
    people: peopleOptions(ledger).length - 1,
    accounts: ledger.instruments.filter(i => !i.replacementId).length || undefined,
    banks: needsReview ? "Revisar" : sources.some(s => s.status === "pending") ? "Em consulta" : sources.length ? "Ativas" : undefined,
    devices: devices > 0 ? devices + (devices === 1 ? " aparelho" : " aparelhos") : undefined,
    rules: ledger.rules?.length || undefined,
  };
  const item = items.find(i => i.id === active);
  return <div className="settings">
    {(wide || !section) && <h1>Configurações</h1>}
    <div className="settings-layout">
      {(wide || !section) && <nav className="settings-menu" aria-label="Ajustes" ref={menu}>
        <button type="button" data-section="profile" className="settings-profile" aria-label="Minha conta"
          aria-current={active === "profile" ? "page" : undefined} onClick={() => select("profile")}>
          <span className="settings-avatar" aria-hidden="true">{initials(user.name)}</span>
          <span><strong>{user.name}</strong><small>Minha conta e segurança</small></span>
          <ChevronRight size={19} aria-hidden="true" />
        </button>
        {groups.map(group => <div key={group.title} className="settings-group">
          <h2>{group.title}</h2>
          <div className="settings-links">{group.items.map(({ id, label, icon: Icon }) =>
            <button type="button" key={id} data-section={id} aria-label={label} aria-describedby={hints[id] != null ? `hint-${id}` : undefined}
              aria-current={active === id ? "page" : undefined} onClick={() => select(id)}>
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
              {hints[id] != null && <small id={`hint-${id}`} className={id === "banks" && needsReview ? "settings-warning" : ""}>{hints[id]}</small>}
              <ChevronRight size={17} aria-hidden="true" />
            </button>)}
          </div>
        </div>)}
      </nav>}
      {active && <div className="settings-detail" ref={detail} tabIndex={-1} role="region" aria-label={item?.label ?? "Minha conta"}>
        {!wide && <button type="button" className="settings-back" aria-label="Voltar a Configurações" onClick={() => select(null)}>
          <ChevronLeft size={19} aria-hidden="true" /> Configurações
        </button>}
        {active === "profile" ? <AccountPanel user={user} onLogout={props.onLogout} /> : item &&
          <section className="settings-sheet">
            <div className="settings-heading">
              <span><item.icon size={22} aria-hidden="true" /></span>
              {wide ? <h2>{item.label}</h2> : <h1>{item.label}</h1>}
            </div>
            <SettingsContent key={active} {...props} section={active} />
          </section>}
      </div>}
    </div>
  </div>;
}

function SettingsContent(props: SettingsProps & { section: SettingsSection }) {
  const { ledger, section, write, overview, openInstrument, refresh } = props;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível concluir."); }
    finally { setBusy(false); }
  }
  const actions = { ledger, write, run, busy };
  return <div className="settings-content">
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {section === "accounts" && <Accounts {...actions} overview={overview} openInstrument={openInstrument} />}
    {section === "people" && <People {...actions} />}
    {section === "banks" && <Banks {...actions} refresh={refresh} />}
    {section === "devices" && <Devices {...actions} />}
    {section === "rules" && <Rules {...actions} />}
    {section === "statements" && <Statements {...actions} />}
    {section === "alerts" && <Preferences {...actions} />}
    {section === "data" && <Backups {...actions} user={props.user} legacyBudget={props.legacyBudget} refresh={refresh} />}
  </div>;
}

function Accounts({ ledger, overview, write, busy, run, openInstrument }: SettingsActions & Pick<SettingsProps, "overview" | "openInstrument">) {
  const cards = ledger.instruments.filter(i => i.kind === "card");
  return <>
    <p>Ative as contas que entram no saldo disponível e nas projeções.</p>
    {overview.accounts.length > 0 && <div>
      <h3>Contas</h3>
      {overview.accounts.map(account => <div className="settings-account" key={account.id}>
        <div className="settings-row">
          <span><strong>{account.name}</strong>
            <small>{account.balanceOn ? "Saldo em " + dateLabel(account.balanceOn) : account.institution ? "Sem data de referência" : "Controle manual"}
              {account.stale && " · Dados desatualizados ou incompletos"}</small>
          </span>
          <strong>{formatAmount(account.amount)}</strong>
          <Switch checked={account.included} aria-label={`Incluir ${account.name} no saldo`}
            disabled={busy || !!account.replacementId} size="md" onChange={event => {
              const included = event.currentTarget.checked;
              void run(() => write(`/ledger/instruments/${encodeURIComponent(account.id)}/selection`, "PUT", { included }));
            }} />
        </div>
        {!account.institution && !account.replacementId && <ManualBalance account={account} write={write} />}
      </div>)}
    </div>}
    {cards.length > 0 && <div>
      <h3>Cartões</h3>
      {cards.map(card => <div key={card.id} className="settings-row">
        <CreditCard size={20} aria-hidden="true" />
        <span><strong>{card.name}</strong><small>{card.institution ? bankNames[card.institution] : "Controle manual"}</small></span>
        {card.dueDay && <small>Vence dia {card.dueDay}</small>}
      </div>)}
    </div>}
    {overview.selectionRequired && <Alert color="yellow">
      A conta antiga pode corresponder a um dos bancos conectados. Vincule as contas ou confirme que os saldos são separados.
      <Button variant="light" disabled={busy}
        onClick={() => void run(() => write("/ledger/instruments/legacy-account/selection", "PUT", { included: true, confirmIndependent: true }))}>
        Confirmar conta legada independente
      </Button>
    </Alert>}
    {ledger.instruments.filter(item => item.legacy).map(item => <LegacyLink key={item.id} instrument={item}
      options={ledger.instruments.filter(option => !option.legacy && option.kind === item.kind)} write={write} />)}
    <Button leftSection={<Plus size={17} />} onClick={openInstrument}>Cadastrar conta ou cartão</Button>
  </>;
}

function People({ ledger, run, write, busy }: SettingsActions) {
  const [name, setName] = useState("");
  return <>
    <p>Cadastre as pessoas com quem você divide compras e acompanha repasses.</p>
    <div>{peopleOptions(ledger).slice(1).map(person => <div className="settings-row" key={person.value}>
      <span className="settings-avatar" aria-hidden="true">{initials(person.label)}</span>
      <span>{person.label}</span>
    </div>)}</div>
    <form className="ledger-form" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        await write("/ledger/people", "POST", { name });
        setName("");
      });
    }}>
      <TextInput label="Nome da pessoa" value={name} onChange={event => setName(event.currentTarget.value)} maxLength={60} required />
      <Button leftSection={<Plus size={17} />} type="submit" loading={busy}>Adicionar pessoa</Button>
    </form>
  </>;
}

function Banks({ ledger, write, run, busy, refresh }: SettingsActions & Pick<SettingsProps, "refresh">) {
  const sync = ledger.bankSync;
  const linked = ledger.instruments.filter(i => i.institution);
  const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Cuiaba" });
  return <>
    {sync?.enabled && <p>Última consulta · {sync.checkedAt ? date.format(new Date(sync.checkedAt)) : "Em andamento"}</p>}
    {!!sync?.sources.length && <div>{sync.sources.map(source => <div className="settings-row" key={source.institution}>
      <span><strong>{bankNames[source.institution]}</strong>
        {source.providerUpdatedAt && <small>Dados de {date.format(new Date(source.providerUpdatedAt))}</small>}
      </span>
      {source.status === "ready" ? <small className="settings-ok"><Check size={14} /> Consulta concluída</small> :
        <small className="settings-warning">{source.status === "reconnect" ? "Renove o consentimento no Pluggy Passport" :
          source.status === "pending" ? "Em consulta" : "Consulta incompleta ou indisponível"}</small>}
    </div>)}</div>}
    {linked.length ? <div>
      <h3>Contas e cartões conectados</h3>
      {linked.map(item => <div key={item.id} className="settings-row"><span>{item.name}</span>
        <small>{item.sync === "ready" ? "Sincronizado" : item.sync === "partial" ? "Dados incompletos" : "Indisponível"}</small>
      </div>)}
    </div> : <p>Nenhuma conexão sincronizada.</p>}
    {sync?.enabled ? <>
      <p>O banco pode levar algum tempo para atualizar os dados. Aguarde um minuto entre consultas.</p>
      <Button leftSection={<RefreshCw size={17} />} loading={busy} onClick={() => void run(() => write("/ledger/consult", "POST"))}>Consultar novamente</Button>
    </> : <Button variant="light" onClick={() => void refresh()}>Atualizar leitura</Button>}
  </>;
}

function Backups({ ledger, run, busy, user, legacyBudget, refresh }: SettingsActions & Pick<SettingsProps, "user" | "legacyBudget" | "refresh">) {
  const [legacyImport, setLegacyImport] = useState<{ state: State; current: LoadedBudget } | null>(null);
  async function prepareLegacyImport(source: File | State) {
    setLegacyImport(null);
    await run(async () => {
      const state = source instanceof File ? parseBackup(await source.text()) : source;
      const current = await fetchBudget(user.id);
      setLegacyImport({ state, current });
    });
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(ledger, null, 2)], { type: "application/json;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `controle-renda-movimentacoes-${financialDate()}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <>
      <p>Exporte as movimentações em JSON para consulta. O backup restaurável completo é feito no servidor.</p>
      <Button leftSection={<Download size={17} />} onClick={download}>Exportar movimentações</Button>
      <details className="ledger-disclosure"><summary>Importar dados da versão anterior</summary><div className="ledger-form">
        <label className="settings-file">Selecionar backup legado <input type="file" disabled={busy} accept=".json,application/json" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void prepareLegacyImport(file);
        }} /></label>
        {legacyBudget && <Button variant="light" disabled={busy} onClick={() => void prepareLegacyImport(legacyBudget)}>Revisar dados antigos deste navegador</Button>}
        {legacyImport && <Alert color="yellow">
          A importação contém {legacyImport.state.entries.length} lançamentos e substitui o orçamento da versão anterior,
          que contém {legacyImport.current.state.entries.length} lançamentos.
          <div className="ledger-inline">
            <Button color="orange" disabled={busy} onClick={() => void run(async () => {
              const { current, state } = legacyImport;
              await serverPersistence(current, user.id).save(state, current.snapshot);
              setLegacyImport(null);
              await refresh();
            })}>Confirmar importação legada</Button>
            <Button variant="subtle" onClick={() => setLegacyImport(null)}>Cancelar</Button>
          </div>
        </Alert>}
      </div></details>
  </>;
}

function ManualBalance({ account, write }: { account: Instrument; write: Write }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const value = String(new FormData(element).get("balance") ?? "").trim();
    const balance = parseMoney(value.replace(/^-/, ""));
    if (balance === null) { setError("Informe o saldo de hoje."); return; }
    setBusy(true);
    setError("");
    try {
      await write(`/ledger/instruments/${encodeURIComponent(account.id)}/balance`, "PUT", { balance: value.startsWith("-") ? -balance : balance });
      element.reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível atualizar.");
    } finally {
      setBusy(false);
    }
  }
  return <details>
    <summary aria-label={`Atualizar saldo de ${account.name}`}>Atualizar saldo</summary>
    <form className="ledger-form" onSubmit={(event) => void save(event)}>
      <TextInput label="Saldo atual (R$)" name="balance" inputMode="decimal" required />
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <Button variant="light" type="submit" loading={busy}>Confirmar saldo de agora</Button>
    </form>
  </details>;
}

function LegacyLink({ instrument, options, write }: { instrument: Instrument; options: Instrument[]; write: Write }) {
  const [selection, setSelection] = useState<string | undefined>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const value = selection ?? instrument.replacementId ?? "";
  if (!options.length) return null;
  async function save() {
    setBusy(true);
    setError("");
    try {
      await write(`/ledger/instruments/${instrument.id}/legacy-link`, "PUT", { replacement: value || null });
      setSelection(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível vincular.");
    } finally {
      setBusy(false);
    }
  }
  return <details>
    <summary>Vincular {instrument.name.toLocaleLowerCase("pt-BR")}</summary>
    <div className="ledger-form">
      <p>Escolha um destino somente se os registros legados pertencem a ele. A origem continua preservada no histórico.</p>
      <NativeSelect label="Destino dos registros legados" value={value} onChange={(event) => setSelection(event.currentTarget.value)}
        data={[{ value: "", label: "Manter controle separado" }, ...instrumentOptions(options)]} />
      <Button variant="light" disabled={value === (instrument.replacementId ?? "")} loading={busy} onClick={() => void save()}>Confirmar vínculo</Button>
      {error && <Alert color="red" role="alert">{error}</Alert>}
    </div>
  </details>;
}
