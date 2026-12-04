ALTER TABLE ledger_bills ADD COLUMN provider_payments jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(provider_payments) = 'array');
