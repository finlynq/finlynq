/**
 * Split rows on the Transactions list (owner report 2026-12-17, feedback #37).
 *
 * A split transaction's own category no longer tells the truth once its money
 * is divided, so the list shows "Split (N)" in its place and the split rows on
 * hover. When the list is filtered by category, each split row also carries
 * the part of its amount that belongs to the filtered categories, computed the
 * way Reports count it (`transaction_category_flows`): every split row under
 * its own category, plus any remainder the splits leave under the parent's.
 *
 * `matchedSplitAmount` is pure; `loadSplitSummaries` is SERVER ONLY.
 */

export interface SplitSummaryRow {
  categoryId: number | null;
  categoryName: string | null;
  /** Account currency, signed like the parent. */
  amount: number;
}

/** The category filters in force on the list, as the route parsed them. */
export interface SplitCategoryFilter {
  /** Each entry is one filter (top picker, Category column); a row must match all. */
  sets: Array<{ ids: number[]; includeNone: boolean }>;
  /** "Is not": these categories (and uncategorized when `includeNone`) don't count. */
  exclude?: { ids: number[]; includeNone: boolean };
}

function inSet(categoryId: number | null, set: { ids: number[]; includeNone: boolean }): boolean {
  return categoryId == null ? set.includeNone : set.ids.includes(categoryId);
}

/**
 * The part of a split transaction that the category filters select, in the
 * account currency. Null when no category filter is set or the row has no
 * splits (its full amount is what matched).
 */
export function matchedSplitAmount(
  parent: { amount: number; categoryId: number | null },
  splits: SplitSummaryRow[],
  filter: SplitCategoryFilter,
): number | null {
  const excl = filter.exclude;
  const hasExclude = !!excl && (excl.ids.length > 0 || excl.includeNone);
  if ((filter.sets.length === 0 && !hasExclude) || splits.length === 0) return null;
  const matches = (categoryId: number | null) =>
    filter.sets.every((s) => inSet(categoryId, s)) && !(hasExclude && inSet(categoryId, excl!));
  let total = 0;
  for (const s of splits) if (s.amount !== 0 && matches(s.categoryId)) total += s.amount;
  // Same remainder rule as the flows view: what the splits leave over stays
  // under the parent's category (counted only when it is half a cent or more).
  const remainder = parent.amount - splits.reduce((sum, s) => sum + s.amount, 0);
  if (Math.abs(remainder) >= 0.005 && matches(parent.categoryId)) total += remainder;
  return Math.round(total * 100) / 100;
}

/** SERVER ONLY. Split rows for a page of transactions, with decrypted category names. */
export async function loadSplitSummaries(
  userId: string,
  transactionIds: number[],
  dek: Buffer | null,
): Promise<Map<number, SplitSummaryRow[]>> {
  const out = new Map<number, SplitSummaryRow[]>();
  if (transactionIds.length === 0) return out;
  const { db, schema } = await import("@/db");
  const { and, eq, inArray, asc } = await import("drizzle-orm");
  const { decryptName } = await import("@/lib/crypto/encrypted-columns");
  const s = schema.transactionSplits;
  const rows = await db
    .select({
      transactionId: s.transactionId,
      categoryId: s.categoryId,
      categoryNameCt: schema.categories.nameCt,
      amount: s.amount,
    })
    .from(s)
    .innerJoin(schema.transactions, eq(schema.transactions.id, s.transactionId))
    .leftJoin(schema.categories, eq(schema.categories.id, s.categoryId))
    .where(and(eq(schema.transactions.userId, userId), inArray(s.transactionId, transactionIds)))
    .orderBy(asc(s.id))
    .all();
  for (const r of rows) {
    const list = out.get(r.transactionId) ?? [];
    list.push({
      categoryId: r.categoryId ?? null,
      categoryName: r.categoryNameCt ? decryptName(r.categoryNameCt, dek, null) : null,
      amount: Number(r.amount),
    });
    out.set(r.transactionId, list);
  }
  return out;
}
