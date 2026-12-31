import { NextRequest, NextResponse } from "next/server";
import { getCategories, getCategoryById, createCategory, updateCategory, deleteCategory } from "@/lib/queries";
import { requireAuth } from "@/lib/auth/require-auth";
import { requireEncryption } from "@/lib/auth/require-encryption";
import { z } from "zod";
import { validateBody, nothingToUpdate, safeErrorMessage, logApiError } from "@/lib/validate";
import { buildNameFields, decryptNamedRows } from "@/lib/crypto/encrypted-columns";
import { db } from "@/db";
import { isPgErrorCode, pgErrorConstraint } from "@/lib/db-utils";
import {
  getCategoryDeleteBlockers,
  categoryDeleteBlockedMessage,
} from "@/lib/categories/delete-blockers";
import { categoryTypeSchema } from "@/lib/categories/category-type";
import { categoryTypeChangeRefusal } from "@/lib/categories/category-change";
import { invalidateUser } from "@/lib/mcp/user-tx-cache";

/**
 * Category names are unique per user via the `categories_user_name_lookup_uniq`
 * index over the name_lookup HMAC. Renaming onto an existing name is ordinary
 * user behaviour, not a server fault — without this it escaped as a raw 23505
 * and the user got an opaque 500 (prod 2026-07-24 20:25 UTC).
 */
function duplicateNameResponse(error: unknown): NextResponse | null {
  if (!isPgErrorCode(error, "23505")) return null;
  const constraint = pgErrorConstraint(error);
  if (constraint && constraint !== "categories_user_name_lookup_uniq") return null;
  return NextResponse.json(
    { error: "You already have a category with that name. Pick a different name." },
    { status: 409 },
  );
}

// `type` was a bare z.string(), so a caller sending "expense" stored a category
// every report skips (they filter on the literal "E"). categoryTypeSchema maps
// the word forms to the code and 400s anything else.
const postSchema = z.object({
  name: z.string(),
  type: categoryTypeSchema,
  group: z.string(),
  note: z.string().optional(),
});

const putSchema = z.object({
  id: z.number(),
  name: z.string().optional(),
  type: categoryTypeSchema.optional(),
  group: z.string().optional(),
  note: z.string().optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request); if (!auth.authenticated) return auth.response;
  try {
    const rows = await getCategories(auth.context.userId);
    const data = decryptNamedRows(rows, auth.context.dek, { nameCt: "name" });
    return NextResponse.json(data);
  } catch (error: unknown) {
    await logApiError("GET", "/api/categories", error, auth.context.userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to load categories") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  // requireEncryption, not requireAuth: buildNameFields(null) returns {}, so a
  // DEK-less create persisted a permanently nameless category, and a DEK-less
  // rename silently no-opped while reporting success (review 2026-07-30 #7).
  const auth = await requireEncryption(request); if (!auth.ok) return auth.response;
  const { userId, dek } = auth;
  try {
    const body = await request.json();
    const parsed = validateBody(body, postSchema);
    if (parsed.error) return parsed.error;
    const enc = buildNameFields(dek, { name: parsed.data.name });
    const category = await createCategory(userId, { ...parsed.data, ...enc });
    return NextResponse.json(category, { status: 201 });
  } catch (error: unknown) {
    const duplicate = duplicateNameResponse(error);
    if (duplicate) return duplicate;
    await logApiError("POST", "/api/categories", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to create category") }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireEncryption(request); if (!auth.ok) return auth.response;
  const { userId, dek } = auth;
  try {
    const body = await request.json();
    const parsed = validateBody(body, putSchema);
    if (parsed.error) return parsed.error;
    const empty = nothingToUpdate(parsed.data, putSchema);
    if (empty) return empty;
    const { id, ...data } = parsed.data;
    if (data.type !== undefined) {
      const before = await getCategoryById(id, userId);
      if (!before) return NextResponse.json({ error: "Category not found" }, { status: 404 });
      const refusal = categoryTypeChangeRefusal(before, data.type, dek);
      if (refusal) return NextResponse.json({ error: refusal }, { status: 409 });
    }
    const toEncrypt: Record<string, string | null | undefined> = {};
    if ("name" in data && data.name !== undefined) toEncrypt.name = data.name;
    const enc = buildNameFields(dek, toEncrypt);
    const category = await updateCategory(id, userId, { ...data, ...enc });
    if (!category) return NextResponse.json({ error: "Category not found" }, { status: 404 });
    // Cached transaction reads carry the category's name and type.
    invalidateUser(userId);
    return NextResponse.json(category);
  } catch (error: unknown) {
    const duplicate = duplicateNameResponse(error);
    if (duplicate) return duplicate;
    await logApiError("PUT", "/api/categories", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to update category") }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request); if (!auth.authenticated) return auth.response;
  const params = request.nextUrl.searchParams;
  const id = parseInt(params.get("id") ?? "0");
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  try {
    // Counts every ON DELETE NO ACTION referent, not just transactions — a
    // category attached to a budget used to escape as a raw 23503 from this
    // handler, which had no try/catch at all.
    const blockers = await getCategoryDeleteBlockers(db, auth.context.userId, id);
    if (blockers.length > 0) {
      return NextResponse.json({ error: categoryDeleteBlockedMessage(blockers) }, { status: 409 });
    }

    await deleteCategory(id, auth.context.userId);
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    await logApiError("DELETE", "/api/categories", error, auth.context.userId);
    return NextResponse.json(
      { error: safeErrorMessage(error, "Failed to delete category") },
      { status: 500 },
    );
  }
}
