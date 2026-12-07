import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, Checkbox, NativeSelect, TextInput } from "@mantine/core";
import { dateLabel, money, parseMoney } from "../lib/finance";
import { financialDate, firstDue, installmentSchedule, type Instrument, type Ledger, type Movement, type MovementKind } from "../lib/ledger";
import type { Owner } from "../lib/types";
import { Modal } from "./Modal";

export const movementName: Record<MovementKind, string> = {
  purchase: "Compra", income: "Receita", expense: "Despesa", transfer: "Transferência própria",
  "bill-payment": "Pagamento de fatura", reimbursement: "Repasse", refund: "Estorno", unclassified: "A classificar",
};
export const cashMovementTypes = [
  { value: "income", label: "Receita" }, { value: "expense", label: "Despesa" },
];

export function cashMovementType(row: Movement) {
  return (row.direction ?? (["income", "refund", "reimbursement"].includes(row.kind) ? 1 : -1)) > 0
    ? "income" : "expense";
}
export const statusName: Record<Movement["status"], string> = {
  planned: "Previsto", pending: "Pendente", posted: "Efetivado", cancelled: "Cancelado",
};
export type Write = (path: string, method: "POST" | "PUT", payload: unknown) => Promise<void>;
export const formatAmount = (amount: number | null | undefined) => amount == null ? "Indisponível" : money(amount);

export function peopleOptions(ledger: Ledger) {
  return [
    { value: "unknown", label: "A identificar" },
    { value: "me", label: "Eu" },
    { value: "mother", label: "Minha mãe" },
    ...ledger.people?.map((person) => ({ value: person.id, label: person.name })) ?? [],
  ];
}

export const instrumentOptions = (items: Instrument[]) => items.map(({ id, name }) => ({ value: id, label: name }));

function FinancialForm({ children, title, submit, close, action = "Salvar" }: {
  children: ReactNode; title: string; submit: (form: FormData) => Promise<void>; close: () => void; action?: string;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await submit(new FormData(event.currentTarget));
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={title} onClose={() => { if (!busy) close(); }}>
    <form className="ledger-form" onSubmit={onSubmit}>
      {children}
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <Button type="submit" loading={busy}>{action}</Button>
    </form>
  </Modal>;
}

function positiveMoney(value: FormDataEntryValue | null) {
  const amount = parseMoney(String(value ?? ""));
  if (!amount) throw new Error("Informe um valor maior que zero.");
  return amount;
}

export function EditMovementDate({ row, write, close, saved }: {
  row: Movement; write: Write; close: () => void; saved: (date: string) => void;
}) {
  const expectedDate = row.repeat ? row.scheduledOn ?? row.date : row.date;
  return <FinancialForm title="Editar data" close={close} action="Salvar data" submit={async (form) => {
    const date = String(form.get("date"));
    await write(`/ledger/movements/${encodeURIComponent(row.id)}/date`, "PUT", { date, expectedDate });
    saved(date);
  }}>
    <strong>{row.description}</strong>
    <TextInput type="date" name="date" label={row.repeat ? "Data inicial da recorrência" : "Data do lançamento"}
      defaultValue={expectedDate} min="2000-01-01" max="2099-12-31" required />
    {row.repeat && <p>A alteração atualiza toda a série. As datas efetivas já confirmadas são preservadas.</p>}
    {row.installment && row.group && <p>A data da compra será atualizada em todas as parcelas cadastradas manualmente.</p>}
  </FinancialForm>;
}

export function NewMovement({ ledger, write, close }: { ledger: Ledger; write: Write; close: () => void }) {
  const cashMode = ledger.pendingCardPurchases !== undefined;
  const [id] = useState(() => crypto.randomUUID());
  const [type, setType] = useState<MovementKind>(cashMode ? "expense" : "purchase");
  const [method, setMethod] = useState<NonNullable<Movement["paymentMethod"]> | "bill-payment">("debit");
  const [selected, setSelected] = useState("");
  const [person, setPerson] = useState<Owner>("me");
  const [newPerson, setNewPerson] = useState("");
  const [addingPerson, setAddingPerson] = useState(false);
  const [personError, setPersonError] = useState("");
  const [repeat, setRepeat] = useState(false);
  const date = financialDate();
  const kind = cashMode && type === "expense" && method !== "debit"
    ? method === "bill-payment" ? "bill-payment" : "purchase"
    : type;
  const purchase = kind === "purchase";
  const credit = purchase && method === "credit";
  const repayment = kind === "reimbursement";
  const payment = kind === "bill-payment";
  const transfer = kind === "transfer";
  const accounts = ledger.instruments.filter((item) => item.kind === "account" && !item.replacementId);
  const cards = ledger.instruments.filter((item) => item.kind === "card" && !item.replacementId);
  const sources = credit ? cards : accounts;
  const source = sources.find((item) => item.id === selected) ?? sources[0];
  const mayRepeat = kind === "income" || kind === "expense";
  async function addPerson() {
    setPersonError("");
    try {
      await write("/ledger/people", "POST", { name: newPerson });
      setAddingPerson(false);
      setNewPerson("");
    } catch (error) {
      setPersonError(error instanceof Error ? error.message : "Não foi possível cadastrar.");
    }
  }
  return <FinancialForm title="Novo lançamento" close={close} action="Salvar lançamento" submit={async (form) => {
    if (!source) throw new Error("Cadastre uma conta ou cartão em Configurações.");
    const values = Object.fromEntries(form.entries());
    if (repayment && ["unknown", "me"].includes(person)) throw new Error("Escolha a pessoa que fez o repasse.");
    await write("/ledger/movements", "POST", {
      id, kind, instrumentId: source.id,
      description: values.description,
      amount: positiveMoney(form.get("amount")),
      date: values.date,
      owner: purchase || repayment ? person : "me",
      ...(purchase && method !== "bill-payment" && { paymentMethod: method }),
      ...(payment && { cardId: values.cardId }),
      ...(transfer && { toInstrumentId: values.toInstrumentId }),
      ...(values.due && { due: values.due }),
      ...(values.category && { category: values.category }),
      ...(values.notes && { notes: values.notes }),
      ...(credit && { count: Number(values.count) }),
      planned: values.planned === "on",
      ...(mayRepeat && repeat && {
        repeat: { every: Number(values.frequency), ...(values.until && { until: values.until }) },
      }),
    });
  }}>
    <NativeSelect label="Tipo de lançamento" value={type} onChange={(event) => {
      const next = event.currentTarget.value as MovementKind;
      setType(next);
      if (next === "reimbursement") setPerson("mother");
    }} data={cashMode ? cashMovementTypes : Object.entries(movementName).filter(([value]) => !["refund", "unclassified"].includes(value))
      .map(([value, label]) => ({ value, label }))} />
    <TextInput label="Descrição" name="description" required maxLength={160} autoFocus />
    <TextInput label="Valor (R$)" name="amount" inputMode="decimal" placeholder="0,00" required />
    {(cashMode ? type === "expense" : purchase) && <NativeSelect label="Forma de pagamento" value={method}
      onChange={(event) => setMethod(event.currentTarget.value as typeof method)}
      data={cashMode ? [{ value: "debit", label: "À vista" }, { value: "credit", label: "Compra no crédito" },
        { value: "bill-payment", label: "Pagamento de fatura" }]
      : [{ value: "debit", label: "Débito" }, { value: "pix", label: "Pix" },
        { value: "cash", label: "Dinheiro" }, { value: "credit", label: "Crédito" }]} />}
    <NativeSelect label={credit ? "Cartão" : "Conta"} value={source?.id ?? ""} onChange={(event) => setSelected(event.currentTarget.value)}
      data={sources.length ? instrumentOptions(sources) : [{ value: "", label: "Cadastre em Configurações" }]} required />
    {transfer && <NativeSelect name="toInstrumentId" label="Conta de destino" required
      data={[{ value: "", label: "Escolher" }, ...instrumentOptions(accounts.filter((item) => item.id !== source?.id))]} />}
    {payment && <NativeSelect name="cardId" label="Cartão da fatura" required data={instrumentOptions(cards)} />}
    {!cashMode && (purchase || repayment) && <>
      <NativeSelect label={repayment ? "Pessoa" : "Responsável"} value={person} onChange={(event) => setPerson(event.currentTarget.value as Owner)}
        data={peopleOptions(ledger).filter((item) => !repayment || !["unknown", "me"].includes(item.value))} />
      {addingPerson ? <div className="ledger-inline">
        <TextInput label="Nome da pessoa" value={newPerson} onChange={(event) => setNewPerson(event.currentTarget.value)} maxLength={60} />
        <Button type="button" variant="light" onClick={() => void addPerson()} disabled={!newPerson.trim()}>Cadastrar</Button>
      </div> : <Button size="compact-sm" variant="subtle" type="button" onClick={() => setAddingPerson(true)}>Adicionar pessoa</Button>}
      {personError && <Alert color="red">{personError}</Alert>}
    </>}
    {credit && <TextInput label="Parcelas" name="count" type="number" min={1} max={120} defaultValue={1} required />}
    {payment && <TextInput label="Vencimento da fatura" name="due" type="date" required />}
    {credit && !firstDue(source ?? { id: "", name: "", kind: "card", included: true }, date) &&
      <TextInput label="Vencimento da primeira fatura" name="due" type="date" required />}
    <TextInput label="Data" name="date" type="date" defaultValue={date} required />
    {(!purchase && !payment && !transfer) && <Checkbox name="planned" label="Ainda não foi pago ou recebido" />}
    <details>
      <summary>Mais opções</summary>
      <div className="ledger-form">
        <TextInput name="category" label="Categoria" maxLength={50} />
        <TextInput name="notes" label="Observações" maxLength={500} />
        {credit && source && firstDue(source, date) && <TextInput label="Vencimento da primeira fatura" name="due" type="date" />}
        {mayRepeat && <>
          <Checkbox label="Repetir lançamento" checked={repeat} onChange={(event) => setRepeat(event.currentTarget.checked)} />
          {repeat && <>
            <TextInput type="number" min={1} max={12} name="frequency" label="Repetir a cada quantos meses?" defaultValue={1} required />
            <TextInput name="until" type="date" label="Data de encerramento" />
          </>}
        </>}
      </div>
    </details>
  </FinancialForm>;
}

export function NewInstrument({ write, close }: { write: Write; close: () => void }) {
  const [id] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<Instrument["kind"]>("account");
  return <FinancialForm title="Cadastrar conta ou cartão" close={close} submit={async (form) => {
    const name = form.get("name");
    if (kind === "card") {
      await write("/ledger/instruments", "POST", { id, name, kind, closingDay: Number(form.get("close")), dueDay: Number(form.get("due")) });
      return;
    }
    const raw = String(form.get("balance") ?? "").trim();
    const balance = parseMoney(raw.replace(/^-/, ""));
    if (balance === null) throw new Error("Informe o saldo de hoje.");
    await write("/ledger/instruments", "POST", { id, name, kind, balance: raw.startsWith("-") ? -balance : balance });
  }}>
    <NativeSelect label="Tipo" value={kind} onChange={(event) => setKind(event.currentTarget.value as Instrument["kind"])}
      data={[{ value: "account", label: "Conta" }, { value: "card", label: "Cartão de crédito" }]} />
    <TextInput name="name" label="Nome" required maxLength={120} autoFocus />
    {kind === "account" ? <TextInput name="balance" label="Saldo de hoje (R$)" inputMode="decimal" required /> : <>
      <TextInput name="close" label="Dia de fechamento" type="number" min={1} max={31} required />
      <TextInput name="due" label="Dia de vencimento" type="number" min={1} max={31} required />
    </>}
  </FinancialForm>;
}

export function PurchaseSimulation({ ledger, today, simulate }: {
  ledger: Ledger; today: string; simulate: (rows: Movement[]) => {
    before: number | null; after: number | null; immediate: number | null; lowest: number | null;
  };
}) {
  const [credit, setCredit] = useState(false);
  const [selected, setSelected] = useState("");
  const [amount, setAmount] = useState("");
  const [count, setCount] = useState("1");
  const accounts = ledger.instruments.filter((item) => item.kind === "account" && item.included);
  const cards = ledger.instruments.filter((item) => item.kind === "card" && !item.replacementId);
  const sources = credit ? cards : accounts;
  const source = sources.find((item) => item.id === selected) ?? sources[0];
  const value = parseMoney(amount);
  const parts = credit ? Number(count) : 1;
  const due = credit && source ? firstDue(source, today) : today;
  const schedule = value && due && Number.isInteger(parts) && parts >= 1 && parts <= 120 && parts <= value
    ? installmentSchedule(value, parts, due, source?.dueDay ?? Number(due.slice(-2))) : [];
  const result = source && schedule.length ? simulate(schedule.map((part, index) => ({
    ...part, id: `simulation:${index}`, instrumentId: source.id, owner: "me",
    kind: "purchase", description: "Compra simulada", date: today, status: "posted",
    recordedAt: new Date(Date.now() + 1).toISOString(), estimatedDue: credit,
  }))) : null;
  return <section className="ledger-panel">
    <h2>Simular compra</h2>
    <div className="ledger-fields">
      <TextInput label="Valor da compra (R$)" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.currentTarget.value)} />
      <NativeSelect label="Forma de pagamento da simulação" value={credit ? "credit" : "cash"} onChange={(event) => setCredit(event.currentTarget.value === "credit")}
        data={[{ value: "cash", label: "À vista" }, { value: "credit", label: "Crédito" }]} />
      <NativeSelect label={credit ? "Cartão da simulação" : "Conta da simulação"} value={source?.id ?? ""} onChange={(event) => setSelected(event.currentTarget.value)} data={instrumentOptions(sources)} />
      {credit && <TextInput type="number" min={1} max={120} label="Parcelas da simulação" value={count} onChange={(event) => setCount(event.currentTarget.value)} />}
    </div>
    {result && <>
      <dl className="ledger-results">
        <div><dt>Impacto imediato</dt><dd>{formatAmount(result.immediate)}</dd></div>
        <div><dt>Fechamento antes</dt><dd>{formatAmount(result.before)}</dd></div>
        <div><dt>Fechamento depois</dt><dd>{formatAmount(result.after)}</dd></div>
        <div><dt>Menor saldo previsto</dt><dd>{formatAmount(result.lowest)}</dd></div>
      </dl>
      {result.lowest !== null && result.lowest < 0 && <Alert color="red">Risco de saldo negativo.</Alert>}
      {credit && <details><summary>Impacto nas faturas</summary>
        <ul>{schedule.map((part) => <li key={part.due}>{dateLabel(part.due)} · {money(part.amount)}</li>)}</ul>
      </details>}
    </>}
    {credit && source && !due && <p>Informe o vencimento do cartão para simular.</p>}
  </section>;
}
