-- GH #496 follow-up (2026-12-05, owner request): "Hide from reports" as a
-- choice in an attribute. A category set to Hide in an attribute has no value
-- there and is left out of reports grouped by that attribute.
--
-- An assignment row now holds EITHER a value OR hidden = true, never both and
-- never neither (no row = Not set). Declared in src/db/schema-pg.ts too.
-- The runner wraps the file in a transaction. Additive and idempotent.

ALTER TABLE category_attribute_assignments
  ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;

ALTER TABLE category_attribute_assignments
  ALTER COLUMN value_id DROP NOT NULL;

ALTER TABLE category_attribute_assignments
  DROP CONSTRAINT IF EXISTS category_attribute_assignments_value_or_hidden_check;
ALTER TABLE category_attribute_assignments
  ADD CONSTRAINT category_attribute_assignments_value_or_hidden_check
  CHECK ((value_id IS NOT NULL) <> hidden);
