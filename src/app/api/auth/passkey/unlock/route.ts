/**
 * Make passkey sign-in unlock the data (GH #501). Needs an unlocked session.
 *
 *   GET  → request options for this user's passkeys + the PRF salt.
 *   POST { mode: "prf", response, prfOutput } → verifies the assertion and
 *        wraps the data key with that passkey's PRF output. Works on every
 *        device the passkey syncs to.
 *   POST { mode: "device" } → this browser only: a random secret in an
 *        HttpOnly cookie, stored as a hash plus the wrapped key. Safe without
 *        an assertion: the cookie unlocks nothing unless a passkey sign-in
 *        happens on this same browser.
 *   DELETE → turn the device unlock off for this browser.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { db, schema } from "@/db";
import { requireAuth } from "@/lib/auth";
import { requireEncryption } from "@/lib/auth/require-encryption";
import { validateBody, safeErrorMessage, logApiError } from "@/lib/validate";
import {
  PASSKEY_DEVICE_COOKIE,
  PASSKEY_DEVICE_COOKIE_MAX_AGE,
  PASSKEY_DEVICE_COOKIE_PATH,
  PRF_SALT_B64URL,
  assertionResponseSchema,
  createDeviceUnlock,
  isPrfOutput,
  passkeyAssertionOptions,
  removeDeviceUnlock,
  storePrfWrap,
  verifyPasskeyAssertion,
} from "@/lib/auth/passkeys";

const bodySchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("prf"),
    response: assertionResponseSchema,
    prfOutput: z.string().max(128),
  }),
  z.object({ mode: z.literal("device") }),
]);

export async function GET(request: NextRequest) {
  const auth = await requireEncryption(request);
  if (!auth.ok) return auth.response;
  try {
    const options = await passkeyAssertionOptions("unlock", auth.userId);
    return NextResponse.json({ options, prfSalt: PRF_SALT_B64URL });
  } catch (error) {
    await logApiError("GET", "/api/auth/passkey/unlock", error, auth.userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Request failed") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireEncryption(request);
  if (!auth.ok) return auth.response;
  const { userId, dek } = auth;
  try {
    const parsed = validateBody(await request.json(), bodySchema);
    if (parsed.error) return parsed.error;
    const body = parsed.data;

    if (body.mode === "prf") {
      if (!isPrfOutput(body.prfOutput)) {
        return NextResponse.json({ error: "This passkey did not return an unlock secret." }, { status: 400 });
      }
      const pk = await verifyPasskeyAssertion(
        body.response as unknown as AuthenticationResponseJSON,
        "unlock",
        userId,
      );
      if (!pk) {
        return NextResponse.json({ error: "The passkey could not be verified. Please try again." }, { status: 400 });
      }
      await storePrfWrap(userId, pk.id, dek, body.prfOutput);
      return NextResponse.json({ success: true, mode: "prf", passkeyId: pk.id });
    }

    // mode === "device"
    const has = await db
      .select({ id: schema.userPasskeys.id })
      .from(schema.userPasskeys)
      .where(eq(schema.userPasskeys.userId, userId))
      .limit(1);
    if (has.length === 0) {
      return NextResponse.json({ error: "Add a passkey first." }, { status: 400 });
    }
    const secret = await createDeviceUnlock(userId, dek, request.cookies.get(PASSKEY_DEVICE_COOKIE)?.value ?? null);
    const response = NextResponse.json({ success: true, mode: "device" });
    response.cookies.set(PASSKEY_DEVICE_COOKIE, secret, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: PASSKEY_DEVICE_COOKIE_MAX_AGE,
      path: PASSKEY_DEVICE_COOKIE_PATH,
    });
    return response;
  } catch (error) {
    await logApiError("POST", "/api/auth/passkey/unlock", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Request failed") }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  try {
    await removeDeviceUnlock(auth.context.userId, request.cookies.get(PASSKEY_DEVICE_COOKIE)?.value ?? null);
    const response = NextResponse.json({ success: true });
    response.cookies.set(PASSKEY_DEVICE_COOKIE, "", { maxAge: 0, path: PASSKEY_DEVICE_COOKIE_PATH });
    return response;
  } catch (error) {
    await logApiError("DELETE", "/api/auth/passkey/unlock", error, auth.context.userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Request failed") }, { status: 500 });
  }
}
