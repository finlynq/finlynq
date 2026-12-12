"use client";

import { useSearchParams } from "next/navigation";
import { readReturnTo } from "@/lib/navigation/return-to";

/**
 * GH #512 — the page this one was opened from (`?returnTo=`), or null.
 * Same-origin paths only (`readReturnTo`). The portfolio operation forms use
 * it for Cancel (fallback `/portfolio/new`) and after Save (fallback
 * `/transactions`, via `useBankRowPrefill`'s `finish` where the form has one).
 */
export function useReturnTo(): string | null {
  return readReturnTo(useSearchParams());
}
