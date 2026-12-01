-- GH #474 (2026-12-01): a "New" review list on the Transactions page for rows
-- that arrived by sync or import, so a backdated row is seen even though it
-- lands weeks back in date order.
--
-- A row is NEW while all of these hold (src/lib/transactions/review-inbox.ts):
--   source IN ('import','connector','auto_rule')   arrived without the user
--                                                   typing or clicking it
--   created_at > the user's reviewed-through time   settings key
--                 transactions_reviewed_through; missing = REVIEW_INBOX_START,
--                 so the list starts empty for everyone and no backfill is needed
--   reviewed_at IS NULL                             not marked one by one
--
-- "Mark all reviewed" moves the reviewed-through time (no row writes); the
-- per-row "Reviewed" button and editing a row set reviewed_at.
--
-- Additive and idempotent. The existing (user_id, created_at DESC) index
-- serves the created_at range, so no new index.

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
