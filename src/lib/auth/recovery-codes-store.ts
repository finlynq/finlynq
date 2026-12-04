/**
 * MFA recovery codes (GH #500): the ONE place that reads or writes
 * `mfa_recovery_codes`. SERVER ONLY.
 */
import { db } from "@/db";
import { mfaRecoveryCodes } from "@/db/schema-pg";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
} from "@/lib/auth/recovery-codes";

/** Throw away every existing code and issue a fresh set. Returns the codes: the only time they are readable. */
export async function replaceRecoveryCodes(userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
    await tx.insert(mfaRecoveryCodes).values(
      codes.map((code) => ({
        userId,
        codeHash: hashRecoveryCode(userId, normalizeRecoveryCode(code)!),
      }))
    );
  });
  return codes;
}

export async function deleteRecoveryCodes(userId: string): Promise<void> {
  await db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
}

export async function countUnusedRecoveryCodes(userId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(mfaRecoveryCodes)
    .where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)));
  return Number(rows[0]?.n ?? 0);
}

/**
 * Use up one code. True only when this call is the one that used it: the
 * UPDATE is conditional on `used_at IS NULL`, so two requests racing with the
 * same code cannot both succeed.
 */
export async function consumeRecoveryCode(userId: string, input: string): Promise<boolean> {
  const normalized = normalizeRecoveryCode(input);
  if (!normalized) return false;
  const used = await db
    .update(mfaRecoveryCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(mfaRecoveryCodes.userId, userId),
        eq(mfaRecoveryCodes.codeHash, hashRecoveryCode(userId, normalized)),
        isNull(mfaRecoveryCodes.usedAt)
      )
    )
    .returning({ id: mfaRecoveryCodes.id });
  return used.length > 0;
}
