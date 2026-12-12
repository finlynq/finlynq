/**
 * POST /api/transactions/bulk — bulk operations on transactions
 *
 * Body: { action, ids, ...params }
 *
 * Actions:
 *   delete              — delete all transactions in ids[]
 *   update_category     — set categoryId for all ids[]
 *   update_account      — set accountId for all ids[]
 *   update_date         — set date for all ids[]
 *   update_note         — set note for all ids[]
 *   update_payee        — set payee for all ids[]
 *   update_tags         — set tags for all ids[]
 *
 * `delete` runs through the shared `deleteTransactionsCascade` chokepoint
 * (2026-07-30) — it used to be a bare `DELETE WHERE id IN (…)`, which orphaned
 * the other leg of every transfer / trade pair, left lot closures pointing at
 * deleted opens, and never stamped a snapshot-dirty marker.
 *
 * `update_account` and `update_date` REFUSE portfolio-op rows for the same
 * class of reason: re-pointing one leg of a linked pair at a different account
 * (or moving only one leg's date) silently breaks the paired-legs invariant,
 * and the single-row PUT already guards this. Use /portfolio/new?op=&editId=.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isoDateSchema } from "@/lib/schemas/iso-date";
import { requireAuth } from "@/lib/auth/require-auth";
import { requireEncryption } from "@/lib/auth/require-encryption";
import { encryptField } from "@/lib/crypto/envelope";
import { invalidateUser as invalidateUserTxCache } from "@/lib/mcp/user-tx-cache";
import { db, schema } from "@/db";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { validateBody, safeErrorMessage, logApiError } from "@/lib/validate";
import { verifyOwnership, OwnershipError } from "@/lib/verify-ownership";
import { deleteTransactionsCascade } from "@/lib/transactions/delete-cascade";
import { stampSnapshotDirtyForTxIds } from "@/lib/transactions/snapshot-dirty-for-tx";

const { transactions } = schema;

// Issue #28: every UPDATE site bumps updated_at = NOW() so the audit
// timestamp reflects the row's last mutation. Hoisted into a constant so
// re-using it in each switch arm reads as one chokepoint.
// GH #474 — a bulk edit also counts as reviewing those rows (the New list on
// the Transactions page); a row already marked keeps its first time.
const AUDIT_BUMP = {
  updatedAt: sql`NOW()`,
  reviewedAt: sql`COALESCE(${transactions.reviewedAt}, NOW())`,
} as const;

const bulkSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("delete"),
    ids: z.array(z.number()).min(1),
  }),
  z.object({
    action: z.literal("update_category"),
    ids: z.array(z.number()).min(1),
    categoryId: z.number(),
  }),
  z.object({
    action: z.literal("update_account"),
    ids: z.array(z.number()).min(1),
    accountId: z.number(),
  }),
  z.object({
    action: z.literal("update_date"),
    ids: z.array(z.number()).min(1),
    date: isoDateSchema,
  }),
  z.object({
    action: z.literal("update_note"),
    ids: z.array(z.number()).min(1),
    note: z.string(),
  }),
  z.object({
    action: z.literal("update_payee"),
    ids: z.array(z.number()).min(1),
    payee: z.string(),
  }),
  z.object({
    action: z.literal("update_tags"),
    ids: z.array(z.number()).min(1),
    tags: z.string(),
  }),
]);

export async function POST(request: NextRequest) {
  // Parse the body once so we can pick the right auth guard. Text-field
  // actions need the DEK; ID/number-only actions don't.
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = validateBody(body, bulkSchema);
  if (parsed.error) return parsed.error;

  const needsDek =
    parsed.data.action === "update_note" ||
    parsed.data.action === "update_payee" ||
    parsed.data.action === "update_tags";

  let userId: string;
  let dek: Buffer | null = null;
  if (needsDek) {
    const encAuth = await requireEncryption(request);
    if (!encAuth.ok) return encAuth.response;
    userId = encAuth.userId;
    dek = encAuth.dek;
  } else {
    const baseAuth = await requireAuth(request);
    if (!baseAuth.authenticated) return baseAuth.response;
    userId = baseAuth.context.userId;
  }

  try {
    const { action, ids } = parsed.data;

    // Cross-tenant FK guard (H-1) — `update_category` and `update_account`
    // re-point the FK on every selected row. Without verification, the new
    // FK could belong to another user, attaching their account/category to
    // the caller's transactions on every aggregator/report.
    if (action === "update_category") {
      await verifyOwnership(userId, { categoryIds: [parsed.data.categoryId] });
    } else if (action === "update_account") {
      await verifyOwnership(userId, { accountIds: [parsed.data.accountId] });
    }

    // Re-pointing a linked / portfolio-op row's ACCOUNT or DATE in bulk moves
    // one leg without its sibling: the pair stops summing to zero across the
    // two accounts, and a date move desynchronizes lot ordering. The single-row
    // surfaces route these edits through /portfolio/new?op=&editId=, which
    // rewrites the whole pair. Refuse here rather than silently corrupting.
    if (action === "update_account" || action === "update_date") {
      const linked = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            inArray(transactions.id, ids),
            or(
              isNotNull(transactions.portfolioHoldingId),
              isNotNull(transactions.tradeLinkId),
              isNotNull(transactions.linkId),
              isNotNull(transactions.swapLinkId),
            ),
          ),
        );
      if (linked.length > 0) {
        const blockedIds = linked.map((r) => r.id);
        return NextResponse.json(
          {
            error:
              `${blockedIds.length} of the selected transaction(s) belong to a transfer, trade or ` +
              `portfolio operation. Changing only one leg's ${action === "update_account" ? "account" : "date"} ` +
              `would break the paired rows — edit them individually instead.`,
            code: "portfolio_bulk_edit_refused",
            blockedIds,
          },
          { status: 409 },
        );
      }
    }

    // All operations are scoped to the user's own transactions
    switch (action) {
      case "delete": {
        // Shared chokepoint — link-sibling cascade, portfolio edit-guard, lot
        // reversal, one-statement delete, snapshot-dirty markers, tx-cache
        // invalidation. The whole cascade runs in one DB transaction.
        const outcome = await deleteTransactionsCascade(userId, ids, { setAsideAutoBankRows: true });
        if (!outcome.ok) {
          if (outcome.reason === "not_found") {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
          }
          return NextResponse.json(
            {
              error: outcome.message,
              code: "portfolio_edit_blocked",
              blockingClosureTxIds: outcome.blockingClosureTxIds,
            },
            { status: 409 },
          );
        }
        // `affected` counts what was actually removed (cascade included), not
        // what the caller listed.
        return NextResponse.json({
          success: true,
          affected: outcome.deletedIds.length,
          deletedIds: outcome.deletedIds,
          cascaded: outcome.cascaded,
        });
      }

      case "update_category":
        await db
          .update(transactions)
          .set({ categoryId: parsed.data.categoryId, ...AUDIT_BUMP })
          .where(and(inArray(transactions.id, ids), eq(transactions.userId, userId)))
          ;
        break;

      case "update_account":
        // Balance history is stale on the OLD account and the new one.
        await stampSnapshotDirtyForTxIds(userId, ids);
        await db
          .update(transactions)
          .set({ accountId: parsed.data.accountId, ...AUDIT_BUMP })
          .where(and(inArray(transactions.id, ids), eq(transactions.userId, userId)))
          ;
        await stampSnapshotDirtyForTxIds(userId, ids);
        break;

      case "update_date":
        // Stale from the earlier of the old and the new date.
        await stampSnapshotDirtyForTxIds(userId, ids);
        await db
          .update(transactions)
          .set({ date: parsed.data.date, ...AUDIT_BUMP })
          .where(and(inArray(transactions.id, ids), eq(transactions.userId, userId)))
          ;
        await stampSnapshotDirtyForTxIds(userId, ids);
        break;

      case "update_note":
        await db
          .update(transactions)
          .set({ note: encryptField(dek!, parsed.data.note), ...AUDIT_BUMP })
          .where(and(inArray(transactions.id, ids), eq(transactions.userId, userId)))
          ;
        break;

      case "update_payee":
        await db
          .update(transactions)
          .set({ payee: encryptField(dek!, parsed.data.payee), ...AUDIT_BUMP })
          .where(and(inArray(transactions.id, ids), eq(transactions.userId, userId)))
          ;
        break;

      case "update_tags":
        await db
          .update(transactions)
          .set({ tags: encryptField(dek!, parsed.data.tags), ...AUDIT_BUMP })
          .where(and(inArray(transactions.id, ids), eq(transactions.userId, userId)))
          ;
        break;
    }

    invalidateUserTxCache(userId);
    return NextResponse.json({ success: true, affected: ids.length });
  } catch (error) {
    if (error instanceof OwnershipError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    await logApiError("POST", "/api/transactions/bulk", error, userId);
    return NextResponse.json(
      { error: safeErrorMessage(error, "Bulk operation failed") },
      { status: 500 }
    );
  }
}
