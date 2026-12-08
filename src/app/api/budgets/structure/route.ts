/**
 * What the budget is built on (GH #509, plan/budget-attribute-rollups.md).
 *   GET  → { structure: "groups" | "leaf" | "attr:<id>", attributes: [{ id, name }] }
 *   PUT  { structure } → the same
 * Switching keeps every stored amount: past months show under the new
 * structure, and switching back brings the old lines back.
 */
import { z } from "zod";
import { apiHandler } from "@/lib/api-handler";
import { budgetMapError } from "@/lib/budgets/api-errors";
import { formatBudgetStructure, parseBudgetStructure } from "@/lib/budgets/structure";
import { getBudgetStructure, setBudgetStructure } from "@/lib/budgets/structure-server";
import { listAttributes } from "@/lib/category-attributes/store";

export const dynamic = "force-dynamic";

async function view(userId: string, dek: Buffer | null) {
  const [structure, snap] = await Promise.all([getBudgetStructure(userId), listAttributes(userId, dek)]);
  return {
    structure: formatBudgetStructure(structure),
    attributes: snap.attributes.map((a) => ({ id: a.id, name: a.name ?? `Attribute #${a.id}`, values: a.values.length })),
  };
}

export const GET = apiHandler({ auth: "auth" }, async ({ userId, dek }) => view(userId, dek));

const body = z.object({
  structure: z.string().regex(/^(groups|leaf|attr:[1-9]\d*)$/, "structure must be groups, leaf or attr:<id>"),
});

export const PUT = apiHandler({ auth: "auth", body, mapError: budgetMapError }, async ({ userId, dek, body }) => {
  await setBudgetStructure(userId, parseBudgetStructure(body.structure));
  return view(userId, dek);
});
