-- GH #496 (2026-12-05): category attributes, a reporting-only grouping.
--
-- An attribute is a named tree the user makes ("Life area", "Need vs want").
-- Its values nest freely (parent_id). A category has at most ONE value per
-- attribute (primary key on category_id + attribute_id), so a report grouped
-- by an attribute always adds up to the real total. Names are DEK-encrypted
-- (name_ct) with an HMAC lookup (name_lookup), like category names.
--
-- Declared in src/db/schema-pg.ts too (schema-index parity test). All three
-- tables are cleared by deleteAllUserDataTx.
-- The runner wraps the file in a transaction. Additive and idempotent.

CREATE TABLE IF NOT EXISTS category_attributes (
  id serial PRIMARY KEY,
  user_id text NOT NULL,
  name_ct text NOT NULL,
  name_lookup text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS category_attributes_user_lookup_uq
  ON category_attributes (user_id, name_lookup);

CREATE TABLE IF NOT EXISTS category_attribute_values (
  id serial PRIMARY KEY,
  user_id text NOT NULL,
  attribute_id integer NOT NULL REFERENCES category_attributes(id) ON DELETE CASCADE,
  parent_id integer REFERENCES category_attribute_values(id) ON DELETE CASCADE,
  name_ct text NOT NULL,
  name_lookup text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS category_attribute_values_attribute_idx
  ON category_attribute_values (attribute_id);
CREATE INDEX IF NOT EXISTS category_attribute_values_user_idx
  ON category_attribute_values (user_id);

CREATE TABLE IF NOT EXISTS category_attribute_assignments (
  user_id text NOT NULL,
  category_id integer NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  attribute_id integer NOT NULL REFERENCES category_attributes(id) ON DELETE CASCADE,
  value_id integer NOT NULL REFERENCES category_attribute_values(id) ON DELETE CASCADE,
  PRIMARY KEY (category_id, attribute_id)
);

CREATE INDEX IF NOT EXISTS category_attribute_assignments_user_idx
  ON category_attribute_assignments (user_id);
CREATE INDEX IF NOT EXISTS category_attribute_assignments_value_idx
  ON category_attribute_assignments (value_id);
