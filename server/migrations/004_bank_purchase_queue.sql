ALTER TABLE budgets ADD COLUMN bank_review_keys text[] NOT NULL DEFAULT '{}';

CREATE TABLE bank_purchase_queue (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purchase_key text NOT NULL CHECK (purchase_key ~ '^[0-9a-f]{64}$'),
  institution text NOT NULL CHECK (institution IN ('nubank', 'bb', 'mercado-pago')),
  method text NOT NULL CHECK (method IN ('account', 'card')),
  purchase_date date NOT NULL,
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 120),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  PRIMARY KEY (user_id, purchase_key)
);
