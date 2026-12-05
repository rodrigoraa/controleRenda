ALTER TABLE ledger_bills
  ADD COLUMN reviewed_remaining bigint CHECK (reviewed_remaining BETWEEN 0 AND 100000000000),
  ADD COLUMN remaining_reviewed_on date,
  ADD COLUMN reviewed_total bigint,
  ADD CHECK (
    (reviewed_remaining IS NULL AND remaining_reviewed_on IS NULL AND reviewed_total IS NULL)
    OR
    (reviewed_remaining IS NOT NULL AND remaining_reviewed_on IS NOT NULL AND reviewed_total IS NOT NULL)
  );
