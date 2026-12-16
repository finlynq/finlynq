/**
 * What every completed sign-in does once the user is known: record the login,
 * mint the session, cache the data key under it and start the per-user
 * background jobs. Shared by the password login and passkey sign-in (GH #501)
 * so the two can't drift.
 */

import type { NextResponse } from "next/server";
import { createSessionToken, AUTH_COOKIE } from "@/lib/auth";
import { SESSION_TTL_MS } from "@/lib/auth/jwt";
import { recordSuccessfulLogin } from "@/lib/auth/queries";
import { putDEK } from "@/lib/crypto/dek-cache";
import { enqueueBackfillSecurities } from "@/lib/securities/backfill";
import { enqueueUpgradeStagingEncryption } from "@/lib/email-import/upgrade-staging-encryption";
import { enqueueProcessPendingInbox } from "@/lib/email-import/process-pending-inbox";
import { enqueueUpgradeUserFieldEncryption } from "@/lib/crypto/upgrade-user-fields";
import { enqueueAutoSyncSimpleFin } from "@/lib/external-import/simplefin-orchestrator";

/** Fire-and-forget per-user jobs that need the data key (all idempotent). */
export function enqueueLoginJobs(userId: string, dek: Buffer): void {
  // Securities master: cluster existing positions (once per user).
  enqueueBackfillSecurities(userId, dek);
  // Service→user staging-row encryption upgrade.
  enqueueUpgradeStagingEncryption(userId, dek);
  // Encrypt any remaining plaintext note/payee/tags + rule fields.
  enqueueUpgradeUserFieldEncryption(userId, dek);
  // Email inbox: upgrade service-tier rows, auto-record matching emails.
  enqueueProcessPendingInbox(userId, dek);
  // SimpleFIN auto-sync (~12h throttle).
  enqueueAutoSyncSimpleFin(userId, dek);
}

/**
 * Issue a full (MFA-satisfied) session for `userId`. With a data key the
 * session is unlocked and the login jobs start; without one it is "locked"
 * and UnlockGate asks the user to sign in with the password.
 */
export async function startSession(userId: string, dek: Buffer | null): Promise<{ token: string }> {
  await recordSuccessfulLogin(userId);
  const { token, jti } = await createSessionToken(userId, false);
  if (dek) {
    putDEK(jti, dek, SESSION_TTL_MS, userId);
    enqueueLoginJobs(userId, dek);
  }
  return { token };
}

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(AUTH_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24, // 24 hours
    path: "/",
  });
}
