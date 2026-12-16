/**
 * Passkeys list (GH #501).
 *
 *   GET    → { passkeys: [...], thisDevice: boolean, canAdd: boolean }
 *          (canAdd is false on the public demo accounts)
 *   PATCH  { id, name } → rename
 *   DELETE ?id=N → remove; removing the last one also drops every device
 *          unlock (they only work alongside a passkey).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireAuth } from "@/lib/auth";
import { validateBody, safeErrorMessage, logApiError } from "@/lib/validate";
import {
  PASSKEY_DEVICE_COOKIE,
  PASSKEY_DEVICE_COOKIE_PATH,
  PASSKEY_NAME_MAX,
  cleanPasskeyName,
  dropDeviceUnlocksIfNoPasskeys,
  hasDeviceUnlock,
} from "@/lib/auth/passkeys";
import { getUserById } from "@/lib/auth/queries";
import { isDemoAccount } from "@/lib/auth/demo-accounts";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { userId } = auth.context;
  try {
    const t = schema.userPasskeys;
    const rows = await db
      .select({
        id: t.id,
        name: t.name,
        backedUp: t.backedUp,
        dekWrapped: t.dekWrapped,
        createdAt: t.createdAt,
        lastUsedAt: t.lastUsedAt,
      })
      .from(t)
      .where(eq(t.userId, userId))
      .orderBy(asc(t.createdAt), asc(t.id));
    const thisDevice = await hasDeviceUnlock(userId, request.cookies.get(PASSKEY_DEVICE_COOKIE)?.value ?? null);
    const user = await getUserById(userId);
    return NextResponse.json({
      canAdd: !isDemoAccount(user),
      passkeys: rows.map(({ dekWrapped, ...r }) => ({ ...r, unlocksEverywhere: dekWrapped !== null })),
      thisDevice,
    });
  } catch (error) {
    await logApiError("GET", "/api/auth/passkey", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to load passkeys") }, { status: 500 });
  }
}

const renameSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1, "Name is required").max(PASSKEY_NAME_MAX),
});

export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { userId } = auth.context;
  try {
    const parsed = validateBody(await request.json(), renameSchema);
    if (parsed.error) return parsed.error;
    const t = schema.userPasskeys;
    const rows = await db
      .update(t)
      .set({ name: cleanPasskeyName(parsed.data.name) })
      .where(and(eq(t.id, parsed.data.id), eq(t.userId, userId)))
      .returning({ id: t.id, name: t.name });
    if (rows.length === 0) return NextResponse.json({ error: "Passkey not found." }, { status: 404 });
    return NextResponse.json({ success: true, passkey: rows[0] });
  } catch (error) {
    await logApiError("PATCH", "/api/auth/passkey", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to rename passkey") }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { userId } = auth.context;
  try {
    const id = Number(request.nextUrl.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "A passkey id is required." }, { status: 400 });
    }
    const t = schema.userPasskeys;
    const rows = await db
      .delete(t)
      .where(and(eq(t.id, id), eq(t.userId, userId)))
      .returning({ id: t.id });
    if (rows.length === 0) return NextResponse.json({ error: "Passkey not found." }, { status: 404 });
    await dropDeviceUnlocksIfNoPasskeys(userId);
    const left = await db.select({ id: t.id }).from(t).where(eq(t.userId, userId)).limit(1);
    const response = NextResponse.json({ success: true });
    if (left.length === 0) {
      response.cookies.set(PASSKEY_DEVICE_COOKIE, "", { maxAge: 0, path: PASSKEY_DEVICE_COOKIE_PATH });
    }
    return response;
  } catch (error) {
    await logApiError("DELETE", "/api/auth/passkey", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to remove passkey") }, { status: 500 });
  }
}
