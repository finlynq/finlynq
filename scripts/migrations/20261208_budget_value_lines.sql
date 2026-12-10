-- GH #509 (2026-12-08, owner design in plan/budget-attribute-rollups.md):
-- a value of a category attribute can be budgeted as one line, the way a
-- category group can. Budget lines are now a category, a group, or an
-- attribute value (exactly one). Deleting a value removes its budget rows.
--
-- `budget_line_settings.budget_side`: the income/expense side of a top-level
-- attribute value (NULL = expense). Declared in src/db/schema-pg.ts too.
-- The runner wraps the file in a transaction. Additive and idempotent.

CREATE TABLE IF NOT EXISTS budget_value_amounts (
  id serial PRIMARY KEY,
  user_id text NOT NULL,
  attribute_value_id integer NOT NULL REFERENCES category_attribute_values(id) ON DELETE CASCADE,
  month text NOT NULL,
  amount double precision NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'USD',
  rules_amount double precision,
  override boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS budget_value_amounts_user_value_month_unique
  ON budget_value_amounts (user_id, attribute_value_id, month);
CREATE INDEX IF NOT EXISTS idx_budget_value_amounts_user_id ON budget_value_amounts (user_id);

-- Line settings
ALTER TABLE budget_line_settings
  ADD COLUMN IF NOT EXISTS attribute_value_id integer REFERENCES category_attribute_values(id) ON DELETE CASCADE;
ALTER TABLE budget_line_settings ADD COLUMN IF NOT EXISTS budget_side text;
ALTER TABLE budget_line_settings DROP CONSTRAINT IF EXISTS budget_line_settings_target_check;
ALTER TABLE budget_line_settings
  ADD CONSTRAINT budget_line_settings_target_check
  CHECK (num_nonnulls(category_id, group_name, attribute_value_id) = 1);
ALTER TABLE budget_line_settings DROP CONSTRAINT IF EXISTS budget_line_settings_side_check;
ALTER TABLE budget_line_settings
  ADD CONSTRAINT budget_line_settings_side_check
  CHECK (budget_side IN ('income', 'expense'));
CREATE UNIQUE INDEX IF NOT EXISTS budget_line_settings_value_unique
  ON budget_line_settings (user_id, attribute_value_id) WHERE (attribute_value_id IS NOT NULL);

-- Carryover sets
ALTER TABLE budget_carryover_sets
  ADD COLUMN IF NOT EXISTS attribute_value_id integer REFERENCES category_attribute_values(id) ON DELETE CASCADE;
ALTER TABLE budget_carryover_sets DROP CONSTRAINT IF EXISTS budget_carryover_sets_target_check;
ALTER TABLE budget_carryover_sets
  ADD CONSTRAINT budget_carryover_sets_target_check
  CHECK (num_nonnulls(category_id, group_name, attribute_value_id) = 1);
CREATE UNIQUE INDEX IF NOT EXISTS budget_carryover_sets_value_unique
  ON budget_carryover_sets (user_id, attribute_value_id, month) WHERE (attribute_value_id IS NOT NULL);

-- Budget rules
ALTER TABLE budget_rules
  ADD COLUMN IF NOT EXISTS attribute_value_id integer REFERENCES category_attribute_values(id) ON DELETE CASCADE;
ALTER TABLE budget_rules DROP CONSTRAINT IF EXISTS budget_rules_target_check;
ALTER TABLE budget_rules
  ADD CONSTRAINT budget_rules_target_check
  CHECK (num_nonnulls(category_id, group_name, attribute_value_id) = 1);
CREATE INDEX IF NOT EXISTS idx_budget_rules_attribute_value_id ON budget_rules (attribute_value_id);
