/**
 * MCP HTTP: category attributes (GH #496), a reporting-only grouping.
 *
 *   get_category_attributes     (read)  every attribute with its value tree and
 *                                       which categories hold which value.
 *   manage_category_attributes  (write) op: create_attribute | rename_attribute |
 *                                       delete_attribute | add_value | update_value |
 *                                       delete_value | assign
 *
 * get_income_statement takes `attribute_id` to return the same totals rolled up
 * one attribute's tree. Thin wrappers over src/lib/category-attributes/store.ts,
 * the store Settings → Category attributes uses.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { text, err, type PgToolContext } from "./_shared";
import { registerManageTool } from "./_consolidate";
import { attributeBudgetImpact, budgetAfterAttributeDeleted } from "../../src/lib/budgets/structure-server";

const CONFIRM = z.boolean().optional().describe("true after the user agreed: the budget is built on this attribute and past months change too.");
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
} from "../../src/lib/category-attributes/store";
import { valuePaths } from "../../src/lib/category-attributes/tree";

const LOCKED =
  "Attribute names are encrypted and this session has no unlocked key. Ask the user to sign in to Finlynq again.";

export function registerCategoryAttributeTools(server: McpServer, ctx: PgToolContext) {
  const { userId, dek } = ctx;

  server.tool(
    "get_category_attributes",
    "List the user's category attributes: named trees (\"Life area\", \"Need vs want\") that group categories for reports only. Each attribute has nested values; a category holds at most one value per attribute. Returns each attribute's values with their full path, the categories assigned to each value, and the categories hidden from that attribute's reports. Use the attribute id with get_income_statement(attribute_id) to total a period by that tree.",
    {},
    async () => {
      const snap = await listAttributes(userId, dek);
      const data = snap.attributes.map((a) => {
        const paths = valuePaths(a.values);
        return {
          id: a.id,
          name: a.name,
          values: a.values.map((v) => ({
            id: v.id,
            name: v.name,
            parentId: v.parentId,
            path: paths.get(v.id) ?? null,
            categoryIds: snap.assignments.filter((s) => s.valueId === v.id).map((s) => s.categoryId),
          })),
          hiddenCategoryIds: snap.assignments.filter((s) => s.attributeId === a.id && s.hidden).map((s) => s.categoryId),
        };
      });
      return text({ success: true, data: { attributes: data, locked: !dek, ...(dek ? {} : { message: LOCKED }) } });
    },
  );

  registerManageTool(
    server,
    "manage_category_attributes",
    "Create and edit category attributes, the user's own trees for grouping categories in reports. They never change rules or transactions, but a budget built on an attribute (manage_budgets op:'structure') follows it: delete_attribute, moving or deleting a value and assign then need confirm_budget_impact: true (past months change too); `op`: create_attribute, rename_attribute, delete_attribute, add_value, update_value, delete_value, assign. A category holds at most one value per attribute, so every report grouped by an attribute adds up. delete_value moves its child values up one level and sets its categories back to Not set. assign sets several categories' values in one attribute (value_id null clears one; hidden true leaves a category out of reports grouped by it). Read ids with get_category_attributes and get_categories.",
    z.discriminatedUnion("op", [
      z.object({ op: z.literal("create_attribute"), name: z.string().max(80).describe("The attribute's name, e.g. Life area") }),
      z.object({ op: z.literal("rename_attribute"), attribute_id: z.number().int().positive(), name: z.string().max(80) }),
      z.object({ op: z.literal("delete_attribute"), attribute_id: z.number().int().positive(), confirm_budget_impact: CONFIRM }),
      z.object({
        op: z.literal("add_value"),
        attribute_id: z.number().int().positive(),
        name: z.string().max(80).describe("The value's name, e.g. Utilities"),
        parent_id: z.number().int().positive().optional().describe("A value of the same attribute to nest under; omit for the top level"),
      }),
      z.object({
        op: z.literal("update_value"),
        value_id: z.number().int().positive(),
        name: z.string().max(80).optional().describe("New name"),
        parent_id: z.number().int().positive().nullable().optional().describe("New parent value; null moves it to the top level"),
        confirm_budget_impact: CONFIRM,
      }),
      z.object({ op: z.literal("delete_value"), value_id: z.number().int().positive(), confirm_budget_impact: CONFIRM }),
      z.object({
        op: z.literal("assign"),
        attribute_id: z.number().int().positive(),
        assignments: z
          .array(z.object({
            category_id: z.number().int().positive(),
            value_id: z.number().int().positive().nullable().describe("null sets the category back to Not set"),
            hidden: z.boolean().optional().describe("true hides the category from reports grouped by this attribute (value_id is then ignored)"),
          }))
          .min(1)
          .max(1000),
        confirm_budget_impact: CONFIRM,
      }),
    ]),
    async (input) => {
      if (!dek) return err(LOCKED);
      try {
        // GH #509: an edit that reshapes a budget built on this attribute needs a yes.
        // Absent optional keys are dropped by zod, so test the value, not the key.
        if ((input as { confirm_budget_impact?: boolean }).confirm_budget_impact !== true) {
          const impact =
            input.op === "delete_attribute"
              ? await attributeBudgetImpact(userId, { attributeId: input.attribute_id }, "delete_attribute")
              : input.op === "update_value" && input.parent_id !== undefined
                ? await attributeBudgetImpact(userId, { valueId: input.value_id }, "move_value")
                : input.op === "delete_value"
                  ? await attributeBudgetImpact(userId, { valueId: input.value_id }, "delete_value")
                  : input.op === "assign"
                    ? await attributeBudgetImpact(userId, { attributeId: input.attribute_id }, "assign")
                    : null;
          if (impact) return err(`${impact} Ask the user, then call again with confirm_budget_impact: true.`);
        }
        switch (input.op) {
          case "create_attribute":
            return text({ success: true, data: { op: input.op, ...(await createAttribute(userId, dek, input.name)) } });
          case "rename_attribute":
            await renameAttribute(userId, dek, input.attribute_id, input.name);
            return text({ success: true, data: { op: input.op, attributeId: input.attribute_id } });
          case "delete_attribute":
            await deleteAttribute(userId, input.attribute_id);
            await budgetAfterAttributeDeleted(userId, input.attribute_id);
            return text({ success: true, data: { op: input.op, attributeId: input.attribute_id } });
          case "add_value":
            return text({
              success: true,
              data: { op: input.op, ...(await addValue(userId, dek, input.attribute_id, input.name, input.parent_id ?? null)) },
            });
          case "update_value":
            await updateValue(userId, dek, input.value_id, {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.parent_id !== undefined ? { parentId: input.parent_id } : {}),
            });
            return text({ success: true, data: { op: input.op, valueId: input.value_id } });
          case "delete_value":
            return text({ success: true, data: { op: input.op, valueId: input.value_id, ...(await deleteValue(userId, input.value_id)) } });
          case "assign":
            return text({
              success: true,
              data: {
                op: input.op,
                ...(await assignCategories(
                  userId,
                  input.attribute_id,
                  input.assignments.map((a) => ({ categoryId: a.category_id, valueId: a.hidden ? "hidden" as const : a.value_id })),
                )),
              },
            });
        }
      } catch (e) {
        if (e instanceof AttributeError) return err(e.message);
        throw e;
      }
    },
  );
}
