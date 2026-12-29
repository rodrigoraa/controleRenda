import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, Checkbox, NativeSelect, Radio, TextInput } from "@mantine/core";
import { CalendarDays, ChevronLeft, ChevronRight, CreditCard, House, List, Plus, Settings, Wallet } from "lucide-react";
import { SettingsView, type SettingsSection } from "./LedgerSettings";
import { alerts, alertLabels, pixSuggestions } from "../lib/automation";
import { personName } from "../lib/people";
import { apiRequest, type AuthUser } from "../lib/api";
import { bankNames } from "../lib/bank-feed";
import { addMonths, dateLabel, money, monthLabel, monthOf, parseMoney, shortDate } from "../lib/finance";
import { calculateLedger, canDeleteMovement, canEditMovementDate, financialDate, type Ledger, type Movement } from "../lib/ledger";
import type { DeleteScope } from "../lib/entry-editing";
import type { Owner, State } from "../lib/types";
import { originLabels, movementOrigin } from "../lib/statement-summary";
import { StatementSummary } from "./StatementSummary";
import { ThemeToggle } from "../ui/theme";
import { Modal } from "./Modal";
import { EditMovementDate, formatAmount, instrumentOptions, movementName, NewInstrument, NewMovement, peopleOptions, PurchaseSimulation, statusName, type Write } from "./LedgerForms";
import "../ui/ledger.css";

const tabs = [
  { id: "home", label: "Início", icon: House },
  { id: "movements", label: "Movimentações", icon: List },
  { id: "cards", label: "Cartões", icon: CreditCard },
  { id: "future", label: "Futuro", icon: CalendarDays },
] as const;
type View = typeof tabs[number]["id"] | "settings";
type Overview = ReturnType<typeof calculateLedger>;

function MonthNavigation({ month, previous, next }: { month: string; previous?: () => void; next?: () => void }) {
  return <div className="ledger-month-heading">
    <h2 id="ledger-selected-month" aria-live="polite">{month ? monthLabel(month) : "Todos os meses"}</h2>
    <div className="ledger-month-nav" role="group" aria-label="Navegação por mês">
      <button className="ledger-icon" type="button" aria-label="Mês anterior" title="Mês anterior"
        disabled={!previous} onClick={previous}>
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <button className="ledger-icon" type="button" aria-label="Próximo mês" title="Próximo mês"
        disabled={!next} onClick={next}>
        <ChevronRight size={20} aria-hidden="true" />
      </button>
    </div>
  </div>;
}

export function LedgerApp({ user, onLogout, legacyBudget }: {
  user: AuthUser; onLogout: () => Promise<void>; legacyBudget?: State | null;
}) {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [page, setPage] = useState<View>("home");
  const [dialog, setDialog] = useState<"movement" | "instrument" | null>(null);
  const [removing, setRemoving] = useState<Movement | null>(null);
  const [horizon, setHorizon] = useState<3 | 6 | 12>(6);
  const [withRepayments, setWithRepayments] = useState(false);
  const [monthIndex, setMonthIndex] = useState(0);
  const [error, setError] = useState("");
  const [queueLimit, setQueueLimit] = useState(6);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [undo, setUndo] = useState<{id:string; owner:string} | null>(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const request = useRef(0);
  const today = financialDate();

  const refresh = useCallback(async () => {
    const generation = ++request.current;
    try {
      const snapshot = await apiRequest<Ledger>("/ledger", "GET", undefined, user.id);
      if (generation === request.current) {
        setLedger(snapshot);
        setError("");
      }
    } catch (failure) {
      if (generation === request.current) setError(failure instanceof Error ? failure.message : "Falha ao carregar.");
    }
  }, [user.id]);
  useEffect(() => {
    void refresh();
    const updateVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const interval = window.setInterval(updateVisible, 60_000);
    window.addEventListener("focus", updateVisible);
    return () => {
      request.current++;
      window.clearInterval(interval);
      window.removeEventListener("focus", updateVisible);
    };
  }, [refresh]);

  const opened = useRef(false);
  useEffect(()=>{
    if (ledger && location.hash==="#identificar" && !opened.current){
      document.getElementById("identificar")?.scrollIntoView();
      opened.current=true;
    }
  },[ledger]);
  const includeRepayments = page === "future" && withRepayments;
  const overview = useMemo(() => ledger && calculateLedger(ledger, today, horizon, includeRepayments),
    [ledger, today, horizon, includeRepayments]);
  const write: Write = async <T,>(path: string, method: "POST" | "PUT" | "DELETE", payload?: unknown) => {
    setSaving(true);
    setNotice("");
    try {
      const result = await apiRequest<T>(path, method, payload, user.id);
      // The same endpoint returns a read-only preview before the user confirms an import.
      if (path === "/ledger/statements" && result && typeof result === "object" && "preview" in result) return result;
      await refresh();
      if (path === "/ledger/people" && (payload as {movementId?:string}).movementId)
        setUndo({ id: (payload as {movementId:string}).movementId, owner: (result as {id:string}).id });
      setNotice(path === "/ledger/consult" ? "Consulta solicitada." : "Alteração salva.");
      return result;
    } finally {
      setSaving(false);
    }
  };
  const decide = async (row: Movement, value: Record<string, unknown>) => {
    try {
      if (value.owner && row.kind==="purchase") value.expectedOwner=row.owner;
      await write(`/ledger/movements/${encodeURIComponent(row.id)}/decision`, "PUT", value);
      if (row.kind === "purchase" && typeof value.owner === "string")
        setUndo(row.owner === "unknown" ? {id:row.id, owner:value.owner} : null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível salvar a decisão.");
    }
  };
  useEffect(() => {
    if (page !== "settings" || !notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice, page]);
  const destination = useRef<"reviews" | { bill: string } | undefined>(undefined);
  useEffect(() => {
    const target = destination.current;
    if (!target) return;
    destination.current = undefined;
    const panel = target === "reviews"
      ? document.querySelector("details[data-movement-review]")
      : document.getElementById(`bill-${target.bill}`);
    if (panel instanceof HTMLDetailsElement) {
      panel.open = true;
      panel.scrollIntoView?.({ block: "start" });
    }
  }, [page]);
  const go = (next: View, target?: "reviews" | { bill: string }) => {
    destination.current = target;
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    setReviewOnly(target === "reviews");
    setPage(next);
    setNotice("");
  };
  const openSettings = (section: SettingsSection | null = null) => {
    setSettingsSection(section);
    go("settings");
  };
  const notices = new Set(ledger && overview ? alerts(ledger, overview, today).map(item => item.key) : []);
  const reviews = ledger?.movements.filter(row => row.review && row.status !== "cancelled" && !row.linkedTo) ?? [];
  const duplicates = reviews.filter(row => row.review === "match").length;
  const billReviews = overview?.billsAwaitingReview ?? [];
  const reviewBills = billReviews.length > 0 &&
    <button className="ledger-link" onClick={() => go("cards", { bill: billReviews[0].id })}>Conferir faturas</button>;
  const projected = overview?.months[monthIndex] ?? overview?.months[0];
  const currentMonthSelected = monthIndex === 0;
  const monthNavigation = projected && overview && <MonthNavigation month={projected.month}
    previous={currentMonthSelected ? undefined : () => setMonthIndex(monthIndex - 1)}
    next={monthIndex === overview.months.length - 1 ? undefined : () => setMonthIndex(monthIndex + 1)} />;
  const nav = <nav aria-label="Áreas principais" className="ledger-nav">
    {tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={page === id ? "page" : undefined} onClick={() => go(id)}>
      <Icon size={18} aria-hidden="true" /><span>{label}</span>
    </button>)}
  </nav>;
  return <div className="ledger-app">
    <header className="ledger-header">
      <div className="ledger-header-inner">
        <button type="button" className="ledger-brand" onClick={() => go("home")} aria-label="Controle Renda, início">
          <span><Wallet size={19} aria-hidden="true" /></span>Controle <strong>Renda</strong>
        </button>
        {nav}
        <div className="ledger-header-actions">
          <ThemeToggle />
          <button type="button" className="ledger-icon" aria-label="Configurações" aria-current={page === "settings" ? "page" : undefined} onClick={() => openSettings()}><Settings size={22} /></button>
        </div>
      </div>
    </header>
    <main className={page === "settings" ? "ledger-main settings-main" : "ledger-main"} aria-busy={!ledger && !error}>
      {page !== "settings" && <div className="ledger-page-heading">
        <div>
          {page !== "home" && <p>Controle Renda</p>}
          <h1>{tabs.find((tab) => tab.id === page)?.label}</h1>
        </div>
        {ledger && <Button leftSection={<Plus size={17} />} onClick={() => setDialog("movement")}>Novo lançamento</Button>}
      </div>}
      {error && <Alert color="red" role="alert">
        {error} <button className="ledger-link" type="button" onClick={() => void refresh()}>Atualizar dados</button>
      </Alert>}
      {notice && <p className="ledger-notice" role="status">{notice}</p>}
      {!ledger && !error && <p role="status">Carregando controle financeiro…</p>}
      {ledger && overview && <>
        {page === "home" && !ledger.instruments.some((item) => item.kind === "account") && <Alert>
          Cadastre uma conta para informar seu saldo inicial.{" "}
          <button className="ledger-link" type="button" onClick={() => setDialog("instrument")}>Cadastrar conta</button>
        </Alert>}
        {page==="home" && overview.accounts.some(item=>item.institution && !item.included) && <details className="ledger-disclosure"><summary>Contas fora do saldo</summary>
          <p>Confira em Configurações se as contas conectadas são as mesmas que você cadastrou manualmente antes de somá-las.</p>
          <button className="ledger-link" onClick={() => openSettings("accounts")}>Revisar contas</button></details>}
        {page !== "settings" && overview.selectionRequired && <Alert color="yellow">
          A conta legada pode representar o saldo de um banco conectado. Em Configurações, vincule a conta correspondente ou confirme que os saldos são separados.
        </Alert>}
        {page === "home" && (overview.accounts.some((account) => account.included && account.stale) ||
          ledger.bankSync?.sources.some((item) => item.status !== "ready")) &&
          <Alert color="yellow">Há contas com dados bancários desatualizados ou incompletos. Confira a data no saldo de cada conta.</Alert>}
        {page === "future" && duplicates > 0 && <Alert color="yellow">
          Possíveis duplicidades podem alterar a projeção.{" "}
          <button className="ledger-link" onClick={() => go("movements", "reviews")}>Revisar movimentações</button>
        </Alert>}
        {page === "future" && reviewBills && <Alert color="yellow">
          A projeção fica incompleta até a revisão.{" "}
          {reviewBills}
        </Alert>}
        {page === "home" && projected && <>
          <section className="ledger-panel ledger-balance" aria-labelledby="ledger-balance-title">
            <h2 id="ledger-balance-title">{currentMonthSelected
              ? "Saldo disponível hoje" : `Saldo previsto no fim de ${monthLabel(projected.month)}`}</h2>
            <strong className="ledger-balance-amount">{formatAmount(currentMonthSelected ? overview.available : projected.closing)}</strong>
            {currentMonthSelected ? overview.accounts.length > 0 &&
              <details className="ledger-disclosure ledger-balance-accounts">
                <summary>Ver saldos por conta</summary>
                <AccountList accounts={overview.accounts} />
              </details>
              : <span className="ledger-balance-accounts">Saldo inicial · {formatAmount(projected.opening)}</span>}
            {projected.lowest !== null && projected.lowest < 0 && !ledger.muted?.includes("balance") &&
              <strong className="ledger-risk">Risco de saldo negativo em {dateLabel(projected.lowestOn)} · {money(projected.lowest)}</strong>}
          </section>
          <section aria-labelledby="ledger-selected-month">
            {monthNavigation}
            <div className={currentMonthSelected ? "ledger-metrics" : "ledger-metrics ledger-metrics-projected"} key={projected.month}>
              {!currentMonthSelected ? <SummaryMetric label="Receitas previstas" amount={projected.inflows} /> :
                <Metric label="Meus gastos no mês" amount={overview.personal}>
                  <p>Por data de compra, com estornos descontados.</p>
                  <dl className="ledger-results">
                    <div><dt>De outras pessoas</dt><dd>{money(overview.spent - overview.personal - overview.unassigned)}</dd></div>
                    <div><dt>A identificar</dt><dd>{money(overview.unassigned)}</dd></div>
                    <div><dt>Total de todos</dt><dd>{money(overview.spent)}</dd></div>
                  </dl>
                  <ul className="ledger-simple-list">{overview.spending.filter(row => row.owner === "me").map(row =>
                    <li key={row.id}>{row.description}<strong>{money(row.kind === "refund" ? -row.amount : row.amount)}</strong></li>)}</ul>
                </Metric>}
              <SummaryMetric label={currentMonthSelected ? "A pagar neste mês" : "Despesas previstas"}
                amount={projected.incomplete ? null : projected.outflows} />
              {currentMonthSelected && <Metric label="A receber de outras pessoas" amount={overview.receivable}>
                {overview.receivables.length === 0 && <p>Nenhum repasse a receber.</p>}
                {overview.receivables.map((row) => <details key={row.person}>
                  <summary>{peopleOptions(ledger).find((person) => person.value === row.person)?.label} · {money(row.outstanding)}</summary>
                  <p>Compras após estornos {money(row.owed)} · Repasses recebidos {money(row.received)}</p>
                  <p>Total {money(row.total)} · Débito / à vista {money(row.debit)} · Crédito {money(row.credit)} · Parcelas a vencer {money(row.future)}</p>
                  {row.byDue.map(([due,amount])=><p key={due}>{due ? dateLabel(due) : "Sem vencimento"} · {money(amount)}</p>)}
                  <MovementList rows={row.items} ledger={ledger} decide={decide} disabled={saving} readOnly />
                </details>)}
              </Metric>}
              {currentMonthSelected && <SummaryMetric label="Saldo previsto no fim do mês" amount={projected.closing} />}
            </div>
            {!currentMonthSelected && projected.incomplete && <Alert color="yellow">Projeção incompleta. {reviewBills}</Alert>}
            <button className="ledger-link" type="button" onClick={() => go("future")}>Ver projeção completa</button>
          </section>
          {currentMonthSelected && <div className="ledger-columns">
            <section className="ledger-panel" id="identificar" aria-labelledby="pending-title">
              <h2 id="pending-title">Pendências</h2>
              <small>Todos os meses</small>
              {reviewBills && <div className="ledger-task">
                <span>Faturas em revisão · {billReviews.length}<small>Projeção incompleta</small></span>
                {reviewBills}
              </div>}
              {reviews.length > 0 && <div className="ledger-task">
                <span>Movimentações a revisar · {reviews.length}
                  {duplicates > 0 && <small>Possíveis duplicidades · {duplicates}</small>}</span>
                <button className="ledger-link" onClick={() => go("movements", "reviews")}>Abrir revisões</button>
              </div>}
              {notices.has("repayments") && <button className="ledger-link" onClick={() => {
                const panel = document.getElementById("receber") as HTMLDetailsElement | null;
                if (panel) { panel.open = true; panel.scrollIntoView?.({ block: "center" }); }
              }}>{alertLabels.repayments} · {overview.receivables.filter(item => item.outstanding > 0).length}</button>}
              {undo && ledger.movements.some(r=>r.id===undo.id && r.owner===undo.owner) &&
                <Button variant="light" disabled={saving} onClick={()=>void decide(ledger.movements.find(r=>r.id===undo.id)!,{owner:"unknown",expectedOwner:undo.owner})}>Desfazer identificação</Button>}
              {pixSuggestions(ledger, overview).map(({row,person})=><div key={row.id}>
                <p>{row.description} · {money(row.amount)}</p>
                <Button variant="light" disabled={saving} onClick={()=>void decide(row,{kind:"reimbursement",owner:person})}>Confirmar repasse de {personName(ledger.people,person)}</Button>
              </div>)}
              {overview.pendingOwner.length > 0 && <h3>Compras a identificar · {overview.pendingOwner.length}</h3>}
              {overview.pendingOwner.length ? <MovementList quick rows={overview.pendingOwner.slice(0, queueLimit)} ledger={ledger} decide={decide} disabled={saving} write={write} />
                : <p>Nenhuma compra a identificar.</p>}
              {overview.pendingOwner.length>queueLimit && <Button variant="subtle" onClick={()=>setQueueLimit(queueLimit+12)}>Ver mais ({overview.pendingOwner.length-queueLimit})</Button>}
              <button className="ledger-link" type="button" onClick={() => go("movements")}>Ver movimentações</button>
            </section>
            <div className="ledger-home-details">
              {ledger.bankSync?.enabled && <button className="ledger-link" onClick={() => openSettings("banks")}>
                Bancos · {notices.has("reconnect") ? alertLabels.reconnect : ledger.bankSync.sources.some(s => s.status !== "ready")
                  ? "Verificar conexão" : ledger.bankSync.checkedAt ? "Consulta " + new Date(ledger.bankSync.checkedAt).toLocaleTimeString("pt-BR", {hour:"2-digit",minute:"2-digit"}) : "Consultando"}
              </button>}
              {!reviewBills && overview.bills.some(b => b.outstanding > 0) &&
                <button className="ledger-panel ledger-open-bills" onClick={() => go("cards")}>
                  {notices.has("bills") ? "Ver faturas próximas" : "Ver faturas em aberto"} <ChevronRight size={18} aria-hidden="true" />
                </button>}
              <details className="ledger-panel ledger-disclosure">
                <summary>Compras recentes</summary>
                <MovementList ledger={ledger} decide={decide} disabled={saving} readOnly rows={ledger.movements
                  .filter((row) => row.kind === "purchase" && !row.linkedTo && row.status !== "cancelled" && row.date <= today)
                  .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6)} />
              </details>
            </div>
          </div>}
        </>}
        {page === "movements" && <Movements review={reviewOnly} setReview={setReviewOnly} ledger={ledger} decide={decide} disabled={saving} today={today} write={write} onDelete={setRemoving} />}
        {page === "cards" && <Cards ledger={ledger} overview={overview} decide={decide} disabled={saving} today={today} write={write} onDelete={setRemoving} />}
        {page === "future" && projected && <>
          <div className="ledger-inline ledger-projection-controls">
            <NativeSelect label="Horizonte da projeção" value={horizon} onChange={(event) => {
              const nextHorizon = Number(event.currentTarget.value) as 3 | 6 | 12;
              setHorizon(nextHorizon);
              setMonthIndex((index) => Math.min(index, nextHorizon - 1));
            }} data={[{ value: "3", label: "3 meses" }, { value: "6", label: "6 meses" }, { value: "12", label: "12 meses" }]} />
            <Checkbox label="Incluir repasses programados" checked={withRepayments} onChange={(event) => setWithRepayments(event.currentTarget.checked)} />
          </div>
          {withRepayments && <Alert>Esta simulação inclui repasses programados. O Início considera apenas repasses recebidos.</Alert>}
          <ProjectionChart overview={overview} selected={monthIndex} choose={setMonthIndex} />
          <section className="ledger-panel" aria-labelledby="ledger-selected-month">
            {monthNavigation}
            <dl className="ledger-results">
              <div><dt>Saldo inicial</dt><dd>{formatAmount(projected.opening)}</dd></div>
              <div><dt>Receitas previstas</dt><dd>{money(projected.inflows)}</dd></div>
              <div><dt>Despesas previstas</dt><dd>{formatAmount(projected.incomplete ? null : projected.outflows)}</dd></div>
              <div><dt>Saldo final</dt><dd>{formatAmount(projected.closing)}</dd></div>
            </dl>
            {projected.lowest !== null && projected.lowest < 0 && <Alert color="red">
              Risco de saldo negativo em {dateLabel(projected.lowestOn)} · {money(projected.lowest)}
            </Alert>}
            <h3>Compromissos do mês</h3>
            <ProjectionItems month={projected} ledger={ledger} today={today} decide={decide} saving={saving}
              onDelete={setRemoving} openBill={bill => go("cards", { bill })} />
          </section>
          <PurchaseSimulation ledger={ledger} today={today} simulate={(rows) => {
            const simulated = calculateLedger({ ...ledger, movements: [...ledger.movements, ...rows] }, today, horizon, withRepayments);
            const lows = simulated.months.flatMap((month) => month.lowest === null ? [] : [month.lowest]);
            return { before: projected.closing, after: simulated.months.find((month) => month.month === projected.month)?.closing ?? null,
              immediate: simulated.available === null || overview.available === null ? null : simulated.available - overview.available,
              lowest: lows.length ? Math.min(...lows) : null };
          }} />
        </>}
        {page === "settings" && <SettingsView section={settingsSection} select={openSettings} user={user} onLogout={onLogout} ledger={ledger} overview={overview}
          write={write} openInstrument={() => setDialog("instrument")} legacyBudget={legacyBudget} refresh={refresh} />}
        {dialog === "movement" && <NewMovement ledger={ledger} write={write} close={() => setDialog(null)} />}
        {dialog === "instrument" && <NewInstrument write={write} close={() => setDialog(null)} />}
        {removing && <DeleteMovement row={removing} write={write} busy={saving} close={() => setRemoving(null)} />}
      </>}
    </main>
  </div>;
}

function SummaryMetric({ label, amount }: { label: string; amount: number | null }) {
  return <div className="ledger-metric ledger-summary"><span>{label}</span><strong>{formatAmount(amount)}</strong></div>;
}

function Metric({ label, amount, children }: {
  label: string; amount: number | null; children: ReactNode;
}) {
  return <details className="ledger-metric" id={label==="A receber de outras pessoas"?"receber":undefined}>
    <summary><span>{label}</span><strong>{formatAmount(amount)}</strong></summary>
    <div className="ledger-metric-details">{children}</div>
  </details>;
}

function AccountList({ accounts }: { accounts: Overview["accounts"] }) {
  return <ul className="ledger-simple-list">{accounts.map((account) => <li key={account.id}>
    <span>{account.name}<small>{account.balanceOn ? dateLabel(account.balanceOn) : "Sem data de referência"}
      {account.stale ? " · Dados desatualizados ou incompletos" : ""}{!account.included ? " · Fora da projeção" : ""}</small></span>
    <strong>{formatAmount(account.amount)}</strong>
  </li>)}</ul>;
}

function ProjectionItems({ month, ledger, today, decide, saving, onDelete, openBill }: {
  month: Overview["months"][number]; ledger: Ledger; today: string; decide: Decide;
  saving: boolean; onDelete: (row: Movement) => void; openBill: (id: string) => void;
}) {
  const certainty = { confirmed: "Confirmado", planned: "Previsto", estimated: "Estimado" };
  const rows = new Map(ledger.movements.map(row => [row.id, row]));
  if (!month.items.length) return <p>{month.incomplete ? "Há faturas em revisão." : "Nenhum compromisso na projeção deste mês."}</p>;
  return <ul className="ledger-simple-list">{month.items.map(item => {
    const row = rows.get(item.id);
    return <li key={item.id}>
      <span>{item.description}<small>{item.due && item.due !== item.date
        ? `Venceu em ${dateLabel(item.due)} · Previsto para ${shortDate(item.date)}`
        : shortDate(item.date)} · {certainty[item.certainty]}{row?.repeat || row?.seriesId ? " · Recorrente" : ""}</small>
        {item.due && <button className="ledger-link" onClick={() => openBill(item.id)}>Ver fatura</button>}
        {row && row.status === "planned" && row.date <= today &&
          <Button variant="subtle" size="compact-sm" disabled={saving}
            onClick={() => void decide(row, { settledOn: today })}>Confirmar hoje</Button>}
        {row && canDeleteMovement(row) && <Button variant="subtle" size="compact-sm" color="red"
          aria-label={`Excluir ${row.description} em ${dateLabel(row.date)}`} disabled={saving} onClick={() => onDelete(row)}>Excluir</Button>}
      </span><strong>{money(item.amount)}</strong>
    </li>;
  })}</ul>;
}

function ProjectionChart({ overview, selected, choose }: { overview: Overview; selected: number; choose: (index: number) => void }) {
  const amounts = overview.months.flatMap((month) => month.closing === null ? [] : [month.closing]);
  const min = Math.min(0, ...amounts), max = Math.max(1, ...amounts);
  const y = (value: number) => 168 - ((value - min) / (max - min)) * 140;
  const x = (index: number) => 26 + index * (548 / Math.max(1, overview.months.length - 1));
  return <div className="ledger-panel ledger-chart">
    <h2>Evolução do saldo</h2>
    {amounts.length === 0 ? <p>O gráfico aparece quando houver um saldo de referência disponível.</p> : <>
      <svg viewBox="0 0 600 192" role="img" aria-label="Evolução do saldo projetado mês a mês">
        <path d={`M 14 ${y(0)} H 586`} className="ledger-chart-zero" />
        <polyline points={amounts.map((value, index) => `${x(index)},${y(value)}`).join(" ")} className="ledger-chart-line" />
        {amounts.map((value, index) => <circle key={index} cx={x(index)} cy={y(value)} r={selected === index ? 7 : 4.5} />)}
      </svg>
      <div className="ledger-chart-months">
        {overview.months.map((month, index) => <button type="button" key={month.month} aria-pressed={selected === index} onClick={() => choose(index)}>
          {monthLabel(month.month, true)}<strong>{formatAmount(month.closing)}</strong>
        </button>)}
      </div>
    </>}
  </div>;
}

type Decide = (row: Movement, value: Record<string, unknown>) => Promise<void>;

function DeleteMovement({ row, write, busy, close }: { row: Movement; write: Write; busy: boolean; close: () => void }) {
  const [scope, setScope] = useState<DeleteScope>("single");
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    try {
      await write(`/ledger/movements/${encodeURIComponent(row.id)}?scope=${scope}`, "DELETE");
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível excluir o lançamento.");
    }
  }
  return <Modal title="Excluir lançamento" subtitle={row.description} onClose={() => { if (!busy) close(); }}>
    <form className="ledger-form" onSubmit={(event) => void submit(event)} aria-busy={busy}>
      <p>{money(row.amount)} · {dateLabel(row.date)}</p>
      {(row.repeat || row.seriesId) && <p>Toda a recorrência, inclusive as ocorrências confirmadas, será excluída.</p>}
      {row.installment && row.group && <fieldset className="cr-delete-options" disabled={busy}>
        <legend>O que deseja excluir?</legend>
        <Radio name="delete-scope" checked={scope === "single"} onChange={() => setScope("single")}
          label="Somente esta parcela" description={`Parcela ${row.installment.index}/${row.installment.count}`} />
        <Radio name="delete-scope" checked={scope === "purchase"} onChange={() => setScope("purchase")}
          label="Todas as parcelas" description="Remove todas as parcelas cadastradas desta compra." />
      </fieldset>}
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <footer className="cr-form-footer">
        <Button type="button" variant="default" disabled={busy} onClick={close}>Cancelar</Button>
        <Button type="submit" color="red" loading={busy}>Excluir</Button>
      </footer>
    </form>
  </Modal>;
}

function installmentDue(row: Movement) {
  return row.kind === "purchase" && row.installment ? row.due : undefined;
}

function statementDate(row: Movement) {
  return installmentDue(row) ?? row.date;
}

function MovementList({ quick, rows, ledger, decide, disabled, today = financialDate(), readOnly, write, onEditDate, onDelete, showInstallmentDue }: {
  quick?: boolean; rows: Movement[]; ledger: Ledger; decide: Decide; disabled: boolean; today?: string; readOnly?: boolean;
  write?: Write; onEditDate?: (row: Movement) => void; onDelete?: (row: Movement) => void; showInstallmentDue?: boolean;
}) {
  if (!rows.length) return <p>Nenhuma movimentação.</p>;
  const people = peopleOptions(ledger);
  const cardIds = new Set(ledger.instruments.filter((item) => item.kind === "card").map((item) => item.id));
  return <ul className="ledger-movements">{rows.map((row) => <li key={row.id}>
    <div className="ledger-row-title">
      <span><strong>{row.description}</strong><small>{showInstallmentDue && installmentDue(row) ? "Vencimento " : ""}
        {dateLabel(showInstallmentDue ? statementDate(row) : row.date)} · {ledger.instruments.find((item) => item.id === row.instrumentId)?.name ?? "Aguardando banco"}
        {row.installment ? ` · Parcela ${row.installment.index}/${row.installment.count}` : ""}
        {quick && row.due && ` · ${row.estimatedDue ? "Estimativa" : "Vence"} ${dateLabel(row.due)}`}
        {row.provisional ? " · Provisória · " + (row.cardLabel ?? row.provisional) : row.cardLabel ? " · "+row.cardLabel : ""}
        {row.occurredAt && !row.occurredAt.endsWith("T00:00:00.000Z") && " · "+new Date(row.occurredAt).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",timeZone:"America/Cuiaba"})}
        {row.kind === "purchase" && (cardIds.has(row.instrumentId) || row.paymentMethod === "credit" ? " · Crédito" : row.paymentMethod === "debit" ? " · Débito" : "")}
        {readOnly && row.category && " · " + row.category}
        {readOnly && row.kind==="purchase" && row.owner!=="unknown" && " · "+personName(ledger.people,row.owner)}
        {row.kind === "expense" && row.owner !== "me" &&
          ` · ${people.find((person) => person.value === row.owner)?.label ?? "A identificar"}`}</small></span>
      <span><strong>{money(row.amount)}</strong><small>{movementName[row.kind]} · {
        row.bankStatusUnknown ? "Banco sem status" : statusName[row.status]
      }</small></span>
    </div>
    {(onEditDate && canEditMovementDate(row) || onDelete && canDeleteMovement(row)) && <div className="ledger-inline">
      {onEditDate && canEditMovementDate(row) && <Button type="button" variant="subtle" size="compact-sm" disabled={disabled}
        aria-label={`Editar data de ${row.description} em ${dateLabel(row.date)}`}
        onClick={() => onEditDate(row)}>Editar data</Button>}
      {onDelete && canDeleteMovement(row) && <Button type="button" variant="subtle" size="compact-sm" color="red" disabled={disabled}
        aria-label={`Excluir ${row.description} em ${dateLabel(row.date)}`}
        onClick={() => onDelete(row)}>Excluir</Button>}
    </div>}
    {!readOnly && row.status!=="cancelled" && <>
      {row.matchedId && <Button variant="subtle" disabled={disabled} onClick={()=>void decide(row,{unlink:true})}>Desfazer conciliação</Button>}
      {row.provisional && <Button variant="subtle" disabled={disabled} onClick={()=>void decide(row,{cancelled:true})}>Dispensar aviso provisório</Button>}
      {row.candidates?.map(id=>ledger.movements.find(r=>r.id===id)).filter(candidate=>candidate?.provisional).map(candidate=>
        <Button key={candidate!.id} variant="light" className="match-shortcut" disabled={disabled} onClick={()=>void decide(row,{linkedTo:candidate!.id})}>
          Vincular a {candidate!.description} · {dateLabel(candidate!.date)} · {personName(ledger.people,candidate!.owner)}
        </Button>)}
      {!row.provisional && <details><summary>Categoria{row.category?" · "+row.category:""}</summary>
        <form className="ledger-form" onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);void decide(row,{category:form.get("category"),remember:form.has("remember")})}}>
          <TextInput label="Categoria" name="category" required maxLength={50} defaultValue={row.category}/>
          <Checkbox name="remember" label="Lembrar para as próximas compras"/>
          <Button type="submit" disabled={disabled}>Salvar categoria</Button>
        </form>
      </details>}
    </>}
    {!readOnly && row.notes && <details><summary>Observações</summary><p>{row.notes}</p></details>}
    {!readOnly && row.kind === "purchase" && row.status !== "cancelled" &&
      <OwnerPicker quick={quick} row={row} people={people} decide={decide} disabled={disabled} write={write} />}
    {!readOnly && row.status === "planned" && row.date <= today && <Button variant="subtle" size="compact-sm" disabled={disabled}
      onClick={() => void decide(row, { settledOn: today })}>Confirmar hoje</Button>}
    {!readOnly && row.review && row.status !== "cancelled" && <Review row={row} ledger={ledger} decide={decide} disabled={disabled} />}
    {write && row.kind === "purchase" && row.origin === "bank" && row.installment &&
      row.installment.index < row.installment.count && row.status !== "cancelled" &&
      <Supplement row={row} write={write} />}
    {!readOnly && row.status === "cancelled" && (row.origin === "bank" || row.provisional || row.id.startsWith("legacy-queue:")) &&
      <Button size="compact-sm" variant="subtle" disabled={disabled} onClick={() => void decide(row, { cancelled: false })}>Restaurar movimentação</Button>}
  </li>)}</ul>;
}

function OwnerPicker({ quick, row, people, decide, disabled, write }: {
  quick?: boolean; row: Movement; people: ReturnType<typeof peopleOptions>; decide: Decide; disabled: boolean; write?: Write;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!write) return;
    setError("");
    try {
      await write("/ledger/people", "POST", { name, movementId: row.id });
      setAdding(false);
      setName("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível cadastrar a pessoa.");
    }
  }
  return <>
    {quick && <>
      <strong>De quem foi essa compra?</strong>
      <div className="quick-owners">
        {people.slice(1, 6).map(person=><Button key={person.value} variant="light" disabled={disabled}
          onClick={()=>void decide(row,{owner:person.value})}>{person.label}</Button>)}
        <Button variant="default" disabled={disabled} onClick={()=>setAdding(!adding)}>Outra pessoa</Button>
      </div>
    </>}
    <div hidden={quick && people.length <= 6}>
    <NativeSelect aria-label={`Responsável por ${row.description}`} value={adding ? "new" : row.owner}
      data={write ? [...people, { value: "new", label: "Adicionar pessoa" }] : people}
      disabled={disabled} onChange={(event) => {
        const owner = event.currentTarget.value;
        setAdding(owner === "new");
        if (owner !== "new") void decide(row, { owner });
      }} />
    </div>
    {adding && <form className="ledger-form" onSubmit={(event) => void add(event)}>
      <TextInput label="Nome da pessoa" value={name} onChange={(event) => setName(event.currentTarget.value)} autoFocus required maxLength={60} />
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <Button type="submit" size="compact-sm" disabled={disabled}>Cadastrar e atribuir</Button>
    </form>}
  </>;
}

function Supplement({ row, write }: { row: Movement; write: Write }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState(() => crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const amount = parseMoney(String(form.get("amount")));
    if (!amount) { setError("Informe o valor conhecido da parcela."); return; }
    setBusy(true);
    setError("");
    try {
      await write(`/ledger/movements/${encodeURIComponent(row.id)}/installments`, "POST", {
        id, amount, index: Number(form.get("index")), due: form.get("due"),
      });
      element.reset();
      setId(crypto.randomUUID());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível registrar.");
    } finally {
      setBusy(false);
    }
  }
  return <details className="ledger-review">
    <summary>Completar parcela futura</summary>
    <form className="ledger-form" onSubmit={(event) => void submit(event)}>
      <TextInput name="index" label="Número da parcela" type="number" min={row.installment!.index + 1}
        max={row.installment!.count} defaultValue={row.installment!.index + 1} required />
      <TextInput name="amount" label="Valor da parcela (R$)" inputMode="decimal" required />
      <TextInput name="due" label="Vencimento da parcela" type="date" required />
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <Button type="submit" size="compact-sm" loading={busy}>Registrar parcela</Button>
    </form>
  </details>;
}

function Review({ row, ledger, decide, disabled }: { row: Movement; ledger: Ledger; decide: Decide; disabled: boolean }) {
  const [value, setValue] = useState("");
  const [card, setCard] = useState(row.cardId ?? "");
  const [due, setDue] = useState(row.due ?? "");
  const [person, setPerson] = useState<Owner>("mother");
  const [peer, setPeer] = useState("");
  const [group, setGroup] = useState("");
  const [refund, setRefund] = useState("");
  const candidates = row.candidates ?? [];
  const messages = {
    match: "Possível duplicidade",
    classification: "Identificar tipo",
    due: "Conferir vencimento",
    installment: "Conferir vínculo entre parcelas",
    missing: "Movimentação ausente na última consulta",
    refund: "Vincular estorno à compra",
  };
  const instruments = ledger.instruments;
  const cards = instruments.filter((item) => item.kind === "card" && !item.replacementId);
  const isCard = instruments.some((item) => item.id === row.instrumentId && item.kind === "card");
  const transferPeers = ledger.movements.filter((item) => item.kind === "unclassified" && (item.origin === "bank" || item.batch) &&
    item.direction && row.direction && item.direction !== row.direction && item.amount === row.amount &&
    item.instrumentId !== row.instrumentId && instruments.some((account) => account.id === item.instrumentId && account.kind === "account"));
  const groups = [...new Map(ledger.movements.filter((item) => item.group && item.instrumentId === row.instrumentId &&
    item.group !== row.group && item.installment?.count === row.installment?.count).map((item) => [item.group!, item])).values()];
  const purchases = ledger.movements.filter((item) => item.kind === "purchase" && item.instrumentId === row.instrumentId &&
    item.date <= row.date && item.amount >= row.amount && !item.linkedTo);
  const linkedRows = candidates.flatMap((candidate) => {
    const target = ledger.movements.find((item) => item.id === candidate);
    return target ? [{ value: target.id, label: `${target.description} · ${dateLabel(target.date)}` }] : [];
  });
  return <details className="ledger-review" data-movement-review>
    <summary>{messages[row.review!]}</summary>
    <div className="ledger-form">
      {row.review === "match" && <>
        <NativeSelect label="Movimentação já registrada" data={[{ value: "", label: "Selecionar" }, ...linkedRows]} value={value}
          onChange={(event) => setValue(event.currentTarget.value)} />
        <div className="ledger-inline">
          <Button size="compact-sm" disabled={!value || disabled} onClick={() => void decide(row, { linkedTo: value })}>Vincular</Button>
          <Button size="compact-sm" variant="subtle" disabled={disabled} onClick={() => void decide(row, { separate: true })}>São diferentes</Button>
        </div>
      </>}
      {row.review === "classification" && <>
        <NativeSelect label="Tipo da movimentação" value={value} onChange={(event) => setValue(event.currentTarget.value)}
          data={[{ value: "", label: "Selecionar" }, ...(isCard
            ? row.direction === 1 ? [{ value: "bill-payment", label: "Pagamento de fatura" }, { value: "refund", label: "Estorno" }]
              : [{ value: "expense", label: "Despesa" }, { value: "purchase", label: "Compra" }]
            : row.direction === 1 ? [{ value: "income", label: "Receita" }, { value: "reimbursement", label: "Repasse" },
              { value: "refund", label: "Estorno" }, { value: "transfer", label: "Transferência própria" }]
            : [{ value: "purchase", label: "Compra (Pix, débito ou dinheiro)" }, { value: "expense", label: "Despesa" },
              { value: "bill-payment", label: "Pagamento de fatura" }, { value: "transfer", label: "Transferência própria" }])]} />
        {value === "reimbursement" && <NativeSelect label="Pessoa do repasse" data={peopleOptions(ledger).slice(2)} value={person}
          onChange={(event) => setPerson(event.currentTarget.value as Owner)} />}
        {value === "refund" && <NativeSelect label="Compra original do estorno" value={refund} onChange={(event) => setRefund(event.currentTarget.value)}
          data={[{ value: "", label: "Sem vínculo" }, ...purchases.map((item) => ({ value: item.id, label: `${item.description} · ${dateLabel(item.date)}` }))]} />}
        {value === "bill-payment" && <>
          {!isCard && <NativeSelect label="Cartão da fatura" value={card} onChange={(event) => setCard(event.currentTarget.value)}
            data={[{ value: "", label: "Selecionar" }, ...instrumentOptions(cards)]} />}
          <TextInput label="Vencimento da fatura" type="date" value={due} onChange={(event) => setDue(event.currentTarget.value)} />
        </>}
        {value === "transfer" && <NativeSelect label="Outra ponta da transferência" value={peer} onChange={(event) => setPeer(event.currentTarget.value)}
          data={[{ value: "", label: "Selecionar" }, ...transferPeers.map((item) => ({ value: item.id, label: `${item.description} · ${dateLabel(item.date)}` }))]} />}
        <Button size="compact-sm" disabled={disabled || !value || (value === "transfer" && !peer) || (value === "bill-payment" && (!due || (!isCard && !card)))}
          onClick={() => void decide(row, { kind: value, ...(value === "reimbursement" && { owner: person }),
            ...(["income", "expense"].includes(value) && { owner: "me" }),
            ...(value === "bill-payment" && { due, ...(!isCard && { cardId: card }) }),
            ...(value === "refund" && refund && { refundOf: refund }),
            ...(value === "transfer" && { peerId: peer }) })}>Confirmar tipo</Button>
      </>}
      {row.review === "due" && <>
        <TextInput label="Vencimento correto" type="date" value={due} onChange={(event) => setDue(event.currentTarget.value)} />
        <Button size="compact-sm" disabled={!due || disabled} onClick={() => void decide(row, { due })}>Confirmar vencimento</Button>
      </>}
      {row.review === "refund" && <>
        <NativeSelect label="Compra original do estorno" value={refund} onChange={(event) => setRefund(event.currentTarget.value)}
          data={[{ value: "", label: "Selecionar" }, ...purchases.map((item) => ({ value: item.id, label: `${item.description} · ${dateLabel(item.date)}` }))]} />
        <Button size="compact-sm" disabled={!refund || disabled}
          onClick={() => void decide(row, { refundOf: refund })}>Vincular estorno</Button>
      </>}
      {row.review === "installment" && <>
        <p>Confira as parcelas antes de vinculá-las. O banco pode disponibilizar parcelas futuras apenas no mês da fatura.</p>
        <NativeSelect label="Compra parcelada" value={group} onChange={(event) => setGroup(event.currentTarget.value)}
          data={[{ value: "", label: "Selecionar" }, { value: row.id, label: "Iniciar grupo com esta parcela" },
            ...groups.map((item) => ({ value: item.group!, label: `${item.description} · ${dateLabel(item.date)}` }))]} />
        <Button size="compact-sm" disabled={!group || disabled} onClick={() => void decide(row, { group })}>Vincular parcelas</Button>
      </>}
      {row.review === "missing" && <Button size="compact-sm" color="red" disabled={disabled}
        onClick={() => void decide(row, { cancelled: true })}>Confirmar cancelamento</Button>}
    </div>
  </details>;
}

function Movements({ review, setReview, ledger, decide, disabled, today, write, onDelete }: {
  review: boolean; setReview: (review: boolean) => void;
  ledger: Ledger; decide: Decide; disabled: boolean; today: string; write: Write; onDelete: (row: Movement) => void;
}) {
  const [period, setPeriod] = useState(monthOf(today));
  const [editing, setEditing] = useState<Movement | null>(null);
  const [person, setPerson] = useState("");
  const [instrument, setInstrument] = useState("");
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [origin, setOrigin] = useState("");
  const [limit, setLimit] = useState(30);
  const changePeriod = (month: string) => {
    setPeriod(month);
    setLimit(30);
  };
  const all = { value: "", label: "Todos" };
  const rows = ledger.movements.filter((row) => !row.linkedTo &&
    (review ? !!row.review && row.status !== "cancelled" : statementDate(row).startsWith(period)) &&
    (!person || row.owner === person) && (!instrument || row.instrumentId === instrument || row.toInstrumentId === instrument) &&
    (!kind || row.kind === kind) && (!origin || movementOrigin(row) === origin) &&
    (!category || row.category === category) && (!status || row.status === status))
    .sort((a, b) => statementDate(b).localeCompare(statementDate(a)));
  const categories = [...new Set(ledger.movements.flatMap((row) => row.category ? [row.category] : []))].sort();
  return <>
    <MonthNavigation month={review ? "" : period}
      previous={review ? undefined : () => changePeriod(addMonths(period, -1))}
      next={review ? undefined : () => changePeriod(addMonths(period, 1))} />
    <section className="ledger-panel">
      <h2>Extrato</h2>
      <div className="ledger-fields">
        <NativeSelect label="Pessoa" value={person} onChange={(event) => setPerson(event.currentTarget.value)} data={[all, ...peopleOptions(ledger)]} />
        <NativeSelect label="Conta ou cartão" value={instrument} onChange={(event) => setInstrument(event.currentTarget.value)} data={[all, ...instrumentOptions(ledger.instruments)]} />
        <NativeSelect label="Tipo" value={kind} onChange={(event) => setKind(event.currentTarget.value)}
          data={[all, ...Object.entries(movementName).map(([value, label]) => ({ value, label }))]} />
        <NativeSelect label="Origem" value={origin} onChange={event => setOrigin(event.currentTarget.value)}
          data={[all, ...Object.entries(originLabels).map(([value, label]) => ({ value, label }))]} />
        <NativeSelect label="Categoria" value={category} onChange={(event) => setCategory(event.currentTarget.value)} data={[all, ...categories]} />
        <NativeSelect label="Status" value={status} onChange={(event) => setStatus(event.currentTarget.value)}
          data={[all, ...Object.entries(statusName).map(([value, label]) => ({ value, label }))]} />
      </div>
      <Checkbox className="ledger-review-toggle" label="Mostrar conciliações pendentes de qualquer período" checked={review} onChange={(event) => setReview(event.currentTarget.checked)} />
      <StatementSummary rows={rows} instruments={ledger.instruments} instrument={instrument} today={today} />
      <MovementList rows={rows.slice(0, limit)} ledger={ledger} decide={decide} disabled={disabled} today={today} write={write} onDelete={onDelete} showInstallmentDue
        onEditDate={(row) => setEditing(row.seriesId ? ledger.movements.find((item) => item.id === row.seriesId) ?? null : row)} />
      {rows.length > limit && <Button variant="light" onClick={() => setLimit(limit + 30)}>Ver mais movimentações</Button>}
      {editing && <EditMovementDate row={editing} write={write} close={() => setEditing(null)}
        saved={(date) => changePeriod(monthOf(installmentDue(editing) ?? date))} />}
    </section>
  </>;
}

function Cards({ ledger, overview, decide, disabled, today, write, onDelete }: {
  ledger: Ledger; overview: Overview; decide: Decide; disabled: boolean; today: string; write: Write; onDelete: (row: Movement) => void;
}) {
  const cards = ledger.instruments.filter((item) => item.kind === "card");
  return <div className="ledger-cards">
    {cards.map((card) => {
      const linkedCard = cards.find((item) => item.id === card.replacementId);
      const bills = overview.bills.filter((bill) => bill.cardId === card.id && (bill.due >= today.slice(0, 7) + "-01" || bill.outstanding > 0));
      const current = bills.find((bill) => bill.due >= today) ?? bills.find((bill) => bill.outstanding > 0 && !bill.requiresReview);
      return <section className="ledger-panel" key={card.id}>
        <div className="ledger-card-face" data-bank={card.institution}>
          <div className="ledger-card-brand">
            <span className="ledger-card-chip" aria-hidden="true" />
            <span>{card.institution ? bankNames[card.institution] : "Crédito"}</span>
          </div>
          <div>
            <h2>{card.name}</h2>
            {(card.closingDay || card.dueDay) && <div className="ledger-card-dates">
              {card.closingDay && <span>Fecha dia {card.closingDay}</span>}
              {card.dueDay && <span>Vence dia {card.dueDay}</span>}
            </div>}
          </div>
        </div>
        <p>{linkedCard ? `Vinculado a ${linkedCard.name}` : card.sync === "ready" ? "Sincronizado"
          : card.institution ? "Sincronização incompleta ou indisponível" : "Controle manual"}</p>
        {current ? <p className="ledger-current-bill">Fatura atual
          <strong>{current.requiresReview ? "Em revisão" : money(current.outstanding)}</strong><span>Vencimento {dateLabel(current.due)}</span></p>
          : !linkedCard && <p>Sem fatura atual confirmada.</p>}
        {bills.map((bill) => <details className="ledger-bill" key={bill.id} id={`bill-${bill.id}`}>
          <summary>{bill.due ? dateLabel(bill.due) : "Sem vencimento"}{bill.estimated ? " · Estimada" : ""}<strong>{bill.requiresReview ? "Restante em revisão" : `${money(bill.outstanding)} restante`}</strong></summary>
          <dl className="ledger-results">
            <div><dt>Minhas compras</dt><dd>{money(bill.personal)}</dd></div>
            <div><dt>Compras de terceiros</dt><dd>{money(bill.thirdParty)}</dd></div>
            <div><dt>A identificar</dt><dd>{money(bill.unidentified)}</dd></div>
            <div><dt>Pago</dt><dd>{money(bill.paid)}</dd></div>
            {bill.difference !== null && <div><dt>Diferença do banco</dt><dd>{money(bill.difference)}</dd></div>}
          </dl>
          {bill.reported !== undefined && <BillRemainingReview bill={bill} write={write} />}
          {bill.reviewPayment && <Alert color="yellow">
            Há pagamentos com o mesmo valor e data que os comprovantes do banco. A obrigação considera cada valor coincidente uma vez até a revisão.
            <ul>{bill.paymentCandidates.map((payment) => <li key={payment.id}>
              {dateLabel(payment.date)} · {money(payment.amount)}{" "}
              <Button size="compact-sm" variant="subtle" disabled={disabled} onClick={() => void decide(payment, { separate: true })}>Confirmar pagamento distinto</Button>
            </li>)}</ul>
          </Alert>}
          <MovementList rows={bill.rows} ledger={ledger} decide={decide} disabled={disabled} write={write} onDelete={onDelete} />
        </details>)}
      </section>;
    })}
    {!cards.length && <p>Cadastre um cartão em Configurações.</p>}
  </div>;
}

function BillRemainingReview({ bill, write }: { bill: Overview["bills"][number]; write: Write }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = parseMoney(String(new FormData(event.currentTarget).get("remaining") ?? ""));
    if (amount === null) { setError("Informe o valor em aberto mostrado pelo banco."); return; }
    setSaving(true);
    setError("");
    try {
      await write(`/ledger/bills/${encodeURIComponent(bill.id)}/remaining`, "PUT", { remaining: amount, expectedTotal: bill.reported });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível confirmar o valor.");
    } finally {
      setSaving(false);
    }
  }
  return <form className="ledger-form" onSubmit={(event) => void submit(event)}>
    {bill.requiresReview && <p>Total original informado pelo banco {money(bill.reported!)}. Confira quanto ainda está em aberto.</p>}
    <TextInput name="remaining" label="Valor em aberto no banco (R$)" inputMode="decimal"
      description="Informe 0 se já estiver quitada." required />
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Button type="submit" variant="light" size="compact-sm" loading={saving}>Confirmar valor em aberto</Button>
  </form>;
}
