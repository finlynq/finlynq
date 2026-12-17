/**
 * GH #474 — database side of the "New" review list. SERVER ONLY.
 * Rules (which rows are new, Backdated) live in review-inbox.ts.
 *
 * Marking rows reviewed deliberately does NOT bump `transactions.updated_at`:
 * it is view state, not a change to the transaction, and `updated_at` feeds
 * the cash net-worth staleness fingerprint (`getCashTxFingerprint`), so a bump
 * would rebuild balance history every time someone clears the list.
 */
import { and, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import {
  MCP_REVIEW_SOURCES,
  MCP_REVIEW_START,
  REVIEW_INCLUDE_MCP_KEY,
  REVIEW_SOURCES,
  REVIEWED_THROUGH_KEY,
  nextReviewedThrough,
  parseIncludeMcp,
  parseReviewedThrough,
} from "./review-inbox";

/** The user's New-list settings: reviewed-through time + whether MCP rows count (GH #519). */
export type ReviewState = { reviewedThrough: string; includeMcp: boolean };

/** Rows an AI assistant recorded that the New list counts (GH #519). */
function assistantRowsCondition(): SQL {
  const t = schema.transactions;
  return and(inArray(t.source, [...MCP_REVIEW_SOURCES]), gt(t.createdAt, new Date(MCP_REVIEW_START)))!;
}

/** Not yet reviewed: after the reviewed-through time and never marked on its own. */
function unreviewedConditions(state: ReviewState): SQL[] {
  const t = schema.transactions;
  return [gt(t.createdAt, new Date(state.reviewedThrough)), isNull(t.reviewedAt)];
}

/** The predicates that make a row "new" for the user's review settings. */
export function newRowConditions(state: ReviewState): SQL[] {
  const t = schema.transactions;
  const synced = inArray(t.source, [...REVIEW_SOURCES]);
  const source = state.includeMcp ? or(synced, assistantRowsCondition())! : synced;
  return [...unreviewedConditions(state), source];
}

async function readSetting(userId: string, key: string): Promise<string | undefined> {
  const rows = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(and(eq(schema.settings.key, key), eq(schema.settings.userId, userId)))
    .limit(1);
  return rows[0]?.value ?? undefined;
}

async function writeSetting(userId: string, key: string, value: string): Promise<void> {
  await db
    .insert(schema.settings)
    .values({ key, userId, value })
    .onConflictDoUpdate({ target: [schema.settings.key, schema.settings.userId], set: { value } });
}

export async function getReviewedThrough(userId: string): Promise<string> {
  return parseReviewedThrough(await readSetting(userId, REVIEWED_THROUGH_KEY));
}

export async function getReviewState(userId: string): Promise<ReviewState> {
  const [through, includeMcp] = await Promise.all([
    readSetting(userId, REVIEWED_THROUGH_KEY),
    readSetting(userId, REVIEW_INCLUDE_MCP_KEY),
  ]);
  return { reviewedThrough: parseReviewedThrough(through), includeMcp: parseIncludeMcp(includeMcp) };
}

/** GH #519: turn MCP rows in the New list on or off. */
export async function setReviewIncludeMcp(userId: string, include: boolean): Promise<boolean> {
  await writeSetting(userId, REVIEW_INCLUDE_MCP_KEY, include ? "true" : "false");
  return include;
}

/** How many rows are waiting in the user's New list. */
export async function countNewTransactions(userId: string, state?: ReviewState): Promise<number> {
  const s = state ?? (await getReviewState(userId));
  const rows = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(schema.transactions)
    .where(and(eq(schema.transactions.userId, userId), ...newRowConditions(s)));
  return Number(rows[0]?.n ?? 0);
}

/**
 * GH #533: how many assistant rows are waiting, whether or not the New list
 * shows them, so the page can say "3 from assistants" next to the checkbox.
 */
export async function countAssistantRows(userId: string, state: ReviewState): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(schema.transactions)
    .where(and(eq(schema.transactions.userId, userId), ...unreviewedConditions(state), assistantRowsCondition()));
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
  await writeSetting(userId, REVIEWED_THROUGH_KEY, value);
  return value;
}
