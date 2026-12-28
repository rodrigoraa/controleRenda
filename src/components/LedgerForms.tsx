import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, Checkbox, NativeSelect, TextInput } from "@mantine/core";
import { dateLabel, MAX_AMOUNT_CENTS, money, parseMoney } from "../lib/finance";
import { financialDate, firstDue, installmentSchedule, type Instrument, type Ledger, type Movement, type MovementKind } from "../lib/ledger";
import type { Owner, Person } from "../lib/types";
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
export type Write = <T = void>(path: string, method: "POST" | "PUT" | "DELETE", payload?: unknown) => Promise<T>;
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
    <form className="cr-form" onSubmit={onSubmit} aria-busy={busy}>
      {children}
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <footer className="cr-form-footer">
        <Button type="submit" fullWidth loading={busy}>{action}</Button>
      </footer>
    </form>
  </Modal>;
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
  const [amountMode, setAmountMode] = useState<"total" | "installment">("total");
  const [totalInput, setTotalInput] = useState("");
  const [installmentInput, setInstallmentInput] = useState("");
  const [countInput, setCountInput] = useState("1");
  const [selected, setSelected] = useState("");
  const [person, setPerson] = useState<Owner>("me");
  const [newPerson, setNewPerson] = useState("");
  const [addingPerson, setAddingPerson] = useState(false);
  const [savingPerson, setSavingPerson] = useState(false);
  const [personError, setPersonError] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [creditRepeat, setCreditRepeat] = useState(false);
  const [date, setDate] = useState(financialDate);
  const kind = cashMode && type === "expense" && method !== "debit"
    ? method === "bill-payment" ? "bill-payment" : "purchase"
    : type;
  const purchase = kind === "purchase";
  const credit = purchase && method === "credit";
  const recurringCredit = credit && creditRepeat;
  const installmentPurchase = credit && !recurringCredit;
  const repayment = kind === "reimbursement";
  const hasOwner = purchase || kind === "expense" || repayment;
  const payment = kind === "bill-payment";
  const transfer = kind === "transfer";
  const perInstallment = installmentPurchase && amountMode === "installment";
  const count = installmentPurchase ? Number(countInput) : 1;
  const enteredAmount = parseMoney(perInstallment ? installmentInput : totalInput);
  const total = enteredAmount === null ? null : enteredAmount * (perInstallment ? count : 1);
  const accounts = ledger.instruments.filter((item) => item.kind === "account" && !item.replacementId);
  const cards = ledger.instruments.filter((item) => item.kind === "card" && !item.replacementId);
  const sources = credit ? cards : accounts;
  const source = sources.find((item) => item.id === selected) ?? sources[0];
  const mayRepeat = kind === "income" || kind === "expense";
  const defaultDue = credit && source && date ? firstDue(source, date) : undefined;
  const recurrenceFields = <>
    <TextInput type="number" min={1} max={12} name="frequency" label="Repetir a cada quantos meses?" defaultValue={1} required />
    <TextInput name="until" type="date" label="Data de encerramento" min={date} />
  </>;
  async function addPerson() {
    if (savingPerson || !newPerson.trim()) return;
    setPersonError("");
    setSavingPerson(true);
    try {
      const created = await write<Person>("/ledger/people", "POST", { name: newPerson });
      setPerson(created.id);
      setAddingPerson(false);
      setNewPerson("");
    } catch (error) {
      setPersonError(error instanceof Error ? error.message : "Não foi possível cadastrar.");
    } finally {
      setSavingPerson(false);
    }
  }
  return <FinancialForm title="Novo lançamento" close={close} action="Salvar lançamento" submit={async (form) => {
    if (savingPerson) throw new Error("Aguarde o cadastro da pessoa.");
    if (!source) throw new Error("Cadastre uma conta ou cartão em Configurações.");
    const values = Object.fromEntries(form.entries());
    if (!total) throw new Error("Informe um valor maior que zero, com até duas casas decimais.");
    if (total > MAX_AMOUNT_CENTS) throw new Error(`O total deve ser de até ${money(MAX_AMOUNT_CENTS)}.`);
    if (total < count) throw new Error("O total deve ser de pelo menos um centavo por parcela.");
    if (repayment && ["unknown", "me"].includes(person)) throw new Error("Escolha a pessoa que fez o repasse.");
    await write("/ledger/movements", "POST", {
      id, kind, instrumentId: source.id,
      description: values.description,
      amount: total,
      date: values.date,
      owner: hasOwner ? person : "me",
      ...(purchase && method !== "bill-payment" && { paymentMethod: method }),
      ...(payment && { cardId: values.cardId }),
      ...(transfer && { toInstrumentId: values.toInstrumentId }),
      ...(values.due && { due: values.due }),
      ...(values.category && { category: values.category, ...(values.remember && {remember:true}) }),
      ...(values.notes && { notes: values.notes }),
      ...(credit && { count }),
      planned: values.planned === "on",
      ...((recurringCredit || (mayRepeat && repeat)) && {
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
    {(cashMode ? type === "expense" : purchase) && <NativeSelect label="Forma de pagamento" value={method}
      onChange={(event) => setMethod(event.currentTarget.value as typeof method)}
      data={cashMode ? [{ value: "debit", label: "À vista" }, { value: "credit", label: "Compra no crédito" },
        { value: "bill-payment", label: "Pagamento de fatura" }]
      : [{ value: "debit", label: "Débito" }, { value: "pix", label: "Pix" },
        { value: "cash", label: "Dinheiro" }, { value: "credit", label: "Crédito" }]} />}
    {credit && <Checkbox label="Compra recorrente" checked={creditRepeat}
      onChange={(event) => setCreditRepeat(event.currentTarget.checked)} />}
    {recurringCredit && recurrenceFields}
    {installmentPurchase && <>
      <TextInput label="Parcelas" type="number" min={1} max={120} value={countInput}
        onChange={(event) => setCountInput(event.currentTarget.value)} required />
      <NativeSelect label="Como informar o valor" value={amountMode}
        onChange={(event) => setAmountMode(event.currentTarget.value === "installment" ? "installment" : "total")}
        data={[{ value: "total", label: "Valor total da compra" }, { value: "installment", label: "Valor de cada parcela" }]} />
    </>}
    <TextInput label={recurringCredit ? "Valor de cada cobrança (R$)" : perInstallment
      ? "Valor de cada parcela (R$)" : credit ? "Valor total da compra (R$)" : "Valor (R$)"}
      inputMode="decimal" placeholder="0,00" value={perInstallment ? installmentInput : totalInput}
      onChange={(event) => (perInstallment ? setInstallmentInput : setTotalInput)(event.currentTarget.value)} required />
    {perInstallment && total !== null && total > 0 && total <= MAX_AMOUNT_CENTS &&
      Number.isInteger(count) && count >= 1 && count <= 120 && <output>Total da compra · {money(total)}</output>}
    <NativeSelect label={credit ? "Cartão" : "Conta"} value={source?.id ?? ""} onChange={(event) => setSelected(event.currentTarget.value)}
      data={sources.length ? instrumentOptions(sources) : [{ value: "", label: "Cadastre em Configurações" }]} required />
    {transfer && <NativeSelect name="toInstrumentId" label="Conta de destino" required
      data={[{ value: "", label: "Escolher" }, ...instrumentOptions(accounts.filter((item) => item.id !== source?.id))]} />}
    {payment && <NativeSelect name="cardId" label="Cartão da fatura" required data={instrumentOptions(cards)} />}
    {hasOwner && <>
      <NativeSelect label={repayment ? "Pessoa" : "Responsável"} value={person} onChange={(event) => setPerson(event.currentTarget.value as Owner)}
        data={peopleOptions(ledger).filter((item) => !repayment || !["unknown", "me"].includes(item.value))} />
      {addingPerson ? <div className="ledger-inline">
        <TextInput label="Nome da pessoa" value={newPerson} onChange={(event) => setNewPerson(event.currentTarget.value)}
          disabled={savingPerson} maxLength={60} onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void addPerson();
          }} />
        <Button type="button" variant="light" loading={savingPerson} onClick={() => void addPerson()} disabled={!newPerson.trim()}>Cadastrar</Button>
      </div> : <Button size="compact-sm" variant="subtle" type="button" onClick={() => setAddingPerson(true)}>Adicionar pessoa</Button>}
      {personError && <Alert color="red">{personError}</Alert>}
    </>}
    {payment && <TextInput label="Vencimento da fatura" name="due" type="date" required />}
    <TextInput label={recurringCredit ? "Data da primeira compra" : "Data"} name="date" type="date"
      value={date} onChange={(event) => setDate(event.currentTarget.value)} required />
    {credit && !defaultDue && <TextInput label="Vencimento da primeira fatura" name="due" type="date" min={date} required />}
    {(!purchase && !payment && !transfer) && <Checkbox name="planned" label="Ainda não foi pago ou recebido" />}
    <details className="ledger-review">
      <summary>Mais opções</summary>
      <div className="ledger-form">
        <TextInput name="category" label="Categoria" maxLength={50} />
        {purchase && <Checkbox name="remember" label="Lembrar para as próximas compras" />}
        <TextInput name="notes" label="Observações" maxLength={500} />
        {defaultDue && <TextInput label="Vencimento da primeira fatura" name="due" type="date" min={date} />}
        {mayRepeat && <>
          <Checkbox label="Repetir lançamento" checked={repeat} onChange={(event) => setRepeat(event.currentTarget.checked)} />
          {repeat && recurrenceFields}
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
