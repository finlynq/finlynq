-- Feedback #36 (2026-12-16): recurring income on the Subscriptions page.
--
-- `type` says which way the money goes: 'bill' (money out, every row before
-- this) or 'income' (money in, e.g. a salary or rent received). The amount
-- stays positive either way; `type` carries the direction. Income rows show on
-- the list and calendar as money in and stay out of the cost totals, the
-- weekly recap's upcoming bills and the large-bill alerts
-- (src/lib/subscriptions/calendar-events.ts).
-- Additive and idempotent.

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS type text NOT NULL DEFAULT 'bill';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_type_check') THEN
    ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_type_check
      CHECK (type IN ('bill', 'income'));
  END IF;
END $$;
