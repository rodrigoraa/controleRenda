CREATE TABLE ledger_instruments (
  budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('account', 'card')),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  institution text CHECK (institution IN ('nubank', 'bb', 'mercado-pago')),
  included boolean NOT NULL,
  selection_confirmed boolean NOT NULL DEFAULT false,
  balance bigint CHECK (abs(balance) <= 100000000000),
  balance_on date,
  balance_at timestamptz,
  closing_day smallint CHECK (closing_day BETWEEN 1 AND 31),
  due_day smallint CHECK (due_day BETWEEN 1 AND 31),
  next_due date,
  sync text CHECK (sync IN ('ready', 'partial', 'unavailable')),
  PRIMARY KEY (budget_id, id),
  CHECK (kind = 'account' OR balance IS NULL),
  CHECK (balance_at IS NULL OR balance_on IS NOT NULL)
);

CREATE TABLE ledger_bills (
  budget_id uuid NOT NULL,
  id text NOT NULL,
  card_id text NOT NULL,
  due date NOT NULL,
  total bigint NOT NULL CHECK (abs(total) <= 100000000000),
  PRIMARY KEY (budget_id, id),
  FOREIGN KEY (budget_id, card_id) REFERENCES ledger_instruments(budget_id, id) ON DELETE CASCADE
);

CREATE TABLE ledger_movements (
  budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  id text NOT NULL,
  instrument_id text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('bank', 'manual')),
  kind text NOT NULL CHECK (kind IN ('purchase', 'income', 'expense', 'transfer', 'bill-payment', 'reimbursement', 'refund', 'unclassified')),
  status text NOT NULL CHECK (status IN ('planned', 'pending', 'posted', 'cancelled')),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  occurred_on date NOT NULL,
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 160),
  owner text NOT NULL CHECK (owner ~ '^(me|mother|unknown|person_[a-zA-Z0-9_-]{1,80})$'),
  details jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (budget_id, id),
  FOREIGN KEY (budget_id, instrument_id) REFERENCES ledger_instruments(budget_id, id) ON DELETE CASCADE
);
CREATE INDEX ledger_movements_date_idx ON ledger_movements(budget_id, occurred_on);

CREATE TABLE ledger_decisions (
  budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  movement_id text NOT NULL,
  decision jsonb NOT NULL,
  PRIMARY KEY (budget_id, movement_id)
);

-- Stable IDs reserve a reference for the old account and card without assuming
-- which institution held the funds or issued the card.
INSERT INTO ledger_instruments(budget_id,id,kind,name,included,due_day)
SELECT id,'legacy-account','account','Conta legada',true,NULL FROM budgets
UNION ALL
SELECT id,'legacy-card','card',card_name,true,invoice_day FROM budgets;
