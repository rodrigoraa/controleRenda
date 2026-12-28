import { classify, normalize } from "../src/lib/automation";
import { automationData, readRules, saveRule } from "./automation";
import { tokenHash } from "./security";
import { possibleDuplicates,type StatementRow } from "../src/lib/statements";
import type pg from "pg";
import { addDays, addMonths, dateInMonth, monthOf } from "../src/lib/finance";
import { legacyAccount, legacyCard, legacyLedger } from "../src/lib/ledger-legacy";
import { canDeleteMovement, canEditMovementDate, expandMovements, financialDate, firstDue, type Instrument, type Ledger, type LedgerBill, type Movement, type MovementKind } from "../src/lib/ledger";
import type { DeleteScope } from "../src/lib/entry-editing";
import type { Owner, Person } from "../src/lib/types";
import { addPersonToBudget } from "../src/lib/people";
import { ConflictError, NotFoundError, PostgresRepository } from "./repository";

export type LedgerDecision = {
  category?: string;
  deleted?: boolean;
  cardPurchaseIgnored?: boolean;
  owner?: Owner;
  kind?: MovementKind;
  linkedTo?: string;
  separate?: boolean;
  cancelled?: boolean;
  group?: string;
  due?: string;
  cardId?: string;
  billId?: string;
  settledOn?: string;
  rescheduledOn?: string;
  recordedAt?: string;
  peerId?: string;
  refundOf?: string;
};

function afterCutoff(row: Movement, cutoff: Date) {
  const day = financialDate(cutoff);
  return row.date > day || (row.date === day && !!row.occurredAt &&
    !row.occurredAt.endsWith("T00:00:00.000Z") && Date.parse(row.occurredAt) > cutoff.getTime());
}

function bankCandidate(actual: Movement, expected: Movement) {
  if (actual.origin !== "bank" || expected.origin === "bank" || expected.status === "cancelled") return false;
  if (actual.amount !== expected.amount) return false;
  if (actual.direction && expected.direction && actual.direction !== expected.direction) return false;
  if (actual.kind === "purchase" && actual.direction === 1) return false;
  if (actual.billId && expected.billId && actual.billId !== expected.billId) return false;
  if (
    actual.installment &&
    expected.installment &&
    (actual.installment.index !== expected.installment.index || actual.installment.count !== expected.installment.count)
  )
    return false;
  if (actual.paymentMethod && expected.paymentMethod && actual.paymentMethod !== expected.paymentMethod) return false;
  const compatible =
    actual.kind === expected.kind ||
    (actual.kind === "unclassified" &&
      (actual.direction === 1
        ? ["income", "reimbursement"].includes(expected.kind)
        : ["expense", "purchase", "bill-payment", "transfer"].includes(expected.kind))) ||
    (actual.kind === "purchase" && expected.kind === "expense");
  if (!compatible && !(expected.batch && expected.kind === "unclassified" && expected.direction === actual.direction))
    return false;
  if (expected.provisional) {
    if (actual.kind !== "purchase" || (expected.instrumentId && actual.instrumentId !== expected.instrumentId))
      return false;
    const close =
      actual.occurredAt &&
      expected.occurredAt &&
      Math.abs(Date.parse(actual.occurredAt) - Date.parse(expected.occurredAt)) <= 600_000;
    return !!close || (actual.date >= addDays(expected.date, -2) && actual.date <= addDays(expected.date, 2));
  }
  if (expected.instrumentId !== actual.instrumentId && ![legacyAccount, legacyCard].includes(expected.instrumentId))
    return false;
  if (actual.date >= addDays(expected.date, -5) && actual.date <= addDays(expected.date, 5)) return true;
  return !!(actual.due && expected.due && actual.due === expected.due);
}

export class LedgerRepository {
  private readonly budgets: PostgresRepository;

  constructor(private readonly pool: pg.Pool) {
    this.budgets = new PostgresRepository(pool);
  }

  async transaction<T>(userId: string, run: (client: pg.PoolClient, budgetId: string) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const budget = await client.query<{ id: string }>("SELECT id FROM budgets WHERE user_id=$1 FOR UPDATE", [userId]);
      if (!budget.rows[0]) throw new NotFoundError("Controle financeiro indisponível.");
      const result = await run(client, budget.rows[0].id);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async read(userId: string, today: string): Promise<Ledger> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const ledger = await this.readFrom(client, userId, today);
      await client.query("COMMIT");
      return ledger;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async readFrom(client: pg.PoolClient, userId: string, today: string): Promise<Ledger> {
    const { state } = await this.budgets.readBudget(userId, client);
    const {captures,extra}=await automationData(client,userId);
    const legacy = legacyLedger(state, today);
    const scope = "budget_id=(SELECT id FROM budgets WHERE user_id=$1)";
    const instruments = await client.query(
      `SELECT * FROM ledger_instruments WHERE ${scope} ORDER BY id`, [userId],
    );
    const stored = await client.query(
      `SELECT * FROM ledger_movements WHERE ${scope} ORDER BY occurred_on DESC,id`, [userId],
    );
    const bills = await client.query(
      `SELECT id,card_id AS "cardId",due,total,provider_payments AS payments,reviewed_remaining,
              remaining_reviewed_on,reviewed_total FROM ledger_bills WHERE ${scope} ORDER BY due,id`, [userId],
    );
    const decisions = await client.query<{ movement_id: string; decision: LedgerDecision }>(
      `SELECT movement_id,decision FROM ledger_decisions WHERE ${scope}`, [userId],
    );
    const annotations = new Map(decisions.rows.map((row) => [row.movement_id, row.decision]));
    const mapped = instruments.rows.map((row): Instrument => ({
      id: row.id, kind: row.kind, name: row.name, included: row.included,
      institution: row.institution ?? undefined, balance: row.balance === null ? null : Number(row.balance),
      selectionConfirmed: row.selection_confirmed,
      replacementId: row.replacement_id ?? undefined,
      balanceOn: row.balance_on ?? undefined, balanceAt: row.balance_at?.toISOString(),
      closingDay: row.closing_day ?? undefined, dueDay: row.due_day ?? undefined,
      nextDue: row.next_due ?? undefined, sync: row.sync ?? undefined,
    }));
    for (const item of legacy.instruments) {
      const existing = mapped.findIndex((row) => row.id === item.id);
      if (existing < 0) {
        if (item.balance !== undefined && item.balance !== 0 || item.balanceOn ||
            legacy.movements.some((row) => row.instrumentId === item.id || row.cardId === item.id))
          mapped.push(item);
      }
      else mapped[existing] = { ...item, included: mapped[existing].included,
        selectionConfirmed: mapped[existing].selectionConfirmed, replacementId: mapped[existing].replacementId,
        ...(item.balanceOn && mapped[existing].balanceOn === item.balanceOn && { balanceAt: mapped[existing].balanceAt ?? item.balanceAt }) };
    }
    const rows = stored.rows.map((row): Movement => ({
      ...row.details, id: row.id, instrumentId: row.instrument_id, origin: row.origin,
      kind: row.kind, status: row.status, amount: Number(row.amount), date: row.occurred_on,
      owner: row.owner, description: row.description,
    }));
    const dismissed = new Set(state.bankReviewKeys);
    const seen = new Set(rows.map((row) => row.id));
    const legacyPurchases = await client.query(
      `SELECT q.*,o.owner FROM bank_purchase_queue q
       LEFT JOIN bank_purchase_owners o ON o.user_id=q.user_id AND o.purchase_key=q.purchase_key
       WHERE q.user_id=$1`, [userId],
    );
    const legacyKeys = new Set(state.entries.flatMap((row) => row.bankPurchaseKey ? [row.bankPurchaseKey] : []));
    for (const row of legacyPurchases.rows) {
      if (seen.has(row.purchase_key) || dismissed.has(row.purchase_key) || legacyKeys.has(row.purchase_key)) continue;
      const owner = row.owner === "me" || row.owner === "mother" ||
        state.people?.some((person) => person.id === row.owner) ? row.owner : "unknown";
      legacy.movements.push({
        id: `legacy-queue:${row.purchase_key}`, origin: "legacy", kind: "purchase",
        instrumentId: row.method === "card" ? legacyCard : legacyAccount,
        date: row.purchase_date, ...(row.invoice_date && { due: row.invoice_date }),
        description: row.description, amount: Number(row.amount), status: "pending", owner, review: "missing",
      });
    }
    for (const item of legacy.instruments) {
      if (!mapped.some((existing) => existing.id === item.id) && legacy.movements.some((row) => row.instrumentId === item.id))
        mapped.push(item);
    }
    const replacements = new Map(mapped.flatMap((item) => item.replacementId ? [[item.id, item.replacementId] as const] : []));
    const allManual = [...captures, ...legacy.movements, ...rows.filter((row) => row.origin !== "bank")]
      .filter((row) => !annotations.get(row.id)?.deleted && (!row.batch || extra.batches.some(batch=>batch.id===row.batch)))
      .map((row): Movement => {
        const stored = annotations.get(row.id);
        const rescheduledOn = stored?.rescheduledOn;
        return {
          ...row,
          ...(row.batch && stored?.kind && {
            kind: stored.kind,
            review: stored.kind==="purchase" && row.estimatedDue && !stored.due ? "due" as const : undefined,
          }),
          ...(stored?.category && {category:stored.category}),
          ...(stored?.due && {due:stored.due}),
          ...(stored?.cardId && {cardId:stored.cardId}),
          ...(stored?.cancelled && {status:"cancelled"}),
          instrumentId: replacements.get(row.instrumentId) ?? row.instrumentId,
          ...(row.cardId && { cardId: replacements.get(row.cardId) ?? row.cardId }),
          ...(row.toInstrumentId && { toInstrumentId: replacements.get(row.toInstrumentId) ?? row.toInstrumentId }),
          ...(rescheduledOn && {
            date: rescheduledOn,
            status: row.status === "posted" && rescheduledOn > today ? "planned" : row.status,
            ...(row.repeat && { originalSeriesDate: row.date }),
          }),
        };
      });
    const manual = expandMovements(allManual,
      dateInMonth(addMonths(monthOf(today), 11), 31));
    const explicitlyLinked = new Map(manual.flatMap((row) => row.origin === "legacy" && row.candidates?.[0]
      ? [[row.candidates[0], row.id] as const] : []));
    // The former review mode copied bank purchases to manual:bank:<hash>.
    // Keep those decisions and tombstones even when the provider sends them again.
    const bank = rows.filter((row) => row.origin === "bank" && !dismissed.has(row.id) &&
      !annotations.get(row.id)?.cardPurchaseIgnored && !annotations.get("manual:bank:" + row.id)?.deleted);
    for (const row of manual) {
      if (row.id.startsWith("manual:bank:")) explicitlyLinked.set(row.id.slice(12), row.id);
    }
    const instrumentsById = new Map(mapped.map((item) => [item.id, item]));
    const transfers = new Map<string, Movement[]>();
    for (const row of bank) {
      if (row.kind !== "unclassified" || row.status !== "posted" || !row.transferRef ||
          instrumentsById.get(row.instrumentId)?.kind !== "account" || annotations.get(row.id)?.kind || annotations.get(row.id)?.linkedTo) continue;
      const legs = transfers.get(row.transferRef) ?? [];
      legs.push(row);
      transfers.set(row.transferRef, legs);
    }
    const newTransfers = new Set<string>();
    for (const legs of transfers.values()) {
      const [a, b] = legs;
      if (legs.length === 2 && a.instrumentId !== b.instrumentId && a.amount === b.amount && a.direction !== b.direction) {
        newTransfers.add(a.id);
        newTransfers.add(b.id);
      }
    }
    const activeBank = new Set(bank.filter((row) => row.status !== "cancelled" && !annotations.get(row.id)?.cancelled).map((row) => row.id));
    const matches = new Map<string, string>();
    for (const row of bank) {
      if (!activeBank.has(row.id)) continue;
      const target = annotations.get(row.id)?.linkedTo ?? explicitlyLinked.get(row.id);
      if (target) matches.set(target, row.id);
    }
    const manualById = new Map(manual.map((row) => [row.id, row]));
    const movements = [...manual.map((row) => ({
      ...row, candidates: undefined, linkedTo: matches.get(row.id),
    })), ...bank.map((row): Movement => {
      const decision = annotations.get(row.id);
      const matchingId = decision?.linkedTo ?? explicitlyLinked.get(row.id);
      const match = matchingId && manualById.get(matchingId);
      const owner = match ? annotations.get(match.id)?.owner ?? match.owner : undefined;
      const candidates = decision?.separate || match ? [] : manual.filter((item) =>
        !matches.has(item.id) && !annotations.get(item.id)?.cancelled && bankCandidate(row, item))
        .sort((a,b)=>Number(normalize(b.description)===normalize(row.description))-Number(normalize(a.description)===normalize(row.description))).map((item) => item.id);
      const review = row.review==="missing" ? "missing" : candidates.length ? "match" : decision?.kind || (match && match.kind!=="unclassified" && row.review==="classification") ?
        (row.estimatedDue && (decision?.kind ?? (match && match.kind)) === "purchase" ? "due" : undefined) : row.review;
      const { candidates: _candidates, transferRef: _transferRef, sourceUpdatedAt: _sourceUpdatedAt, ...base } = row;
      return {
        ...base,
        ...(match && {
          ...(decision?.linkedTo && {matchedId:match.id}),
          owner: owner && owner !== "unknown" ? owner : row.owner, kind: match.kind === "unclassified" ? row.kind : match.kind === "expense" && row.kind === "purchase" ? "purchase" : match.kind,
          category: annotations.get(match.id)?.category ?? match.category ?? row.category, group: match.group ?? row.group,
          ...(match.toInstrumentId && { toInstrumentId: match.toInstrumentId }),
          ...(match.cardId && { cardId: match.cardId }),
          ...(match.due && !row.due && { due: match.due }),
        }),
        ...(newTransfers.has(row.id) ? { candidates: [], kind: "transfer", review: undefined } : { candidates, review }),
      };
    })].map((row): Movement => {
      const decision = annotations.get(row.id);
      if (!decision) return row;
      const { separate, linkedTo: _linkedTo, cancelled, settledOn, rescheduledOn: _rescheduledOn, peerId: _peerId, ...fields } = decision;
      return { ...row, ...fields, ...(separate && { confirmedSeparate: true }),
        ...(fields.due && { estimatedDue: false, billId: fields.billId,
          review: row.installment && !row.group ? "installment" : row.kind === "refund" && !fields.refundOf ? "refund" : undefined }),
        ...(fields.refundOf && { review: undefined }),
        ...(fields.group && { review: row.estimatedDue && !fields.due ? "due" : undefined }),
        ...(settledOn && { scheduledOn: row.date, date: settledOn, status: "posted" }),
        ...(row.review==="missing" && {review:"missing"}),
        ...(cancelled && { status: "cancelled" }) };
    });
    // A later provider bill supersedes a locally confirmed estimate. Keep the
    // annotation for history and for snapshots that lack the provider reference.
    const reported = new Map(bills.rows.map(bill=>[bill.id,bill]));
    const bankById = new Map(bank.map(row=>[row.id,row]));
    for (const row of movements) {
      const source = bankById.get(row.id);
      const bill = source?.billId && reported.get(source.billId);
      if (bill && bill.cardId===row.instrumentId && row.kind==="purchase") {
        row.billId=bill.id;
        row.due=bill.due;
        row.estimatedDue=false;
        if (row.review==="due") row.review=row.installment&&!row.group?"installment":undefined;
      }
    }
    const owners = new Map(movements.map((row) => [row.id, row.owner]));
    return { ...extra, instruments: mapped, bills: bills.rows.map((bill): LedgerBill => ({
      id: bill.id, cardId: bill.cardId, due: bill.due, total: Number(bill.total), payments: bill.payments,
      ...(bill.reviewed_remaining !== null && { remainingReview: {
        amount: Number(bill.reviewed_remaining), on: bill.remaining_reviewed_on, reportedTotal: Number(bill.reviewed_total),
      } }),
    })),
      movements: movements.map((row) => row.refundOf ? { ...row, owner: owners.get(row.refundOf) ?? "unknown" } : row),
      people: legacy.people };
  }

  private async writeInstrument(client: pg.PoolClient, budget: string, item: Instrument) {
    await client.query(
      `INSERT INTO ledger_instruments(budget_id,id,kind,name,institution,included,balance,balance_on,balance_at,closing_day,due_day,next_due,sync)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (budget_id,id) DO UPDATE SET
        name=EXCLUDED.name, sync=EXCLUDED.sync,
        balance=CASE WHEN EXCLUDED.balance IS NOT NULL AND
          (ledger_instruments.balance_at IS NULL OR EXCLUDED.balance_at >= ledger_instruments.balance_at)
          THEN EXCLUDED.balance ELSE ledger_instruments.balance END,
        balance_on=CASE WHEN EXCLUDED.balance IS NOT NULL AND
          (ledger_instruments.balance_at IS NULL OR EXCLUDED.balance_at >= ledger_instruments.balance_at)
          THEN EXCLUDED.balance_on ELSE ledger_instruments.balance_on END,
        balance_at=CASE WHEN EXCLUDED.balance IS NOT NULL AND
          (ledger_instruments.balance_at IS NULL OR EXCLUDED.balance_at >= ledger_instruments.balance_at)
          THEN EXCLUDED.balance_at ELSE ledger_instruments.balance_at END,
        closing_day=COALESCE(EXCLUDED.closing_day,ledger_instruments.closing_day),
        due_day=COALESCE(EXCLUDED.due_day,ledger_instruments.due_day),next_due=COALESCE(EXCLUDED.next_due,ledger_instruments.next_due)
       WHERE EXCLUDED.institution IS NOT NULL`,
      [budget, item.id, item.kind, item.name, item.institution, item.included, item.balance, item.balanceOn,
        item.balanceAt, item.closingDay, item.dueDay, item.nextDue, item.sync],
    );
  }

  private async writeBill(client: pg.PoolClient, budget: string, item: LedgerBill) {
    await client.query(
      `INSERT INTO ledger_bills(budget_id,id,card_id,due,total,provider_payments) VALUES($1,$2,$3,$4,$5,COALESCE($6::jsonb,'[]'))
       ON CONFLICT (budget_id,id) DO UPDATE SET due=EXCLUDED.due,total=EXCLUDED.total,
         provider_payments=COALESCE($6::jsonb,ledger_bills.provider_payments)`,
      [budget, item.id, item.cardId, item.due, item.total, item.payments ? JSON.stringify(item.payments) : null],
    );
  }

  private async writeMovement(client: pg.PoolClient, budget: string, row: Movement) {
    const { id, instrumentId, origin, kind, status, amount, date, owner, description, ...details } = row;
    await client.query(
      `INSERT INTO ledger_movements(budget_id,id,instrument_id,origin,kind,status,amount,occurred_on,owner,description,details)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (budget_id,id) DO UPDATE SET kind=EXCLUDED.kind,status=EXCLUDED.status,amount=EXCLUDED.amount,
         occurred_on=EXCLUDED.occurred_on,description=EXCLUDED.description,
         details=(ledger_movements.details-'review') || EXCLUDED.details || (CASE WHEN ledger_movements.details ? 'category' THEN jsonb_build_object('category', ledger_movements.details->'category') ELSE '{}'::jsonb END)
       WHERE ledger_movements.origin='bank' AND EXCLUDED.origin='bank' AND
         COALESCE(EXCLUDED.details->>'sourceUpdatedAt','') >= COALESCE(ledger_movements.details->>'sourceUpdatedAt','')`,
      [budget, id, instrumentId, origin ?? "manual", kind, status, amount, date, owner, description, JSON.stringify(details)],
    );
  }

  async import(email: string, ledger: Ledger, unavailable: Instrument["institution"][] = []) {
    const account = await this.budgets.findAccount(email);
    if (!account) return;
    await this.transaction(account.id, async (client, budget) => {
      const mode = await client.query<{ automation_from: Date | null }>("SELECT automation_from FROM budgets WHERE id=$1", [budget]);
      const cutoff = mode.rows[0].automation_from;
      const instruments = ledger.instruments;
      const liveIds = new Set(instruments.map((item) => item.id));
      const observedMovements = cutoff ? ledger.movements.filter((row) => liveIds.has(row.instrumentId) && afterCutoff(row, cutoff)) : ledger.movements;
      for (const institution of unavailable) {
        await client.query("UPDATE ledger_instruments SET sync='unavailable' WHERE budget_id=$1 AND institution=$2", [budget, institution]);
      }
      const currentInstruments = await client.query<{ id: string; institution: Instrument["institution"] }>(
        "SELECT id,institution FROM ledger_instruments WHERE budget_id=$1 AND institution IS NOT NULL", [budget],
      );
      const absent = currentInstruments.rows.filter((item) => !liveIds.has(item.id));
      const seenInstitutions = new Set(instruments.map((item) => item.institution));
      for (const item of absent) {
        if (seenInstitutions.has(item.institution))
          await client.query("UPDATE ledger_instruments SET sync='unavailable' WHERE budget_id=$1 AND id=$2", [budget, item.id]);
      }
      for (const item of instruments) {
        const previousConnection = absent.some((row) => row.institution === item.institution);
        await this.writeInstrument(client, budget, { ...item, included: item.included && !previousConnection && !(cutoff && item.kind === "account") });
      }
      for (const bill of ledger.bills) if (liveIds.has(bill.cardId) && (!cutoff || bill.due >= financialDate(cutoff))) await this.writeBill(client, budget, bill);
      const owners = await client.query<{ purchase_key: string; owner: Owner | "other" }>(
        "SELECT purchase_key, owner FROM bank_purchase_owners WHERE user_id=$1", [account.id],
      );
      const existing = new Map(owners.rows.map((row) => [row.purchase_key, row.owner]));
      const rules=await readRules(client,budget);
      for (const row of observedMovements) {
        const owner = existing.get(row.id);
        await this.writeMovement(client, budget, { ...row, category:classify(row,instruments.find(i=>i.id===row.instrumentId)?.institution,rules), owner: owner && owner !== "other" ? owner : row.owner });
      }
      for (const item of instruments) {
        if (!item.completeFrom) continue;
        const observed = ledger.movements.filter((row) => row.instrumentId === item.id).map((row) => row.id);
        await client.query(
          `UPDATE ledger_movements SET details=details || '{"review":"missing"}'
           WHERE budget_id=$1 AND instrument_id=$2 AND origin='bank' AND ((status='pending'
             AND occurred_on BETWEEN $3 AND $5 AND NOT(id=ANY($4::text[]))) OR id=ANY($6::text[]))`,
          [budget, item.id, item.completeFrom, observed, financialDate(), item.missing??[]],
        );
      }
    });
  }

  async addInstrument(userId: string, item: Instrument) {
    return this.transaction(userId, (client, budget) => this.writeInstrument(client, budget, item));
  }

  async reviewBillRemaining(userId: string, id: string, amount: number, expectedTotal: number, date: string) {
    return this.transaction(userId, async (client, budget) => {
      const result = await client.query(
        `UPDATE ledger_bills SET reviewed_remaining=$3,remaining_reviewed_on=$4,reviewed_total=total
         WHERE budget_id=$1 AND id=$2 AND total=$5`, [budget, id, amount, date, expectedTotal],
      );
      if (!result.rowCount)
        throw new ConflictError("A fatura mudou ou está indisponível. Atualize os dados antes de confirmar.");
    });
  }

  async selectAccount(userId: string, id: string, included: boolean, confirmIndependent = false) {
    return this.transaction(userId, async (client, budget) => {
      if (id === legacyAccount) {
        await client.query(
          `INSERT INTO ledger_instruments(budget_id,id,kind,name,included,selection_confirmed) VALUES($1,$2,'account','Conta legada',$3,$4)
           ON CONFLICT (budget_id,id) DO UPDATE SET included=EXCLUDED.included,selection_confirmed=EXCLUDED.selection_confirmed
           WHERE ledger_instruments.replacement_id IS NULL`, [budget, id, included, included && confirmIndependent],
        );
      } else {
        const result = await client.query("UPDATE ledger_instruments SET included=$3 WHERE budget_id=$1 AND id=$2 AND kind='account'", [budget, id, included]);
        if (!result.rowCount) throw new NotFoundError("Conta indisponível.");
      }
    });
  }

  async mergeLegacyInstrument(userId: string, id: typeof legacyAccount | typeof legacyCard, replacement: string | null) {
    return this.transaction(userId, async (client, budget) => {
      const kind = id === legacyAccount ? "account" : "card";
      if (replacement) {
        const target = await client.query(
          "SELECT 1 FROM ledger_instruments WHERE budget_id=$1 AND id=$2 AND kind=$3 AND id NOT IN ('legacy-account','legacy-card')",
          [budget, replacement, kind],
        );
        if (!target.rowCount) throw new NotFoundError("Conta ou cartão de destino indisponível.");
      }
      const { state } = await this.budgets.readBudget(userId, client);
      await client.query(
        `INSERT INTO ledger_instruments(budget_id,id,kind,name,included,selection_confirmed,replacement_id)
         VALUES($1,$2,$3,$4,$5,false,$6) ON CONFLICT(budget_id,id) DO UPDATE SET
         included=EXCLUDED.included,selection_confirmed=false,replacement_id=EXCLUDED.replacement_id`,
        [budget, id, kind, kind === "account" ? "Conta legada" : state.settings.cardName, replacement === null, replacement],
      );
    });
  }

  async setManualBalance(userId: string, id: string, balance: number, date: string) {
    return this.transaction(userId, async (client, budget) => {
      if (id === legacyAccount) {
        const instrument = await client.query("SELECT 1 FROM ledger_instruments WHERE budget_id=$1 AND id=$2 AND replacement_id IS NOT NULL", [budget, id]);
        if (instrument.rowCount) throw new ConflictError("A conta legada está vinculada.");
        await client.query(
          "UPDATE budgets SET balance_anchor_date=$2,balance_anchor_amount=$3,revision=revision+1 WHERE id=$1",
          [budget, date, balance],
        );
        for (const table of ["settled_occurrences", "invoice_payments", "reimbursements"]) {
          const dateColumn = table === "settled_occurrences" ? "settled_on" : "occurred_on";
          await client.query(`UPDATE ${table} SET after_balance_anchor=false WHERE budget_id=$1 AND ${dateColumn}<=$2`, [budget, date]);
        }
        await client.query(
          `INSERT INTO ledger_instruments(budget_id,id,kind,name,included,balance_at,balance_on)
           VALUES($1,$2,'account','Conta legada',true,now(),$3)
           ON CONFLICT(budget_id,id) DO UPDATE SET balance_at=EXCLUDED.balance_at,balance_on=EXCLUDED.balance_on`,
          [budget, id, date],
        );
        return;
      }
      const updated = await client.query(
        `UPDATE ledger_instruments SET balance=$3,balance_on=$4,balance_at=now()
         WHERE budget_id=$1 AND id=$2 AND kind='account' AND institution IS NULL`,
        [budget, id, balance, date],
      );
      if (!updated.rowCount) throw new NotFoundError("Selecione uma conta manual.");
    });
  }

  async supplement(userId: string, today: string, parentId: string, input: { id: string; amount: number; due: string; index: number }) {
    return this.transaction(userId, async (client, budget) => {
      const ledger = await this.readFrom(client, userId, today);
      if (ledger.movements.some((item) => item.id === input.id)) return;
      const parent = ledger.movements.find((item) => item.id === parentId && item.origin === "bank" &&
        item.kind === "purchase" && item.status !== "cancelled");
      if (!parent?.installment || input.index <= parent.installment.index || input.index > parent.installment.count ||
          input.due <= (parent.due ?? today) || !ledger.instruments.some((item) => item.id === parent.instrumentId && item.kind === "card"))
        throw new ConflictError("Selecione uma parcela posterior com vencimento e valor válidos.");
      const group = parent.group ?? parent.id;
      if (ledger.movements.some((item) => item.group === group && item.status !== "cancelled" && item.installment?.index === input.index))
        throw new ConflictError("Já existe uma parcela nessa posição.");
      const duplicate = ledger.movements.some((item) => item.origin === "bank" && item.instrumentId === parent.instrumentId &&
        item.installment?.index === input.index && item.installment.count === parent.installment?.count &&
        item.due === input.due && item.amount === input.amount && item.status !== "cancelled");
      if (duplicate) throw new ConflictError("Já existe uma possível parcela do banco com esse valor e vencimento. Revise os vínculos.");
      await client.query(
        `INSERT INTO ledger_decisions(budget_id,movement_id,decision) VALUES($1,$2,$3)
         ON CONFLICT(budget_id,movement_id) DO UPDATE SET decision=ledger_decisions.decision || EXCLUDED.decision`,
        [budget, parentId, JSON.stringify({ group })],
      );
      await this.writeMovement(client, budget, {
        id: input.id, origin: "manual", group, instrumentId: parent.instrumentId, description: parent.description,
        amount: input.amount, due: input.due, date: parent.date, owner: parent.owner, kind: "purchase", status: "posted",
        installment: { index: input.index, count: parent.installment.count },
      });
    });
  }

  async add(userId: string, rows: Movement[],remember=false) {
    return this.transaction(userId, async (client, budget) => {
      const legacy = await this.budgets.readBudget(userId, client);
      const instrumentsUsed = new Set(rows.flatMap((row) => [row.instrumentId, row.cardId, row.toInstrumentId]));
      for (const item of legacyLedger(legacy.state, rows[0].date).instruments.filter((instrument) => instrumentsUsed.has(instrument.id))) {
        await client.query(
          `INSERT INTO ledger_instruments(budget_id,id,kind,name,included) VALUES($1,$2,$3,$4,$5)
           ON CONFLICT DO NOTHING`, [budget, item.id, item.kind, item.name, item.included],
        );
      }
      const instruments = await client.query<{ id: string; kind: Instrument["kind"];institution:Instrument["institution"] }>(
        "SELECT id,kind,institution FROM ledger_instruments WHERE budget_id=$1 AND replacement_id IS NULL", [budget],
      );
      const kinds = new Map(instruments.rows.map((item) => [item.id, item.kind]));
      const rules=await readRules(client,budget);
      const first=rows[0];
      if(remember && first.category && first.kind==="purchase"){
        const prior=await client.query("SELECT 1 FROM ledger_movements WHERE budget_id=$1 AND id=$2",[budget,first.id]);
        if(!prior.rowCount)await saveRule(client,budget,{pattern:first.description,category:first.category,method:first.paymentMethod,
          institution:instruments.rows.find(i=>i.id===first.instrumentId)?.institution});
      }
      for (const row of rows) {
        const kind = kinds.get(row.instrumentId);
        if (!kind || (kind === "card" && row.kind !== "purchase") ||
            (row.toInstrumentId && kinds.get(row.toInstrumentId) !== "account") ||
            (row.cardId && kinds.get(row.cardId) !== "card") ||
            (row.owner.startsWith("person_") && !legacy.state.people?.some((person) => person.id === row.owner)))
          throw new NotFoundError("Conta, cartão ou pessoa indisponível.");
        await this.writeMovement(client, budget, { ...row, category: row.category || classify(row,instruments.rows.find(i=>i.id===row.instrumentId)?.institution,rules) });
      }
    });
  }

  async statement(
    userId: string,
    input: {
      instrumentId: string;
      digest: string;
      rows: StatementRow[];
      confirmedPossible?: number[];
      selected?: number[];
    },
  ) {
    return this.transaction(userId, async (client, budget) => {
      const ledger = await this.readFrom(client, userId, financialDate());
      const account = ledger.instruments.find((i) => i.id === input.instrumentId && !i.replacementId && !i.legacy);
      if (!account) throw new NotFoundError("Instrumento indisponível.");
      const keys = input.rows.map(
        (row) =>
          "statement:" +
          tokenHash(JSON.stringify([account.id, row.ref, row.ref.startsWith("id:") ? "" : input.digest])),
      );
      const selected = new Set(input.selected);
      const seen = new Set(ledger.movements.map((row) => row.id));
      const preview = input.rows.map((row, index) => {
        const key = keys[index];
        const existing = seen.has(key);
        seen.add(key);
        const candidates = existing ? [] : possibleDuplicates(ledger, account.id, row);
        const status = existing
          ? "existing"
          : candidates.length
            ? "possible"
            : row.purchase && row.value < 0
              ? "new"
              : "review";
        return { status, candidates: candidates.slice(0, 5).map((r) => r.description + " · " + r.date) };
      });
      if (!input.selected) return { preview };
      const chosen = input.rows.flatMap((row, index) =>
        selected.has(index) && preview[index].status !== "existing" ? [{ row, index }] : [],
      );
      if (!chosen.length) return { count: 0 };
      if (chosen.some(({ index }) => preview[index].status === "possible" && !input.confirmedPossible?.includes(index)))
        throw new ConflictError("Há novas possíveis duplicidades. Selecione novamente o arquivo e revise.");
      const batch = (
        await client.query("INSERT INTO statement_batches(budget_id,count) VALUES($1,$2) RETURNING id", [
          budget,
          chosen.length,
        ])
      ).rows[0].id;
      for (const { row, index } of chosen) {
        const card = account.kind === "card";
        const purchase = row.value < 0 && row.purchase;
        const due = card ? firstDue(account, row.date) : undefined;
        const movement: Movement = {
          id: keys[index],
          origin: "manual",
          instrumentId: account.id,
          batch,
          description: row.description,
          owner: "unknown",
          date: row.date,
          status: "posted",
          amount: Math.abs(row.value),
          direction: row.value < 0 ? -1 : 1,
          kind: purchase ? "purchase" : "unclassified",
          paymentMethod: purchase ? (card ? "credit" : "debit") : undefined,
          due,
          estimatedDue: card,
          review: !purchase ? "classification" : card ? "due" : undefined,
        };
        movement.category = classify(movement, account.institution, ledger.rules ?? []);
        await this.writeMovement(client, budget, movement);
        // Re-activate only a previous undone import of this exact source key.
        await client.query(
          `UPDATE ledger_movements m SET details=jsonb_set(details,'{batch}',to_jsonb($3::text))
          WHERE budget_id=$1 AND id=$2 AND EXISTS(SELECT 1 FROM statement_batches b WHERE b.budget_id=m.budget_id
            AND b.id::text=m.details->>'batch' AND b.undone_at IS NOT NULL)`,
          [budget, keys[index], batch],
        );
      }
      return { count: chosen.length };
    });
  }

  async undoStatement(userId: string, id: string) {
    return this.transaction(userId, async (client, budget) => {
      const ledger = await this.readFrom(client, userId, financialDate());
      const ids = new Set(ledger.movements.filter((r) => r.batch === id).map((r) => r.id));
      if (ledger.movements.some((r) => (ids.has(r.id) && r.linkedTo) || (r.refundOf && ids.has(r.refundOf))))
        throw new ConflictError("O lote contém vínculos confirmados. Desfaça a conciliação primeiro.");
      await client.query(
        "UPDATE statement_batches SET undone_at=now() WHERE budget_id=$1 AND id=$2 AND undone_at IS NULL",
        [budget, id],
      );
    });
  }

  async remove(userId: string, today: string, id: string, scope: DeleteScope) {
    return this.transaction(userId, async (client, budget) => {
      const ledger = await this.readFrom(client, userId, today);
      const row = ledger.movements.find((item) => item.id === id);
      if (!row) return;
      if (!canDeleteMovement(row))
        throw new NotFoundError("Movimentação indisponível para exclusão.");
      let targets = [row.seriesId ?? row.id];
      if (scope === "purchase") {
        if (!row.installment || !row.group)
          throw new ConflictError("Selecione uma compra parcelada.");
        if (row.origin === "legacy") {
          const { state } = await this.budgets.readBudget(userId, client);
          targets = state.entries.filter((entry) => entry.installment?.group === row.group)
            .map((entry) => `legacy:${entry.id}:${monthOf(entry.date)}`);
        } else {
          targets = ledger.movements.filter((item) => item.origin === "manual" && item.installment &&
            item.group === row.group && item.instrumentId === row.instrumentId).map((item) => item.id);
        }
      }
      const targetIds = new Set(targets);
      if (ledger.movements.some((item) => item.linkedTo && (targetIds.has(item.id) ||
          (item.seriesId && targetIds.has(item.seriesId)))))
        throw new ConflictError("A exclusão inclui lançamentos conciliados com o banco.");
      // Keep the IDs reserved so retries and card sync cannot recreate deleted movements.
      await client.query(
        `INSERT INTO ledger_decisions(budget_id,movement_id,decision)
         SELECT $1, id, '{"deleted":true}'::jsonb FROM unnest($2::text[]) AS id
         ON CONFLICT(budget_id,movement_id) DO UPDATE SET decision=ledger_decisions.decision || EXCLUDED.decision`,
        [budget, targets],
      );
    });
  }

  async reschedule(userId: string, today: string, id: string, date: string, expectedDate: string) {
    return this.transaction(userId, async (client, budget) => {
      const ledger = await this.readFrom(client, userId, today);
      const selected = ledger.movements.find((item) => item.id === id);
      const row = selected?.seriesId ? ledger.movements.find((item) => item.id === selected.seriesId) : selected;
      if (!selected || !row || !canEditMovementDate(selected) || !canEditMovementDate(row))
        throw new NotFoundError("Movimentação manual indisponível para edição.");
      const currentDate = row.repeat ? row.scheduledOn ?? row.date : row.date;
      if (expectedDate !== currentDate) throw new ConflictError("A data mudou. Atualize os dados e tente novamente.");
      if (date === currentDate) return;
      const targets = row.installment && row.group ? ledger.movements.filter((item) =>
        item.origin === "manual" && item.installment && item.group === row.group && item.instrumentId === row.instrumentId) : [row];
      if (targets.some((item) => item.kind === "purchase" && item.due && date > item.due))
        throw new ConflictError("A data da compra precisa ser anterior ou igual ao vencimento da primeira fatura.");
      if (!row.repeat && targets.some((item) => item.scheduledOn) && date > today)
        throw new ConflictError("A data efetiva de um lançamento confirmado não pode ser futura.");
      for (const target of targets) {
        const patch = target.scheduledOn && !target.repeat ? { settledOn: date } : { rescheduledOn: date };
        await client.query(
          `INSERT INTO ledger_decisions(budget_id,movement_id,decision) VALUES($1,$2,$3)
           ON CONFLICT (budget_id,movement_id) DO UPDATE SET decision=ledger_decisions.decision || EXCLUDED.decision`,
          [budget, target.id, JSON.stringify(patch)],
        );
      }
    });
  }

  async decide(userId: string, today: string, id: string, input: LedgerDecision & {expectedOwner?:Owner; remember?:boolean; unlink?:true}) {
    const {expectedOwner,remember,unlink,...decision}=input;
    return this.transaction(userId, async (client, budget) => {
      const ledger = await this.readFrom(client, userId, today);
      const row = ledger.movements.find((item) => item.id === id);
      if (!row) throw new NotFoundError("Movimentação indisponível.");
      if(unlink){
        if(!row.matchedId || Object.keys(decision).length)throw new ConflictError("Vínculo indisponível.");
        await client.query("UPDATE ledger_decisions SET decision=decision-'linkedTo' WHERE budget_id=$1 AND movement_id=$2",[budget,id]);
        return;
      }
      if(remember && decision.category) await saveRule(client,budget,{pattern:row.description,category:decision.category,
        institution:ledger.instruments.find(i=>i.id===row.instrumentId)?.institution, method:row.paymentMethod});
      if (expectedOwner && row.owner !== expectedOwner) throw new ConflictError("O responsável mudou.");
      if (decision.owner && (row.linkedTo || row.status === "cancelled")) throw new ConflictError("Movimentação vinculada ou cancelada.");
      if (decision.owner?.startsWith("person_") && !ledger.people?.some((person) => person.id === decision.owner))
        throw new NotFoundError("Pessoa indisponível.");
      if (decision.linkedTo && (row.status==="cancelled" || row.origin !== "bank" || !row.candidates?.includes(decision.linkedTo)))
        throw new ConflictError("Revise os candidatos atualizados antes de vincular.");
      if (decision.cancelled && row.origin !== "bank" && !row.provisional && !row.id.startsWith("legacy-queue:"))
        throw new ConflictError("O cancelamento de sincronização só se aplica a registros bancários.");
      if (decision.cardId && !ledger.instruments.some((item) => item.kind === "card" && item.id === decision.cardId))
        throw new NotFoundError("Cartão indisponível.");
      if (decision.billId && !ledger.bills.some((bill) => bill.id === decision.billId && bill.cardId === (decision.cardId ?? row.cardId ?? row.instrumentId)))
        throw new NotFoundError("Fatura indisponível.");
      if (decision.refundOf) {
        const original=ledger.movements.find(item=>item.id===decision.refundOf && !item.linkedTo && item.status!=="cancelled");
        const already=ledger.movements.filter(item=>item.id!==id && item.refundOf===decision.refundOf && item.status!=="cancelled" && !item.linkedTo).reduce((total,item)=>total+item.amount,0);
        if(!original || already+row.amount>original.amount)throw new ConflictError("Estorno excede o valor da compra disponível.");
      }
      if (decision.refundOf && ((decision.kind ?? row.kind) !== "refund" ||
          !ledger.movements.some((item) => item.id === decision.refundOf && item.kind === "purchase" &&
            item.instrumentId === row.instrumentId && item.amount >= row.amount && item.date <= row.date)))
        throw new ConflictError("Selecione a compra original vinculada à conta ou cartão do estorno.");
      if (decision.peerId && decision.kind !== "transfer") throw new ConflictError("Confirme a transferência entre contas.");
      if (decision.kind && !decision.peerId) {
        const card = ledger.instruments.some((item) => item.id === row.instrumentId && item.kind === "card");
        const allowed = card
          ? row.direction === 1 ? ["refund", "bill-payment"] : ["purchase", "expense"]
          : row.direction === 1 ? ["income", "reimbursement", "refund"] : ["purchase", "expense", "bill-payment"];
        if ((row.origin !== "bank" && !row.batch) || !allowed.includes(decision.kind) ||
            (decision.kind === "bill-payment" && (!(decision.due ?? row.due) || (!card && !(decision.cardId ?? row.cardId)))) ||
            (decision.kind === "reimbursement" && ["me", "unknown"].includes(decision.owner ?? row.owner)))
          throw new ConflictError("Tipo incompatível com a origem, o sentido ou os dados da movimentação.");
      }
      if (decision.settledOn && (row.status !== "planned" || decision.settledOn > today))
        throw new ConflictError("Confirme uma movimentação prevista com a data efetiva.");
      const peer = decision.peerId && ledger.movements.find((item) => item.id === decision.peerId);
      if (decision.peerId && (!peer || (!row.batch && row.origin !== "bank") || (!peer.batch && peer.origin !== "bank") ||
          row.instrumentId === peer.instrumentId || !row.direction || !peer.direction ||
          row.direction === peer.direction || row.amount !== peer.amount ||
          row.kind !== "unclassified" || peer.kind !== "unclassified" ||
          ![row.instrumentId, peer.instrumentId].every((instrument) => ledger.instruments.some((item) => item.id === instrument && item.kind === "account"))))
        throw new ConflictError("As duas pontas da transferência precisam estar no extrato e ter o mesmo valor.");
      if (decision.due && row.kind==="purchase" && decision.due<row.date)throw new ConflictError("Vencimento anterior à compra.");
      if (decision.group && (row.kind !== "purchase" || !row.installment || decision.group !== row.id &&
        !ledger.movements.some((item) => item.group === decision.group && item.instrumentId === row.instrumentId &&
          item.installment?.count === row.installment?.count)))
        throw new ConflictError("Selecione uma compra parcelada no mesmo cartão com a mesma quantidade de parcelas.");
      if (decision.group && ledger.movements.some((item) => item.id !== id && item.group === decision.group &&
        item.installment?.index === row.installment?.index))
        throw new ConflictError("Já existe uma parcela nessa posição. Concilie os lançamentos antes de vinculá-los.");
      const group = decision.group ?? row.group;
      const groupOwner = decision.group && ledger.movements.find((item) => item.group === decision.group && item.owner !== "unknown")?.owner;
      const targets = group && decision.owner
        ? ledger.movements.filter((item) => item.id === id || (item.group === group && item.kind === "purchase"))
        : [row];
      if(expectedOwner && targets.some(target=>target.owner!==expectedOwner && !target.linkedTo))
        throw new ConflictError("O grupo tem responsáveis diferentes. Revise as parcelas antes de alterar.");
      for (const target of targets) {
        const patch = target.id === id
          ? { ...decision, ...(!decision.owner && groupOwner && { owner: groupOwner }), ...(decision.settledOn && { recordedAt: new Date().toISOString() }),
              ...(peer && { kind: "transfer" }) }
          : { owner: decision.owner };
        await client.query(
          `INSERT INTO ledger_decisions(budget_id,movement_id,decision) VALUES($1,$2,$3)
           ON CONFLICT (budget_id,movement_id) DO UPDATE SET decision=ledger_decisions.decision || EXCLUDED.decision`,
          [budget, target.id, JSON.stringify(patch)],
        );
      }
      if (peer) {
        await client.query(
          `INSERT INTO ledger_decisions(budget_id,movement_id,decision) VALUES($1,$2,$3)
           ON CONFLICT (budget_id,movement_id) DO UPDATE SET decision=ledger_decisions.decision || EXCLUDED.decision`,
          [budget, peer.id, JSON.stringify({ kind: "transfer", peerId: id, separate: true })],
        );
      }
    });
  }

  async addPerson(userId: string, name: string, movementId?: string) {
    return this.transaction(userId, async (client, budget) => {
      const { state } = await this.budgets.readBudget(userId, client);
      let person: Person;
      try {
        person = addPersonToBudget(state, name).person;
      } catch (error) {
        throw new ConflictError(error instanceof Error ? error.message : "Nome indisponível.");
      }
      const inserted = await client.query(
        "INSERT INTO budget_people(budget_id,id,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [budget, person.id, person.name],
      );
      if (!inserted.rowCount) throw new ConflictError("Já existe uma pessoa com esse nome.");
      if (movementId) {
        const ledger = await this.readFrom(client, userId, financialDate());
        const target = ledger.movements.find((row) => row.id === movementId && row.kind === "purchase" && row.status !== "cancelled" && !row.linkedTo);
        if (!target) throw new NotFoundError("Compra indisponível.");
        const group = ledger.movements.filter((row) => row.id === target.id ||
          (target.group && row.kind === "purchase" && row.group === target.group));
        for (const row of group) {
          await client.query(
            `INSERT INTO ledger_decisions(budget_id,movement_id,decision) VALUES($1,$2,$3)
             ON CONFLICT(budget_id,movement_id) DO UPDATE SET decision=ledger_decisions.decision || EXCLUDED.decision`,
            [budget, row.id, JSON.stringify({ owner: person.id })],
          );
        }
      }
      await client.query("UPDATE budgets SET revision=revision+1 WHERE id=$1", [budget]);
      return person;
    });
  }
}
