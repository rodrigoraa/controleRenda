-- Performance indexes for common query patterns

-- Composite index for filtering movements by instrument and date range
-- Used in LedgerRepository.readFrom when loading movements for a budget
CREATE INDEX ledger_movements_instrument_date_idx
  ON ledger_movements(budget_id, instrument_id, occurred_on);

-- Index on ledger_decisions for linkedTo lookups
-- Used when matching bank purchases to manual entries
CREATE INDEX ledger_decisions_linked_to_idx
  ON ledger_decisions(budget_id, (decision->>'linkedTo'))
  WHERE decision->>'linkedTo' IS NOT NULL;

-- Index on ledger_decisions for cancelled flag
-- Used when filtering cancelled movements
CREATE INDEX ledger_decisions_cancelled_idx
  ON ledger_decisions(budget_id, (decision->>'cancelled'))
  WHERE decision->>'cancelled' = 'true';

-- Composite index for bills by card and due date
-- Used in calculateLedger for invoice grouping
CREATE INDEX ledger_bills_card_due_idx
  ON ledger_bills(budget_id, card_id, due);

-- Index on ledger_instruments for institution lookups
-- Used when marking unavailable sync sources
CREATE INDEX ledger_instruments_institution_idx
  ON ledger_instruments(budget_id, institution)
  WHERE institution IS NOT NULL;