-- GH #539 (2026-12-30): an optional icon per payee, shown on transactions.
--
-- One row per payee (matched by name_lookup, the same HMAC the payees table
-- uses, so case and spacing do not matter). The image is a small PNG
-- (normalized in the browser to at most 128x128) stored as base64. The image,
-- the payee's name and the website it came from are all ENCRYPTED with the
-- user's key: together they say where someone shops. Served same-origin by
-- GET /api/payees/logos/[id]; nothing is fetched from a third party on page
-- load, and payee names are never sent to a logo service.

CREATE TABLE IF NOT EXISTS payee_logos (
  id serial PRIMARY KEY,
  user_id text NOT NULL,
  name_ct text NOT NULL,
  name_lookup text NOT NULL,
  image_ct text NOT NULL,
  domain_ct text,
  source text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payee_logos_source_check CHECK (source IN ('upload', 'domain'))
);

CREATE UNIQUE INDEX IF NOT EXISTS payee_logos_user_lookup_uq ON payee_logos (user_id, name_lookup);
