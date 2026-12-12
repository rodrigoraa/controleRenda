import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { dateInMonth, monthOf } from "../src/lib/finance";
import { financialDate, firstDue, installmentSchedule, type Ledger, type Movement } from "../src/lib/ledger";
import type { Owner } from "../src/lib/types";
import { LedgerRepository } from "./ledger-repository";
import { ConflictError, NotFoundError } from "./repository";

const date = z.iso.date().refine((value) => value >= "2000-01-01" && value <= "2099-12-31");
const id = z.string().min(1).max(240);
const owner = z.string().regex(/^(me|mother|unknown|person_[a-zA-Z0-9_-]{1,80})$/).transform((value) => value as Owner);
const day = z.number().int().min(1).max(31);
const amount = z.number().int().positive().max(100_000_000_000);
const kind = z.enum(["purchase", "income", "expense", "transfer", "bill-payment", "reimbursement", "refund", "unclassified"]);
const requestId = z.uuid().transform((value) => `manual:${value}`);
const movement = z.object({
  id: requestId, description: z.string().trim().min(1).max(160), amount, date,
  instrumentId: id, toInstrumentId: id.optional(), cardId: id.optional(), billId: id.optional(),
  due: date.optional(), kind: kind.exclude(["refund", "unclassified"]), owner: owner.default("unknown"),
  category: z.string().trim().max(50).optional(), count: z.number().int().min(1).max(120).default(1),
  notes: z.string().trim().max(500).optional(),
  paymentMethod: z.enum(["debit", "pix", "cash", "credit"]).optional(),
  planned: z.boolean().default(false),
  repeat: z.object({ every: z.number().int().min(1).max(12), until: date.optional() }).optional(),
}).strict();
const decision = z.object({
  owner: owner.optional(), kind: kind.optional(), linkedTo: id.optional(), separate: z.boolean().optional(),
  cancelled: z.boolean().optional(), group: id.optional(), due: date.optional(), cardId: id.optional(),
  billId: id.optional(), settledOn: date.optional(), peerId: id.optional(), refundOf: id.optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export function ledgerRoutes(app: FastifyInstance, repo: LedgerRepository,
  requireAccount: (request: FastifyRequest) => Promise<{ id: string; email: string }>,
  syncStatus: (email: string) => Ledger["bankSync"],
) {
  const today = () => financialDate();
  const writeRateLimit = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } };
  app.get("/api/ledger", async (request) => {
    const user = await requireAccount(request);
    return { ...await repo.read(user.id, today()), bankSync: syncStatus(user.email) };
  });
  app.put("/api/ledger/card-purchases/:id/review", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    const input = z.discriminatedUnion("action", [
      z.object({ action: z.literal("ignore") }).strict(),
      z.object({ action: z.literal("register"), amount, due: date.optional() }).strict(),
    ]).parse(request.body);
    if (input.action === "ignore") await repo.reviewCardPurchase(user.id, key, "ignore", today());
    else await repo.reviewCardPurchase(user.id, key, "register", today(), input.amount, input.due);
    return reply.code(204).send();
  });
  app.put("/api/ledger/bills/:id/remaining", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    const { remaining, expectedTotal } = z.object({
      remaining: z.number().int().min(0).max(100_000_000_000),
      expectedTotal: z.number().int().min(-100_000_000_000).max(100_000_000_000),
    }).strict().parse(request.body);
    await repo.reviewBillRemaining(user.id, key, remaining, expectedTotal, today());
    return reply.code(204).send();
  });
  app.post("/api/ledger/instruments", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const item = z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("account"), id: requestId, name: z.string().trim().min(1).max(120),
        balance: z.number().int().min(-100_000_000_000).max(100_000_000_000) }).strict(),
      z.object({ kind: z.literal("card"), id: requestId, name: z.string().trim().min(1).max(120),
        closingDay: day, dueDay: day }).strict(),
    ]).parse(request.body);
    await repo.addInstrument(user.id, { ...item, included: true,
      ...(item.kind === "account" && { balanceOn: today(), balanceAt: new Date().toISOString() }) });
    return reply.code(204).send();
  });
  app.put("/api/ledger/instruments/:id/selection", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    const { included, confirmIndependent } = z.object({
      included: z.boolean(), confirmIndependent: z.literal(true).optional(),
    }).strict().refine((value) => !value.confirmIndependent || (value.included && key === "legacy-account")).parse(request.body);
    await repo.selectAccount(user.id, key, included, confirmIndependent);
    return reply.code(204).send();
  });
  app.put("/api/ledger/instruments/:id/legacy-link", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id: z.enum(["legacy-account", "legacy-card"]) }).parse(request.params).id;
    const { replacement } = z.object({ replacement: id.nullable() }).strict().parse(request.body);
    await repo.mergeLegacyInstrument(user.id, key, replacement);
    return reply.code(204).send();
  });
  app.put("/api/ledger/instruments/:id/balance", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    const { balance } = z.object({ balance: z.number().int().min(-100_000_000_000).max(100_000_000_000) }).strict().parse(request.body);
    await repo.setManualBalance(user.id, key, balance, today());
    return reply.code(204).send();
  });
  app.post("/api/ledger/people", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const { name, movementId } = z.object({ name: z.string().trim().min(1).max(60), movementId: id.optional() }).strict().parse(request.body);
    return reply.code(201).send(await repo.addPerson(user.id, name, movementId));
  });
  app.post("/api/ledger/movements", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const { planned, count, ...input } = movement.parse(request.body);
    const ledger = await repo.read(user.id, today());
    const instrument = ledger.instruments.find((item) => item.id === input.instrumentId);
    if (!instrument) throw new NotFoundError("Conta ou cartão indisponível.");
    const card = instrument.kind === "card";
    const canRepeat = input.kind === "income" || input.kind === "expense" || (card && input.kind === "purchase");
    if (card && input.kind !== "purchase" ||
        (!card && count > 1) || count > input.amount ||
        (input.paymentMethod && (input.paymentMethod === "credit") !== card) ||
        (input.kind === "transfer" && (!input.toInstrumentId || input.toInstrumentId === input.instrumentId)) ||
        (input.kind === "reimbursement" && ["me", "unknown"].includes(input.owner)) ||
        (input.kind === "bill-payment" && (!input.cardId || (!input.due && !input.billId))) ||
        (input.repeat && (!canRepeat || count !== 1 || (input.repeat.until && input.repeat.until < input.date))) ||
        (input.billId && !ledger.bills.some((bill) => bill.id === input.billId && bill.cardId === (input.cardId ?? instrument.id))))
      throw new ConflictError("Confira o tipo, participantes, fatura e datas da movimentação.");
    const due = input.due ?? (card ? firstDue(instrument, input.date) : undefined);
    if (card && (!due || due < input.date)) throw new ConflictError("Informe o vencimento da primeira fatura.");
    const recurringDueDay = card && input.repeat && due
      ? instrument.dueDay && dateInMonth(monthOf(due), instrument.dueDay) === due
        ? instrument.dueDay
        : Number(due.slice(-2))
      : undefined;
    const schedule = due ? installmentSchedule(input.amount, count, due, instrument.dueDay ?? Number(due.slice(-2)))
      : [{ amount: input.amount, due: undefined, installment: undefined }];
    const rows: Movement[] = schedule.map((part, index) => ({
      ...input, origin: "manual", amount: part.amount,
      status: planned || input.date > today() ? "planned" : "posted",
      recordedAt: new Date().toISOString(),
      ...(part.due && { due: part.due }),
      ...(input.repeat && recurringDueDay && { repeat: { ...input.repeat, dueDay: recurringDueDay } }),
      ...(card && !input.due && !instrument.closingDay && { estimatedDue: true }),
      ...(count > 1 && { id: `${input.id}:${index + 1}`, group: input.id, installment: part.installment }),
    }));
    await repo.add(user.id, rows);
    return reply.code(204).send();
  });
  app.delete("/api/ledger/movements/:id", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    const { scope } = z.object({ scope: z.enum(["single", "purchase"]).default("single") }).strict().parse(request.query);
    await repo.remove(user.id, today(), key, scope);
    return reply.code(204).send();
  });
  app.put("/api/ledger/movements/:id/date", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    const input = z.object({ date, expectedDate: date }).strict().parse(request.body);
    await repo.reschedule(user.id, today(), key, input.date, input.expectedDate);
    return reply.code(204).send();
  });
  app.put("/api/ledger/movements/:id/decision", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    await repo.decide(user.id, today(), key, decision.parse(request.body));
    return reply.code(204).send();
  });
  app.post("/api/ledger/movements/:id/installments", writeRateLimit, async (request, reply) => {
    const user = await requireAccount(request);
    const key = z.object({ id }).parse(request.params).id;
    const input = z.object({ id: requestId, amount, due: date, index: z.number().int().min(2).max(120) }).strict().parse(request.body);
    await repo.supplement(user.id, today(), key, input);
    return reply.code(204).send();
  });
}
