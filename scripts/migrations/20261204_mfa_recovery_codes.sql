-- GH #500 (2026-12-04): one-time recovery codes for two-factor sign-in.
--
-- Ten codes are issued when two-factor is switched on (and again on request).
-- Only a SHA-256 hash of each code is stored; used_at marks a code as spent.
-- Rows are deleted when two-factor is switched off, when codes are reissued,
-- and with the rest of the user's data (deleteAllUserDataTx).
--
-- Declared in src/db/schema-pg.ts too (schema-index parity test).
-- The runner wraps the file in a transaction. Additive and idempotent.

CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
  id serial PRIMARY KEY,
  user_id text NOT NULL,
  code_hash text NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS mfa_recovery_codes_user_hash_uq
  ON mfa_recovery_codes (user_id, code_hash);
