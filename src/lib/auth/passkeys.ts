/**
 * GH #501 — passkeys. Server side.
 *
 * Sign-in: a WebAuthn assertion with user verification proves who the user
 * is (it counts as two factors, so no TOTP step follows). Unlocking the data
 * reuses the MCP-token idea: the server keeps the data key only WRAPPED by a
 * secret the client holds (`wrapDEKForSecret`), and the client presents that
 * secret on each sign-in:
 *
 *   1. PRF: the passkey's own PRF output for a fixed app salt. Works on every
 *      device the passkey syncs to. Stored as `user_passkeys.dek_wrapped`.
 *   2. Device fallback: a random secret in an HttpOnly cookie on one browser.
 *      Stored as `passkey_devices` (hash + wrapped key). The cookie alone
 *      signs nobody in; it only unlocks after a passkey assertion.
 *
 * With neither, the passkey sign-in starts a "locked" session and UnlockGate
 * asks for the password once.
 *
 * Challenges live in process memory for 5 minutes and are single-use.
 */

import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { getIssuer } from "@/lib/oauth";
import { authLookupHash, unwrapDEKForSecret, wrapDEKForSecret } from "@/lib/api-auth";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";

export const PASSKEY_RP_NAME = "Finlynq";
/** HttpOnly cookie holding the device-fallback secret. */
export const PASSKEY_DEVICE_COOKIE = "pf_passkey_device";
/** The cookie is only ever sent to the passkey routes. */
export const PASSKEY_DEVICE_COOKIE_PATH = "/api/auth/passkey";
export const PASSKEY_DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 400;
export const MAX_PASSKEYS_PER_USER = 10;
export const PASSKEY_NAME_MAX = 60;

/**
 * The fixed PRF input. Each credential turns it into its own secret, so one
 * app-wide salt is enough (and needed: a usernameless sign-in doesn't know the
 * credential before it is chosen). Changing it orphans every PRF wrap.
 */
export const PRF_SALT_B64URL = crypto
  .createHash("sha256")
  .update("finlynq:passkey-prf:v1")
  .digest("base64url");

/** Distinct wrap-key namespaces, so a PRF output and a device secret can never collide. */
export const prfSecret = (prfOutputB64url: string) => `passkey-prf:${prfOutputB64url}`;
export const deviceSecret = (secret: string) => `passkey-device:${secret}`;

/** Relying party from APP_URL: the id is the host name, the origin the full origin. */
export function relyingParty(): { rpID: string; origin: string } {
  const url = new URL(getIssuer());
  return { rpID: url.hostname, origin: url.origin };
}

// ─── challenges ──────────────────────────────────────────────────────────────

export type ChallengePurpose = "register" | "login" | "unlock";
interface ChallengeEntry {
  purpose: ChallengePurpose;
  /** Set for register/unlock (signed-in); null for a usernameless login. */
  userId: string | null;
  expiresAt: number;
}
const CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_CHALLENGES = 10_000;

const g = globalThis as unknown as { __pfPasskeyChallenges?: Map<string, ChallengeEntry> };
const challenges: Map<string, ChallengeEntry> = (g.__pfPasskeyChallenges ??= new Map());

export function rememberChallenge(challenge: string, purpose: ChallengePurpose, userId: string | null): void {
  const now = Date.now();
  if (challenges.size >= MAX_CHALLENGES) {
    for (const [k, v] of challenges) if (v.expiresAt <= now) challenges.delete(k);
    while (challenges.size >= MAX_CHALLENGES) {
      const oldest = challenges.keys().next().value;
      if (oldest === undefined) break;
      challenges.delete(oldest);
    }
  }
  challenges.set(challenge, { purpose, userId, expiresAt: now + CHALLENGE_TTL_MS });
}

/**
 * True when `challenge` was issued for this purpose (and user, when given) and
 * hasn't expired. Single use: a matching challenge is consumed.
 */
export function takeChallenge(challenge: string, purpose: ChallengePurpose, userId: string | null): boolean {
  const e = challenges.get(challenge);
  if (!e) return false;
  challenges.delete(challenge);
  if (e.expiresAt <= Date.now() || e.purpose !== purpose) return false;
  if (userId !== null && e.userId !== userId) return false;
  return true;
}

/** The challenge inside a WebAuthn response's clientDataJSON, or null. */
export function challengeFromClientData(clientDataJSON: string): string | null {
  try {
    const parsed = JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8")) as { challenge?: unknown };
    return typeof parsed.challenge === "string" ? parsed.challenge : null;
  } catch {
    return null;
  }
}

// ─── assertions ──────────────────────────────────────────────────────────────

/** Authentication options. `userId` = only that user's passkeys (unlock); null = usernameless sign-in. */
export async function passkeyAssertionOptions(
  purpose: "login" | "unlock",
  userId: string | null,
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const { rpID } = relyingParty();
  let allowCredentials: { id: string; transports?: AuthenticatorTransport[] }[] | undefined;
  if (userId) {
    const rows = await db
      .select({ credentialId: schema.userPasskeys.credentialId, transports: schema.userPasskeys.transports })
      .from(schema.userPasskeys)
      .where(eq(schema.userPasskeys.userId, userId));
    allowCredentials = rows.map((r) => ({
      id: r.credentialId,
      transports: r.transports ? (r.transports.split(",") as AuthenticatorTransport[]) : undefined,
    }));
  }
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials });
  rememberChallenge(options.challenge, purpose, userId);
  return options;
}

export interface VerifiedPasskey {
  id: number;
  userId: string;
  dekWrapped: string | null;
}

/**
 * Verify a WebAuthn assertion against the stored passkey (challenge, origin,
 * RP id, user verification, signature, counter). On success the counter and
 * last-used time are saved. null on any failure, without saying why.
 */
export async function verifyPasskeyAssertion(
  response: AuthenticationResponseJSON,
  purpose: "login" | "unlock",
  userId: string | null,
): Promise<VerifiedPasskey | null> {
  const t = schema.userPasskeys;
  const rows = await db.select().from(t).where(eq(t.credentialId, response.id)).limit(1);
  const pk = rows[0];
  if (!pk) return null;
  if (userId !== null && pk.userId !== userId) return null;
  // A usernameless assertion names its user; it must be this passkey's owner.
  if (response.response.userHandle) {
    const handle = Buffer.from(response.response.userHandle, "base64url").toString("utf8");
    if (handle !== pk.userId) return null;
  }
  const { rpID, origin } = relyingParty();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: (c: string) => takeChallenge(c, purpose, userId),
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: pk.credentialId,
        publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64url")),
        counter: Number(pk.counter),
        transports: pk.transports ? (pk.transports.split(",") as AuthenticatorTransport[]) : undefined,
      },
    });
  } catch {
    return null;
  }
  if (!verification.verified) return null;
  await db
    .update(t)
    .set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() })
    .where(eq(t.id, pk.id));
  return { id: pk.id, userId: pk.userId, dekWrapped: pk.dekWrapped };
}

/** Size-bounded request shape of a browser AuthenticationResponseJSON; the verifier checks the rest. */
export const assertionResponseSchema = z.object({
  id: z.string().min(1).max(1024),
  rawId: z.string().min(1).max(1024),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().min(1).max(8192),
    authenticatorData: z.string().min(1).max(65536),
    signature: z.string().min(1).max(8192),
    userHandle: z.string().max(1024).optional(),
  }),
  authenticatorAttachment: z.string().max(32).optional(),
  clientExtensionResults: z.record(z.string(), z.any()).optional(),
});

// ─── names ───────────────────────────────────────────────────────────────────

export function cleanPasskeyName(raw: string | null | undefined): string {
  const s = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, PASSKEY_NAME_MAX);
  return s || "Passkey";
}

// ─── data-key unlock ─────────────────────────────────────────────────────────

/** A base64url PRF output of a plausible size (PRF returns 32 bytes). */
export function isPrfOutput(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{40,90}$/.test(v);
}

/** Try the PRF wrap, then the device cookie. Never throws; null = stay locked. */
export async function unlockForPasskeySignIn(args: {
  userId: string;
  passkeyDekWrapped: string | null;
  prfOutput: string | null;
  deviceCookie: string | null;
}): Promise<{ dek: Buffer; via: "prf" | "device" } | null> {
  if (args.passkeyDekWrapped && args.prfOutput && isPrfOutput(args.prfOutput)) {
    try {
      return { dek: unwrapDEKForSecret(args.passkeyDekWrapped, prfSecret(args.prfOutput)), via: "prf" };
    } catch {
      // Wrong secret (or a re-registered credential): fall through.
    }
  }
  if (args.deviceCookie) {
    const t = schema.passkeyDevices;
    const rows = await db
      .select({ id: t.id, dekWrapped: t.dekWrapped })
      .from(t)
      .where(and(eq(t.userId, args.userId), eq(t.secretHash, authLookupHash(deviceSecret(args.deviceCookie)))))
      .limit(1);
    const row = rows[0];
    if (row) {
      try {
        const dek = unwrapDEKForSecret(row.dekWrapped, deviceSecret(args.deviceCookie));
        await db.update(t).set({ lastUsedAt: new Date() }).where(eq(t.id, row.id));
        return { dek, via: "device" };
      } catch {
        // Stale wrap: ignore.
      }
    }
  }
  return null;
}

/** Wrap the data key with a passkey's PRF output and store it on the passkey. */
export async function storePrfWrap(userId: string, passkeyId: number, dek: Buffer, prfOutput: string): Promise<void> {
  if (!isPrfOutput(prfOutput)) throw new Error("Invalid PRF output");
  const t = schema.userPasskeys;
  await db
    .update(t)
    .set({ dekWrapped: wrapDEKForSecret(dek, prfSecret(prfOutput)) })
    .where(and(eq(t.id, passkeyId), eq(t.userId, userId)));
}

/**
 * Turn on the device fallback for this browser: a fresh random secret, stored
 * hashed with the wrapped key. Returns the secret for the cookie. A previous
 * secret for the same browser (if the cookie was sent) is replaced.
 */
export async function createDeviceUnlock(userId: string, dek: Buffer, previousCookie: string | null): Promise<string> {
  const t = schema.passkeyDevices;
  if (previousCookie) {
    await db.delete(t).where(and(eq(t.userId, userId), eq(t.secretHash, authLookupHash(deviceSecret(previousCookie)))));
  }
  const secret = crypto.randomBytes(32).toString("base64url");
  await db.insert(t).values({
    userId,
    secretHash: authLookupHash(deviceSecret(secret)),
    dekWrapped: wrapDEKForSecret(dek, deviceSecret(secret)),
  });
  return secret;
}

/** True when this browser's cookie is a live device unlock for the user. */
export async function hasDeviceUnlock(userId: string, cookie: string | null): Promise<boolean> {
  if (!cookie) return false;
  const t = schema.passkeyDevices;
  const rows = await db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.userId, userId), eq(t.secretHash, authLookupHash(deviceSecret(cookie)))))
    .limit(1);
  return rows.length > 0;
}

export async function removeDeviceUnlock(userId: string, cookie: string | null): Promise<void> {
  if (!cookie) return;
  const t = schema.passkeyDevices;
  await db.delete(t).where(and(eq(t.userId, userId), eq(t.secretHash, authLookupHash(deviceSecret(cookie)))));
}

/**
 * When the last passkey goes, the device unlocks go too: they only ever work
 * after a passkey assertion, so they would just be dead wrapped keys.
 */
export async function dropDeviceUnlocksIfNoPasskeys(userId: string): Promise<void> {
  const left = await db
    .select({ id: schema.userPasskeys.id })
    .from(schema.userPasskeys)
    .where(eq(schema.userPasskeys.userId, userId))
    .limit(1);
  if (left.length === 0) {
    await db.delete(schema.passkeyDevices).where(eq(schema.passkeyDevices.userId, userId));
  }
}
