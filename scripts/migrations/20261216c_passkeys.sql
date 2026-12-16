-- GH #501 (2026-12-16): passkeys.
--
-- user_passkeys: one row per registered WebAuthn credential (public key and
-- signature counter; never a private key). `dek_wrapped` is the user's data key
-- wrapped with the passkey's PRF output (wrapDEKForSecret, the same wrap MCP
-- tokens use), so signing in with a PRF-capable passkey unlocks the data with
-- no password. NULL when the authenticator has no PRF.
--
-- passkey_devices: the fallback for passkeys without PRF. A browser that turns
-- it on gets a random secret in an HttpOnly cookie; the server keeps only its
-- hash and the data key wrapped with it. A passkey sign-in on that browser
-- unlocks with it; the cookie alone signs nobody in.
--
-- Both are deleted by Clear All Data, by a password reset (the data key
-- changes) and with the account. Additive and idempotent.

CREATE TABLE IF NOT EXISTS user_passkeys (
  id serial PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id text NOT NULL,
  public_key text NOT NULL,
  counter bigint NOT NULL DEFAULT 0,
  transports text,
  name text NOT NULL DEFAULT 'Passkey',
  backed_up boolean NOT NULL DEFAULT false,
  dek_wrapped text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS user_passkeys_credential_id_uniq
  ON user_passkeys (credential_id);
CREATE INDEX IF NOT EXISTS user_passkeys_user_idx
  ON user_passkeys (user_id);

CREATE TABLE IF NOT EXISTS passkey_devices (
  id serial PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret_hash text NOT NULL,
  dek_wrapped text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS passkey_devices_secret_hash_uniq
  ON passkey_devices (secret_hash);
CREATE INDEX IF NOT EXISTS passkey_devices_user_idx
  ON passkey_devices (user_id);
