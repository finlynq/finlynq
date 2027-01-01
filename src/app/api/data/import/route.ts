import { NextRequest, NextResponse } from "next/server";
import { db, schema, withDbTransaction } from "@/db";
import { eq, getTableColumns, inArray, is } from "drizzle-orm";
import { PgTimestamp, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import { requireEncryption } from "@/lib/auth/require-encryption";
import { replaceNotesFromBackup } from "@/lib/guides/notes-store";
import {
  adoptText,
  countUnreadable,
  fromPortableRow,
  fromPortableRule,
  fromPortableSetting,
  type PortableSection,
  type Unreadable,
} from "@/lib/backup/portable";
import { buildLotsForUser } from "@/lib/portfolio/lots/backfill";
import { invalidateUser as invalidateUserTxCache } from "@/lib/mcp/user-tx-cache";
import { markAllSnapshotsStale } from "@/lib/portfolio/snapshots/invalidate";
import { AppError, logApiError } from "@/lib/validate";
import { coerceSourceForRestore } from "@/lib/tx-source";
import { normalizeCategoryType } from "@/lib/categories/category-type";

type Row = Record<string, unknown>;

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
async function insertRows(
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
async function insertRowsReturningIds<Id extends number | string>(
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

/** A backup row the restore refuses (unmapped id, missing goal). Its message
 *  is written for the user and returned as-is. */
class RestoreDataError extends AppError {}

/** What went wrong, without the row data: a Postgres error is reduced to its
 *  code, table and constraint; anything else to its first line. */
function restoreFailureSummary(error: unknown): string {
  const e = error as { message?: unknown; cause?: unknown } | null;
  const pg = (e?.cause ?? e) as { code?: unknown; table?: unknown; constraint?: unknown } | null;
  if (pg && typeof pg.code === "string") {
    return [
      `pg ${pg.code}`,
      typeof pg.table === "string" ? `on ${pg.table}` : "",
      typeof pg.constraint === "string" ? `(${pg.constraint})` : "",
    ].filter(Boolean).join(" ");
  }
  const msg = typeof e?.message === "string" ? e.message : String(error);
  return msg.split("\n")[0].slice(0, 200);
}

interface BackupData {
  version: string;
  exportedAt: string;
  appVersion?: string;
  data: {
    accounts?: Row[];
    categories?: Row[];
    transactions?: Row[];
    transactionSplits?: Row[];
    portfolioHoldings?: Row[];
    /** Two-ledger refactor (2026-05-22) — bank-side persistent ledger. */
    bankTransactions?: Row[];
    /** Phase 4 of import-modes refactor (2026-05-25) — upload batch lineage.
     *  Restored BEFORE bank_transactions so the upload_batch_id FK target
     *  exists during the per-row insert + remap. */
    bankUploadBatches?: Row[];
    budgets?: Row[];
    budgetTemplates?: Row[];
    loans?: Row[];
    goals?: Row[];
    goalAccounts?: Row[]; // issue #130 — multi-account goal join rows
    snapshots?: Row[];
    targetAllocations?: Row[];
    recurringTransactions?: Row[];
    subscriptions?: Row[];
    transactionRules?: Row[];
    importTemplates?: Row[];
    fxRates?: Row[];     // legacy backups (pre-2026-04-27) — ignored on import
    fxOverrides?: Row[]; // current backups
    settings?: Row[];
    contributionRoom?: Row[];
    /** FINLYNQ-219: AI guidance notes, plain text. Absent in older backups
     *  (and in exports made without a key): then the account's notes are kept. */
    guidanceNotes?: Row[];
  };
}

/**
 * Strip auto-increment `id` and force `userId` onto every row, AND remap any
 * `accountId` / `categoryId` / `assignCategoryId` FK columns through the
 * caller-supplied IdMaps.
 *
 * Why the remap: a backup carries the source DB's account/category integer
 * IDs. When restored into the same DB under a different user, those raw IDs
 * may collide with rows belonging to other users — silently writing
 * cross-tenant FK references (data leak / wipe-blocker / privacy bug).
 *
 * Throws on an unmapped FK rather than passing the raw id through. That makes
 * the restore fail loudly so the user knows the backup is corrupt or the
 * accounts/categories sections were stripped out, instead of silently
 * inserting cross-tenant rows.
 */
function strip(
  rows: Row[] | undefined,
  userId: string,
  remap: {
    accountIdMap?: Map<number, number>;
    categoryIdMap?: Map<number, number>;
    goalIdMap?: Map<number, number>;
    // FINLYNQ-55 — remaps `staged_transactions.linkedTransactionId` (and any
    // future restore-target that carries a `linkedTransactionId` FK into
    // `transactions`) through the old→new id map built when transactions
    // are re-inserted earlier in the restore flow. Pre-migration backups
    // (column absent) fall through the `hasOwnProperty` guard and land
    // with the column's DB default ('unmatched' / NULL).
    transactionIdMap?: Map<number, number>;
  } = {},
): Row[] {
  return (rows ?? []).map((row) => {
    const { id: _id, userId: _uid, ...rest } = row;
    const out: Row = { ...rest, userId };

    if (remap.accountIdMap && Object.prototype.hasOwnProperty.call(rest, "accountId")) {
      const oldId = (rest as { accountId: unknown }).accountId;
      if (oldId === null || oldId === undefined) {
        out.accountId = null;
      } else {
        const newId = remap.accountIdMap.get(oldId as number);
        if (newId == null) {
          throw new RestoreDataError(
            `Backup references unknown accountId=${String(oldId)} — accounts section missing or inconsistent`,
          );
        }
        out.accountId = newId;
      }
    }

    // Issue #130 — goal_accounts.goal_id remap. The join table is the only
    // restore consumer of this map today.
    if (remap.goalIdMap && Object.prototype.hasOwnProperty.call(rest, "goalId")) {
      const oldId = (rest as { goalId: unknown }).goalId;
      if (oldId === null || oldId === undefined) {
        throw new RestoreDataError("goal_accounts row missing goalId");
      }
      const newId = remap.goalIdMap.get(oldId as number);
      if (newId == null) {
        throw new RestoreDataError(
          `Backup references unknown goalId=${String(oldId)} — goals section missing or inconsistent`,
        );
      }
      out.goalId = newId;
    }

    if (remap.categoryIdMap && Object.prototype.hasOwnProperty.call(rest, "categoryId")) {
      const oldId = (rest as { categoryId: unknown }).categoryId;
      if (oldId === null || oldId === undefined) {
        out.categoryId = null;
      } else {
        const newId = remap.categoryIdMap.get(oldId as number);
        if (newId == null) {
          throw new RestoreDataError(
            `Backup references unknown categoryId=${String(oldId)} — categories section missing or inconsistent`,
          );
        }
        out.categoryId = newId;
      }
    }

    // transaction_rules uses `assignCategoryId` (set-category action) — same
    // remap rule, different field name.
    if (remap.categoryIdMap && Object.prototype.hasOwnProperty.call(rest, "assignCategoryId")) {
      const oldId = (rest as { assignCategoryId: unknown }).assignCategoryId;
      if (oldId === null || oldId === undefined) {
        out.assignCategoryId = null;
      } else {
        const newId = remap.categoryIdMap.get(oldId as number);
        if (newId == null) {
          throw new RestoreDataError(
            `Backup references unknown assignCategoryId=${String(oldId)} — categories section missing or inconsistent`,
          );
        }
        out.assignCategoryId = newId;
      }
    }

    // FINLYNQ-55 — staged_transactions.linkedTransactionId FK into the
    // restored `transactions` table. Same cross-tenant risk pattern as
    // accountId/categoryId — silently writing the source-DB integer id
    // would land the FK on whichever tenant's transactions.id happens to
    // match. Unmapped FK is a soft drop (null out) rather than a hard
    // throw because the user may have selected the link before the
    // referenced transaction was filtered out of the backup; the staging
    // row stays useful with reconcile_state preserved.
    if (
      remap.transactionIdMap &&
      Object.prototype.hasOwnProperty.call(rest, "linkedTransactionId")
    ) {
      const oldId = (rest as { linkedTransactionId: unknown }).linkedTransactionId;
      if (oldId === null || oldId === undefined) {
        out.linkedTransactionId = null;
      } else {
        const newId = remap.transactionIdMap.get(oldId as number);
        out.linkedTransactionId = newId ?? null;
      }
    }

    return out;
  });
}

const MAX_BODY_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_TRANSACTIONS = 50_000;

export async function POST(request: NextRequest) {
  const auth = await requireEncryption(request);
  if (!auth.ok) return auth.response;
  const { userId, dek } = auth;

  // Reject oversized bodies early based on advertised Content-Length.
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: `Request body exceeds ${MAX_BODY_BYTES} byte limit` },
      { status: 413 }
    );
  }

  let body: { backup: BackupData; confirm?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { backup, confirm = false } = body;

  if (!backup?.version || !backup?.data) {
    return NextResponse.json(
      { error: "Invalid backup format — missing version or data" },
      { status: 400 }
    );
  }

  const d = backup.data;

  // Cap per-import row counts on the table that grows fastest.
  const txCount = d.transactions?.length ?? 0;
  const splitCount = d.transactionSplits?.length ?? 0;
  if (txCount > MAX_TRANSACTIONS || splitCount > MAX_TRANSACTIONS) {
    return NextResponse.json(
      {
        error: `Import exceeds ${MAX_TRANSACTIONS} transaction limit (got ${Math.max(
          txCount,
          splitCount
        )})`,
      },
      { status: 422 }
    );
  }

  const preview = {
    accounts: d.accounts?.length ?? 0,
    categories: d.categories?.length ?? 0,
    transactions: d.transactions?.length ?? 0,
    transactionSplits: d.transactionSplits?.length ?? 0,
    portfolioHoldings: d.portfolioHoldings?.length ?? 0,
    budgets: d.budgets?.length ?? 0,
    budgetTemplates: d.budgetTemplates?.length ?? 0,
    loans: d.loans?.length ?? 0,
    goals: d.goals?.length ?? 0,
    goalAccounts: d.goalAccounts?.length ?? 0,
    snapshots: d.snapshots?.length ?? 0,
    targetAllocations: d.targetAllocations?.length ?? 0,
    recurringTransactions: d.recurringTransactions?.length ?? 0,
    subscriptions: d.subscriptions?.length ?? 0,
    transactionRules: d.transactionRules?.length ?? 0,
    importTemplates: d.importTemplates?.length ?? 0,
    fxOverrides: d.fxOverrides?.length ?? d.fxRates?.length ?? 0,
    settings: d.settings?.length ?? 0,
    contributionRoom: d.contributionRoom?.length ?? 0,
    guidanceNotes: d.guidanceNotes?.length ?? 0,
  };

  if (!confirm) {
    return NextResponse.json({
      preview,
      // Names and notes saved under another account's key. New files have none.
      unreadable: countUnreadable(dek, d),
      exportedAt: backup.exportedAt,
      version: backup.version,
    });
  }

  try {
    // ONE transaction from the first delete to the last insert. The restore
    // used to run every statement on its own, so any failure after the
    // deletes (a foreign key, a CHECK, a backup row strip() refuses) returned
    // "Restore failed" with the account already emptied (feedback #33,
    // 2026-11-07). Nothing in here does network I/O or detached writes
    // (withDbTransaction's two rules).
    await withDbTransaction(async () => {
      const unreadable: Unreadable = { names: 0, texts: 0 };
      const adopt = (section: PortableSection, rows: Row[] | undefined): Row[] =>
        (rows ?? []).map((row) => fromPortableRow(section, dek, row, unreadable));

      // Delete existing data in FK-safe order
      await db.delete(schema.notifications).where(eq(schema.notifications.userId, userId));
      await db.delete(schema.subscriptions).where(eq(schema.subscriptions.userId, userId));
      await db.delete(schema.recurringTransactions).where(eq(schema.recurringTransactions.userId, userId));
      await db.delete(schema.contributionRoom).where(eq(schema.contributionRoom.userId, userId));
      // priceCache and fxRates are global shared caches — not part of per-user
      // backup/restore. User-specific FX pins live in fxOverrides.
      await db.delete(schema.fxOverrides).where(eq(schema.fxOverrides.userId, userId));
      await db.delete(schema.targetAllocations).where(eq(schema.targetAllocations.userId, userId));
      await db.delete(schema.snapshots).where(eq(schema.snapshots.userId, userId));
      // Issue #130 — explicit goal_accounts wipe before goals. ON DELETE
      // CASCADE on goal_accounts.goal_id would also handle this, but explicit
      // sequencing keeps the wipe predictable inside the single-transaction
      // flow.
      await db.delete(schema.goalAccounts).where(eq(schema.goalAccounts.userId, userId));
      await db.delete(schema.goals).where(eq(schema.goals.userId, userId));
      await db.delete(schema.loans).where(eq(schema.loans.userId, userId));
      await db.delete(schema.budgets).where(eq(schema.budgets.userId, userId));
      await db.delete(schema.budgetTemplates).where(eq(schema.budgetTemplates.userId, userId));
      await db.delete(schema.transactionRules).where(eq(schema.transactionRules.userId, userId));
      await db.delete(schema.importTemplates).where(eq(schema.importTemplates.userId, userId));

      await db.delete(schema.transactionSplits).where(
        inArray(
          schema.transactionSplits.transactionId,
          db.select({ id: schema.transactions.id }).from(schema.transactions).where(eq(schema.transactions.userId, userId)),
        ),
      );

      await db.delete(schema.transactions).where(eq(schema.transactions.userId, userId));
      // Two-ledger refactor (2026-05-22) — delete bank_transactions AFTER
      // transactions since `transactions.bank_transaction_id` has ON DELETE
      // SET NULL; deleting transactions first leaves the bank-ledger rows
      // unreferenced, then the user_id-scoped delete drops them cleanly.
      await db.delete(schema.bankTransactions).where(eq(schema.bankTransactions.userId, userId));
      // Phase 4 of import-modes refactor (2026-05-25) — drop the lineage
      // table after bank_transactions to keep FK ordering trivial (the FK
      // is ON DELETE SET NULL so either order works, but this is clearer).
      await db.delete(schema.bankUploadBatches).where(eq(schema.bankUploadBatches.userId, userId));
      await db.delete(schema.portfolioHoldings).where(eq(schema.portfolioHoldings.userId, userId));
      // A restore replaces everything, and pending statement files point at
      // the accounts being replaced (staged_imports.bound_account_id and
      // staged_transactions.target_account_id have no ON DELETE action), so
      // the account delete below 23503'd for anyone with a pending import.
      // They are not part of the backup, so they go with the old accounts.
      await db.delete(schema.stagedTransactions).where(eq(schema.stagedTransactions.userId, userId));
      await db.delete(schema.stagedImports).where(eq(schema.stagedImports.userId, userId));
      await db.delete(schema.categories).where(eq(schema.categories.userId, userId));
      await db.delete(schema.accounts).where(eq(schema.accounts.userId, userId));

      // Insert accounts, build old→new ID map
      const accountIdMap = new Map<number, number>();
      if (d.accounts?.length) {
        // Reconcile v4 Phase 1 (2026-05-27) — coerce unknown/missing `mode` values
        // back to 'manual' so a pre-Phase-1 backup (column absent) or a corrupt
        // value doesn't hit the CHECK constraint on insert.
        const ACCOUNT_MODES = new Set(["auto", "approve", "manual"]);
        const stripped = strip(adopt("accounts", d.accounts), userId).map((row) => {
          const raw = (row as { mode?: unknown }).mode;
          (row as { mode: string }).mode =
            typeof raw === "string" && ACCOUNT_MODES.has(raw) ? raw : "manual";
          return row;
        });
        const inserted = await insertRowsReturningIds<number>(schema.accounts, stripped);
        d.accounts.forEach((old, i) => accountIdMap.set(old.id as number, inserted[i]));
      }

      // Insert categories, build old→new ID map
      const categoryIdMap = new Map<number, number>();
      if (d.categories?.length) {
        // Same idea as accounts.mode above: a backup taken before
        // categories_type_check existed can carry a word-form type ("expense",
        // written by the old onboarding budgets step). Map it to its code, and
        // fall back to expense for anything unrecognisable, so the insert
        // doesn't trip the CHECK and abort the whole restore.
        const strippedCats = strip(adopt("categories", d.categories), userId).map((row) => {
          const raw = (row as { type?: unknown }).type;
          (row as { type: string }).type = normalizeCategoryType(raw) ?? "E";
          return row;
        });
        const inserted = await insertRowsReturningIds<number>(schema.categories, strippedCats);
        d.categories.forEach((old, i) => categoryIdMap.set(old.id as number, inserted[i]));
      }

      // Transactions and rules point at holdings by id, so the new ids are kept.
      const holdingIdMap = new Map<number, number>();
      const mapHolding = (oldId: unknown): number | null =>
        oldId == null ? null : holdingIdMap.get(oldId as number) ?? null;
      if (d.portfolioHoldings?.length) {
        // Issue #205 — capture inserted ids so we can dual-write the matching
        // holding_accounts pairings. Every aggregator (issue #25) JOINs through
        // holding_accounts on (holding_id, account_id, user_id); an inserted
        // holding without that pairing is silently invisible to the portfolio
        // page, get_portfolio_analysis, etc.
        // `securities` is not in the backup, so a backup's `securityId` points at
        // the SOURCE account's security rows. Restored into another account that
        // was a cross-tenant link (prod, 2026-11-07). Drop it: an unlinked holding
        // falls back to the legacy grouping, and the login backfill
        // (`backfillSecuritiesForUser`) links it to this user's own security.
        const stripped = strip(adopt("portfolioHoldings", d.portfolioHoldings), userId, { accountIdMap }).map((row) => ({
          ...row,
          accountId: (row.accountId ?? null) as number | null,
          securityId: null,
        }));
        const insertedIds = await insertRowsReturningIds<number>(schema.portfolioHoldings, stripped);
        d.portfolioHoldings.forEach((old, i) => holdingIdMap.set(old.id as number, insertedIds[i]));
        const insertedHoldings = insertedIds.map((id, i) => ({ id, accountId: stripped[i].accountId }));

        // Bulk-insert holding_accounts using the freshly-RETURNING-ed ids and
        // the already-remapped accountIds. Skip rows where accountId is null
        // (no pairing target). is_primary=true mirrors the legacy
        // portfolio_holdings.account_id column. qty=0/cost_basis=0 are CACHED
        // defaults — aggregators read live values from transactions.
        const haRows = insertedHoldings
          .filter((h): h is { id: number; accountId: number } => h.accountId != null)
          .map((h) => ({
            holdingId: h.id,
            accountId: h.accountId,
            userId,
            qty: 0,
            costBasis: 0,
            isPrimary: true,
          }));
        await insertRows(schema.holdingAccounts, haRows, { skipExisting: true });
        // Re-arm the login backfill so the next sign-in links the restored
        // holdings (it short-circuits once this marker is set).
        await db
          .update(schema.users)
          .set({ securitiesBackfilledAt: null })
          .where(eq(schema.users.id, userId));
      }

      // Phase 4 of import-modes refactor (2026-05-25) — restore
      // bank_upload_batches BEFORE bank_transactions so the upload_batch_id
      // FK target exists when bank_transactions inserts get remapped.
      const bankUploadBatchIdMap = new Map<string, string>();
      if (d.bankUploadBatches?.length) {
        const BATCH_SOURCES = new Set(["upload", "email", "connector"]);
        const BATCH_MODES = new Set(["simplified", "detailed"]);
        const remappedBatches = d.bankUploadBatches
          .map((row) => {
            const { id: _id, userId: _uid, accountId, source: rawSrc, mode: rawMode, templateId: _tpl, stagedImportId: _si, filename: rawFilename, encryptionTier: _tier, ...rest } = row;
            if (accountId == null) return null;
            const newAccountId = accountIdMap.get(accountId as number);
            if (newAccountId == null) {
              throw new RestoreDataError(
                `Backup bank_upload_batches references unknown accountId=${String(accountId)} — accounts section missing or inconsistent`,
              );
            }
            const src = typeof rawSrc === "string" && BATCH_SOURCES.has(rawSrc) ? rawSrc : "upload";
            const mode = typeof rawMode === "string" && BATCH_MODES.has(rawMode) ? rawMode : "detailed";
            return {
              ...rest,
              userId,
              accountId: newAccountId,
              source: src,
              mode,
              // FINLYNQ-120 - the backup ships filename as plaintext (export
              // decrypts it). Re-encrypt under the restoring user's DEK and force
              // user-tier, mirroring the bank_transactions restore below.
              filename:
                typeof rawFilename === "string" ? adoptText(dek, rawFilename, unreadable) || null : null,
              encryptionTier: "user",
              // template_id + staged_import_id are SET NULL on delete; we
              // drop them entirely on restore since template ids drift and
              // staged_imports rows aren't part of the backup payload today.
              templateId: null,
              stagedImportId: null,
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);
        if (remappedBatches.length > 0) {
          const inserted = await insertRowsReturningIds<string>(schema.bankUploadBatches, remappedBatches);
          let outIdx = 0;
          for (const old of d.bankUploadBatches) {
            if (old.accountId == null) continue;
            if (inserted[outIdx]) {
              bankUploadBatchIdMap.set(String(old.id), inserted[outIdx]);
            }
            outIdx++;
          }
        }
      }

      // Two-ledger refactor (2026-05-22) — restore bank_transactions BEFORE
      // transactions so the FK target exists when transactions.bank_transaction_id
      // is remapped through the bankTxIdMap below. Per-row remap mirrors the
      // transactions pattern: accountId is required (NULL would break the
      // unique index per CLAUDE.md "account_id precondition"), payee/note/tags/
      // account_name re-encrypt under user DEK, source coerces to the bank-
      // ledger subset of TransactionSource. UUIDs are remapped (gen_random_uuid()
      // default in the migration will assign fresh ones via .returning()).
      const bankTxIdMap = new Map<string, string>();
      if (d.bankTransactions?.length) {
        const BANK_LEDGER_SOURCES_RESTORE = new Set(["import", "connector", "backup_restore"]);
        // FINLYNQ-195 — ticker + securityName are investment-import capture columns
        // exported as plaintext; re-encrypt under the restoring user's DEK like
        // payee/note/tags/accountName.
        const BANK_TX_ENC_FIELDS = ["payee", "note", "tags", "accountName", "ticker", "securityName"] as const;
        const remapped = d.bankTransactions
          .map((row) => {
            const { id: _id, userId: _uid, accountId, source: rawSource, uploadBatchId: rawBatchId, ...rest } = row;
            if (accountId == null) return null;
            const newAccountId = accountIdMap.get(accountId as number);
            if (newAccountId == null) {
              throw new RestoreDataError(
                `Backup bank_transactions references unknown accountId=${String(accountId)} — accounts section missing or inconsistent`,
              );
            }
            const src =
              typeof rawSource === "string" && BANK_LEDGER_SOURCES_RESTORE.has(rawSource)
                ? rawSource
                : "backup_restore";
            // Phase 4 (2026-05-25) — remap upload_batch_id through the
            // batch-id map built above. Missing map entry → NULL (the FK
            // is ON DELETE SET NULL so this is the same end state as if
            // the batch was deleted).
            const newBatchId =
              typeof rawBatchId === "string" && bankUploadBatchIdMap.has(rawBatchId)
                ? bankUploadBatchIdMap.get(rawBatchId)!
                : null;
            // FINLYNQ-132 — source_filenames ships as PLAINTEXT in the portable
            // export (decrypted by the export route for cross-DEK portability).
            // Re-encrypt each element under the local user DEK so it lands at
            // rest as v1: ciphertext, matching the forced encryption_tier='user'.
            // A same-account backup may already carry v1: ciphertext; isEncrypted
            // guards against double-wrapping. Null/non-string elements are dropped.
            const rawFilenames = (rest as { sourceFilenames?: unknown }).sourceFilenames;
            const reEncFilenames: string[] = Array.isArray(rawFilenames)
              ? rawFilenames.flatMap((el) => {
                  if (typeof el !== "string" || el === "") return [];
                  const ct = adoptText(dek, el, unreadable);
                  return typeof ct === "string" && ct !== "" ? [ct] : [];
                })
              : [];
            const withFks: Row = {
              ...rest,
              userId,
              accountId: newAccountId,
              source: src,
              // Force encryption_tier='user' on restore — the operator is
              // restoring into an authenticated session with a DEK in scope,
              // and the original-tier may have been mid-upgrade in the
              // source DB. Re-encrypt under the local user DEK below.
              encryptionTier: "user",
              sourceFilenames: reEncFilenames,
              uploadBatchId: newBatchId,
            };
            for (const f of BANK_TX_ENC_FIELDS) withFks[f] = adoptText(dek, withFks[f], unreadable);
            return withFks;
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);
        if (remapped.length > 0) {
          const inserted = await insertRowsReturningIds<string>(schema.bankTransactions, remapped);
          // Walk parallel arrays — `remapped` skipped null-accountId rows so we
          // need an index that tracks the same skipping pattern on the source.
          let outIdx = 0;
          for (const old of d.bankTransactions) {
            if (old.accountId == null) continue;
            if (inserted[outIdx]) {
              bankTxIdMap.set(String(old.id), inserted[outIdx]);
            }
            outIdx++;
          }
        }
      }

      // Insert transactions, remapping FK references. Plaintext text fields are
      // encrypted at the boundary; `v1:` ciphertext from a same-account backup
      // passes through unchanged.
      //
      // C-5 (2026-05-07): an unmapped accountId/categoryId throws rather than
      // passing the raw id through. Mirrors the canonical `strip()` helper above
      // — silently writing the source DB's integer id risked attaching the
      // restored row to another tenant's account/category whose serial PK
      // happened to match.
      const txnIdMap = new Map<number, number>();
      if (d.transactions?.length) {
        const remapped = d.transactions.map(({ id: _id, userId: _uid, accountId, categoryId, bankTransactionId: rawBankTxId, portfolioHoldingId, relatedHoldingId, source: rawSource, ...rest }) => {
          // Issue #28: a backup that pre-dates the audit-fields migration has
          // no `source` per row — fall back to 'backup_restore'. Newer
          // backups round-trip the original surface (CSV-imported stays
          // 'import'). coerceSourceForRestore guards the CHECK constraint
          // from typo'd / corrupted JSON.
          let mappedAccountId: number | null;
          if (accountId == null) {
            mappedAccountId = null;
          } else {
            const newId = accountIdMap.get(accountId as number);
            if (newId == null) {
              throw new RestoreDataError(
                `Backup transaction references unknown accountId=${String(accountId)} — accounts section missing or inconsistent`,
              );
            }
            mappedAccountId = newId;
          }
          let mappedCategoryId: number | null;
          if (categoryId == null) {
            mappedCategoryId = null;
          } else {
            const newId = categoryIdMap.get(categoryId as number);
            if (newId == null) {
              throw new RestoreDataError(
                `Backup transaction references unknown categoryId=${String(categoryId)} — categories section missing or inconsistent`,
              );
            }
            mappedCategoryId = newId;
          }
          // Two-ledger refactor — remap bank_transaction_id via bankTxIdMap
          // (UUID → UUID). Pre-refactor backups have no column; the property
          // is absent and `mappedBankTxId` stays NULL (acceptable lineage
          // loss for old backups, same shape as pre-audit-trio rows).
          let mappedBankTxId: string | null = null;
          if (typeof rawBankTxId === "string" && rawBankTxId) {
            mappedBankTxId = bankTxIdMap.get(rawBankTxId) ?? null;
            // No throw on miss — the bank_transactions section may be absent
            // in older backups, in which case lineage is lost but the
            // transaction still restores correctly.
          }
          const withFks = {
            ...rest,
            userId,
            accountId: mappedAccountId,
            categoryId: mappedCategoryId,
            source: coerceSourceForRestore(rawSource),
            bankTransactionId: mappedBankTxId,
            // The source account's holding ids: passed through raw, every
            // restore of an account with investments failed on the foreign key
            // (or, on a shared server, pointed at someone else's holding).
            portfolioHoldingId: mapHolding(portfolioHoldingId),
            relatedHoldingId: mapHolding(relatedHoldingId),
          };
          return fromPortableRow("transactions", dek, withFks, unreadable);
        });
        const inserted = await insertRowsReturningIds<number>(schema.transactions, remapped);
        d.transactions.forEach((old, i) => txnIdMap.set(old.id as number, inserted[i]));

        // A position can be held in more accounts than the one on its own row.
        // Those pairings aren't in the file, but the trades show them, and a
        // holding without one is invisible in that account.
        const pairs = new Map<string, Row>();
        for (const t of remapped) {
          if (t.portfolioHoldingId == null || t.accountId == null) continue;
          pairs.set(`${t.portfolioHoldingId}:${t.accountId}`, {
            holdingId: t.portfolioHoldingId, accountId: t.accountId, userId, qty: 0, costBasis: 0, isPrimary: false,
          });
        }
        await insertRows(schema.holdingAccounts, [...pairs.values()], { skipExisting: true });

        // Dual-write retrofit (Phase 5, 2026-05-23) — every restored tx
        // whose `bank_transaction_id` FK was just set gets a matching
        // 'primary' row in `transaction_bank_links`. Covers pre-Phase-5
        // backups (no explicit join section) and stays idempotent with
        // the explicit `transactionBankLinks[]` section below for post-
        // Phase-5 backups (ON CONFLICT dedupes the primary rows).
        const primaryLinkRows = inserted
          .map((id, i) => ({
            id,
            bankId: (remapped[i] as { bankTransactionId?: string | null })
              .bankTransactionId,
          }))
          .filter((r): r is { id: number; bankId: string } =>
            typeof r.bankId === "string" && r.bankId.length > 0,
          )
          .map(({ id, bankId }) => ({
            userId,
            transactionId: id,
            bankTransactionId: bankId,
            linkType: "primary" as const,
            source: "backup_restore" as const,
          }));
        await insertRows(schema.transactionBankLinks, primaryLinkRows, { skipExisting: true });
      }

      // Insert explicit transaction_bank_links from the backup (Phase 5,
      // 2026-05-23). Pre-Phase-5 backups don't have this section — the
      // FK-derived primary rows above cover the primary links and there
      // are no extras to restore. Post-Phase-5 backups serialize the full
      // join table so M:N extras round-trip.
      interface BackupLinkRow {
        transactionId: number;
        bankTransactionId: string;
        linkType?: string;
        source?: string;
      }
      const backupLinks = (d as { transactionBankLinks?: BackupLinkRow[] })
        .transactionBankLinks;
      if (backupLinks?.length) {
        const remappedLinks = backupLinks
          .map((l) => {
            const newTxId = txnIdMap.get(l.transactionId);
            const newBankId = bankTxIdMap.get(l.bankTransactionId);
            if (newTxId == null || newBankId == null) return null;
            return {
              userId,
              transactionId: newTxId,
              bankTransactionId: newBankId,
              linkType: l.linkType === "primary" ? "primary" : "extra",
              source: "backup_restore" as const,
            };
          })
          .filter(
            (r): r is {
              userId: string;
              transactionId: number;
              bankTransactionId: string;
              linkType: "primary" | "extra";
              source: "backup_restore";
            } => r != null,
          );
        await insertRows(schema.transactionBankLinks, remappedLinks, { skipExisting: true });
      }

      // ─── Bank balance anchors (2026-05-24) ─────────────────────────────
      //
      // Pure additive — anchors carry only an account FK, so remap it via
      // accountIdMap and re-INSERT. Anchors without a remappable account
      // are dropped (their account isn't in this backup; orphan FK would
      // throw on the actual INSERT). ON CONFLICT (user, account, date) DO
      // NOTHING — running an import twice is harmless.
      interface BackupAnchorRow {
        accountId: number;
        date: string;
        balance: number;
        currency?: string;
        source?: string;
        sourceFilenames?: string[];
        uploadBatchId?: string | null;
      }
      const backupAnchors = (d as { bankDailyBalances?: BackupAnchorRow[] })
        .bankDailyBalances;
      if (backupAnchors?.length) {
        const remappedAnchors = backupAnchors
          .map((a) => {
            const newAccountId = accountIdMap.get(a.accountId);
            if (newAccountId == null) return null;
            // Phase 4 (2026-05-25) — remap upload_batch_id through the
            // batch-id map. Pre-Phase-4 backups don't carry the column.
            const newBatchId =
              typeof a.uploadBatchId === "string" && bankUploadBatchIdMap.has(a.uploadBatchId)
                ? bankUploadBatchIdMap.get(a.uploadBatchId)!
                : null;
            return {
              userId,
              accountId: newAccountId,
              date: a.date,
              balance: Number(a.balance),
              currency: a.currency ?? "CAD",
              // Pre-2026-05-24 backups have no source value; fall back
              // to 'backup_restore' (CHECK constraint accepts it).
              source: typeof a.source === "string" && a.source.length > 0
                ? a.source
                : "backup_restore",
              sourceFilenames: Array.isArray(a.sourceFilenames)
                ? a.sourceFilenames
                : [],
              uploadBatchId: newBatchId,
            };
          })
          .filter((r): r is NonNullable<typeof r> => r != null);
        await insertRows(schema.bankDailyBalances, remappedAnchors, { skipExisting: true });
      }

      // Insert transaction splits with remapped IDs (also encrypting text fields)
      //
      // C-5 (2026-05-07): unmapped FKs throw instead of silently inserting the
      // raw id from the source DB. A split without a mapped parent transaction
      // is silently dropped (the parent transaction wasn't in the backup) —
      // that's the only soft path; account/category misses are hard fails.
      if (d.transactionSplits?.length && txnIdMap.size > 0) {
        const remapped = d.transactionSplits
          .map(({ id: _id, transactionId, accountId, categoryId, ...rest }) => {
            const newTxnId = txnIdMap.get(transactionId as number);
            if (newTxnId == null) {
              // Parent transaction not in this backup — skip the orphan split.
              return null;
            }
            let mappedAccountId: number | null;
            if (accountId == null) {
              mappedAccountId = null;
            } else {
              const newId = accountIdMap.get(accountId as number);
              if (newId == null) {
                throw new RestoreDataError(
                  `Backup split references unknown accountId=${String(accountId)} — accounts section missing or inconsistent`,
                );
              }
              mappedAccountId = newId;
            }
            let mappedCategoryId: number | null;
            if (categoryId == null) {
              mappedCategoryId = null;
            } else {
              const newId = categoryIdMap.get(categoryId as number);
              if (newId == null) {
                throw new RestoreDataError(
                  `Backup split references unknown categoryId=${String(categoryId)} — categories section missing or inconsistent`,
                );
              }
              mappedCategoryId = newId;
            }
            const withFks = {
              ...rest,
              transactionId: newTxnId,
              accountId: mappedAccountId,
              categoryId: mappedCategoryId,
            };
            return fromPortableRow("transactionSplits", dek, withFks, unreadable);
          })
          .filter((s): s is Row => s !== null);
        await insertRows(schema.transactionSplits, remapped);
      }

      // FK-bearing tables MUST receive the IdMaps so cross-tenant references
      // can't sneak through (see strip()'s docblock for the failure mode).
      // Tables without accountId/categoryId pass an empty remap.
      if (d.budgets?.length) {
        await insertRows(schema.budgets, strip(d.budgets, userId, { categoryIdMap }));
      }
      if (d.budgetTemplates?.length) {
        await insertRows(schema.budgetTemplates, strip(d.budgetTemplates, userId, { categoryIdMap }));
      }
      if (d.loans?.length) {
        const rows = strip(adopt("loans", d.loans), userId, { accountIdMap }).map((row) => ({
          ...row,
          interestCategoryId:
            row.interestCategoryId == null ? null : categoryIdMap.get(row.interestCategoryId as number) ?? null,
        }));
        await insertRows(schema.loans, rows);
      }
      // Insert goals, capture old→new id map for `goal_accounts` restore.
      const goalIdMap = new Map<number, number>();
      if (d.goals?.length) {
        const inserted = await insertRowsReturningIds<number>(
          schema.goals,
          strip(adopt("goals", d.goals), userId, { accountIdMap }),
        );
        d.goals.forEach((old, i) => goalIdMap.set(old.id as number, inserted[i]));
      }
      // Issue #130 — multi-account goal links. Insert AFTER goals so goalIdMap
      // is populated. accountIdMap remap handles cross-tenant FK safety.
      if (d.goalAccounts?.length) {
        await insertRows(schema.goalAccounts, strip(d.goalAccounts, userId, { accountIdMap, goalIdMap }));
      }
      if (d.snapshots?.length) {
        await insertRows(schema.snapshots, strip(adopt("snapshots", d.snapshots), userId, { accountIdMap }));
      }
      if (d.targetAllocations?.length) {
        await insertRows(schema.targetAllocations, strip(d.targetAllocations, userId));
      }
      if (d.recurringTransactions?.length) {
        await insertRows(schema.recurringTransactions, strip(adopt("recurringTransactions", d.recurringTransactions), userId, { accountIdMap, categoryIdMap }));
      }
      if (d.subscriptions?.length) {
        await insertRows(schema.subscriptions, strip(adopt("subscriptions", d.subscriptions), userId, { accountIdMap, categoryIdMap }));
      }
      const idMaps = { accounts: accountIdMap, categories: categoryIdMap, holdings: holdingIdMap };
      if (d.transactionRules?.length) {
        // FINLYNQ-12 — pre-migration backups carry `isActive` as 0/1 (INTEGER);
        // post-migration the column is BOOLEAN. Coerce numeric values on import
        // so old backups keep restoring cleanly. `Boolean(0) === false`,
        // `Boolean(1) === true`; already-boolean values pass through unchanged.
        const stripped = strip(d.transactionRules, userId, { categoryIdMap }).map((row) => {
          if (Object.prototype.hasOwnProperty.call(row, "isActive")) {
            (row as { isActive: unknown }).isActive = Boolean((row as { isActive: unknown }).isActive);
          }
          return fromPortableRule(dek, row, idMaps, unreadable);
        });
        await insertRows(schema.transactionRules, stripped);
      }
      if (d.importTemplates?.length) {
        await insertRows(schema.importTemplates, strip(d.importTemplates, userId));
      }
      // Restore per-user FX overrides. Both `fxOverrides` (current shape) and
      // legacy `fxRates` (pre-2026-04-27 backups carrying user-pinned rate pairs)
      // are accepted. Legacy rows are converted to USD-anchored fx_overrides.
      if (d.fxOverrides?.length) {
        await insertRows(schema.fxOverrides, strip(adopt("fxOverrides", d.fxOverrides), userId));
      } else if (d.fxRates?.length) {
        const overrides: Array<{
          userId: string;
          currency: string;
          dateFrom: string;
          dateTo: string;
          rateToUsd: number;
          note: string;
        }> = [];
        for (const row of d.fxRates) {
          const r = row as { from_currency?: string; fromCurrency?: string; to_currency?: string; toCurrency?: string; date?: string; rate?: number };
          const from = (r.fromCurrency ?? r.from_currency ?? "").toUpperCase();
          const to = (r.toCurrency ?? r.to_currency ?? "").toUpperCase();
          const rate = typeof r.rate === "number" ? r.rate : 0;
          if (!from || !to || rate <= 0 || !r.date) continue;
          if (to === "USD") {
            overrides.push({ userId, currency: from, dateFrom: r.date, dateTo: r.date, rateToUsd: rate, note: "imported from legacy backup" });
          } else if (from === "USD") {
            overrides.push({ userId, currency: to, dateFrom: r.date, dateTo: r.date, rateToUsd: 1 / rate, note: "imported from legacy backup" });
          }
          // Cross-pair legacy rows (no USD side) are dropped — restore them
          // manually from the new override UI if needed.
        }
        if (overrides.length) {
          await db.insert(schema.fxOverrides).values(overrides);
        }
      }
      if (d.contributionRoom?.length) {
        await insertRows(schema.contributionRoom, strip(adopt("contributionRoom", d.contributionRoom), userId));
      }

      // FINLYNQ-219: AI guidance notes replace the account's own, but only when
      // the backup carries them (an older backup leaves the notes alone).
      if (Array.isArray(d.guidanceNotes)) {
        const notesResult = await replaceNotesFromBackup(userId, dek, d.guidanceNotes);
        if (!notesResult.ok) throw new RestoreDataError(notesResult.error);
      }

      // Settings: upsert by key
      if (d.settings?.length) {
        for (const row of d.settings) {
          const key = String(row.key);
          const value = fromPortableSetting(dek, key, String(row.value), idMaps);
          if (value === null) continue;
          await db
            .insert(schema.settings)
            .values({ key, value, userId })
            // `settings` has exactly ONE unique constraint: the composite PK
            // `settings_pkey (key, user_id)`. A key-only target matches no
            // constraint, so Postgres raises 42P10 on EVERY database — and this
            // was the LAST step of the restore, so the whole request 500'd (back
            // when the restore ran untransacted, that left every other table
            // already replaced).
            // `userId` is part of the conflict key, never something to overwrite.
            .onConflictDoUpdate({
              target: [schema.settings.key, schema.settings.userId],
              set: { value },
            })
            ;
        }
      }
    });

    invalidateUserTxCache(userId);
    // Every transaction was replaced, so all stored balance history is stale.
    // A full invalidation, not per-account markers: leftover markers would
    // scope the rebuild to a few accounts and leave the rest on old data.
    await markAllSnapshotsStale(userId);
    // Purchase lots aren't in the file; they are worked out from the trades.
    // The data is already saved, so a failure here must not read as a failed
    // restore: the Lot inspector can rebuild a position later.
    try {
      await buildLotsForUser(userId, dek);
    } catch (error) {
      await logApiError("POST", "/api/data/import", new Error(`lot rebuild after restore: ${restoreFailureSummary(error)}`), userId);
    }
    return NextResponse.json({ success: true, preview });
  } catch (error: unknown) {
    if (error instanceof RestoreDataError) {
      return NextResponse.json(
        { error: `${error.message}. Nothing was changed.` },
        { status: 400 },
      );
    }
    // Code, table and constraint only: a Drizzle "Failed query" message
    // carries the row params (amounts, dates), which must not reach the log.
    await logApiError("POST", "/api/data/import", new Error(`restore rolled back: ${restoreFailureSummary(error)}`), userId);
    return NextResponse.json(
      { error: "Restore failed. Nothing was changed." },
      { status: 500 },
    );
  }
}
