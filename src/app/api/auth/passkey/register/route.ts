/**
 * Passkey registration (GH #501).
 *
 *   POST { step: "options", currentPassword } → WebAuthn creation options.
 *     The password is asked again, like turning on two-factor (B7, H-6): a
 *     stolen session cookie must not be able to add the attacker's passkey.
 *   POST { step: "verify", response, name?, prfOutput? } → stores the
 *     credential. When the authenticator already returned a PRF result at
 *     creation, the data key is wrapped with it straight away.
 *
 * Hand-rolled like the other /api/auth routes (exempt from apiHandler).
 * Otherwise the client follows up with /api/auth/passkey/unlock (an extra
 * PRF assertion, or the device fallback) to make the passkey unlock the data.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { db, schema } from "@/db";
import { requireAuth, verifyPassword } from "@/lib/auth";
import { getUserById } from "@/lib/auth/queries";
import { validateBody, safeErrorMessage, logApiError } from "@/lib/validate";
import { checkRateLimit } from "@/lib/rate-limit";
import { DEMO_PASSKEY_MESSAGE, isDemoAccount } from "@/lib/auth/demo-accounts";
import {
  MAX_PASSKEYS_PER_USER,
  PASSKEY_NAME_MAX,
  PASSKEY_RP_NAME,
  PRF_SALT_B64URL,
  cleanPasskeyName,
  isPrfOutput,
  storePrfWrap,
  rememberChallenge,
  relyingParty,
  takeChallenge,
} from "@/lib/auth/passkeys";

const bodySchema = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("options"),
    currentPassword: z.string().min(1, "Current password is required").max(256),
  }),
  z.object({
    step: z.literal("verify"),
    // The browser's RegistrationResponseJSON; checked by verifyRegistrationResponse.
    response: z.object({
      id: z.string().min(1).max(1024),
      rawId: z.string().min(1).max(1024),
      type: z.literal("public-key"),
      response: z.object({
        clientDataJSON: z.string().min(1).max(8192),
        attestationObject: z.string().min(1).max(65536),
        transports: z.array(z.string().max(32)).max(10).optional(),
        publicKeyAlgorithm: z.number().optional(),
        publicKey: z.string().max(8192).optional(),
        authenticatorData: z.string().max(65536).optional(),
      }),
      authenticatorAttachment: z.string().max(32).optional(),
      clientExtensionResults: z.record(z.string(), z.any()).optional(),
    }),
    name: z.string().max(PASSKEY_NAME_MAX).optional(),
    prfOutput: z.string().max(128).optional(),
  }),
]);

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { userId, dek } = auth.context;

  try {
    const parsed = validateBody(await request.json(), bodySchema);
    if (parsed.error) return parsed.error;
    const body = parsed.data;
    const { rpID, origin } = relyingParty();

    // The public demo accounts: anyone can sign in, so nobody may add a
    // passkey to them (both steps, so an options call made before this
    // shipped can't be finished either).
    const user = await getUserById(userId);
    if (!user) return NextResponse.json({ error: "Account not found." }, { status: 404 });
    if (isDemoAccount(user)) {
      return NextResponse.json({ error: DEMO_PASSKEY_MESSAGE }, { status: 403 });
    }

    const existing = await db
      .select({ credentialId: schema.userPasskeys.credentialId, transports: schema.userPasskeys.transports })
      .from(schema.userPasskeys)
      .where(eq(schema.userPasskeys.userId, userId));

    if (body.step === "options") {
      const limit = checkRateLimit(`passkey:register:${userId}`, 10, 60 * 60 * 1000);
      if (!limit.allowed) {
        return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429 });
      }
      if (existing.length >= MAX_PASSKEYS_PER_USER) {
        return NextResponse.json(
          { error: `You can have up to ${MAX_PASSKEYS_PER_USER} passkeys. Remove one first.` },
          { status: 400 },
        );
      }
      if (!(await verifyPassword(body.currentPassword, user.passwordHash))) {
        return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
      }
      const label = user.username || user.email || "Finlynq account";
      const options = await generateRegistrationOptions({
        rpName: PASSKEY_RP_NAME,
        rpID,
        userName: label,
        userDisplayName: user.displayName || label,
        userID: new TextEncoder().encode(userId),
        attestationType: "none",
        excludeCredentials: existing.map((p) => ({
          id: p.credentialId,
          transports: p.transports ? (p.transports.split(",") as never) : undefined,
        })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      rememberChallenge(options.challenge, "register", userId);
      return NextResponse.json({ options, prfSalt: PRF_SALT_B64URL });
    }

    // step === "verify"
    if (existing.length >= MAX_PASSKEYS_PER_USER) {
      return NextResponse.json(
        { error: `You can have up to ${MAX_PASSKEYS_PER_USER} passkeys. Remove one first.` },
        { status: 400 },
      );
    }
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response as unknown as RegistrationResponseJSON,
        expectedChallenge: (c: string) => takeChallenge(c, "register", userId),
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch {
      return NextResponse.json({ error: "The passkey could not be verified. Please try again." }, { status: 400 });
    }
    if (!verification.verified) {
      return NextResponse.json({ error: "The passkey could not be verified. Please try again." }, { status: 400 });
    }
    const info = verification.registrationInfo;
    const [row] = await db
      .insert(schema.userPasskeys)
      .values({
        userId,
        credentialId: info.credential.id,
        publicKey: Buffer.from(info.credential.publicKey).toString("base64url"),
        counter: info.credential.counter,
        transports: info.credential.transports?.join(",") || null,
        name: cleanPasskeyName(body.name),
        backedUp: info.credentialBackedUp,
      })
      .onConflictDoNothing({ target: schema.userPasskeys.credentialId })
      .returning({ id: schema.userPasskeys.id, name: schema.userPasskeys.name });
    if (!row) {
      return NextResponse.json({ error: "This passkey is already registered." }, { status: 409 });
    }
    let unlocksEverywhere = false;
    if (dek && body.prfOutput && isPrfOutput(body.prfOutput)) {
      await storePrfWrap(userId, row.id, dek, body.prfOutput);
      unlocksEverywhere = true;
    }
    return NextResponse.json({ success: true, passkey: { ...row, unlocksEverywhere } });
  } catch (error) {
    await logApiError("POST", "/api/auth/passkey/register", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Passkey registration failed") }, { status: 500 });
  }
}
