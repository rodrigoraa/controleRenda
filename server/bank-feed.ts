import { createHash } from "node:crypto";
import { z } from "zod";
import { addDays, addMonths, monthOf } from "../src/lib/finance";
import { financialDate, firstDue, type Instrument, type Ledger, type Movement } from "../src/lib/ledger";
import { bankNames } from "../src/lib/bank-feed";
import type {
  BankAccount,
  BankOverview,
  BankResult,
  Institution,
  PendingBankPurchase,
} from "../src/lib/bank-feed";

const provider = "https://api.pluggy.ai";
const refreshMs = 15 * 60_000;
const maxAgeMs = 2 * refreshMs;
const nonPurchaseCardOperations = new Set([
  "PAGAMENTO",
  "PAGAMENTO_FATURA",
  "TARIFA",
  "OPERACOES_CREDITO_CONTRATADAS_CARTAO",
  "ESTORNO",
  "CASHBACK",
]);
const transferOperations = new Set([
  "PIX",
  "TED",
  "DOC",
  "TRANSFERENCIA_MESMA_INSTITUICAO",
]);
const uuid = z.uuid();
const targets = [
  { institution: "nubank", kind: "ALL", variable: "PLUGGY_NUBANK_ITEM_ID" },
  { institution: "bb", kind: "ALL", variable: "PLUGGY_BB_ITEM_ID" },
  {
    institution: "mercado-pago",
    kind: "ALL",
    variable: "PLUGGY_MERCADO_PAGO_ITEM_ID",
  },
] as const;

type Target = { institution: Institution; kind: "ALL" | "CREDIT"; id: string };
type BankConfig = {
  ownerEmail: string;
  clientId: string;
  clientSecret: string;
  items: readonly Target[];
};

export function readBankConfig(env: NodeJS.ProcessEnv): BankConfig | null {
  if (env.BANK_SYNC_ENABLED !== "true") return null;
  const ownerEmail = env.PLUGGY_OWNER_EMAIL?.trim().toLowerCase() ?? "";
  const clientId = env.PLUGGY_CLIENT_ID?.trim();
  const clientSecret = env.PLUGGY_CLIENT_SECRET?.trim();
  const items = targets.flatMap(({ institution, kind, variable }) => {
    const id = env[variable]?.trim().toLowerCase();
    return id ? [{ institution, kind, id }] : [];
  });
  if (
    !z.email().safeParse(ownerEmail).success ||
    !clientId ||
    !clientSecret ||
    !items.length ||
    items.some(({ id }) => !uuid.safeParse(id).success) ||
    new Set(items.map(({ id }) => id.toLowerCase())).size !== items.length
  ) {
    throw new Error(
      "Configuração bancária incompleta ou inválida. Confira o titular, as chaves da aplicação e os Item IDs.",
    );
  }
  return { ownerEmail, clientId, clientSecret, items };
}

const itemSchema = z.object({
  id: uuid,
  status: z.string(),
  connector: z.object({ name: z.string(), isSandbox: z.boolean().optional() }),
  lastUpdatedAt: z.string().nullish(),
  consentExpiresAt: z.string().nullish(),
});
const accountSchema = z.object({
  id: uuid,
  itemId: uuid,
  type: z.enum(["BANK", "CREDIT"]),
  subtype: z.string().nullish(),
  name: z.string().nullish(),
  balance: z.number().nullish(),
  currencyCode: z.string(),
  creditData: z.object({
    balanceDueDate: z.string().nullish(),
    balanceCloseDate: z.string().nullish(),
  }).nullish(),
});
const transactionSchema = z.object({
  id: z.string().min(1),
  accountId: uuid.optional(),
  date: z.string(),
  description: z.string(),
  amount: z.number(),
  amountInAccountCurrency: z.number().nullish(),
  type: z.enum(["CREDIT", "DEBIT"]),
  status: z.enum(["POSTED", "PENDING"]).nullish(),
  currencyCode: z.string(),
  operationType: z.string().nullish(),
  category: z.string().nullish(),
  paymentData: z.object({ payer:z.object({ name:z.string().nullish() }).nullish(), referenceNumber: z.string().nullish() }).nullish(),
  creditCardMetadata: z
    .object({
      cardNumber: z.string().nullish(),
      billId: z.string().min(1).nullish(),
      feeType: z.string().nullish(),
      otherCreditsType: z.string().nullish(),
      installmentNumber: z.number().int().min(1).max(120).nullish(),
      totalInstallments: z.number().int().min(1).max(120).nullish(),
      purchaseDate: z.string().nullish(),
    })
    .nullish(),
});
const billSchema = z.object({
  id: z.string().min(1).nullish(),
  dueDate: z.string(),
  totalAmount: z.number(),
  totalAmountCurrencyCode: z.string(),
  payments: z.array(z.unknown()).nullish(),
});
const paymentSchema = z.object({
  id: z.string().min(1), paymentDate: z.string(), amount: z.number(), currencyCode: z.literal("BRL"),
});

function billKey(accountId: string, billId: string) {
  return createHash("sha256")
    .update(`bill:${accountId}:${billId}`)
    .digest("hex");
}

function instrumentKey(accountId: string) {
  return createHash("sha256").update(`account:${accountId}`).digest("hex");
}

function validDate(value: string | null | undefined) {
  const date = value?.slice(0, 10);
  return date && z.iso.date().safeParse(date).success ? date : undefined;
}

function ledgerMovement(value: z.infer<typeof transactionSchema>, instrumentId: string, id: string, date: string, amount: number, purchase: boolean, card: boolean, billId?: string): Movement {
  const direction = value.type === "CREDIT" ? 1 : -1;
  const type = value.operationType;
  const pixReference = value.paymentData?.referenceNumber;
  const metadata = value.creditCardMetadata;
  const count = metadata?.totalInstallments;
  const index = metadata?.installmentNumber;
  const installment = count && index && count > 1 && index <= count ? { count, index } : undefined;
  const payment = card && ["PAGAMENTO", "PAGAMENTO_FATURA"].includes(type ?? "");
  const refund = type === "ESTORNO" && direction === 1;
  const kind = purchase ? "purchase" : payment ? "bill-payment" : refund ? "refund"
    : card && direction === -1 ? "expense"
    : ["FOLHA_PAGAMENTO", "PORTABILIDADE_SALARIO"].includes(type ?? "") && direction === 1 ? "income"
    : "unclassified";
  return { id, instrumentId, origin: "bank", date: validDate(metadata?.purchaseDate) ?? date,
    amount: Math.abs(amount), description: value.description.trim().slice(0, 160) || "Movimentação",
    direction, kind, status: value.status === "POSTED" ? "posted" : "pending",
    bankStatusUnknown: !value.status,
    owner: kind === "expense" ? "me" : "unknown",
    ...(billId && { billId }),
    ...(card && metadata?.cardNumber?.match(/\d{4}$/) && {cardLabel:"Final "+metadata.cardNumber.slice(-4)}),
    ...(type==="PIX" && direction===1 && value.paymentData?.payer?.name && {payer:value.paymentData.payer.name.slice(0,120)}),
    ...(installment && { installment }),
    ...((kind === "unclassified" || payment) && { review: "classification" }),
    ...(value.category && { category: value.category.slice(0, 50) }),
    ...(purchase && { paymentMethod: card ? "credit" as const : "debit" as const }),
    ...(type === "PIX" && { paymentMethod: "pix" }),
    ...(type === "PIX" && pixReference && /^E[A-Za-z0-9]{31}$/.test(pixReference) && {
      transferRef: createHash("sha256").update(pixReference).digest("hex"),
    }),
    ...(value.date.includes("T") && isoTimestamp(value.date) && { occurredAt: isoTimestamp(value.date)! }),
  };
}
const pageSchema = z.object({
  results: z.array(z.unknown()),
  next: z.string().nullish(),
  total: z.number().optional(),
});

function isoTimestamp(value: string | null | undefined) {
  return value && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
}

function amountInCents(value: number | null | undefined) {
  if (value == null) return null;
  // Round the provider's decimal representation before entering the cent ledger.
  if (!Number.isFinite(value) || Math.abs(value)>Number.MAX_SAFE_INTEGER/100) return null;
  const [units, decimals=""] = Math.abs(value).toFixed(8).split(".");
  const cents = Math.sign(value) * (Number(units)*100 + Number(decimals.slice(0,2)) + Number(decimals[2]>="5"));
  return Number.isSafeInteger(cents) ? cents : null;
}

const cooldown = new WeakMap<AbortSignal, number>();
async function request(
  path: string,
  signal: AbortSignal,
  apiKey?: string,
  credentials?: Pick<BankConfig, "clientId" | "clientSecret">,
): Promise<unknown> {
  if (cooldown.has(signal)) throw new Error("Aguarde para consultar.");
  const response = await fetch(`${provider}${path}`, {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    ...(credentials
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...credentials, nonExpiring: false }),
        }
      : { headers: { "X-API-KEY": apiKey! } }),
  });
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    cooldown.set(signal, Date.now() + Math.max(60, Number.isFinite(seconds) ? seconds : 60) * 1000);
  }
  if (!response.ok) throw new Error("Consulta bancária indisponível.");
  return response.json();
}

async function readTransactions(
  accountId: string,
  kind: "BANK" | "CREDIT",
  dateFrom: string,
  apiKey: string,
  signal: AbortSignal,
  createdSince?: string,
  changed: string[] = [],
) {
  const transactions = new Map<
    string,
    {
      transaction: BankAccount["transactions"][number];
      transfer: boolean;
    }
  >();

  const movements = new Map<string, Movement>();
  let limited = false;
  // The API forbids combining dateFrom with createdAtFrom. The latter recovers late postings.
  const filters: Record<string, string>[] = [{ dateFrom }];
  if (createdSince) filters.push({ createdAtFrom: createdSince });
  if (changed.length) filters.push({ ids: changed.join(",") });
  for (const filter of filters) {
    const cursors = new Set<string>();
    let after: string | undefined;
    for (let page = 0; page < 3; page++) {
      const query = new URLSearchParams({ accountId, ...filter });
      if (after) query.set("after", after);
      let result;
      try {
        result = pageSchema.parse(await request(`/v2/transactions?${query}`, signal, apiKey));
      } catch {
        limited = true;
        break;
      }
      for (const row of result.results) {
        const parsed = transactionSchema.safeParse(row);
        if (!parsed.success || (parsed.data.accountId && parsed.data.accountId !== accountId)) {
          limited = true;
          continue;
        }
        const value = parsed.data;
        const date = value.date.slice(0, 10);
        const amount = amountInCents(value.currencyCode === "BRL" ? value.amount : value.amountInAccountCurrency);
        if (!z.iso.date().safeParse(date).success || amount === null) {
          limited = true;
          continue;
        }
        if ((filter.dateFrom && date < dateFrom) || (filter.createdAtFrom && date >= dateFrom)) continue;
        const isPurchase =
          value.type === "DEBIT" &&
          amount !== 0 &&
          (kind === "BANK"
            ? value.operationType === "CARTAO"
            : !transferOperations.has(value.operationType ?? "") &&
              !nonPurchaseCardOperations.has(value.operationType ?? "") &&
              !value.creditCardMetadata?.feeType &&
              !value.creditCardMetadata?.otherCreditsType);
        const canRegister = value.type === "DEBIT" && amount !== 0 && Math.abs(amount) <= 100_000_000_000;
        const key =
          isPurchase || (kind === "BANK" && canRegister)
            ? createHash("sha256").update(`${accountId}:${value.id}`).digest("hex")
            : undefined;
        if (amount !== 0 && Math.abs(amount) <= 100_000_000_000) {
          const id = key ?? createHash("sha256").update(`${accountId}:${value.id}`).digest("hex");
          const idBill = value.creditCardMetadata?.billId;
          movements.set(
            id,
            ledgerMovement(
              value,
              instrumentKey(accountId),
              id,
              date,
              amount,
              isPurchase,
              kind === "CREDIT",
              idBill ? billKey(accountId, idBill) : undefined,
            ),
          );
        } else if (amount !== 0) {
          limited = true;
        }
        const transaction = {
          date,
          description: value.description.trim().slice(0, 160) || "Movimentação",
          amount: Math.abs(amount),
          direction: value.type,
          status: value.status ?? null,
          ...(key && (isPurchase ? { purchaseKey: key } : { transactionKey: key })),
          ...(isPurchase &&
            kind === "CREDIT" &&
            value.creditCardMetadata?.billId && {
              billKey: billKey(accountId, value.creditCardMetadata.billId),
            }),
        };
        transactions.set(value.id, {
          transaction,
          transfer: kind === "BANK" && transferOperations.has(value.operationType ?? ""),
        });
      }
      if (!result.next) break;
      // Read only the cursor; never request a provider-supplied URL.
      const cursor = new URL(result.next, provider).searchParams.get("after");
      if (!cursor || cursor.length > 1024 || cursors.has(cursor) || page === 2) {
        limited = true;
        break;
      }
      cursors.add(cursor);
      after = cursor;
    }
  }
  const days: NonNullable<BankAccount["cashFlow"]>["days"] = {};
  if (kind === "BANK" && !limited) {
    for (const { transaction, transfer } of transactions.values()) {
      if (transaction.status === "PENDING") continue;
      const day = (days[transaction.date] ??= { inflows: 0, outflows: 0 });
      const totals = transfer ? (day.transfers ??= { inflows: 0, outflows: 0 }) : day;
      if (transaction.direction === "CREDIT") totals.inflows += transaction.amount;
      else totals.outflows += transaction.amount;
    }
  }
  const rows = [...transactions.values()].map(({ transaction }) => transaction);
  const missing = changed
    .filter((id) => !transactions.has(id))
    .map((id) =>
      createHash("sha256")
        .update(accountId + ":" + id)
        .digest("hex"),
    );
  return {
    missing: limited ? [] : missing,
    movements: [...movements.values()],
    purchases: rows.flatMap(({ purchaseKey, billKey, date, description, amount, status }) =>
      purchaseKey && amount <= 100_000_000_000
        ? [
            {
              purchaseKey,
              date,
              description: description.slice(0, 120),
              amount,
              method: kind === "CREDIT" ? ("card" as const) : ("account" as const),
              billKey,
              ...(kind === "BANK" && status === "PENDING" ? { awaitingBank: true } : {}),
            },
          ]
        : [],
    ),
    rows: rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25),
    limited,
    cashFlow: kind === "BANK" && !limited ? { from: dateFrom, days } : undefined,
  };
}

async function readBills(
  accountId: string,
  apiKey: string,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ accountId });
  const result = pageSchema.parse(
    await request(`/bills?${query}`, signal, apiKey),
  );
  return result.results
    .flatMap((row) => {
      const parsed = billSchema.safeParse(row);
      if (!parsed.success || parsed.data.totalAmountCurrencyCode !== "BRL")
        return [];
      const due = parsed.data.dueDate.slice(0, 10);
      const amount = amountInCents(parsed.data.totalAmount);
      return z.iso.date().safeParse(due).success && amount !== null
        ? [
            {
              due,
              amount,
              ...(parsed.data.id && {
                billKey: billKey(accountId, parsed.data.id),
              }),
              payments: parsed.data.payments?.flatMap((entry) => {
                const payment = paymentSchema.safeParse(entry);
                if (!payment.success) return [];
                const date = validDate(payment.data.paymentDate);
                const amount = amountInCents(payment.data.amount);
                return date && amount && amount > 0 && amount <= 100_000_000_000
                  ? [{ id: billKey(accountId, `payment:${payment.data.id}`), date, amount }] : [];
              }),
            },
          ]
        : [];
    })
    .sort((a, b) => b.due.localeCompare(a.due));
}

type BankRead = BankResult & { purchases?: PendingBankPurchase[]; ledger?: Ledger };

async function readBank(
  target: Target,
  apiKey: string,
  signal: AbortSignal,
  now: Date,
  updated: Map<string,Set<string>>,
): Promise<BankRead> {
  const base = {
    institution: target.institution,
    providerUpdatedAt: null,
    accounts: [],
  };
  try {
    const item = itemSchema.parse(
      await request(`/items/${target.id}`, signal, apiKey),
    );
    const connector = item.connector.name.toLowerCase().replace(/\s/g, "");
    if (
      item.id !== target.id ||
      !["meupluggy", "pluggypassport"].includes(connector) ||
      item.connector.isSandbox
    )
      return { ...base, status: "unavailable" };
    if (
      (item.consentExpiresAt &&
        Date.parse(item.consentExpiresAt) <= now.getTime()) ||
      ["LOGIN_ERROR", "WAITING_USER_INPUT", "WAITING_USER_ACTION"].includes(
        item.status,
      )
    )
      return { ...base, status: "reconnect" };
    if (["MERGING", "UPDATING"].includes(item.status))
      return { ...base, status: "pending" };
    if (!["UPDATED", "PARTIAL_SUCCESS"].includes(item.status))
      return { ...base, status: "unavailable" };
    const query = new URLSearchParams({ itemId: target.id });
    if (target.kind !== "ALL") query.set("type", target.kind);
    const result = pageSchema.parse(
      await request(`/accounts?${query}`, signal, apiKey),
    );
    const accounts = result.results.flatMap((row) => {
      const account = accountSchema.safeParse(row);
      return account.success &&
        account.data.itemId === target.id &&
        (target.kind === "ALL" || account.data.type === target.kind) &&
        account.data.currencyCode === "BRL"
        ? [account.data]
        : [];
    });
    if (!accounts.length) return { ...base, status: "empty" };
    const from = addDays(financialDate(now), -62);
    const data = await Promise.all(
      accounts.slice(0, 6).map(async (account) => {
        const [tx, bills] = await Promise.allSettled([
          readTransactions(account.id, account.type, from, apiKey, signal, target.kind==="ALL" ? addDays(financialDate(now),-7)+"T00:00:00.000Z" : undefined,[...updated.get(target.id+":"+account.id)??[]]),
          account.type === "CREDIT"
            ? readBills(account.id, apiKey, signal)
            : Promise.resolve([]),
        ]);
        const allBills = bills.status === "fulfilled" ? bills.value : [];
        const dueDates = new Map(allBills.flatMap(({ billKey, due }) =>
          billKey ? [[billKey, due] as const] : [],
        ));
        const id = instrumentKey(account.id);
        const isCard = account.type === "CREDIT";
        const updatedAt = isoTimestamp(item.lastUpdatedAt);
        const nextDue = validDate(account.creditData?.balanceDueDate);
        const close = validDate(account.creditData?.balanceCloseDate);
        const parsedBalance = !isCard && updatedAt ? amountInCents(account.balance) : null;
        const balance = item.status === "UPDATED" && tx.status==="fulfilled" && !tx.value.limited && parsedBalance !== null && Math.abs(parsedBalance) <= 100_000_000_000 ? parsedBalance : null;
        const instrument: Instrument = {
          ...(tx.status==="fulfilled" && tx.value.missing.length>0 && {missing:tx.value.missing}),
          id, kind: isCard ? "card" : "account", institution: target.institution,
          name: account.name?.trim().slice(0, 120) || `${bankNames[target.institution]} · ${isCard ? "Crédito" : account.subtype === "SAVINGS_ACCOUNT" ? "Poupança" : "Conta"}`,
          included: account.subtype !== "SAVINGS_ACCOUNT",
          balance,
          ...(balance !== null && updatedAt && { balanceAt: updatedAt, balanceOn: financialDate(new Date(updatedAt)) }),
          ...(nextDue && { nextDue, dueDay: Number(nextDue.slice(-2)) }),
          ...(close && { closingDay: Number(close.slice(-2)) }),
          sync: tx.status === "fulfilled" && !tx.value.limited && bills.status === "fulfilled" &&
            item.status === "UPDATED" && (isCard || balance !== null) ? "ready" : "partial",
          ...(tx.status === "fulfilled" && !tx.value.limited && item.status === "UPDATED" && { completeFrom: from }),
        };
        const ledgerBills = allBills.flatMap(({ billKey: idBill, due, amount }, index) => {
          // Pluggy reports the payments of a bill in the following billing cycle.
          const next = allBills[index - 1];
          const adjacent = next && monthOf(next.due) === addMonths(monthOf(due), 1);
          const payments = adjacent && next.payments ? [...new Map(next.payments.map((payment) => [payment.id, payment])).values()] : undefined;
          return idBill && Math.abs(amount) <= 100_000_000_000 ? [{ id: idBill, cardId: id, due, total: amount, payments }] : [];
        });
        const movements = tx.status === "fulfilled" ? tx.value.movements.map((row): Movement => {
          const source = { ...row, sourceUpdatedAt: updatedAt ?? undefined };
          if (!isCard) return source;
          const confirmedDue = row.billId && dueDates.get(row.billId);
          const due = confirmedDue || firstDue(instrument, row.occurredAt?.slice(0, 10) ?? row.date);
          return { ...source, due, estimatedDue: !confirmedDue,
            review: row.review ?? (!confirmedDue ? "due" : row.kind === "refund" ? "refund" : row.installment ? "installment" : undefined) };
        }) : [];
        const summary: BankAccount = {
          kind:
            account.type === "CREDIT"
              ? "credit"
              : account.subtype === "SAVINGS_ACCOUNT"
                ? "savings"
                : "checking",
          balance:
            balance,
          transactions: tx.status === "fulfilled" ? tx.value.rows : [],
          cashFlow: tx.status === "fulfilled" ? tx.value.cashFlow : undefined,
          bills: allBills.slice(0, 3).map(({ payments: _payments, ...bill }) => bill),
          limited:
            tx.status === "rejected" ||
            tx.value.limited ||
            bills.status === "rejected",
        };
        const purchases = tx.status === "fulfilled"
          ? tx.value.purchases.map(({ billKey, ...purchase }) => {
              const invoiceDate = billKey && dueDates.get(billKey);
              return { ...purchase, ...(invoiceDate && { invoiceDate }) };
            })
          : [];
        const supported = !isCard || !account.subtype || account.subtype === "CREDIT_CARD";
        return { summary, purchases, ledger: supported ? { instruments: [instrument], movements, bills: ledgerBills }
          : { instruments: [], movements: [], bills: [] } };
      }),
    );
    const partial =
      item.status === "PARTIAL_SUCCESS" ||
      data.some(({ summary }) => summary.limited) ||
      (target.kind === "ALL" && accounts.length < result.results.length) || data.some(({ ledger }) => !ledger.instruments.length || ledger.instruments.some(item => item.sync === "partial")) ||
      accounts.length > data.length ||
      (result.total ?? 0) > result.results.length;
    return {
      ...base,
      providerUpdatedAt: isoTimestamp(item.lastUpdatedAt),
      accounts: data.map(({ summary }) => summary),
      purchases: data.flatMap(({ purchases }) =>
        purchases.map((purchase) => ({ ...purchase, institution: target.institution })),
      ),
      ledger: {
        instruments: data.flatMap(({ ledger }) => ledger.instruments),
        movements: data.flatMap(({ ledger }) => ledger.movements),
        bills: data.flatMap(({ ledger }) => ledger.bills),
      },
      status: partial ? "partial" : "ready",
    };
  } catch {
    return { ...base, status: "unavailable" };
  }
}

export function createBankFeed(
  config: BankConfig,
  recordPurchases?: (purchases: PendingBankPurchase[]) => Promise<void>,
  recordLedger?: (ledger: Ledger, unavailable: Institution[]) => Promise<void>,
) {
  let snapshot: Extract<BankOverview, { enabled: true }> = {
    enabled: true,
    status: "loading",
    checkedAt: null,
    banks: [],
  };
  let changes=new Map<string,Set<string>>();
  let scheduled:ReturnType<typeof setTimeout>|undefined;
  let nextAllowed = 0;
  let pending: Promise<void> | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  const lifetime = new AbortController();

  function refresh() {
    if (pending) return pending;
    if (lifetime.signal.aborted || Date.now() < nextAllowed) return Promise.resolve();
    const updated=changes;
    changes=new Map();
    pending = (async () => {
      let banks: BankRead[];
      const signal = AbortSignal.any([
        lifetime.signal,
        AbortSignal.timeout(40_000),
      ]);
      try {
        const auth = z.object({ apiKey: z.string().min(1) }).parse(
          await request("/auth", signal, undefined, {
            clientId: config.clientId,
            clientSecret: config.clientSecret,
          }),
        );
        banks = await Promise.all(
          config.items.map((item) =>
            readBank(item, auth.apiKey, signal, new Date(), updated),
          ),
        );
      } catch {
        banks = config.items.map(({ institution }) => ({
          institution,
          status: "unavailable",
          providerUpdatedAt: null,
          accounts: [],
        }));
      }
      if (lifetime.signal.aborted) return;
      nextAllowed = cooldown.get(signal) ?? 0;
      for (const bank of banks) {
        bank.providerUpdatedAt ??= snapshot.banks.find(item => item.institution === bank.institution)?.providerUpdatedAt ?? null;
      }
      const purchases = banks.flatMap((bank) => bank.purchases ?? []);
      const visibleBanks = banks.map(({ purchases: _purchases, ledger: _ledger, ...bank }) => bank);
      try {
        if (purchases.length) await recordPurchases?.(purchases);
        await recordLedger?.({
          instruments: banks.flatMap(({ ledger }) => ledger?.instruments ?? []),
          movements: banks.flatMap(({ ledger }) => ledger?.movements ?? []),
          bills: banks.flatMap(({ ledger }) => ledger?.bills ?? []),
        }, banks.filter(({ ledger }) => !ledger).map(({ institution }) => institution));
      } catch {
        console.error("Não foi possível persistir a sincronização bancária.");
        for (const bank of visibleBanks) {
          if (bank.status === "ready") bank.status = "partial";
        }
      }
      if (lifetime.signal.aborted) return;
      snapshot = {
        enabled: true,
        status: "ready",
        checkedAt: new Date().toISOString(),
        banks: visibleBanks,
      };
    })().finally(() => {
      pending = undefined;
    });
    return pending;
  }

  return {
    refresh,
    async consult(event = false) {
      const earliest = Math.max(nextAllowed, snapshot.checkedAt ? Date.parse(snapshot.checkedAt) + 60_000 : 0);
      if (event && (pending || Date.now() < earliest)) {
        if (!scheduled) {
          scheduled = setTimeout(
            () => {
              scheduled = undefined;
              void refresh();
            },
            Math.max(60_000, earliest - Date.now()),
          );
          scheduled.unref();
        }
        return;
      }
      if (!pending && Date.now() < earliest) return;
      await refresh();
    },
    acceptsEvent(body: unknown) {
      const event = z
        .object({
          itemId: uuid,
          clientId: z.string().optional(),
          event: z.string().regex(/^(item|transactions)\//),
          accountId: uuid.optional(),
          transactionIds: z.array(uuid).optional(),
        })
        .safeParse(body);
      if (
        !event.success ||
        (event.data.clientId !== undefined && event.data.clientId !== config.clientId) ||
        !config.items.some((item) => item.id === event.data.itemId)
      )
        return false;
      const { itemId, accountId, transactionIds } = event.data;
      if (accountId && transactionIds && changes.size < 64) {
        const key = itemId + ":" + accountId;
        const ids = changes.get(key) ?? new Set<string>();
        for (const value of transactionIds) if (ids.size < 500) ids.add(value);
        changes.set(key, ids);
      }
      return true;
    },

    start() {
      if (interval || lifetime.signal.aborted) return;
      void refresh();
      interval = setInterval(() => void refresh(), refreshMs);
      interval.unref();
    },
    stop() {
      clearInterval(interval);
      clearTimeout(scheduled);
      lifetime.abort();
      snapshot = {
        enabled: true,
        status: "loading",
        checkedAt: null,
        banks: [],
      };
    },
    forUser(email: string): BankOverview {
      if (email !== config.ownerEmail) return { enabled: false };
      if (
        snapshot.checkedAt &&
        Date.now() - Date.parse(snapshot.checkedAt) > maxAgeMs
      )
        return { enabled: true, status: "loading", checkedAt: null, banks: [] };
      return snapshot;
    },
  };
}
