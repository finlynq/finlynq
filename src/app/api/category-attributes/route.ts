/**
 * /api/category-attributes (GH #496): category attributes, reporting only.
 *
 *   GET  → { attributes, assignments, locked }  (names null + locked without a key)
 *   POST { op, ... } → one change, see `opSchema`:
 *     create_attribute { name }              → { id }
 *     rename_attribute { attributeId, name }
 *     delete_attribute { attributeId }
 *     add_value        { attributeId, name, parentId? } → { id }
 *     update_value     { valueId, name?, parentId? }   (parentId null = top level)
 *     delete_value     { valueId }            → { movedUp, unassigned }
 *     assign           { attributeId, pairs: [{ categoryId, valueId|null|"hidden" }] }
 *                      (null = Not set, "hidden" = Hide from reports)
 *
 * All rules live in src/lib/category-attributes/store.ts (shared with MCP).
 *
 * GH #509: when the budget is built on the attribute, delete_attribute,
 * update_value (moving), delete_value and assign answer 409 with
 * `budgetImpact` (the warning) unless `confirmBudget: true` is sent.
 */
import { z } from "zod";
import { apiHandler } from "@/lib/api-handler";
import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { attributeBudgetImpact, budgetAfterAttributeDeleted, type AttributeBudgetChange } from "@/lib/budgets/structure-server";
import {
  AttributeError,
  addValue,
  assignCategories,
  createAttribute,
  deleteAttribute,
  deleteValue,
  listAttributes,
  renameAttribute,
  updateValue,
} from "@/lib/category-attributes/store";

export const dynamic = "force-dynamic";

const id = z.number().int().positive();

const opSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create_attribute"), name: z.string() }),
  z.object({ op: z.literal("rename_attribute"), attributeId: id, name: z.string() }),
  z.object({ op: z.literal("delete_attribute"), attributeId: id, confirmBudget: z.boolean().optional() }),
  z.object({ op: z.literal("add_value"), attributeId: id, name: z.string(), parentId: id.nullable().optional() }),
  z.object({ op: z.literal("update_value"), valueId: id, name: z.string().optional(), parentId: id.nullable().optional(), confirmBudget: z.boolean().optional() }),
  z.object({ op: z.literal("delete_value"), valueId: id, confirmBudget: z.boolean().optional() }),
  z.object({
    op: z.literal("assign"),
    attributeId: id,
    // valueId: a value id, null = Not set, "hidden" = Hide from reports.
    pairs: z.array(z.object({ categoryId: id, valueId: z.union([id, z.literal("hidden")]).nullable() })).max(1000),
    confirmBudget: z.boolean().optional(),
  }),
]);

const mapError = (err: unknown) =>
  err instanceof AttributeError ? apiError(err.message, err.status) : null;

export const GET = apiHandler({ auth: "auth" }, async ({ userId, dek }) => {
  const snap = await listAttributes(userId, dek);
  return { ...snap, locked: !dek };
});

/** The budget warning for an unconfirmed edit, as a 409 the page shows before asking again. */
async function budgetGate(userId: string, body: z.infer<typeof opSchema>): Promise<NextResponse | null> {
  // Absent optional keys are dropped by the schema, so test the value, not the key.
  if ((body as { confirmBudget?: boolean }).confirmBudget === true) return null;
  let target: { attributeId: number } | { valueId: number } | null = null;
  let change: AttributeBudgetChange | null = null;
  if (body.op === "delete_attribute") [target, change] = [{ attributeId: body.attributeId }, "delete_attribute"];
  else if (body.op === "update_value" && body.parentId !== undefined) [target, change] = [{ valueId: body.valueId }, "move_value"];
  else if (body.op === "delete_value") [target, change] = [{ valueId: body.valueId }, "delete_value"];
  else if (body.op === "assign") [target, change] = [{ attributeId: body.attributeId }, "assign"];
  if (!target || !change) return null;
  const warning = await attributeBudgetImpact(userId, target, change);
  return warning ? NextResponse.json({ success: false, error: warning, budgetImpact: warning }, { status: 409 }) : null;
}

export const POST = apiHandler({ auth: "encryption", body: opSchema, mapError }, async ({ userId, dek, body }) => {
  const key = dek!;
  const gate = await budgetGate(userId, body);
  if (gate) return gate;
  switch (body.op) {
    case "create_attribute":
      return createAttribute(userId, key, body.name);
    case "rename_attribute":
      await renameAttribute(userId, key, body.attributeId, body.name);
      return { ok: true };
    case "delete_attribute":
      await deleteAttribute(userId, body.attributeId);
      await budgetAfterAttributeDeleted(userId, body.attributeId);
      return { ok: true };
    case "add_value":
      return addValue(userId, key, body.attributeId, body.name, body.parentId ?? null);
    case "update_value":
      await updateValue(userId, key, body.valueId, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.parentId !== undefined ? { parentId: body.parentId } : {}),
      });
      return { ok: true };
    case "delete_value":
      return deleteValue(userId, body.valueId);
    case "assign":
      return assignCategories(userId, body.attributeId, body.pairs);
  }
});
