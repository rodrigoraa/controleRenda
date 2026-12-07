import { useState, type FormEvent } from "react";
import { Button, Checkbox, NativeSelect, TextInput } from "@mantine/core";
import { ValidatedForm } from "../ui/ValidatedForm";
import { ArrowDownLeft, ArrowUpRight, Info } from "lucide-react";
import type { Entry, Occurrence, State, Transfer } from "../lib/types";
import type { PendingBankPurchase } from "../lib/bank-feed";
import {
  dateInMonth,
  dateLabel,
  MAX_AMOUNT_CENTS,
  moneyInput,
  parseMoney,
  monthOf,
  money,
  addMonths,
  monthLabel,
} from "../lib/finance";
import { Modal } from "./Modal";
import { PersonCreator, type AddPerson } from "./PersonControls";
import { personOptions } from "../lib/people";
export function EntryForm({
  month,
  today,
  state,
  editing,
  bankPurchase,
  initialMethod = "account",
  onSave,
  onClose,
  onAddPerson,
}: {
  month: string;
  today: string;
  state: State;
  editing?: Occurrence;
  bankPurchase?: PendingBankPurchase;
  initialMethod?: Entry["method"];
  onSave: (
    entry: Entry,
    count: number,
    settled: boolean,
    settledOn?: string,
    afterBalanceAnchor?: boolean,
  ) => void;
  onClose: () => void;
  onAddPerson?: AddPerson;
}) {
  const [kind, setKind] = useState<Entry["kind"]>(editing?.kind ?? "expense");
  const [method, setMethod] = useState<Entry["method"]>(
    editing?.method ?? bankPurchase?.method ?? initialMethod,
  );
  const [owner, setOwner] = useState<Entry["owner"]>(
    editing?.owner ?? bankPurchase?.owner ?? "me",
  );
  const [addingPerson, setAddingPerson] = useState(false);
  const [description, setDescription] = useState(
    editing?.description ?? bankPurchase?.description ?? "",
  );
  const sourceAmount = editing?.amount ?? bankPurchase?.amount;
  const [amount, setAmount] = useState(
    sourceAmount === undefined ? "" : moneyInput(sourceAmount),
  );
  const [installmentAmount, setInstallmentAmount] = useState("");
  const [byInstallment, setByInstallment] = useState(false);
  const [date, setDate] = useState(
    editing?.date ??
    bankPurchase?.invoiceDate ??
    bankPurchase?.date ??
    dateInMonth(month, Number(today.slice(8))),
  );
  const [confirmedDate, setConfirmedDate] = useState(editing?.settledOn ?? "");
  const [category, setCategory] = useState(editing?.category ?? "Outros");
  const [repeat, setRepeat] = useState<Entry["repeat"]>(
    editing?.repeat ?? "none",
  );
  const [count, setCount] = useState(1),
    [settled, setSettled] = useState(false),
    [afterBalanceAnchor, setAfterBalanceAnchor] = useState(!!editing?.settledAfterBalanceAnchor),
    [error, setError] = useState("");
  const hasInstallments = method === "card" && count > 1;
  const amountIsPerInstallment = hasInstallments && byInstallment;
  const amountInCents = parseMoney(
    amountIsPerInstallment ? installmentAmount : amount,
  );
  const totalAmount =
    amountInCents === null
      ? null
      : amountInCents * (amountIsPerInstallment ? count : 1);
  const actualDate = editing
    ? (editing.settledOn ? confirmedDate : undefined)
    : settled || (bankPurchase && !bankPurchase.awaitingBank)
      ? (bankPurchase ? date : today)
      : undefined;
  const canMarkAfterAnchor = method === "account" &&
    !!actualDate && actualDate === state.settings.balanceAnchor?.date;
  const categories =
    kind === "income"
      ? ["Salário", "Bolsa", "Sistema vendido", "Outros"]
      : [
          "Alimentação",
          "Moradia",
          "Transporte",
          "Saúde",
          "Estudos",
          "Lazer",
          "Compras",
          "Contas",
          "Outros",
        ];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!description.trim())
      return setError("Informe uma descrição para o lançamento.");
    if (totalAmount === null || totalAmount <= 0)
      return setError(
        "Informe um valor maior que zero, com até duas casas decimais.",
      );
    if (totalAmount > MAX_AMOUNT_CENTS)
      return setError(
        `O total da compra deve ser de até ${money(MAX_AMOUNT_CENTS)}.`,
      );
    if (monthOf(date) < state.settings.initialMonth)
      return setError(
        "A data precisa estar no mês inicial do controle ou depois dele.",
      );
    if (totalAmount < count)
      return setError("O total deve ser de pelo menos um centavo por parcela.");
    if (hasInstallments && addMonths(monthOf(date), count - 1) > "2099-12")
      return setError("A última parcela deve cair até dezembro de 2099.");
    onSave(
      {
        id: editing?.id ?? crypto.randomUUID(),
        description: description.trim(),
        amount: totalAmount,
        date,
        kind,
        method: kind === "income" ? "account" : method,
        owner: kind === "income" ? "me" : owner,
        category,
        repeat: hasInstallments ? "none" : repeat,
        ...(editing?.installment ? { installment: editing.installment } : {}),
      },
      count,
      settled,
      editing?.settledOn ? confirmedDate : undefined,
      canMarkAfterAnchor ? afterBalanceAnchor : undefined,
    );
  };
  return (
    <Modal
      title={editing ? "Editar lançamento" : bankPurchase ? "Registrar compra" : "Novo lançamento"}
      subtitle={
        editing
          ? editing.installment
            ? "Data e valor valem só para esta parcela. Mudar o responsável vale para toda a compra."
            : "Altere este lançamento. Outros meses mantêm os dados cadastrados."
          : bankPurchase
            ? bankPurchase.method === "account"
              ? bankPurchase.awaitingBank
                ? "A compra está pendente no banco. Confirme o pagamento se o dinheiro já saiu."
                : "A compra será lançada como despesa paga na conta manual."
              : `Compra de ${dateLabel(bankPurchase.date)}. Confira o mês da fatura do cartão manual.`
            : "Poucos detalhes. Tudo organizado."
      }
      onClose={onClose}
    >
      <ValidatedForm onSubmit={submit} className="cr-form">
        {!editing && !bankPurchase && (
          <div className="cr-kind-toggle">
            <Button
              type="button"
              variant={kind === "expense" ? "white" : "subtle"}
              aria-pressed={kind === "expense"}
              onClick={() => {
                setKind("expense");
                setCategory("Outros");
              }}
            >
              <ArrowUpRight size={17} />
              Despesa
            </Button>
            <Button
              type="button"
              variant={kind === "income" ? "white" : "subtle"}
              aria-pressed={kind === "income"}
              onClick={() => {
                setKind("income");
                setMethod("account");
                setCount(1);
                setCategory("Outros");
              }}
            >
              <ArrowDownLeft size={17} />
              Receita
            </Button>
          </div>
        )}
        <TextInput
          className="cr-field"
          withAsterisk={false}
          label={<>Descrição</>}
          required
          maxLength={120}
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="next"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={
            kind === "income"
              ? "Ex.: pagamento do sistema"
              : "Ex.: supermercado"
          }
        />
        {kind === "expense" && (
          <div className="cr-form-grid">
            <NativeSelect
              className="cr-field"
              label={<>Forma de pagamento</>}
              value={method}
              disabled={!!editing || !!bankPurchase}
              onChange={(e) => {
                setMethod(e.target.value as Entry["method"]);
                if (e.target.value === "account") setCount(1);
              }}
            >
              <option value="account">Pix, débito ou dinheiro</option>
              <option value="card">Cartão de crédito</option>
            </NativeSelect>
            <div className="person-field">
              <NativeSelect
                className="cr-field"
                label={<>Responsável</>}
                value={owner}
                onChange={(e) => setOwner(e.target.value as Entry["owner"])}
              >
                {personOptions(state.people).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </NativeSelect>
              {onAddPerson && !addingPerson && (
                <Button
                  type="button"
                  variant="subtle"
                  className="cr-add-person"
                  onClick={() => setAddingPerson(true)}
                >
                  Adicionar pessoa
                </Button>
              )}
              {onAddPerson && addingPerson && (
                <PersonCreator
                  onAdd={onAddPerson}
                  onCreated={(person) => {
                    setOwner(person.id);
                    setAddingPerson(false);
                  }}
                  onCancel={() => setAddingPerson(false)}
                />
              )}
            </div>
          </div>
        )}
        {method === "card" &&
          kind === "expense" &&
          !editing &&
          !bankPurchase &&
          repeat === "none" && (
            <div className="cr-form-grid">
              <NativeSelect
                className="cr-field"
                label={<>Parcelas</>}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              >
                {Array.from({ length: 24 }, (_, i) => (
                  <option value={i + 1} key={i}>
                    {i === 0 ? "À vista" : `${i + 1} parcelas`}
                  </option>
                ))}
              </NativeSelect>
              {hasInstallments && (
                <NativeSelect
                  className="cr-field"
                  label="Como informar o valor"
                  value={byInstallment ? "installment" : "total"}
                  onChange={(e) =>
                    setByInstallment(e.currentTarget.value === "installment")
                  }
                >
                  <option value="total">Valor total da compra</option>
                  <option value="installment">Valor de cada parcela</option>
                </NativeSelect>
              )}
            </div>
          )}
        <div className="cr-form-grid">
          <TextInput
            className="cr-field"
            withAsterisk={false}
            label={
              <>
                {amountIsPerInstallment
                  ? "Valor de cada parcela (R$)"
                  : hasInstallments
                    ? "Valor total da compra (R$)"
                    : "Valor (R$)"}
              </>
            }
            required
            inputMode="decimal"
            value={amountIsPerInstallment ? installmentAmount : amount}
            onChange={(e) => {
              const setValue = amountIsPerInstallment
                ? setInstallmentAmount
                : setAmount;
              setValue(e.currentTarget.value);
            }}
            placeholder="0,00"
          />
          <TextInput
            className="cr-field"
            withAsterisk={false}
            label={
              <>
                {method === "card"
                  ? editing
                    ? "Data na fatura"
                    : "Data na primeira fatura"
                  : bankPurchase ? "Data da movimentação" : "Data prevista"}
              </>
            }
            required
            type="date"
            min={`${state.settings.initialMonth}-01`}
            max={bankPurchase && method === "account" && actualDate ? today : "2099-12-31"}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        {amountIsPerInstallment &&
          totalAmount !== null &&
          totalAmount > 0 &&
          totalAmount <= MAX_AMOUNT_CENTS && (
            <output className="field-note">Total da compra · {money(totalAmount)}</output>
          )}
        {editing?.settledOn && (
          <>
            <TextInput
              className="cr-field"
              withAsterisk={false}
              label={
                <>
                  {kind === "income"
                    ? "Data do recebimento"
                    : "Data do pagamento"}
                </>
              }
              type="date"
              required
              min={`${state.settings.initialMonth}-01`}
              max={today}
              value={confirmedDate}
              onChange={(e) => setConfirmedDate(e.target.value)}
            />
            <p className="field-note">
              A data prevista organiza o orçamento. A data da movimentação
              informa quando o dinheiro realmente entrou ou saiu.
            </p>
          </>
        )}
        {editing?.repeat === "monthly" && (
          <p className="field-note">
            <Info size={16} />A mudança de data vale só para este lançamento. Os
            próximos meses continuam na data original.
          </p>
        )}
        {editing?.installment && (
          <p className="field-note">
            <Info size={16} />
            Data e valor mudam só nesta parcela. Ao alterar o responsável, ele
            será aplicado a todas as parcelas desta compra. Pagamentos e
            repasses já registrados são mantidos.
          </p>
        )}
        <div className="cr-form-grid">
          <NativeSelect
            className="cr-field"
            label={<>Categoria</>}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {[...new Set([...categories, category])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </NativeSelect>
          <NativeSelect
            className="cr-field"
            label={<>Repetição</>}
            value={repeat}
            disabled={!!editing || !!bankPurchase || count > 1}
            onChange={(e) => setRepeat(e.target.value as Entry["repeat"])}
          >
            <option value="none">Só desta vez</option>
            <option value="monthly">Todo mês</option>
          </NativeSelect>
        </div>
        {!editing && repeat === "monthly" && (
          <div className="recurrence-start">
            <p className="field-note">
              {kind === "income"
                ? "Primeiro recebimento"
                : "Primeiro lançamento"}{" "}
              em{" "}
              {date
                ? `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}`
                : "uma data a definir"}
              .
              {date &&
                ` Depois, uma vez por mês, a partir de ${monthLabel(monthOf(date))}. O valor não entra nos meses anteriores.`}
            </p>
            {addMonths(monthOf(today), 1) >= state.settings.initialMonth && (
              <Button
                type="button"
                variant="default"
                onClick={() => {
                  setDate(
                    dateInMonth(
                      addMonths(monthOf(today), 1),
                      Number((date || today).slice(8)),
                    ),
                  );
                  setSettled(false);
                }}
              >
                A partir do próximo mês
              </Button>
            )}
          </div>
        )}
        {method === "card" && (
          <p className="field-note">
            <Info size={16} />
            {editing
              ? "O mês da data escolhida define a fatura desta compra. Pagamentos e repasses já registrados permanecem na fatura original."
              : bankPurchase
                ? "O mês da data escolhida define em qual fatura o valor será lançado."
                : "O mês da data escolhida é o mês da fatura. As parcelas seguintes entram nos próximos meses."}
          </p>
        )}
        {hasInstallments && (
          <p className="field-note">
            O responsável escolhido vale para todas as {count} parcelas desta
            compra.
          </p>
        )}
        {!editing && (!bankPurchase || bankPurchase.awaitingBank) && method === "account" && (
          <Checkbox
            className="cr-checkbox"
            checked={settled}
            onChange={(e) => setSettled(e.target.checked)}
            label={
              kind === "income"
                ? "Já recebi este valor"
                : "Já paguei este valor"
            }
            description={bankPurchase ? "Use a data em que o dinheiro saiu da conta." : "Registrar com a data de hoje."}
          />
        )}
        {canMarkAfterAnchor && (
          <Checkbox
            className="cr-checkbox"
            checked={afterBalanceAnchor}
            onChange={(event) => setAfterBalanceAnchor(event.target.checked)}
            label="O dinheiro entrou ou saiu depois que informei o saldo"
          />
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer className="cr-form-footer">
          <Button variant="default" type="button" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="filled" type="submit">
            Salvar lançamento
          </Button>
        </footer>
      </ValidatedForm>
    </Modal>
  );
}
export function BalanceForm({
  current,
  onSave,
  onClose,
}: {
  current: number;
  onSave: (amount: number) => void;
  onClose: () => void;
}) {
  const [balance, setBalance] = useState(moneyInput(current));
  const [error, setError] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    const negative = balance.trim().startsWith("-");
    const value = parseMoney(balance.trim().replace(/^-/, "").trim());
    if (value === null) return setError("Informe um saldo válido.");
    onSave(negative ? -value : value);
  }
  return (
    <Modal
      title="Saldo da conta hoje"
      subtitle="Informe o valor que aparece agora no aplicativo do seu banco."
      onClose={onClose}
    >
      <ValidatedForm className="cr-form" onSubmit={submit}>
        <TextInput
          className="cr-field"
          withAsterisk={false}
          label={<>Saldo na conta hoje (R$)</>}
          required
          inputMode="decimal"
          value={balance}
          onChange={(event) => setBalance(event.target.value)}
        />
        <Checkbox
          className="cr-checkbox"
          checked={balance.trim().startsWith("-")}
          onChange={(event) => {
            const unsigned = balance.trim().replace(/^-/, "").trim() || "0";
            setBalance(event.target.checked ? `-${unsigned}` : unsigned);
          }}
          label="Saldo negativo"
        />
        <p className="field-note">
          Movimentos de hoje ou anteriores já fazem parte desse valor. Ao lançar
          outro movimento de hoje, você pode indicar que aconteceu depois do ajuste.
        </p>
        <p className="field-note">
          Despesas pendentes continuam nas previsões. Você pode informar zero
          ou um saldo negativo.
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <footer className="cr-form-footer">
          <Button type="button" variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="filled" type="submit">
            Salvar saldo atual
          </Button>
        </footer>
      </ValidatedForm>
    </Modal>
  );
}
export function SettingsForm({
  state,
  onSave,
  onClose,
}: {
  state: State;
  onSave: (settings: State["settings"]) => void;
  onClose: () => void;
}) {
  const [balance, setBalance] = useState(
      moneyInput(state.settings.openingBalance),
    ),
    [month, setMonth] = useState(state.settings.initialMonth),
    [day, setDay] = useState(state.settings.invoiceDay),
    [name, setName] = useState(state.settings.cardName),
    [error, setError] = useState("");
  const hasData =
    state.entries.length > 0 ||
    state.payments.length > 0 ||
    state.reimbursements.length > 0;
  function submit(e: FormEvent) {
    e.preventDefault();
    const negative = balance.trim().startsWith("-"),
      value = parseMoney(balance.trim().replace(/^-/, "").trim());
    if (value === null) return setError("Informe um saldo válido.");
    const openingBalance = negative ? -value : value;
    const previous = state.settings;
    onSave({
      initialMonth: month,
      openingBalance,
      invoiceDay: day,
      cardName: name.trim(),
      ...(previous.balanceAnchor &&
        openingBalance === previous.openingBalance &&
        month === previous.initialMonth
        ? { balanceAnchor: previous.balanceAnchor }
        : {}),
    });
  }
  return (
    <Modal
      title="Ajustar meu controle"
      subtitle="Você pode mudar estes detalhes quando precisar."
      onClose={onClose}
    >
      <ValidatedForm onSubmit={submit} className="cr-form">
        <div className="cr-form-grid">
          <TextInput
            className="cr-field"
            withAsterisk={false}
            label={<>Mês inicial</>}
            type="month"
            min="2000-01"
            max="2099-11"
            required
            value={month}
            disabled={hasData}
            onChange={(e) => setMonth(e.target.value)}
          />
          <TextInput
            className="cr-field"
            withAsterisk={false}
            label={<>Saldo no início desse mês (R$)</>}
            required
            inputMode="decimal"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
          />
        </div>
        <p className="field-note">
          <Info size={16} />
          Use o saldo que você tinha antes das entradas e saídas do mês inicial.
          Cadastre os movimentos desse mês para não contar valores duas vezes.
        </p>
        <div className="cr-form-grid">
          <TextInput
            className="cr-field"
            withAsterisk={false}
            label={<>Nome do cartão</>}
            required
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextInput
            className="cr-field"
            withAsterisk={false}
            label={<>Dia de vencimento da fatura</>}
            type="number"
            min="1"
            max="31"
            required
            value={day}
            onChange={(e) => setDay(Number(e.target.value))}
          />
        </div>
        <p className="field-note">
          O repasse pendente da sua mãe é previsto para o vencimento. Confirme o
          recebimento quando o Pix entrar.
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <footer className="cr-form-footer">
          <Button type="button" variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="filled" type="submit">
            Salvar configurações
          </Button>
        </footer>
      </ValidatedForm>
    </Modal>
  );
}
export function TransferForm({
  mode,
  maximum,
  receivedFrom,
  month,
  today,
  initialMonth,
  balanceAnchorDate,
  onSave,
  onClose,
}: {
  mode: "payment" | "reimbursement" | "settle";
  maximum?: number;
  receivedFrom?: string;
  month: string;
  today: string;
  initialMonth: string;
  balanceAnchorDate?: string;
  onSave: (value: Transfer) => void;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(
      maximum === undefined ? "" : moneyInput(maximum),
    ),
    [date, setDate] = useState(today),
    [afterBalanceAnchor, setAfterBalanceAnchor] = useState(false),
    [error, setError] = useState("");
  const isPayment = mode === "payment";
  function submit(e: FormEvent) {
    e.preventDefault();
    const cents = parseMoney(amount);
    if (
      cents === null ||
      cents <= 0 ||
      (maximum !== undefined && cents > maximum)
    )
      return setError(
        maximum === undefined
          ? "Informe um valor maior que zero, com até duas casas decimais."
          : `Informe um valor entre R$ 0,01 e ${money(maximum)}.`,
      );
    onSave({
      id: crypto.randomUUID(), month, amount: cents, date,
      ...(date === balanceAnchorDate && afterBalanceAnchor ? { afterBalanceAnchor: true } : {}),
    });
  }
  return (
    <Modal
      title={
        isPayment
          ? "Registrar pagamento da fatura"
          : mode === "reimbursement"
            ? receivedFrom
              ? `Registrar repasse de ${receivedFrom}`
              : "Registrar repasse"
            : "Confirmar movimentação"
      }
      subtitle={
        mode === "settle"
          ? "Confirme o dia em que o dinheiro entrou ou saiu."
          : receivedFrom
            ? `Fatura de ${monthLabel(month)}. Registre o valor que recebeu desta pessoa.`
            : `Fatura de ${monthLabel(month)}. Registre somente o valor que realmente foi transferido.`
      }
      onClose={onClose}
    >
      <ValidatedForm className="cr-form" onSubmit={submit}>
        <TextInput
          className="cr-field"
          withAsterisk={false}
          label={
            receivedFrom ? "Valor recebido (R$)" : "Valor recebido ou pago (R$)"
          }
          inputMode="decimal"
          required
          value={amount}
          disabled={mode === "settle"}
          onChange={(e) => setAmount(e.target.value)}
        />
        <TextInput
          className="cr-field"
          withAsterisk={false}
          label={<>Data da movimentação</>}
          type="date"
          required
          min={`${initialMonth}-01`}
          max={today}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        {date === balanceAnchorDate && (
          <Checkbox
            className="cr-checkbox"
            checked={afterBalanceAnchor}
            onChange={(event) => setAfterBalanceAnchor(event.target.checked)}
            label="O dinheiro entrou ou saiu depois que informei o saldo"
          />
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <footer className="cr-form-footer">
          <Button type="button" variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="filled" type="submit">
            {isPayment
              ? "Confirmar pagamento"
              : mode === "reimbursement"
                ? "Confirmar recebimento"
                : "Confirmar movimentação"}
          </Button>
        </footer>
      </ValidatedForm>
    </Modal>
  );
}
