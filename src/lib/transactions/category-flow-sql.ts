/**
 * "Does this transaction have money in these categories?", the way Reports
 * answer it (`transaction_category_flows`, feedback #37). A transaction with
 * no split rows counts under its own category. A split transaction counts
 * under each non-zero split row's category, plus its own category only for a
 * remainder the splits leave (half a cent or more); a fully split
 * transaction's own category holds nothing.
 *
 * The ONE place this SQL is written. Used by the Transactions list filters
 * (include, "(Blank)" and "is not": src/lib/queries.ts) and the MCP
 * `search_transactions` tool, so the web list, an assistant's search and the
 * Reports agree on which transactions a category filter covers. The pure
 * mirror for one row is `matchedSplitAmount` (split-summary.ts).
 */
import { sql, type SQL } from "drizzle-orm";

/** A test on one category id column: true when that column's flow counts. */
export type CategoryCond = (categoryColumn: SQL) => SQL;

/**
 * The columns of the transaction row being filtered. Pass Drizzle columns
 * (`transactions.id`) or raw fragments (`sql.raw("t.id")`).
 */
export interface TxFlowColumns {
  id: unknown;
  categoryId: unknown;
  amount: unknown;
}

export function txHasFlowWhere(tx: TxFlowColumns, cond: CategoryCond): SQL {
  const txCat = sql`${tx.categoryId}`;
  return sql`(CASE
    WHEN NOT EXISTS (SELECT 1 FROM transaction_splits fs0 WHERE fs0.transaction_id = ${tx.id})
      THEN ${cond(txCat)}
    ELSE (
      EXISTS (SELECT 1 FROM transaction_splits fs1 WHERE fs1.transaction_id = ${tx.id} AND fs1.amount <> 0 AND ${cond(sql.raw("fs1.category_id"))})
      OR (
        abs(${tx.amount} - (SELECT COALESCE(SUM(fs2.amount), 0) FROM transaction_splits fs2 WHERE fs2.transaction_id = ${tx.id})) >= 0.005
        AND ${cond(txCat)}
      )
    )
  END)`;
}

function idList(ids: number[] | SQL): SQL {
  return Array.isArray(ids) ? sql.join(ids.map((id) => sql`${id}`), sql`, `) : ids;
}

/**
 * In these categories (and/or uncategorized). `ids` may be a list or a
 * subquery that returns ids (the MCP resolves a name through `name_lookup`).
 */
export function inCategoriesCond(ids: number[] | SQL, includeNone = false): CategoryCond {
  const hasIds = !Array.isArray(ids) || ids.length > 0;
  return (col) => {
    if (!hasIds) return includeNone ? sql`${col} IS NULL` : sql`FALSE`;
    const inIds = sql`${col} IN (${idList(ids)})`;
    return includeNone ? sql`(${inIds} OR ${col} IS NULL)` : inIds;
  };
}

/** Not in these categories. Uncategorized counts unless `excludeNone`. */
export function notInCategoriesCond(ids: number[], excludeNone = false): CategoryCond {
  return (col) => {
    if (ids.length === 0) return excludeNone ? sql`${col} IS NOT NULL` : sql`TRUE`;
    const notIn = sql`${col} NOT IN (${idList(ids)})`;
    return excludeNone ? sql`(${col} IS NOT NULL AND ${notIn})` : sql`(${col} IS NULL OR ${notIn})`;
  };
}
