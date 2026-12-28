import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, Checkbox, NativeSelect, Radio, TextInput } from "@mantine/core";
import { CalendarDays, ChevronLeft, ChevronRight, CreditCard, House, List, Plus, Settings, Wallet } from "lucide-react";
import { AutomationSettings } from "./AutomationSettings";
import { alerts, alertLabels, pixSuggestions } from "../lib/automation";
import { personName } from "../lib/people";
import { apiRequest, type AuthUser } from "../lib/api";
import { bankNames } from "../lib/bank-feed";
import { addMonths, dateLabel, money, monthLabel, monthOf, parseMoney, shortDate } from "../lib/finance";
import { calculateLedger, canDeleteMovement, canEditMovementDate, financialDate, type Instrument, type Ledger, type Movement } from "../lib/ledger";
import type { DeleteScope } from "../lib/entry-editing";
import type { Owner, State } from "../lib/types";
import type { BudgetPersistence } from "../lib/persistence";
import { parseBackup } from "../lib/validation";
import { ThemeToggle } from "../ui/theme";
import { AccountPanel } from "./AccountPanel";
import { Modal } from "./Modal";
import { cashMovementType, cashMovementTypes, EditMovementDate, formatAmount, instrumentOptions, movementName, NewInstrument, NewMovement, peopleOptions, PurchaseSimulation, statusName, type Write } from "./LedgerForms";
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

export function LedgerApp({ user, onLogout, legacyBudget, persistence }: {
  user: AuthUser; onLogout: () => Promise<void>; legacyBudget?: State | null; persistence?: BudgetPersistence;
}) {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [page, setPage] = useState<View>("home");
  const [dialog, setDialog] = useState<"movement" | "instrument" | null>(null);
  const [removing, setRemoving] = useState<Movement | null>(null);
  const [horizon, setHorizon] = useState<3 | 6 | 12>(6);
  const [withRepayments, setWithRepayments] = useState(false);
  const [monthIndex, setMonthIndex] = useState(0);
  const [error, setError] = useState("");
  const [queueLimit,setQueueLimit]=useState(6);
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
  const overview = useMemo(() => ledger && calculateLedger(ledger, today, horizon, withRepayments),
    [ledger, today, horizon, withRepayments]);
  const write: Write = async <T,>(path: string, method: "POST" | "PUT" | "DELETE", payload?: unknown) => {
    setSaving(true);
    setNotice("");
    try {
      const result = await apiRequest<T>(path, method, payload, user.id);
      await refresh();
      if (path === "/ledger/people" && (payload as {movementId?:string}).movementId)
        setUndo({ id: (payload as {movementId:string}).movementId, owner: (result as {id:string}).id });
      setNotice("Alteração salva.");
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
  const go = (next: View) => {
    setPage(next);
    setNotice("");
  };
  const notices=ledger && overview ? [...new Set(alerts(ledger,overview,today).map(item=>item.key))] : [];
  const projected = overview?.months[monthIndex] ?? overview?.months[0];
  const currentMonthSelected = monthIndex === 0;
  const monthNavigation = projected && overview && <MonthNavigation month={projected.month}
    previous={currentMonthSelected ? undefined : () => setMonthIndex(monthIndex - 1)}
    next={monthIndex === overview.months.length - 1 ? undefined : () => setMonthIndex(monthIndex + 1)} />;
  const cashMode = ledger?.pendingCardPurchases !== undefined;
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
          <button type="button" className="ledger-icon" aria-label="Configurações" onClick={() => go("settings")}><Settings size={22} /></button>
        </div>
      </div>
    </header>
    <main className="ledger-main" aria-busy={!ledger && !error}>
      <div className="ledger-page-heading">
        <div>
          {page !== "home" && <p>Controle Renda</p>}
          <h1>{tabs.find((tab) => tab.id === page)?.label ?? "Configurações"}</h1>
        </div>
        {ledger && <Button leftSection={<Plus size={17} />} onClick={() => setDialog("movement")}>Novo lançamento</Button>}
      </div>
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
          <button className="ledger-link" onClick={()=>go("settings")}>Revisar contas</button></details>}
        {overview.selectionRequired && <Alert color="yellow">
          A conta legada pode representar o saldo de um banco conectado. Em Configurações, vincule a conta correspondente ou confirme que os saldos são separados.
        </Alert>}
        {page === "home" && (overview.accounts.some((account) => account.included && account.stale) ||
          ledger.pendingCardPurchases === undefined && ledger.bankSync?.sources.some((item) => item.status !== "ready")) &&
          <Alert color="yellow">Há contas com dados bancários desatualizados ou incompletos. Confira a data no saldo de cada conta.</Alert>}
        {(page === "home" || page === "future") && ledger.movements.some((row) => row.review === "match" && row.status !== "cancelled") &&
          <Alert color="yellow">Há possíveis duplicidades. Os valores podem mudar após a revisão em Movimentações.</Alert>}
        {(page === "home" || page === "future") && overview.billsAwaitingReview.length > 0 &&
          <Alert color="yellow">
            Há faturas com vencimento ou saldo restante a confirmar. A projeção fica incompleta até a revisão.{" "}
            <button className="ledger-link" type="button" onClick={() => go("cards")}>Conferir faturas</button>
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
              : <details className="ledger-disclosure ledger-balance-accounts" key={projected.month}>
                <summary>Ver cálculo da previsão</summary>
                <p>Saldo inicial · {formatAmount(projected.opening)}</p>
                <ProjectionItems month={projected} />
              </details>}
          </section>
          <section aria-labelledby="ledger-selected-month">
            {monthNavigation}
            <div className={currentMonthSelected ? "ledger-metrics" : "ledger-metrics ledger-metrics-projected"} key={projected.month}>
              {!currentMonthSelected ? <Metric label="Receitas previstas" amount={projected.inflows}>
                <ProjectionItems month={projected} direction="in" />
              </Metric> : cashMode ? <Metric label="Despesas pagas no mês" amount={overview.cashMonth.expenses}>
                <MovementList rows={overview.cashMonth.expenseRows} ledger={ledger} decide={decide} disabled={saving} readOnly />
              </Metric> : <Metric label="Meus gastos no mês" amount={overview.personal} subtitle={`Total ${money(overview.spent)}`}>
                <p>A identificar {money(overview.unassigned)}</p>
                <ul className="ledger-simple-list">{overview.spending.filter((row) => row.owner === "me").map((row) => <li key={row.id}>{row.description}<strong>{money(row.amount)}</strong></li>)}</ul>
              </Metric>}
              <Metric label={currentMonthSelected ? "A pagar neste mês" : "Despesas previstas"} amount={projected.incomplete ? null : projected.outflows}>
                {projected.incomplete && <p>Compromissos fora da revisão · {money(projected.outflows)}</p>}
                <ProjectionItems month={projected} direction="out" />
                {currentMonthSelected && <button className="ledger-link" type="button" onClick={() => go("cards")}>Ver faturas e responsáveis</button>}
              </Metric>
              {currentMonthSelected && (cashMode ? <Metric label="Receitas recebidas no mês" amount={overview.cashMonth.income}>
                <MovementList rows={overview.cashMonth.incomeRows} ledger={ledger} decide={decide} disabled={saving} readOnly />
              </Metric> : <Metric label="A receber de outras pessoas" amount={overview.receivable}>
                {overview.receivables.length === 0 && <p>Nenhum repasse a receber.</p>}
                {overview.receivables.map((row) => <details key={row.person}>
                  <summary>{peopleOptions(ledger).find((person) => person.value === row.person)?.label} · {money(row.outstanding)}</summary>
                  <p>Compras após estornos {money(row.owed)} · Repasses recebidos {money(row.received)}</p>
                  <p>Total {money(row.total)} · Débito / à vista {money(row.debit)} · Crédito {money(row.credit)} · Parcelas a vencer {money(row.future)}</p>
                  {row.byDue.map(([due,amount])=><p key={due}>{due ? dateLabel(due) : "Sem vencimento"} · {money(amount)}</p>)}
                  <MovementList rows={row.items} ledger={ledger} decide={decide} disabled={saving} readOnly />
                </details>)}
              </Metric>)}
              {currentMonthSelected && <Metric label="Saldo previsto no fim do mês" amount={projected.closing}>
                <ProjectionItems month={projected} />
              </Metric>}
            </div>
          </section>
          {currentMonthSelected && (ledger.bankSync?.enabled || notices.length>0) && <div className="ledger-inline">
            {ledger.bankSync?.enabled && <button className="ledger-link" onClick={()=>go("settings")}>
              Bancos · {ledger.bankSync.sources.some(s=>s.status!=="ready")?"Verificar":ledger.bankSync.checkedAt?"Consulta "+new Date(ledger.bankSync.checkedAt).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}):"Consultando"}
            </button>}
            {notices.map(key=><button className="ledger-link" key={key} onClick={()=>{
              if(key==="purchases") document.getElementById("identificar")?.scrollIntoView();
              else if(key==="repayments"){const panel=document.getElementById("receber") as HTMLDetailsElement|null;if(panel){panel.open=true;panel.scrollIntoView()}}
              else go(key==="balance"?"future":key==="bills"?"cards":"settings");
            }}>{alertLabels[key]}</button>)}
          </div>}
          <div className="ledger-columns">
            {ledger.pendingCardPurchases !== undefined ? <CardPurchaseQueue ledger={ledger} write={write} busy={saving} /> :
            <section className="ledger-panel" id="identificar"><h2>Compras a identificar</h2>
              {undo && ledger.movements.some(r=>r.id===undo.id && r.owner===undo.owner) &&
                <Button variant="light" disabled={saving} onClick={()=>void decide(ledger.movements.find(r=>r.id===undo.id)!,{owner:"unknown",expectedOwner:undo.owner})}>Desfazer identificação</Button>}
              {pixSuggestions(ledger, overview).map(({row,person})=><div key={row.id}>
                <p>{row.description} · {money(row.amount)}</p>
                <Button variant="light" disabled={saving} onClick={()=>void decide(row,{kind:"reimbursement",owner:person})}>Confirmar repasse de {personName(ledger.people,person)}</Button>
              </div>)}
              {overview.pendingOwner.length ? <MovementList quick rows={overview.pendingOwner.slice(0, queueLimit)} ledger={ledger} decide={decide} disabled={saving} write={write} />
                : <p>Nenhuma compra a identificar.</p>}
              {overview.pendingOwner.length>queueLimit && <Button variant="subtle" onClick={()=>setQueueLimit(queueLimit+12)}>Ver mais ({overview.pendingOwner.length-queueLimit})</Button>}
              <button className="ledger-link" type="button" onClick={() => go("movements")}>Ver movimentações</button>
            </section>}
            <div className="ledger-home-details">
              {!!overview.bills.length && <details className="ledger-panel ledger-disclosure">
                <summary>Faturas em aberto</summary>
                {overview.bills.filter(b=>b.outstanding>0).map(b=><p key={b.id}>{ledger.instruments.find(i=>i.id===b.cardId)?.name} · {b.due?dateLabel(b.due):"Sem vencimento"} {b.estimated?"(estimativa)":""} · {money(b.outstanding)}</p>)}
                <button className="ledger-link" onClick={()=>go("cards")}>Conferir cartões</button>
              </details>}
              <details className="ledger-panel ledger-disclosure">
                <summary>Compras recentes</summary>
                <MovementList ledger={ledger} decide={decide} disabled={saving} readOnly rows={ledger.movements
                  .filter((row) => row.kind === "purchase" && !row.linkedTo && row.status !== "cancelled" && row.date <= today)
                  .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6)} />
              </details>
              <details className="ledger-panel ledger-disclosure">
                <summary>Evolução do saldo</summary>
                <ProjectionChart overview={overview} />
                <button className="ledger-link" type="button" onClick={() => go("future")}>
                  Ver projeção completa
                </button>
              </details>
            </div>
          </div>
          <section className="ledger-panel" aria-labelledby="ledger-manual-expenses">
            <h2 id="ledger-manual-expenses">Gastos manuais do mês</h2>
            <dl className="ledger-results">
              <div><dt>Total</dt><dd>{money(projected.manualExpenses.credit + projected.manualExpenses.cash)}</dd></div>
              <div><dt>Crédito</dt><dd>{money(projected.manualExpenses.credit)}</dd></div>
              <div><dt>À vista / débito</dt><dd>{money(projected.manualExpenses.cash)}</dd></div>
            </dl>
            <p>Crédito pelo vencimento da fatura. À vista pela data do lançamento.</p>
          </section>
        </>}
        {page === "movements" && <Movements ledger={ledger} decide={decide} disabled={saving} today={today} write={write} onDelete={setRemoving} />}
        {page === "cards" && <Cards ledger={ledger} overview={overview} decide={decide} disabled={saving} today={today} write={write} onDelete={setRemoving} />}
        {page === "future" && projected && <>
          <div className="ledger-inline ledger-projection-controls">
            <NativeSelect label="Horizonte da projeção" value={horizon} onChange={(event) => {
              const nextHorizon = Number(event.currentTarget.value) as 3 | 6 | 12;
              setHorizon(nextHorizon);
              setMonthIndex((index) => Math.min(index, nextHorizon - 1));
            }} data={[{ value: "3", label: "3 meses" }, { value: "6", label: "6 meses" }, { value: "12", label: "12 meses" }]} />
            {!cashMode && <Checkbox label="Incluir repasses programados" checked={withRepayments} onChange={(event) => setWithRepayments(event.currentTarget.checked)} />}
          </div>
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
            <ProjectionItems month={projected} />
          </section>
          <PurchaseSimulation ledger={ledger} today={today} simulate={(rows) => {
            const simulated = calculateLedger({ ...ledger, movements: [...ledger.movements, ...rows] }, today, horizon, withRepayments);
            const lows = simulated.months.flatMap((month) => month.lowest === null ? [] : [month.lowest]);
            return { before: projected.closing, after: simulated.months.find((month) => month.month === projected.month)?.closing ?? null,
              immediate: simulated.available === null || overview.available === null ? null : simulated.available - overview.available,
              lowest: lows.length ? Math.min(...lows) : null };
          }} />
          <section className="ledger-panel"><h2>Recorrências e compromissos</h2>
            <MovementList rows={ledger.movements.filter((row) => !row.linkedTo && (row.repeat || row.status === "planned") &&
              (row.date.slice(0, 7) === projected.month || row.date < today || row.repeat)).slice(0, 40)}
              ledger={ledger} decide={decide} disabled={saving} today={today} onDelete={setRemoving} />
          </section>
        </>}
        {page === "settings" && <SettingsView user={user} onLogout={onLogout} ledger={ledger} overview={overview}
          write={write} openInstrument={() => setDialog("instrument")} legacyBudget={legacyBudget} persistence={persistence} refresh={refresh} />}
        {dialog === "movement" && <NewMovement ledger={ledger} write={write} close={() => setDialog(null)} />}
        {dialog === "instrument" && <NewInstrument write={write} close={() => setDialog(null)} />}
        {removing && <DeleteMovement row={removing} write={write} busy={saving} close={() => setRemoving(null)} />}
      </>}
    </main>
  </div>;
}

function Metric({ label, amount, children, subtitle }: {
  label: string; amount: number | null; children: ReactNode; subtitle?: string;
}) {
  return <details className="ledger-metric" id={label==="A receber de outras pessoas"?"receber":undefined}>
    <summary><span>{label}</span><strong>{formatAmount(amount)}</strong>{subtitle && <small>{subtitle}</small>}</summary>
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

function ProjectionItems({ month, direction }: { month: Overview["months"][number]; direction?: "in" | "out" }) {
  const items = direction ? month.items.filter((item) => direction === "in" ? item.amount > 0 : item.amount < 0) : month.items;
  const certainty = { confirmed: "Confirmado", planned: "Previsto", estimated: "Estimado" };
  return items.length ? <ul className="ledger-simple-list">{items.map((item) => <li key={item.id}>
    <span>{item.description}<small>{item.due && item.due !== item.date
      ? `Venceu em ${dateLabel(item.due)} · Previsto para ${shortDate(item.date)}`
      : shortDate(item.date)} · {certainty[item.certainty]}</small></span><strong>{money(item.amount)}</strong>
  </li>)}</ul> : <p>{direction === "in" ? "Nenhuma receita prevista." : "Nenhum compromisso no período."}</p>;
}

function ProjectionChart({ overview, selected, choose }: { overview: Overview; selected?: number; choose?: (index: number) => void }) {
  const amounts = overview.months.flatMap((month) => month.closing === null ? [] : [month.closing]);
  const min = Math.min(0, ...amounts), max = Math.max(1, ...amounts);
  const y = (value: number) => 168 - ((value - min) / (max - min)) * 140;
  const x = (index: number) => 26 + index * (548 / Math.max(1, overview.months.length - 1));
  return <div className={choose ? "ledger-panel ledger-chart" : "ledger-chart"}>
    {choose && <h2>Evolução do saldo</h2>}
    {amounts.length === 0 ? <p>O gráfico aparece quando houver um saldo de referência disponível.</p> : <>
      <svg viewBox="0 0 600 192" role="img" aria-label="Evolução do saldo projetado mês a mês">
        <path d={`M 14 ${y(0)} H 586`} className="ledger-chart-zero" />
        <polyline points={amounts.map((value, index) => `${x(index)},${y(value)}`).join(" ")} className="ledger-chart-line" />
        {amounts.map((value, index) => <circle key={index} cx={x(index)} cy={y(value)} r={selected === index ? 7 : 4.5} />)}
      </svg>
      {choose && <div className="ledger-chart-months">
        {overview.months.map((month, index) => <button type="button" key={month.month} aria-pressed={selected === index} onClick={() => choose(index)}>
          {monthLabel(month.month, true)}<strong>{formatAmount(month.closing)}</strong>
        </button>)}
      </div>}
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
  const cashMode = ledger.pendingCardPurchases !== undefined;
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
        {cashMode && row.kind === "expense" && row.owner !== "me" &&
          ` · ${people.find((person) => person.value === row.owner)?.label ?? "A identificar"}`}</small></span>
      <span><strong>{money(row.amount)}</strong><small>{movementName[cashMode ? cashMovementType(row) : row.kind]} · {
        cashMode && cardIds.has(row.instrumentId) && row.status !== "cancelled" ? "Na fatura" : row.bankStatusUnknown ? "Banco sem status" : statusName[row.status]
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
  return <details className="ledger-review">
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

function Movements({ ledger, decide, disabled, today, write, onDelete }: {
  ledger: Ledger; decide: Decide; disabled: boolean; today: string; write: Write; onDelete: (row: Movement) => void;
}) {
  const [period, setPeriod] = useState(monthOf(today));
  const [editing, setEditing] = useState<Movement | null>(null);
  const [person, setPerson] = useState("");
  const [instrument, setInstrument] = useState("");
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [review, setReview] = useState(false);
  const [limit, setLimit] = useState(30);
  const changePeriod = (month: string) => {
    setPeriod(month);
    setLimit(30);
  };
  const all = { value: "", label: "Todos" };
  const cashMode = ledger.pendingCardPurchases !== undefined;
  const rows = ledger.movements.filter((row) => !row.linkedTo &&
    (review ? !!row.review && row.status !== "cancelled" : statementDate(row).startsWith(period)) &&
    (!person || row.owner === person) && (!instrument || row.instrumentId === instrument || row.toInstrumentId === instrument) &&
    (!kind || (cashMode ? cashMovementType(row) : row.kind) === kind) &&
    (!category || row.category === category) && (!status || row.status === status))
    .sort((a, b) => statementDate(b).localeCompare(statementDate(a)));
  const total = rows.filter(row=>!row.provisional).reduce((sum, row) => sum + row.amount, 0);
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
          data={[all, ...(cashMode ? cashMovementTypes : Object.entries(movementName).map(([value, label]) => ({ value, label })))]} />
        <NativeSelect label="Categoria" value={category} onChange={(event) => setCategory(event.currentTarget.value)} data={[all, ...categories]} />
        <NativeSelect label="Status" value={status} onChange={(event) => setStatus(event.currentTarget.value)}
          data={[all, ...Object.entries(statusName).map(([value, label]) => ({ value, label }))]} />
      </div>
      <Checkbox className="ledger-review-toggle" label="Mostrar conciliações pendentes de qualquer período" checked={review} onChange={(event) => setReview(event.currentTarget.checked)} />
      <div className="ledger-movements-total" role="status" aria-atomic="true">
        <span>Total dos resultados</span>
        <strong>{money(total)}</strong>
      </div>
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
      const reported = ledger.pendingCardPurchases === undefined ? [] : ledger.bills.filter((bill) => bill.cardId === card.id);
      const reportedCurrent = reported.find((bill) => bill.due >= today) ?? reported.at(-1);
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
        {ledger.pendingCardPurchases !== undefined && card.institution && <>
          {reportedCurrent ? <p className="ledger-current-bill">Total informado pelo banco <strong>{money(reportedCurrent.total)}</strong>
            <span>Vencimento {dateLabel(reportedCurrent.due)} · Consulta</span></p> : <p>O banco ainda não informou o total da fatura.</p>}
          {reported.length > 1 && <details className="ledger-disclosure">
            <summary>Outras faturas informadas</summary>
            <ul className="ledger-simple-list">{reported.filter((bill) => bill.id !== reportedCurrent?.id).map((bill) =>
              <li key={bill.id}>{dateLabel(bill.due)} <strong>{money(bill.total)}</strong></li>)}</ul>
          </details>}
        </>}
        {current ? <p className="ledger-current-bill">{ledger.pendingCardPurchases === undefined ? "Fatura atual" : "Lançamentos do orçamento"}
          <strong>{current.requiresReview ? "Em revisão" : money(current.outstanding)}</strong><span>Vencimento {dateLabel(current.due)}</span></p>
          : !linkedCard && <p>{ledger.pendingCardPurchases === undefined ? "Sem fatura atual confirmada." : "Nenhum lançamento no orçamento para este cartão."}</p>}
        {bills.map((bill) => <details className="ledger-bill" key={bill.id}>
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

function CardPurchaseQueue({ ledger, write, busy }: { ledger: Ledger; write: Write; busy: boolean }) {
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(6);
  const rows = ledger.pendingCardPurchases ?? [];
  async function review(row: Movement, action: "register" | "ignore", due?: string) {
    setError("");
    try {
      await write(`/ledger/card-purchases/${encodeURIComponent(row.id)}/review`, "PUT",
        action === "register" ? { action, amount: row.amount, ...(due && { due }) } : { action });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível revisar a compra.");
    }
  }
  return <section className="ledger-panel">
    <h2>Compras pendentes dos cartões</h2>
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {rows.length === 0 ? <p>Nenhuma compra pendente.</p> : <ul className="ledger-movements">
      {rows.slice(0, limit).map((row) => <li key={row.id}>
        <div className="ledger-row-title">
          <span><strong>{row.description}</strong><small>{dateLabel(row.date)} · {ledger.instruments.find((card) => card.id === row.instrumentId)?.name}</small></span>
          <strong>{money(row.amount)}</strong>
        </div>
        <form className="ledger-form" onSubmit={(event) => {
          event.preventDefault();
          const due = row.due ?? String(new FormData(event.currentTarget).get("due") ?? "");
          void review(row, "register", due);
        }}>
          {row.due ? <small>Vencimento {dateLabel(row.due)}</small>
            : <TextInput name="due" type="date" label="Vencimento da fatura" required />}
          <div className="ledger-inline">
            <Button type="submit" variant="light" size="compact-sm" disabled={busy}>Registrar no orçamento</Button>
            <Button type="button" variant="subtle" size="compact-sm" disabled={busy} onClick={() => void review(row, "ignore")}>Ignorar</Button>
          </div>
        </form>
      </li>)}
    </ul>}
    {rows.length > limit && <Button variant="subtle" onClick={() => setLimit((count) => count + 6)}>Ver mais compras</Button>}
  </section>;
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

function SettingsView({ ledger, overview, user, onLogout, write, openInstrument, legacyBudget, persistence, refresh }: {
  ledger: Ledger; overview: Overview; user: AuthUser; onLogout: () => Promise<void>; write: Write; openInstrument: () => void;
  legacyBudget?: State | null; persistence?: BudgetPersistence; refresh: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [legacyImport, setLegacyImport] = useState<State | null>(null);
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(ledger, null, 2)], { type: "application/json;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `controle-renda-movimentacoes-${financialDate()}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível concluir."); }
    finally { setBusy(false); }
  }
  async function createPerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      await write("/ledger/people", "POST", { name });
      setName("");
    });
  }
  return <div className="ledger-columns">
    <section className="ledger-panel">
      <h2>Contas e cartões</h2>
      <AccountList accounts={overview.accounts} />
      <p>Selecione as contas que entram no saldo e nas projeções.</p>
      <div className="ledger-form">
        {overview.accounts.map((account) => <Checkbox key={account.id} label={account.name} checked={account.included} disabled={busy || !!account.replacementId}
          onChange={(event) => {
            const included = event.currentTarget.checked;
            void run(() => write(`/ledger/instruments/${encodeURIComponent(account.id)}/selection`, "PUT", { included }));
          }} />)}
        {overview.selectionRequired && <Button variant="light" disabled={busy}
          onClick={() => void run(() => write("/ledger/instruments/legacy-account/selection", "PUT", { included: true, confirmIndependent: true }))}>Confirmar conta legada independente</Button>}
        {ledger.instruments.filter((item) => item.legacy).map((item) => <LegacyLink key={item.id} instrument={item}
          options={ledger.instruments.filter((option) => !option.legacy && option.kind === item.kind)}
          write={write} />)}
        {overview.accounts.filter((item) => !item.institution && !item.replacementId).map((account) =>
          <ManualBalance key={account.id} account={account} write={write} />)}
        <Button variant="light" onClick={openInstrument}>Cadastrar conta ou cartão</Button>
      </div>
    </section>
    <section className="ledger-panel">
      <h2>Pessoas</h2>
      <ul className="ledger-simple-list">{peopleOptions(ledger).slice(1).map((person) => <li key={person.value}>{person.label}</li>)}</ul>
      <form className="ledger-form" onSubmit={(event) => void createPerson(event)}>
        <TextInput label="Nome da pessoa" value={name} onChange={(event) => setName(event.currentTarget.value)} maxLength={60} required />
        <Button type="submit" variant="light" loading={busy}>Adicionar pessoa</Button>
      </form>
    </section>
    <section className="ledger-panel">
      <h2>Conexões bancárias</h2>
      {ledger.bankSync?.enabled && <p>Última consulta · {ledger.bankSync.checkedAt ? new Date(ledger.bankSync.checkedAt).toLocaleString("pt-BR") : "Em andamento"}</p>}
      {ledger.bankSync?.sources.map((source) => <p key={source.institution}>
        {bankNames[source.institution]} · {source.status === "ready" ? "Consulta concluída" :
          source.status === "reconnect" ? "Renove o consentimento no Pluggy Passport" : "Consulta incompleta ou indisponível"}
        {source.providerUpdatedAt ? ` · Provedor atualizado em ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Cuiaba" }).format(new Date(source.providerUpdatedAt))}` : ""}
      </p>)}
      {ledger.instruments.some((item) => item.institution) ? <ul className="ledger-simple-list">
        {ledger.instruments.filter((item) => item.institution).map((item) => <li key={item.id}>{item.name}
          <strong>{item.sync === "ready" ? "Sincronizado" : item.sync === "partial" ? "Dados incompletos" : "Indisponível"}</strong></li>)}
      </ul> : <p>Nenhuma conexão sincronizada.</p>}
      {ledger.bankSync?.enabled ? <>
        <p>Consulta os dados disponíveis, sem forçar o banco. Intervalo mínimo de um minuto.</p>
        <Button variant="light" loading={busy} onClick={() => void run(()=>write("/ledger/consult","POST"))}>Consultar novamente</Button>
      </> : <Button variant="light" onClick={() => void refresh()}>Atualizar leitura</Button>}
    </section>
    <AutomationSettings ledger={ledger} write={write} run={run} busy={busy}/>
    <section className="ledger-panel">
      <h2>Dados e backups</h2>
      <p>Exporte as movimentações para consulta. O backup restaurável completo é feito no servidor.</p>
      <Button variant="light" onClick={download}>Exportar movimentações</Button>
      {persistence && <div className="ledger-form">
        <label>Selecionar backup legado <input type="file" accept=".json,application/json" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void run(async () => setLegacyImport(parseBackup(await file.text())));
        }} /></label>
        {legacyBudget && <Button variant="light" onClick={() => setLegacyImport(legacyBudget)}>Revisar dados antigos deste navegador</Button>}
        {legacyImport && <Alert color="yellow">
          O arquivo contém {legacyImport.entries.length} lançamentos. A importação substitui o orçamento legado atual.
          <div className="ledger-inline">
            <Button color="orange" disabled={busy} onClick={() => void run(async () => {
              const loaded = await persistence.load();
              await persistence.save(legacyImport, loaded.snapshot);
              setLegacyImport(null);
              await refresh();
            })}>Confirmar importação legada</Button>
            <Button variant="subtle" onClick={() => setLegacyImport(null)}>Cancelar</Button>
          </div>
        </Alert>}
      </div>}
    </section>
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <AccountPanel user={user} onLogout={onLogout} />
  </div>;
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
    <summary>Atualizar saldo de {account.name}</summary>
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
