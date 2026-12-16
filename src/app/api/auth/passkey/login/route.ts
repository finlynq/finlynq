/**
 * Passkey sign-in (GH #501). Pre-auth, usernameless.
 *
 *   GET  → WebAuthn request options + the PRF salt the browser evaluates.
 *   POST { response, prfOutput? } → verifies the assertion. The data key is
 *        unwrapped with the PRF output, else with this browser's device
 *        cookie, and a session starts. With neither, NO session starts: the
 *        reply is { needsPassword, identifier } and the sign-in page asks for
 *        the password once, then turns on the device unlock for this browser
 *        (POST /api/auth/passkey/unlock { mode: "device" }), so the next
 *        passkey sign-in here unlocks on its own.
 *
 * A passkey with user verification is already two factors, so no TOTP step
 * follows. On the CSRF bypass list (like /api/auth/login): it authenticates
 * with the signed assertion, not the session cookie.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDialect } from "@/db";
import { getUserById } from "@/lib/auth/queries";
import { startSession, setSessionCookie } from "@/lib/auth/finish-login";
import { applyUserLocaleCookie } from "@/lib/settings/locale";
import { validateBody, safeErrorMessage, logApiError } from "@/lib/validate";
import { checkRateLimit } from "@/lib/rate-limit";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import {
  PASSKEY_DEVICE_COOKIE,
  PRF_SALT_B64URL,
  assertionResponseSchema,
  passkeyAssertionOptions,
  unlockForPasskeySignIn,
  verifyPasskeyAssertion,
} from "@/lib/auth/passkeys";

const bodySchema = z.object({
  response: assertionResponseSchema,
  prfOutput: z.string().max(128).optional(),
});

function rateLimited(request: NextRequest): NextResponse | null {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const limit = checkRateLimit(`passkey-login:${ip}`, 10, 60_000);
  if (limit.allowed) return null;
  return NextResponse.json(
    { error: "Too many sign-in attempts. Please try again later." },
    { status: 429, headers: { "Retry-After": String(Math.ceil((limit.resetAt - Date.now()) / 1000)) } },
  );
}

export async function GET(request: NextRequest) {
  if (getDialect() !== "postgres") {
    return NextResponse.json({ error: "Passkeys are only available in managed mode." }, { status: 403 });
  }
  const limited = rateLimited(request);
  if (limited) return limited;
  try {
    const options = await passkeyAssertionOptions("login", null);
    return NextResponse.json({ options, prfSalt: PRF_SALT_B64URL });
  } catch (error) {
    await logApiError("GET", "/api/auth/passkey/login", error);
    return NextResponse.json({ error: safeErrorMessage(error, "Passkey sign-in failed") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (getDialect() !== "postgres") {
    return NextResponse.json({ error: "Passkeys are only available in managed mode." }, { status: 403 });
  }
  const limited = rateLimited(request);
  if (limited) return limited;
  try {
    const parsed = validateBody(await request.json(), bodySchema);
    if (parsed.error) return parsed.error;

    const passkey = await verifyPasskeyAssertion(
      parsed.data.response as unknown as AuthenticationResponseJSON,
      "login",
      null,
    );
    const failed = NextResponse.json(
      { error: "That passkey could not be used to sign in. Try again, or sign in with your password." },
      { status: 401 },
    );
    if (!passkey) return failed;
    const user = await getUserById(passkey.userId);
    if (!user) return failed;

    const unlocked = await unlockForPasskeySignIn({
      userId: user.id,
      passkeyDekWrapped: passkey.dekWrapped,
      prfOutput: parsed.data.prfOutput ?? null,
      deviceCookie: request.cookies.get(PASSKEY_DEVICE_COOKIE)?.value ?? null,
    });

    if (!unlocked) {
      // The passkey proved who this is, but nothing here can open the data.
      // Hand back the sign-in name so the password step is one field.
      return NextResponse.json({ needsPassword: true, identifier: user.username || user.email || "" });
    }

    const { token } = await startSession(user.id, unlocked.dek);
    const response = NextResponse.json({ success: true, unlockedWith: unlocked.via });
    setSessionCookie(response, token);
    await applyUserLocaleCookie(response, user.id);
    return response;
  } catch (error) {
    await logApiError("POST", "/api/auth/passkey/login", error);
    return NextResponse.json({ error: safeErrorMessage(error, "Passkey sign-in failed") }, { status: 500 });
  }
}
