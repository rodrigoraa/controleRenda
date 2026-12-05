-- Older clients sent the same command to include the account and to confirm
-- that its balance was independent. Require a new confirmation for those rows.
UPDATE ledger_instruments
SET selection_confirmed = false
WHERE id = 'legacy-account' AND selection_confirmed;
