/**
 * GET /api/categories/group-budget-lines: the category groups the budget has as
 * ONE line. Moving a category in or out of one changes that line, so the
 * category editor says so before saving.
 */
import { apiHandler } from "@/lib/api-handler";
import { loadGroupBudgetLines } from "@/lib/categories/category-change";

export const dynamic = "force-dynamic";

export const GET = apiHandler({ auth: "auth" }, async ({ userId }) => loadGroupBudgetLines(userId));
