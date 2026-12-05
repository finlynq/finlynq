/**
 * Setting bank rows aside (GH #492).
 *
 * A bank row with `ignored_at` set is never recorded as a transaction, never
 * counted as waiting (Action Center, /import badges), and never shown or
 * matched in Reconcile. The ROW is kept on purpose: the import dedup
 * (`import_hash` / `fit_id`, see `upsertBankTransaction` and the staging
 * probes) still finds it, so a later bank-feed sync bumps it instead of
 * creating it again. That is the tombstone: deleting a bank row used to erase
 * it, and the next SimpleFIN sync put it straight back.
 *
 * Two reasons, stored in `ignored_reason`:
 *   'rule'    — the winning rule for the row has the `skip_row` action.
 *   'deleted' — the user deleted the bank row, or deleted the Auto-pilot
 *               transaction recorded from it (otherwise the next sync's rule
 *               pass records the same row again).
 *
 * Every query here is raw `sql` behind an `{execute}` Executor, so the app's
 * Drizzle proxy, a transaction handle and the MCP `DbLike` share it (same
 * pattern as delete-blockers.ts / delete-cascade.ts).
 */

import { sql } from "drizzle-orm";
import type { Executor } from "@/lib/delete-blockers";
import { normalizeDbRows } from "@/lib/db-utils";

export type SetAsideReason = "rule" | "deleted";

function uuidList(ids: string[]) {
  return sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
}

/**
 * Mark rows as set aside. `unlink: true` also drops their bank links and the
 * lineage FK on `transactions` (what the old hard delete did through the FK
 * cascades); a transaction the user kept stays, it just loses its bank-side
 * lineage. Rows already set aside keep their first reason. Returns the ids
 * newly set aside.
 */
export async function setBankRowsAside(
  executor: Executor,
  userId: string,
  bankRowIds: string[],
  reason: SetAsideReason,
  opts: { unlink?: boolean } = {},
): Promise<string[]> {
  if (bankRowIds.length === 0) return [];
  if (opts.unlink) {
    await executor.execute(sql`
      UPDATE transactions SET bank_transaction_id = NULL, updated_at = NOW()
       WHERE user_id = ${userId}
         AND bank_transaction_id::text IN (${uuidList(bankRowIds)})
    `);
    await executor.execute(sql`
      DELETE FROM transaction_bank_links
       WHERE user_id = ${userId}
         AND bank_transaction_id::text IN (${uuidList(bankRowIds)})
    `);
  }
  const res = await executor.execute(sql`
    UPDATE bank_transactions
       SET ignored_at = NOW(), ignored_reason = ${reason}
     WHERE user_id = ${userId}
       AND id::text IN (${uuidList(bankRowIds)})
       AND ignored_at IS NULL
    RETURNING id
  `);
  return normalizeDbRows<{ id: string }>(res).map((r) => String(r.id));
}

/**
 * Before deleting transactions: set aside the bank rows they were recorded
 * from on AUTO-PILOT accounts, so the next sync's rule pass (which re-sweeps
 * unlinked rows, GH #349) does not record them again.
 *
 * Only Auto-pilot accounts: on Approve-each / Manual accounts nothing records a
 * row by itself, and the row going back to "waiting" is how the user records
 * it again differently. A bank row still linked to a transaction OUTSIDE the
 * delete set is left alone. Must run BEFORE the transactions are deleted (the
 * links cascade away with them).
 */
export async function setAsideAutoBankRowsForDeletedTransactions(
  executor: Executor,
  userId: string,
  transactionIds: number[],
): Promise<number> {
  if (transactionIds.length === 0) return 0;
  const idList = sql.join(
    transactionIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const res = await executor.execute(sql`
    UPDATE bank_transactions b
       SET ignored_at = NOW(), ignored_reason = 'deleted'
     WHERE b.user_id = ${userId}
       AND b.ignored_at IS NULL
       AND b.id IN (
         SELECT l.bank_transaction_id FROM transaction_bank_links l
          WHERE l.user_id = ${userId}
            AND l.transaction_id IN (${idList})
       )
       AND NOT EXISTS (
         SELECT 1 FROM transaction_bank_links o
          WHERE o.bank_transaction_id = b.id
            AND o.transaction_id NOT IN (${idList})
       )
       AND EXISTS (
         SELECT 1 FROM accounts a
          WHERE a.id = b.account_id AND a.user_id = ${userId} AND a.mode = 'auto'
       )
    RETURNING b.id
  `);
  return normalizeDbRows<{ id: string }>(res).length;
}
