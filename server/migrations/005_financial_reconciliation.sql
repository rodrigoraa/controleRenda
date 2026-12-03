ALTER TABLE budgets
  ADD COLUMN balance_anchor_date date,
  ADD COLUMN balance_anchor_amount bigint,
  ADD CONSTRAINT budgets_balance_anchor_check CHECK (
    (balance_anchor_date IS NULL AND balance_anchor_amount IS NULL)
    OR (
      balance_anchor_date IS NOT NULL
      AND balance_anchor_amount IS NOT NULL
      AND balance_anchor_amount BETWEEN -100000000000 AND 100000000000
    )
  );

ALTER TABLE entries ADD COLUMN bank_purchase_key text CHECK (
  bank_purchase_key IS NULL OR (
    bank_purchase_key ~ '^[0-9a-f]{64}$'
    AND kind = 'expense' AND repeat = 'none' AND installment_index IS NULL
  )
);
CREATE UNIQUE INDEX entries_bank_purchase_key_idx
  ON entries (budget_id, bank_purchase_key)
  WHERE bank_purchase_key IS NOT NULL;

ALTER TABLE bank_purchase_queue ADD COLUMN invoice_date date;

ALTER TABLE settled_occurrences ADD COLUMN after_balance_anchor boolean NOT NULL DEFAULT false;
ALTER TABLE invoice_payments ADD COLUMN after_balance_anchor boolean NOT NULL DEFAULT false;

ALTER TABLE reimbursements
  ADD COLUMN person_id varchar(100),
  ADD COLUMN after_balance_anchor boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT reimbursements_person_fkey
    FOREIGN KEY (budget_id, person_id) REFERENCES budget_people(budget_id, id)
    DEFERRABLE INITIALLY DEFERRED;
