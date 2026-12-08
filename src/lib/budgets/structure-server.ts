/**
 * Reads and writes what the budget is built on (structure.ts), and loads the
 * attribute a budget is built on or viewed by. SERVER ONLY.
 * Plan: plan/budget-attribute-rollups.md (GH #509).
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { normalizeDbRows } from "@/lib/db-utils";
import { tryDecryptField } from "@/lib/crypto/envelope";
import type { RolloverNegative } from "./carryover";
import { BudgetWriteError } from "./errors";
import {
  BUDGET_STRUCTURE_KEY,
  formatBudgetStructure,
  parseBudgetStructure,
  sideOf,
  type BudgetSide,
  type BudgetStructure,
} from "./structure";

/** One attribute value's budget settings. */
export interface ValueLineSetting {
  /** Budgeted as one line (stored in `by_group`). */
  asLine: boolean;
  side: BudgetSide;
  rollover: boolean;
  rolloverNegative: RolloverNegative;
}

/** An attribute as the budget needs it: its tree, which value each category has, and the values' settings. */
export interface BudgetAttributeData {
  id: number;
  name: string;
  values: Array<{ id: number; parentId: number | null; name: string }>;
  /** Category id → its value, or "hidden". A category with no entry is Not set. */
  assignment: Map<number, number | "hidden">;
  valueSettings: Map<number, ValueLineSetting>;
}

/**
 * The user's budget structure. An attribute that no longer exists reads as
 * `leaf` (its value lines went with it; the categories keep their budgets).
 */
export async function getBudgetStructure(userId: string): Promise<BudgetStructure> {
  const rows = normalizeDbRows<{ value: string }>(
    await db.execute(sql`SELECT value FROM settings WHERE key = ${BUDGET_STRUCTURE_KEY} AND user_id = ${userId}`),
  );
  const s = parseBudgetStructure(rows[0]?.value);
  if (s.kind !== "attribute") return s;
  const exists = normalizeDbRows<{ id: number }>(
    await db.execute(sql`SELECT id FROM category_attributes WHERE id = ${s.attributeId} AND user_id = ${userId}`),
  );
  return exists.length ? s : { kind: "leaf" };
}

export async function setBudgetStructure(userId: string, s: BudgetStructure): Promise<void> {
  if (s.kind === "attribute") {
    const exists = normalizeDbRows<{ id: number }>(
      await db.execute(sql`SELECT id FROM category_attributes WHERE id = ${s.attributeId} AND user_id = ${userId}`),
    );
    if (!exists.length) throw new BudgetWriteError("That attribute was not found.", 404);
  }
  await db.execute(sql`
    INSERT INTO settings (key, user_id, value) VALUES (${BUDGET_STRUCTURE_KEY}, ${userId}, ${formatBudgetStructure(s)})
    ON CONFLICT (key, user_id) DO UPDATE SET value = EXCLUDED.value
  `);
}

/** One attribute with its values, assignments and value settings, or null when it isn't the user's. */
export async function loadBudgetAttribute(
  userId: string,
  dek: Buffer | null,
  attributeId: number,
): Promise<BudgetAttributeData | null> {
  const [attrs, values, assigns, settings] = await Promise.all([
    db.execute(sql`SELECT id, name_ct FROM category_attributes WHERE id = ${attributeId} AND user_id = ${userId}`),
    db.execute(sql`SELECT id, parent_id, name_ct FROM category_attribute_values WHERE attribute_id = ${attributeId} AND user_id = ${userId}`),
    db.execute(sql`
      SELECT category_id, value_id, hidden FROM category_attribute_assignments
       WHERE attribute_id = ${attributeId} AND user_id = ${userId}
    `),
    db.execute(sql`
      SELECT s.attribute_value_id, s.by_group, s.budget_side, s.rollover, s.rollover_negative
        FROM budget_line_settings s
        JOIN category_attribute_values v ON v.id = s.attribute_value_id
       WHERE s.user_id = ${userId} AND v.attribute_id = ${attributeId}
    `),
  ]);
  const attr = normalizeDbRows<{ id: number; name_ct: string }>(attrs)[0];
  if (!attr) return null;
  const name = (ct: string, where: string) => (dek ? tryDecryptField(dek, ct, where) : null);
  const valueRows = normalizeDbRows<{ id: number; parent_id: number | null; name_ct: string }>(values);
  const assignment = new Map<number, number | "hidden">();
  for (const a of normalizeDbRows<{ category_id: number; value_id: number | null; hidden: boolean }>(assigns)) {
    if (a.hidden) assignment.set(Number(a.category_id), "hidden");
    else if (a.value_id != null) assignment.set(Number(a.category_id), Number(a.value_id));
  }
  const valueSettings = new Map<number, ValueLineSetting>();
  for (const r of normalizeDbRows<{
    attribute_value_id: number;
    by_group: boolean;
    budget_side: string | null;
    rollover: boolean;
    rollover_negative: string | null;
  }>(settings)) {
    valueSettings.set(Number(r.attribute_value_id), {
      asLine: !!r.by_group,
      side: sideOf(r.budget_side),
      rollover: !!r.rollover,
      rolloverNegative: r.rollover_negative === "reset" ? "reset" : "carry",
    });
  }
  return {
    id: Number(attr.id),
    name: name(attr.name_ct, "category_attributes.name_ct") ?? `Attribute #${attr.id}`,
    values: valueRows.map((v) => ({
      id: Number(v.id),
      parentId: v.parent_id == null ? null : Number(v.parent_id),
      name: name(v.name_ct, "category_attribute_values.name_ct") ?? `Value #${v.id}`,
    })),
    assignment,
    valueSettings,
  };
}

/** An attribute edit that reshapes a budget built on that attribute. */
export type AttributeBudgetChange = "delete_attribute" | "move_value" | "delete_value" | "assign";

const IMPACT_TEXT: Record<AttributeBudgetChange, string> = {
  delete_attribute: "Your budget is built on this attribute. Deleting it switches the budget to categories, and its value lines (with their budgets and rules) go with it.",
  move_value: "Your budget is built on this attribute. Moving a value changes which line its categories count in, in past months too.",
  delete_value: "Your budget is built on this attribute. Deleting a value deletes its line (budget and rules), and its categories move up or become Not in this budget, in past months too.",
  assign: "Your budget is built on this attribute. Changing categories' values moves their money to other lines (or Not in this budget), in past months too.",
};

/**
 * The warning to show before an attribute edit, when the budget is built on
 * that attribute; null when the edit doesn't touch the budget (GH #509: warn,
 * the user confirms, nothing is snapshotted).
 */
export async function attributeBudgetImpact(
  userId: string,
  target: { attributeId: number } | { valueId: number },
  change: AttributeBudgetChange,
): Promise<string | null> {
  const structure = await getBudgetStructure(userId);
  if (structure.kind !== "attribute") return null;
  let attributeId: number | null = "attributeId" in target ? target.attributeId : null;
  if ("valueId" in target) {
    const rows = normalizeDbRows<{ attribute_id: number }>(
      await db.execute(sql`SELECT attribute_id FROM category_attribute_values WHERE id = ${target.valueId} AND user_id = ${userId}`),
    );
    attributeId = rows.length ? Number(rows[0].attribute_id) : null;
  }
  return attributeId === structure.attributeId ? IMPACT_TEXT[change] : null;
}

/** After an attribute is deleted: a budget built on it moves to leaf categories. */
export async function budgetAfterAttributeDeleted(userId: string, attributeId: number): Promise<void> {
  const rows = normalizeDbRows<{ value: string }>(
    await db.execute(sql`SELECT value FROM settings WHERE key = ${BUDGET_STRUCTURE_KEY} AND user_id = ${userId}`),
  );
  const s = parseBudgetStructure(rows[0]?.value);
  if (s.kind === "attribute" && s.attributeId === attributeId) await setBudgetStructure(userId, { kind: "leaf" });
}
