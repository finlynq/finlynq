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
 */
import { z } from "zod";
import { apiHandler } from "@/lib/api-handler";
import { apiError } from "@/lib/api-response";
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
  z.object({ op: z.literal("delete_attribute"), attributeId: id }),
  z.object({ op: z.literal("add_value"), attributeId: id, name: z.string(), parentId: id.nullable().optional() }),
  z.object({ op: z.literal("update_value"), valueId: id, name: z.string().optional(), parentId: id.nullable().optional() }),
  z.object({ op: z.literal("delete_value"), valueId: id }),
  z.object({
    op: z.literal("assign"),
    attributeId: id,
    // valueId: a value id, null = Not set, "hidden" = Hide from reports.
    pairs: z.array(z.object({ categoryId: id, valueId: z.union([id, z.literal("hidden")]).nullable() })).max(1000),
  }),
]);

const mapError = (err: unknown) =>
  err instanceof AttributeError ? apiError(err.message, err.status) : null;

export const GET = apiHandler({ auth: "auth" }, async ({ userId, dek }) => {
  const snap = await listAttributes(userId, dek);
  return { ...snap, locked: !dek };
});

export const POST = apiHandler({ auth: "encryption", body: opSchema, mapError }, async ({ userId, dek, body }) => {
  const key = dek!;
  switch (body.op) {
    case "create_attribute":
      return createAttribute(userId, key, body.name);
    case "rename_attribute":
      await renameAttribute(userId, key, body.attributeId, body.name);
      return { ok: true };
    case "delete_attribute":
      await deleteAttribute(userId, body.attributeId);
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
