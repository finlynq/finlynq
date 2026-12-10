/**
 * GET /api/budgets/month?month=YYYY-MM[&view=<attributeId>] — the month's
 * cash-flow budget (Budget v2): income, spending (by category, expense group
 * or attribute value), debt payments, excluded lines, account roles and
 * totals, all in the display currency. `structure` says what the budget is
 * built on; `tree` is the budget by an attribute (the structure, or with
 * `view` a leaf budget rolled up by that attribute; GH #509).
 * Built by `loadBudgetMonth`, which MCP `get_budget_summary` also uses.
 */
import { apiHandler } from "@/lib/api-handler";
import { apiError } from "@/lib/api-response";
import { isMonth } from "@/lib/budgets/lines";
import { loadBudgetMonth } from "@/lib/budgets/load-month";
import { todayISO } from "@/lib/utils/date";

export const dynamic = "force-dynamic";

export const GET = apiHandler({ auth: "auth" }, async ({ request, userId, dek }) => {
  const params = new URL(request.url).searchParams;
  const month = params.get("month") ?? todayISO().slice(0, 7);
  if (!isMonth(month)) return apiError("month must be YYYY-MM.", 400);
  const rawView = params.get("view");
  const view = rawView ? Number(rawView) : null;
  if (rawView && (!Number.isInteger(view) || (view as number) <= 0)) return apiError("view must be an attribute id.", 400);
  return loadBudgetMonth(userId, dek, month, null, { viewAttributeId: view });
});
