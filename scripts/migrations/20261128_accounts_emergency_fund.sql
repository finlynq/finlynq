-- GH #477 (2026-11-28): choose which accounts count toward the Financial
-- Health emergency fund.
--
--   emergency_fund NULL   automatic: a non-investment asset account in a cash
--                         group (the rule before this; no backfill, so nobody's
--                         score moves until they choose)
--   emergency_fund true   always counted, investment accounts included (at
--                         market value), e.g. a money market or USDC account
--   emergency_fund false  never counted
--
-- Rule: src/lib/accounts/emergency-fund.ts. Additive and idempotent.

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS emergency_fund boolean;
