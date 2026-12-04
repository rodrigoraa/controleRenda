-- Execute on an isolated copy before and after applying migrations 007–009.
-- Compare these aggregate values privately. The query does not write data.
SELECT jsonb_pretty(jsonb_build_object(
  'users', (SELECT count(*) FROM users),
  'budgets', (SELECT count(*) FROM budgets),
  'opening_balances', (SELECT sum(opening_balance) FROM budgets),
  'balance_anchors', (SELECT count(balance_anchor_amount) FROM budgets),
  'balance_anchor_total', (SELECT sum(balance_anchor_amount) FROM budgets),
  'people', (SELECT count(*) FROM budget_people),
  'entries', (SELECT count(*) FROM entries),
  'income', (SELECT sum(amount) FROM entries WHERE kind='income'),
  'expenses', (SELECT sum(amount) FROM entries WHERE kind='expense'),
  'recurring', (SELECT count(*) FROM entries WHERE repeat='monthly'),
  'installments', (SELECT count(*) FROM entries WHERE installment_index IS NOT NULL),
  'installment_total', (SELECT sum(amount) FROM entries WHERE installment_index IS NOT NULL),
  'overrides', (SELECT count(*) FROM occurrence_overrides),
  'skipped', (SELECT count(*) FROM skipped_occurrences),
  'settled', (SELECT count(*) FROM settled_occurrences),
  'payments', (SELECT count(*) FROM invoice_payments),
  'payment_total', (SELECT sum(amount) FROM invoice_payments),
  'reimbursements', (SELECT count(*) FROM reimbursements),
  'reimbursement_total', (SELECT sum(amount) FROM reimbursements),
  'linked_bank_entries', (SELECT count(bank_purchase_key) FROM entries),
  'bank_owners', (SELECT count(*) FROM bank_purchase_owners),
  'bank_review_dismissals', (SELECT sum(cardinality(bank_review_keys)) FROM budgets),
  'bank_queue', (SELECT count(*) FROM bank_purchase_queue),
  'bank_queue_total', (SELECT sum(amount) FROM bank_purchase_queue)
));
