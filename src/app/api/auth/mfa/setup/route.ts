/**
 * POST /api/auth/mfa/setup — Enable or disable TOTP MFA.
 *
 * Actions:
 *   generate: Generate a new TOTP secret and provisioning URI
 *   enable:   Verify a code and enable MFA; returns 10 recovery codes, once
 *   disable:  Verify a code (authenticator or recovery) and disable MFA
 *   regenerate_recovery_codes: replace the recovery codes; returns them once
 *
 * GET returns { mfaEnabled, recoveryCodesRemaining } (GH #500).
 *
 * B7 hardening (2026-05-07, finding H-6):
 *  - `enable` and `disable` require the user to re-supply their current
 *    password. A stolen cookie (without the password) can no longer flip
 *    MFA on (with the attacker's secret) and lock out the real user, nor
 *    flip it off as a precursor to an account takeover.
 *  - Per-user rate limit (5/hr) on `enable`/`disable`. Stops a CSRF chain
 *    that captures one valid request from being amplified into many.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  requireAuth,
  generateMfaSecret,
  verifyMfaCode,
  verifyPassword,
} from "@/lib/auth";
import {
  getUserById,
  enableUserMfa,
  disableUserMfa,
} from "@/lib/auth/queries";
import { validateBody, safeErrorMessage } from "@/lib/validate";
import { getDEK } from "@/lib/crypto/dek-cache";
import { decryptField } from "@/lib/crypto/envelope";
import { checkRateLimit } from "@/lib/rate-limit";
import { isTotpCode } from "@/lib/auth/recovery-codes";
import {
  replaceRecoveryCodes,
  deleteRecoveryCodes,
  countUnusedRecoveryCodes,
  consumeRecoveryCode,
} from "@/lib/auth/recovery-codes-store";

const setupSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("generate") }),
  z.object({
    action: z.literal("enable"),
    secret: z.string().min(1, "Secret is required"),
    code: z.string().length(6, "Code must be 6 digits"),
    currentPassword: z.string().min(1, "Current password is required"),
  }),
  z.object({
    action: z.literal("disable"),
    // A 6-digit authenticator code OR a recovery code (GH #500), so someone
    // who lost their authenticator can still switch it off and enroll again.
    code: z.string().min(6, "Enter a code").max(40),
    currentPassword: z.string().min(1, "Current password is required"),
  }),
  z.object({
    action: z.literal("regenerate_recovery_codes"),
    code: z.string().min(6, "Enter a code").max(40),
    currentPassword: z.string().min(1, "Current password is required"),
  }),
]);

/** GET: is two-factor on, and how many recovery codes are left. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  try {
    const user = await getUserById(auth.context.userId);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    const mfaEnabled = !!user.mfaEnabled;
    return NextResponse.json({
      mfaEnabled,
      recoveryCodesRemaining: mfaEnabled
        ? await countUnusedRecoveryCodes(user.id)
        : 0,
    });
  } catch (error) {
    return NextResponse.json(
      { error: safeErrorMessage(error, "Could not load two-factor status") },
      { status: 500 }
    );
  }
}

/**
 * Check a typed code against the stored authenticator secret, or use up a
 * recovery code. Returns an error response, or null when the code is good.
 */
async function checkSecondFactor(
  user: { id: string; mfaSecret: string | null },
  dek: Buffer,
  code: string
): Promise<NextResponse | null> {
  if (isTotpCode(code)) {
    let decryptedSecret: string | null;
    try {
      decryptedSecret = decryptField(dek, user.mfaSecret!);
    } catch {
      return NextResponse.json(
        { error: "MFA secret could not be decrypted. Please contact support." },
        { status: 500 }
      );
    }
    if (decryptedSecret && verifyMfaCode(decryptedSecret, code.trim())) return null;
  } else if (await consumeRecoveryCode(user.id, code)) {
    return null;
  }
  return NextResponse.json(
    { error: "Invalid verification code." },
    { status: 400 }
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;

  try {
    const body = await request.json();
    const parsed = validateBody(body, setupSchema);
    if (parsed.error) return parsed.error;

    const { userId, sessionId } = auth.context;
    const user = await getUserById(userId);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    switch (parsed.data.action) {
      case "generate": {
        // generateMfaSecret expects a label for the otpauth URI. Prefer email,
        // fall back to username, then to a generic "Finlynq Account" so users
        // who registered without an email still see a sensible authenticator-app entry.
        const label = user.email ?? user.username ?? "Finlynq Account";
        const { secret, uri } = generateMfaSecret(label);
        return NextResponse.json({ secret, uri });
      }

      case "enable": {
        const { secret, code, currentPassword } = parsed.data;

        // Per-user 5/hr rate limit. Same key for enable and disable so a
        // toggle-flood is throttled together. We hit this BEFORE the password
        // check so a brute-force attempt against one user's password also
        // exhausts the bucket.
        const rate = checkRateLimit(`mfa-toggle:${userId}`, 5, 60 * 60_000);
        if (!rate.allowed) {
          return NextResponse.json(
            { error: "Too many MFA changes. Please try again later." },
            { status: 429 }
          );
        }

        // Re-verify the password — H-6. Stolen-cookie attackers don't have it.
        const okPw = await verifyPassword(currentPassword, user.passwordHash);
        if (!okPw) {
          return NextResponse.json(
            { error: "Current password is incorrect." },
            { status: 401 }
          );
        }

        if (!verifyMfaCode(secret, code)) {
          return NextResponse.json(
            { error: "Invalid verification code. Please try again." },
            { status: 400 }
          );
        }
        // Need the DEK to encrypt the TOTP seed at rest. Enabling MFA requires
        // an active encrypted session; send the user to re-login if the DEK
        // is missing (stale deploy cache, legacy unencrypted account, etc.).
        //
        // SESSION-DEK-REQUIRED: deliberately NOT auth.context.dek. A live browser session
        // is the point — enrolling an authenticator must not be reachable with a
        // bearer token alone, so an API-key caller fails closed with 423 here.
        const dek = sessionId ? getDEK(sessionId, userId) : null;
        if (!dek) {
          return NextResponse.json(
            { error: "Session expired. Please sign in again to enable MFA." },
            { status: 423 }
          );
        }
        await enableUserMfa(userId, secret, dek);
        // Shown once, here. Only hashes are kept.
        const recoveryCodes = await replaceRecoveryCodes(userId);
        return NextResponse.json({ success: true, mfaEnabled: true, recoveryCodes });
      }

      case "disable": {
        const { code, currentPassword } = parsed.data;

        const rate = checkRateLimit(`mfa-toggle:${userId}`, 5, 60 * 60_000);
        if (!rate.allowed) {
          return NextResponse.json(
            { error: "Too many MFA changes. Please try again later." },
            { status: 429 }
          );
        }

        const okPw = await verifyPassword(currentPassword, user.passwordHash);
        if (!okPw) {
          return NextResponse.json(
            { error: "Current password is incorrect." },
            { status: 401 }
          );
        }

        if (!user.mfaEnabled || !user.mfaSecret) {
          return NextResponse.json(
            { error: "MFA is not enabled." },
            { status: 400 }
          );
        }
        // Decrypt stored MFA secret with the session DEK.
        // SESSION-DEK-REQUIRED: see the enable branch above — disabling MFA must require a
        // live login, not just a bearer token.
        const dek = sessionId ? getDEK(sessionId, userId) : null;
        if (!dek) {
          return NextResponse.json(
            { error: "Session expired. Please sign in again to disable MFA." },
            { status: 423 }
          );
        }
        const refused = await checkSecondFactor(user, dek, code);
        if (refused) return refused;
        await disableUserMfa(userId);
        await deleteRecoveryCodes(userId);
        return NextResponse.json({ success: true, mfaEnabled: false });
      }

      case "regenerate_recovery_codes": {
        const { code, currentPassword } = parsed.data;

        const rate = checkRateLimit(`mfa-toggle:${userId}`, 5, 60 * 60_000);
        if (!rate.allowed) {
          return NextResponse.json(
            { error: "Too many MFA changes. Please try again later." },
            { status: 429 }
          );
        }

        const okPw = await verifyPassword(currentPassword, user.passwordHash);
        if (!okPw) {
          return NextResponse.json(
            { error: "Current password is incorrect." },
            { status: 401 }
          );
        }

        if (!user.mfaEnabled || !user.mfaSecret) {
          return NextResponse.json(
            { error: "MFA is not enabled." },
            { status: 400 }
          );
        }
        // SESSION-DEK-REQUIRED: same as enable/disable — new recovery codes
        // need a live login, never just a bearer token.
        const dek = sessionId ? getDEK(sessionId, userId) : null;
        if (!dek) {
          return NextResponse.json(
            { error: "Session expired. Please sign in again." },
            { status: 423 }
          );
        }
        const refused = await checkSecondFactor(user, dek, code);
        if (refused) return refused;
        const recoveryCodes = await replaceRecoveryCodes(userId);
        return NextResponse.json({ success: true, recoveryCodes });
      }
    }
  } catch (error) {
    return NextResponse.json(
      { error: safeErrorMessage(error, "MFA setup failed") },
      { status: 500 }
    );
  }
}
