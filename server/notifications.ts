import * as webpush from "web-push";
import type pg from "pg";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { alertLabels, alerts, type AlertKey } from "../src/lib/automation";
import { calculateLedger, financialDate, type Ledger } from "../src/lib/ledger";
import type { LedgerRepository } from "./ledger-repository";
import { ConflictError } from "./repository";
import { tokenHash } from "./security";

const endpoint = z
  .url()
  .max(3000)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      ["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"].includes(url.hostname)
    );
  });

export function notifications(
  app: FastifyInstance,
  pool: pg.Pool,
  repo: LedgerRepository,
  auth: (req: FastifyRequest) => Promise<{ id: string }>,
  sync: (email: string) => Ledger["bankSync"],
) {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
  const scope = "(SELECT id FROM budgets WHERE user_id=$1)";
  app.put("/api/ledger/alerts", async (req, reply) => {
    const { id } = await auth(req);
    const { muted } = z
      .object({ muted: z.array(z.enum(Object.keys(alertLabels) as [AlertKey, ...AlertKey[]])).max(6) })
      .parse(req.body);
    await pool.query(
      `INSERT INTO alert_preferences(budget_id,muted) VALUES(${scope},$2) ON CONFLICT(budget_id) DO UPDATE SET muted=EXCLUDED.muted`,
      [id, muted],
    );
    return reply.code(204).send();
  });
  if (!publicKey || !privateKey || !subject) return;
  const vapidDetails = { publicKey, privateKey, subject };
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch {
    app.log.warn("Configuração Web Push inválida.");
    return;
  }
  app.put("/api/ledger/push", async (req, reply) => {
    const { id } = await auth(req);
    const sub = z
      .object({
        endpoint,
        keys: z.object({ p256dh: z.string().regex(/^[\w-]{87}$/), auth: z.string().regex(/^[\w-]{22}$/) }),
      })
      .parse(req.body);
    const result = await pool.query(
      `INSERT INTO push_devices(endpoint,budget_id,keys) VALUES($2,${scope},$3)
   ON CONFLICT(endpoint) DO UPDATE SET keys=EXCLUDED.keys WHERE push_devices.budget_id=EXCLUDED.budget_id`,
      [id, sub.endpoint, sub.keys],
    );
    if (!result.rowCount) throw new ConflictError("Assinatura em uso por outra conta.");
    return reply.code(204).send();
  });
  app.delete("/api/ledger/push", async (req, reply) => {
    const { id } = await auth(req);
    await pool.query(`DELETE FROM push_devices WHERE budget_id=${scope} AND endpoint=$2`, [
      id,
      z.object({ endpoint }).parse(req.body).endpoint,
    ]);
    return reply.code(204).send();
  });
  let running = false;
  async function send() {
    if (running) return;
    running = true;
    try {
      const devices = await pool.query(
        "SELECT p.*,u.id,u.email FROM push_devices p JOIN budgets b ON p.budget_id=b.id JOIN users u ON u.id=b.user_id",
      );
      for (const device of devices.rows) {
        const today = financialDate();
        const ledger = await repo.read(device.id, today);
        ledger.bankSync = sync(device.email);
        const active = alerts(ledger, calculateLedger(ledger, today), today);
        const hashes = active.map((item) => tokenHash(item.ref));
        const fresh = active.filter((_, i) => !device.delivered.includes(hashes[i]));
        if (!fresh.length && hashes.length === device.delivered.length) continue;
        if (fresh.length) {
          try {
            await webpush.sendNotification(
              { endpoint: endpoint.parse(device.endpoint), keys: device.keys },
              JSON.stringify({ purchases: fresh.some((item) => item.key === "purchases") }),
              { vapidDetails, TTL: 1800, timeout: 10000 },
            );
          } catch (error) {
            if ([404, 410].includes((error as { statusCode: number }).statusCode))
              await pool.query("DELETE FROM push_devices WHERE endpoint=$1", [device.endpoint]);
            continue;
          }
        }
        await pool.query("UPDATE push_devices SET delivered=$2 WHERE endpoint=$1 AND budget_id=$3", [
          device.endpoint,
          hashes,
          device.budget_id,
        ]);
      }
    } catch {
      app.log.warn("Falha ao verificar avisos.");
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void send(), 60000);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
  });
  return publicKey;
}
