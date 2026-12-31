"use client";

/**
 * GH #474 — the New review list's count and actions for the Transactions
 * page. The rows themselves come from useTransactions with `review: true`
 * (GET /api/transactions?review=new); this hook owns the chip count and the
 * two writes (POST /api/transactions/review).
 */

import { useCallback } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import { jsonFetcher, swrListOptions } from "@/lib/swr";

const KEY = "/api/transactions/review";

type ReviewResponse = {
  success?: boolean;
  data?: { count: number; reviewedThrough: string; includeMcp?: boolean; assistantCount?: number };
};

/** Re-read the New count from anywhere (after an edit, an import...). Never rejects. */
export async function refreshReviewCount(): Promise<void> {
  try {
    await globalMutate(KEY);
  } catch {
    // The last count stays on screen.
  }
}

export function useReviewInbox(enabled: boolean) {
  // Re-read on window focus: an assistant usually records rows from another
  // app, and the "N from assistants" badge should show them on return (the
  // count is one small query).
  const { data } = useSWR<ReviewResponse>(enabled ? KEY : null, jsonFetcher, {
    ...swrListOptions,
    revalidateOnFocus: true,
  });

  const post = useCallback(async (body: unknown): Promise<boolean> => {
    try {
      const res = await fetch(KEY, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return res.ok;
    } finally {
      // Resolve with the new count already in (GH #543).
      await refreshReviewCount();
    }
  }, []);

  const markReviewed = useCallback((ids: number[]) => post({ ids }), [post]);
  /** `upTo` = the newest arrival on screen, so rows that arrive after the click stay new. */
  const markAllReviewed = useCallback(
    (upTo: string | null) => post(upTo ? { all: true, upTo } : { all: true }),
    [post],
  );

  /** GH #519: show or hide rows an AI assistant recorded over MCP. */
  const setIncludeMcp = useCallback((includeMcp: boolean) => post({ includeMcp }), [post]);

  return {
    count: data?.data?.count ?? 0,
    // Default on, same as the server.
    includeMcp: data?.data?.includeMcp ?? true,
    /** GH #533: waiting assistant rows, counted even while the list hides them. */
    assistantCount: Number(data?.data?.assistantCount ?? 0),
    markReviewed,
    markAllReviewed,
    setIncludeMcp,
  };
}
