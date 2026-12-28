import type pg from "pg";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { financialDate, type Movement } from "../src/lib/ledger";
import { normalize, type Capture, type Rule } from "../src/lib/automation";
import { newSessionToken, tokenHash } from "./security";
import { ConflictError } from "./repository";
import type { LedgerRepository } from "./ledger-repository";

const name = z.string().trim().min(1).max(60);
const capture = z
  .object({
    eventId: z.string().regex(/^[\w.:-]{1,128}$/),
    source: z.enum(["wallet", "sms", "email"]).default("wallet"),
    amount: z.number().int().min(1).max(100_000_000_000),
    occurredAt: z.iso
      .datetime({ offset: true })
      .refine((v) => Date.parse(v) <= Date.now() + 300000 && Date.parse(v) >= Date.UTC(2000, 0)),
    merchant: z.string().trim().min(1).max(160).optional(),
    card: name.refine((v) => !/(?:\d[ -]*){12}/.test(v)).optional(),
    instrumentId: z.string().min(1).max(240).optional(),
    method: z.enum(["debit", "credit"]).optional(),
  })
  .strict();
const rule = z
  .object({
    id: z.uuid().optional(),
    pattern: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .refine((v) => !!normalize(v)),
    category: z.string().trim().min(1).max(50),
    institution: z.enum(["nubank", "bb", "mercado-pago"]).optional(),
    method: z.enum(["credit", "debit", "cash", "pix"]).optional(),
  })
  .strict();

export async function readRules(client: pg.PoolClient, budget: string) {
  return (
    await client.query<Rule>(
      "SELECT id,pattern,category,institution,method FROM category_rules WHERE budget_id=$1 ORDER BY changed_at DESC",
      [budget],
    )
  ).rows;
}
export async function saveRule(client: pg.PoolClient, budget: string, value: Omit<Rule, "id"> & { id?: string }) {
  const r = rule.parse(value);
  await client.query(
    `INSERT INTO category_rules(budget_id,id,pattern,category,institution,method)
 VALUES($1,COALESCE($2,gen_random_uuid()),$3,$4,$5,$6) ON CONFLICT(budget_id,id) DO UPDATE SET
 pattern=EXCLUDED.pattern,category=EXCLUDED.category,institution=EXCLUDED.institution,method=EXCLUDED.method,changed_at=now()`,
    [budget, r.id, r.pattern, r.category, r.institution, r.method],
  );
}
export async function automationData(client: pg.PoolClient, userId: string) {
  const budget = (await client.query("SELECT id FROM budgets WHERE user_id=$1", [userId])).rows[0].id;
  const rules = await readRules(client, budget);
  const devices = (
    await client.query("SELECT id,name FROM capture_devices WHERE budget_id=$1 AND revoked_at IS NULL", [budget])
  ).rows;
  const muted =
    (await client.query("SELECT muted FROM alert_preferences WHERE budget_id=$1", [budget])).rows[0]?.muted ?? [];
  const batches = (
    await client.query(
      "SELECT id,count,created_at AS created FROM statement_batches WHERE budget_id=$1 AND undone_at IS NULL ORDER BY created_at DESC",
      [budget],
    )
  ).rows;
  const captures = (
    await client.query<{ id: string; payload: Capture }>(
      "SELECT id,payload FROM purchase_captures WHERE budget_id=$1 ORDER BY payload->>'occurredAt' DESC",
      [budget],
    )
  ).rows.map(({ id, payload: c }): Movement => ({
    id: "capture:" + id,
    provisional: c.source,
    cardLabel: c.card,
    instrumentId: c.instrumentId ?? "",
    paymentMethod: c.method,
    kind: "purchase",
    status: "pending",
    owner: "unknown",
    amount: c.amount,
    date: financialDate(new Date(c.occurredAt)),
    occurredAt: c.occurredAt,
    description: c.merchant ?? "Compra provisória",
  }));
  return { captures, extra: { devices, rules, muted, batches } };
}

export function automationRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  repo: LedgerRepository,
  requireAccount: (r: FastifyRequest) => Promise<{ id: string }>,
  secure: boolean,
) {
  const scope = "(SELECT id FROM budgets WHERE user_id=$1)";
  app.post("/api/ledger/devices", async (req, reply) => {
    const { id } = await requireAccount(req);
    if (!secure || req.protocol !== "https") throw new ConflictError("Configure HTTPS para ativar o dispositivo.");
    const token = newSessionToken();
    await pool.query(`INSERT INTO capture_devices(budget_id,name,token_hash) VALUES(${scope},$2,$3)`, [
      id,
      z.object({ name }).parse(req.body).name,
      tokenHash(token),
    ]);
    return reply.code(201).send({ token });
  });
  app.delete("/api/ledger/devices/:id", async (req, reply) => {
    const { id } = await requireAccount(req);
    await pool.query(`UPDATE capture_devices SET revoked_at=now() WHERE budget_id=${scope} AND id=$2`, [
      id,
      z.object({ id: z.uuid() }).parse(req.params).id,
    ]);
    return reply.code(204).send();
  });
  app.post(
    "/api/captures",
    { bodyLimit: 4096, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
      if (!secure || req.protocol !== "https" || !token) return reply.code(401).send();
      const input = capture.parse(req.body);
      // Lock the device until the insert finishes. Retries never overwrite the first event.
      const result = await pool.query(
        `WITH device AS (
   SELECT id,budget_id FROM capture_devices WHERE token_hash=$1 AND revoked_at IS NULL FOR SHARE
  ) INSERT INTO purchase_captures(budget_id,device_id,event_id,payload)
    SELECT budget_id,id,$2,$3 FROM device d WHERE $4::text IS NULL OR EXISTS(
     SELECT 1 FROM ledger_instruments i WHERE i.budget_id=d.budget_id AND i.id=$4 AND ($5::text IS NULL OR (i.kind='card')=($5='credit')))
    ON CONFLICT(budget_id,device_id,event_id) DO UPDATE SET event_id=EXCLUDED.event_id
    RETURNING payload=$3::jsonb AS same`,
        [tokenHash(token), input.eventId, input, input.instrumentId, input.method],
      );
      if (!result.rowCount) return reply.code(401).send();
      if (!result.rows[0].same) throw new ConflictError("Identificador de evento já utilizado.");
      return reply.code(204).send();
    },
  );
  app.put("/api/ledger/rules", async (req, reply) => {
    const { id } = await requireAccount(req);
    await repo.transaction(id, (client, budget) => saveRule(client, budget, rule.parse(req.body)));
    return reply.code(204).send();
  });
  app.delete("/api/ledger/rules/:id", async (req, reply) => {
    const { id } = await requireAccount(req);
    await pool.query(`DELETE FROM category_rules WHERE budget_id=${scope} AND id=$2`, [
      id,
      z.object({ id: z.uuid() }).parse(req.params).id,
    ]);
    return reply.code(204).send();
  });
}
