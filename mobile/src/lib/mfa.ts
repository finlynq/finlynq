/**
 * Two-factor sign-in on the phone (GH #506). Pure helpers.
 *
 * With two-factor on, POST /api/auth/login answers 200 with
 * `{ mfaRequired: true, mfaPendingToken }` and NO session. The app then asks
 * for a code and sends it with the pending token to /api/auth/mfa/verify,
 * which issues the session. The pending token lives 5 minutes and allows 5
 * wrong codes.
 */

/** The pending token from a login response, or null when no code is needed. */
export function mfaPendingToken(data: Record<string, unknown> | null | undefined): string | null {
  if (!data || data.mfaRequired !== true) return null;
  return typeof data.mfaPendingToken === "string" && data.mfaPendingToken ? data.mfaPendingToken : null;
}

/** A 6-digit authenticator code. */
export function isAuthenticatorCode(input: string): boolean {
  return /^\d{6}$/.test(input.trim());
}

/** A recovery code as the server issues them: 12 letters/digits, dashes and spaces ignored. */
export function isRecoveryCodeShape(input: string): boolean {
  return /^[a-z2-9]{12}$/.test(input.toLowerCase().replace(/[\s-]/g, ""));
}

export function canSubmitMfaCode(input: string, useRecovery: boolean): boolean {
  return useRecovery ? isRecoveryCodeShape(input) : isAuthenticatorCode(input);
}

export type MfaVerifyOutcome =
  /** Wrong code (or a short rate limit): stay on the code screen. */
  | { kind: "retry"; message: string }
  /** The pending sign-in is dead (expired, used up, too many tries): back to the password. */
  | { kind: "restart"; message: string };

/** What a failed /api/auth/mfa/verify means for the screen. */
export function mfaVerifyOutcome(status: number, error: unknown): MfaVerifyOutcome {
  const text = typeof error === "string" ? error : "";
  const dead = /log in again|sign in again/i.test(text);
  if (dead && status === 429) {
    return { kind: "restart", message: "Too many incorrect codes. Enter your password again." };
  }
  if (dead) {
    return { kind: "restart", message: "That sign-in expired. Enter your password again." };
  }
  if (status === 429) {
    return { kind: "retry", message: "Too many attempts. Wait a minute, then try again." };
  }
  if (status === 401) {
    return { kind: "retry", message: "That code isn't right. Check it and try again." };
  }
  return { kind: "retry", message: text || "Couldn't verify the code. Try again." };
}
