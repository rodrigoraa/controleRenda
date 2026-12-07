ALTER TABLE entries
  DROP CONSTRAINT entries_check1,
  ADD CONSTRAINT entries_income_owner_check CHECK (kind <> 'income' OR owner = 'me');
