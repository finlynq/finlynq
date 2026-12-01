/**
 * GH #474 — database side of the "New" review list. SERVER ONLY.
 * Rules (which rows are new, Backdated) live in review-inbox.ts.
 *
 * Marking rows reviewed deliberately does NOT bump `transactions.updated_at`:
 * it is view state, not a change to the transaction, and `updated_at` feeds
 * the cash net-worth staleness fingerprint (`getCashTxFingerprint`), so a bump
 * would rebuild balance history every time someone clears the list.
 */
import { and, eq, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import {
  REVIEW_SOURCES,
  REVIEWED_THROUGH_KEY,
  nextReviewedThrough,
  parseReviewedThrough,
} from "./review-inbox";

/** The predicates that make a row "new" for a given reviewed-through time. */
export function newRowConditions(reviewedThrough: string): SQL[] {
  return [
    gt(schema.transactions.createdAt, new Date(reviewedThrough)),
    isNull(schema.transactions.reviewedAt),
    inArray(schema.transactions.source, [...REVIEW_SOURCES]),
  ];
}

export async function getReviewedThrough(userId: string): Promise<string> {
  const rows = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(and(eq(schema.settings.key, REVIEWED_THROUGH_KEY), eq(schema.settings.userId, userId)))
    .limit(1);
  return parseReviewedThrough(rows[0]?.value);
}

/** How many rows are waiting in the user's New list. */
export async function countNewTransactions(userId: string): Promise<number> {
  const through = await getReviewedThrough(userId);
  const rows = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(schema.transactions)
    .where(and(eq(schema.transactions.userId, userId), ...newRowConditions(through)));
  return Number(rows[0]?.n ?? 0);
}

/**
 * Mark these rows reviewed (the per-row button, bulk selection, an edit).
 * Owner-scoped; rows already marked keep their first time. Returns how many
 * rows changed.
 */
export async function markTransactionsReviewed(userId: string, ids: number[]): Promise<number> {
  const clean = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (clean.length === 0) return 0;
  // No updated_at bump on purpose (see the module comment).
  const res = await db
    .update(schema.transactions)
    .set({ reviewedAt: new Date() })
    .where(
      and(
        eq(schema.transactions.userId, userId),
        inArray(schema.transactions.id, clean),
        isNull(schema.transactions.reviewedAt),
      ),
    )
    .returning({ id: schema.transactions.id });
  return res.length;
}

/**
 * "Mark all reviewed": move the reviewed-through time up to the newest
 * arrival the user was shown (never past now, never backwards). No row
 * writes. Returns the stored time.
 */
export async function markAllReviewed(userId: string, shownUpTo: string | null | undefined): Promise<string> {
  const current = await getReviewedThrough(userId);
  const value = nextReviewedThrough(current, shownUpTo);
  await db
    .insert(schema.settings)
    .values({ key: REVIEWED_THROUGH_KEY, userId, value })
    .onConflictDoUpdate({ target: [schema.settings.key, schema.settings.userId], set: { value } });
  return value;
}
