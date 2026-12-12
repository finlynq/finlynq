-- GH #510 (2026-12-12): the day of the month a card's payment is due.
--
-- `payment_due_day` is typed in by the user (1-31); NULL = not set (every
-- account before this). The next due date is worked out when shown, never
-- stored: a month shorter than the day uses its last day
-- (src/lib/accounts/payment-due.ts). Only liability accounts use it.
-- Additive and idempotent.

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS payment_due_day smallint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_payment_due_day_check') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_payment_due_day_check
      CHECK (payment_due_day BETWEEN 1 AND 31);
  END IF;
END $$;
