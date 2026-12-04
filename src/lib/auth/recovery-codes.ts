/**
 * MFA recovery codes (GH #500): pure rules, no DB.
 *
 * A code is 12 characters from a 32-letter alphabet (60 bits), shown as
 * `abcd-efgh-jkmn`. Only a SHA-256 hash is stored; 60 random bits make a
 * dictionary attack on a leaked hash pointless, so no slow hash is needed.
 * Each code works once.
 */
import crypto from "crypto";

export const RECOVERY_CODE_COUNT = 10;

/** No 0/o, 1/l/i: nothing a person can misread from a printout. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 12;

export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    let raw = "";
    while (raw.length < CODE_LENGTH) {
      // Rejection sampling keeps every letter equally likely (31 letters).
      const byte = crypto.randomBytes(1)[0];
      if (byte < 248) raw += ALPHABET[byte % ALPHABET.length];
    }
    codes.add(formatRecoveryCode(raw));
  }
  return [...codes];
}

export function formatRecoveryCode(raw: string): string {
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

/** Lower-case, drop spaces and dashes. Null when it cannot be a code. */
export function normalizeRecoveryCode(input: string): string | null {
  const raw = input.toLowerCase().replace(/[\s-]/g, "");
  if (raw.length !== CODE_LENGTH) return null;
  for (const ch of raw) if (!ALPHABET.includes(ch)) return null;
  return raw;
}

/** A 6-digit authenticator code, as opposed to a recovery code. */
export function isTotpCode(input: string): boolean {
  return /^\d{6}$/.test(input.trim());
}

/** Hash stored in `mfa_recovery_codes.code_hash`. Bound to the user. */
export function hashRecoveryCode(userId: string, normalized: string): string {
  return crypto.createHash("sha256").update(`${userId}:${normalized}`).digest("hex");
}
