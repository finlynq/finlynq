-- GH #493 (2026-12-02): a credit limit on a card or credit line.
--
-- `credit_limit` is in the ACCOUNT's currency, typed in by the user; NULL = no
-- limit set (every account before this). Available credit and the share used
-- are worked out from the balance when shown, never stored
-- (src/lib/accounts/credit-limit.ts). Only liability accounts use it.
-- Additive and idempotent.

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS credit_limit double precision;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_credit_limit_check') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_credit_limit_check CHECK (credit_limit > 0);
  END IF;
END $$;
