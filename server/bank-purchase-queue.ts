import type pg from "pg";
import type { PendingBankPurchase } from "../src/lib/bank-feed";

export async function recordBankPurchases(
  pool: pg.Pool,
  ownerEmail: string,
  purchases: PendingBankPurchase[],
) {
  const unique = [...new Map(
    purchases.map((purchase) => [purchase.purchaseKey, purchase]),
  ).values()];
  await pool.query(
    `INSERT INTO bank_purchase_queue
       (user_id, purchase_key, institution, method, purchase_date, invoice_date, description, amount, awaiting_bank)
     SELECT u.id, p."purchaseKey", p.institution, p.method, p.date, p."invoiceDate",
            p.description, p.amount, COALESCE(p."awaitingBank", false)
       FROM users u
       CROSS JOIN jsonb_to_recordset($2::jsonb) AS p(
         "purchaseKey" text, institution text, method text, date date, "invoiceDate" date,
         description text, amount bigint, "awaitingBank" boolean
       )
      WHERE u.email = $1
     ON CONFLICT (user_id, purchase_key) DO UPDATE
       SET (purchase_date, invoice_date, description, amount, awaiting_bank) =
           (EXCLUDED.purchase_date, COALESCE(EXCLUDED.invoice_date, bank_purchase_queue.invoice_date), EXCLUDED.description, EXCLUDED.amount, EXCLUDED.awaiting_bank)
     WHERE (bank_purchase_queue.purchase_date, bank_purchase_queue.invoice_date, bank_purchase_queue.description, bank_purchase_queue.amount, bank_purchase_queue.awaiting_bank)
        IS DISTINCT FROM (EXCLUDED.purchase_date, COALESCE(EXCLUDED.invoice_date, bank_purchase_queue.invoice_date), EXCLUDED.description, EXCLUDED.amount, EXCLUDED.awaiting_bank)`,
    [ownerEmail, JSON.stringify(unique)],
  );
}

export async function listBankPurchases(
  pool: pg.Pool,
  userId: string,
) {
  const { rows } = await pool.query<Omit<PendingBankPurchase, "amount" | "invoiceDate" | "owner"> & {
    amount: string;
    invoiceDate: string | null;
    owner: PendingBankPurchase["owner"] | null;
    dismissed: boolean;
  }>(
    `SELECT q.purchase_key AS "purchaseKey", q.institution, q.method,
            q.purchase_date AS date, q.invoice_date AS "invoiceDate", q.description,
            q.amount, q.awaiting_bank AS "awaitingBank",
            CASE WHEN o.owner IN ('me', 'mother') OR p.id IS NOT NULL THEN o.owner END AS owner,
            q.purchase_key = ANY(b.bank_review_keys) AS dismissed
       FROM bank_purchase_queue q
       JOIN budgets b ON b.user_id = q.user_id
       LEFT JOIN bank_purchase_owners o
         ON o.user_id = q.user_id AND o.purchase_key = q.purchase_key
       LEFT JOIN budget_people p ON p.budget_id = b.id AND p.id = o.owner
      WHERE q.user_id = $1
        AND COALESCE(q.invoice_date, q.purchase_date) >= (b.initial_month || '-01')::date
        AND NOT EXISTS (
          SELECT 1 FROM entries e
           WHERE e.budget_id = b.id AND e.bank_purchase_key = q.purchase_key
        )
      ORDER BY q.purchase_date DESC, q.purchase_key`,
    [userId],
  );
  const pendingPurchases: PendingBankPurchase[] = [];
  const dismissedPurchases: PendingBankPurchase[] = [];
  for (const { amount, invoiceDate, owner, dismissed, awaitingBank, ...purchase } of rows) {
    const list = dismissed ? dismissedPurchases : pendingPurchases;
    list.push({
      ...purchase,
      amount: Number(amount),
      ...(awaitingBank ? { awaitingBank } : {}),
      ...(invoiceDate && { invoiceDate }),
      ...(owner && { owner }),
    });
  }
  return { pendingPurchases, dismissedPurchases };
}
