-- Keep the historical cut-off, including manual:bank:* IDs and old dismissals.
ALTER TABLE budgets ADD COLUMN automation_from timestamptz;
UPDATE budgets SET automation_from = card_review_from WHERE card_review_from IS NOT NULL;

CREATE TABLE capture_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  name text NOT NULL, token_hash text UNIQUE NOT NULL,
  revoked_at timestamptz, UNIQUE (budget_id,id)
);
CREATE TABLE purchase_captures (
  budget_id uuid NOT NULL, device_id uuid NOT NULL, event_id text NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(), payload jsonb NOT NULL,
  FOREIGN KEY (budget_id,device_id) REFERENCES capture_devices(budget_id,id) ON DELETE CASCADE,
  PRIMARY KEY (budget_id,device_id,event_id), UNIQUE (budget_id,id)
);
CREATE TABLE category_rules (
  budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(), pattern text NOT NULL, category text NOT NULL,
  institution text, method text, changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (budget_id,id)
);
CREATE TABLE statement_batches (
  budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
  count integer NOT NULL, undone_at timestamptz, PRIMARY KEY (budget_id,id)
);
CREATE TABLE alert_preferences (
  budget_id uuid PRIMARY KEY REFERENCES budgets(id) ON DELETE CASCADE,
  muted text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE push_devices (
  endpoint text PRIMARY KEY, budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  keys jsonb NOT NULL, delivered text[] NOT NULL DEFAULT '{}'
);
