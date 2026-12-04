ALTER TABLE ledger_instruments ADD COLUMN replacement_id text;
ALTER TABLE ledger_instruments ADD CONSTRAINT ledger_instruments_replacement_fkey
  FOREIGN KEY (budget_id, replacement_id) REFERENCES ledger_instruments(budget_id, id);
ALTER TABLE ledger_instruments ADD CONSTRAINT ledger_instruments_legacy_replacement_check
  CHECK (replacement_id IS NULL OR (id IN ('legacy-account', 'legacy-card') AND replacement_id NOT IN ('legacy-account', 'legacy-card')));
