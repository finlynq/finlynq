/**
 * How a restore writes a backup's rows. Every insert of file rows goes through
 * here: dates turned back into Dates, and batches small enough for one
 * statement. SERVER ONLY; always inside the restore's transaction.
 */

import { db } from "@/db";
import { getTableColumns, is } from "drizzle-orm";
import { PgTimestamp, type PgColumn, type PgTable } from "drizzle-orm/pg-core";

export type Row = Record<string, unknown>;

/**
 * A backup is JSON, so every timestamp arrives as an ISO string, while a
 * Drizzle `timestamp()` column (Date mode, all 76 in this schema) calls
 * `.toISOString()` on whatever it is given. Inserting a backup row as-is threw
 * "e.toISOString is not a function" before a single row reached Postgres, so
 * every restore of a backup carrying `transactions.createdAt` failed
 * (feedback #33, 2026-11-07). Turn the table's timestamp columns back into
 * Dates; an unparseable value is dropped so the column default applies.
 */
function withDates(table: PgTable, rows: readonly Row[]): Row[] {
  const keys = Object.entries(getTableColumns(table))
    .filter(([, col]) => is(col, PgTimestamp))
    .map(([key]) => key);
  if (keys.length === 0) return [...rows];
  return rows.map((row) => {
    const out = { ...row };
    for (const key of keys) {
      const v = out[key];
      if (typeof v === "string" || typeof v === "number") {
        const d = new Date(v);
        if (Number.isNaN(d.getTime())) delete out[key];
        else out[key] = d;
      }
    }
    return out;
  });
}

/** Postgres accepts at most 65,535 values in one statement, and Drizzle runs out
 *  of stack building a very long VALUES list (GH #550). */
const MAX_VALUES_PER_INSERT = 20_000;

/** Split rows into batches one INSERT can take. */
function batches(table: PgTable, rows: readonly Row[]): Row[][] {
  const size = Math.max(1, Math.floor(MAX_VALUES_PER_INSERT / Object.keys(getTableColumns(table)).length));
  const out: Row[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/** Insert backup rows in batches, all in the caller's transaction. */
export async function insertRows(
  table: PgTable,
  rows: readonly Row[],
  opts: { skipExisting?: boolean } = {},
): Promise<void> {
  for (const batch of batches(table, rows)) {
    const insert = db.insert(table).values(withDates(table, batch));
    await (opts.skipExisting ? insert.onConflictDoNothing() : insert);
  }
}

/** The same, returning each row's new id in the order the rows came in. */
export async function insertRowsReturningIds<Id extends number | string>(
  table: PgTable & { id: PgColumn },
  rows: readonly Row[],
): Promise<Id[]> {
  const ids: Id[] = [];
  for (const batch of batches(table, rows)) {
    const inserted = await db.insert(table).values(withDates(table, batch)).returning({ id: table.id });
    if (inserted.length !== batch.length) throw new Error("restore: insert returned a different number of rows");
    for (const row of inserted) ids.push(row.id as Id);
  }
  return ids;
}

/**
 * The same for a table whose rows point at each other (a value under a value, a
 * variant of a scenario, a lot moved from another lot): parents go first, and
 * `ids` learns each new id before the children are built. A parent that isn't
 * among the rows, or a loop, leaves the row without one.
 */
export async function insertTree(
  table: PgTable & { id: PgColumn },
  rows: readonly Row[],
  parentKey: string,
  ids: Map<number, number>,
  build: (row: Row) => Row,
): Promise<void> {
  const known = new Set(rows.map((r) => Number(r.id)));
  let left = [...rows];
  while (left.length > 0) {
    const isReady = (r: Row) =>
      r[parentKey] == null || !known.has(Number(r[parentKey])) || ids.has(Number(r[parentKey]));
    let ready = left.filter(isReady);
    left = left.filter((r) => !isReady(r));
    if (ready.length === 0) [ready, left] = [left, []];
    const inserted = await insertRowsReturningIds<number>(
      table,
      ready.map((r) => ({
        ...build(r),
        [parentKey]: r[parentKey] == null ? null : ids.get(Number(r[parentKey])) ?? null,
      })),
    );
    ready.forEach((r, i) => ids.set(Number(r.id), inserted[i]));
  }
}
