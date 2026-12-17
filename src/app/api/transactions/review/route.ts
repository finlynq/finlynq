/**
 * /api/transactions/review — the "New" review list on the Transactions page
 * (GH #474). Rules: src/lib/transactions/review-inbox.ts; store:
 * src/lib/transactions/review-store.ts. The list itself is
 * GET /api/transactions?review=new.
 *
 *   GET  → { count, reviewedThrough, includeMcp, assistantCount }
 *          assistantCount (GH #533) = waiting assistant rows, counted even while hidden
 *   POST { ids: number[] }          → { marked }           mark these rows reviewed
 *   POST { all: true, upTo?: iso }  → { reviewedThrough }  mark everything shown reviewed
 *   POST { includeMcp: boolean }    → { includeMcp }       GH #519: MCP rows in the list or not
 */
import { z } from "zod";
import { apiHandler } from "@/lib/api-handler";
import {
  countAssistantRows,
  countNewTransactions,
  getReviewState,
  markAllReviewed,
  markTransactionsReviewed,
  setReviewIncludeMcp,
} from "@/lib/transactions/review-store";

export const dynamic = "force-dynamic";

export const GET = apiHandler({ auth: "auth" }, async ({ userId }) => {
  const state = await getReviewState(userId);
  const [count, assistantCount] = await Promise.all([
    countNewTransactions(userId, state),
    countAssistantRows(userId, state),
  ]);
  return {
    count,
    reviewedThrough: state.reviewedThrough,
    includeMcp: state.includeMcp,
    assistantCount,
  };
});

const body = z.union([
  z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000) }),
  z.object({ all: z.literal(true), upTo: z.string().datetime({ offset: true }).optional() }),
  z.object({ includeMcp: z.boolean() }),
]);

export const POST = apiHandler({ auth: "auth", body }, async ({ userId, body: b }) => {
  if ("ids" in b) return { marked: await markTransactionsReviewed(userId, b.ids) };
  if ("includeMcp" in b) return { includeMcp: await setReviewIncludeMcp(userId, b.includeMcp) };
  return { reviewedThrough: await markAllReviewed(userId, b.upTo) };
});
