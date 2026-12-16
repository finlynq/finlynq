-- GH #511 (2026-12-16): SimpleFIN holdings snapshots.
--
-- SimpleFIN Bridge sends a `holdings` list per investment account (symbol,
-- shares, market value), which the sync used to ignore. Each sync now stores the
-- shares per symbol for the day, so a rule that records an amount-only row as a
-- buy or sell can work out the share count: from the change in shares between
-- two snapshots, or from the brokerage's own value per share
-- (src/lib/external-import/simplefin-holdings.ts).
--
-- The symbol is stored only as its per-user HMAC (`symbol_lookup`, the same
-- hash portfolio_holdings.symbol_lookup uses), never in plain text. One row per
-- account, symbol and day; a second sync the same day overwrites it. Not in the
-- backup (it is re-fetched by the next sync), deleted with the user and with
-- the account. Additive and idempotent.

CREATE TABLE IF NOT EXISTS simplefin_holding_snapshots (
  id serial PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id integer NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  symbol_lookup text NOT NULL,
  shares double precision NOT NULL,
  market_value double precision,
  as_of text NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS simplefin_holding_snapshots_uniq
  ON simplefin_holding_snapshots (user_id, account_id, symbol_lookup, as_of);
