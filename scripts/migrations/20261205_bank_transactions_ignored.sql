-- GH #492 (2026-12-05): set a bank row aside instead of recording it.
--
-- `ignored_at` set = the row is never recorded as a transaction, never counted
-- as waiting, and never shown in Reconcile. The row itself stays, so the import
-- dedup (import_hash / fit_id) still finds it and a later bank-feed sync can't
-- create it again (the "tombstone").
--   ignored_reason 'rule'    = a rule with the "skip this row" action matched it
--   ignored_reason 'deleted' = the user deleted the bank row, or deleted the
--                              Auto-pilot transaction recorded from it
-- NULL = a normal row (every row before this). Additive and idempotent.

ALTER TABLE bank_transactions ADD COLUMN IF NOT EXISTS ignored_at timestamptz;
ALTER TABLE bank_transactions ADD COLUMN IF NOT EXISTS ignored_reason text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_transactions_ignored_reason_check') THEN
    ALTER TABLE bank_transactions ADD CONSTRAINT bank_transactions_ignored_reason_check
      CHECK (ignored_reason IN ('rule','deleted'));
  END IF;
END $$;
