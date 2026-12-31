/**
 * GET /api/categories/type-impact?id=N: what changing this category's type
 * would touch, for the note shown before saving (GH #544).
 */
import { apiHandler } from "@/lib/api-handler";
import { AppError } from "@/lib/validate";
import { getCategoryById } from "@/lib/queries";
import { loadCategoryTypeImpact } from "@/lib/categories/category-change";

export const dynamic = "force-dynamic";

export const GET = apiHandler({ auth: "auth" }, async ({ userId, request }) => {
  const id = Number(request.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) throw new AppError("id is required");
  if (!(await getCategoryById(id, userId))) throw new AppError("Category not found", 404);
  return loadCategoryTypeImpact(userId, id);
});
