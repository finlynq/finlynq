"use client";

/**
 * SuggestionCard — accept/reject line for a (transaction, bank row) pair
 * surfaced by the reconcile match engine, shown under its transaction.
 *
 * One pane row tall (`PANE_ROW`): BankPane leaves a gap of the same height
 * under the suggested bank row, so the rows below stay level on both sides.
 * The transaction is the row above, so only the bank side is spelled out.
 *
 * Accept persists the link via POST /api/reconcile/links; reject is local-only
 * (per-page Set of rejected pairs), matching the staging surface's
 * non-persistence pattern.
 */

import { Button } from "@/components/ui/button";
import { Check, X } from "lucide-react";
import { formatCurrency } from "@/lib/currency";

export interface SuggestionDisplay {
  transactionId: number;
  bankTransactionId: string;
  strategy: "exact_hash" | "fuzzy";
  score: number;
  reason: string;
  daysOff: number;
  amountDeltaAbs: number;
  bankDate: string;
  bankAmount: number;
  bankCurrency: string;
  bankPayee: string | null;
}

/** Tint of the suggestion line and of the gap beside it on the bank side. */
export const SUGGESTION_ROW_TINT = "bg-sky-500/10 hover:bg-sky-500/10";

export function SuggestionCard({
  suggestion,
  onAccept,
  onReject,
  busy,
}: {
  suggestion: SuggestionDisplay;
  onAccept: (s: SuggestionDisplay) => void;
  onReject: (s: SuggestionDisplay) => void;
  busy: boolean;
}) {
  const isExact = suggestion.strategy === "exact_hash";
  const bank = [
    suggestion.bankPayee || "—",
    suggestion.bankDate,
    formatCurrency(suggestion.bankAmount, suggestion.bankCurrency),
  ].join(" · ");
  return (
    <div className="flex items-center gap-2 px-2 text-xs">
      <span
        className="min-w-0 flex-1 truncate"
        title={isExact ? bank : `${bank} (score ${suggestion.score.toFixed(2)}: ${suggestion.reason})`}
      >
        <span className="font-semibold text-sky-700 dark:text-sky-300">
          {isExact ? "Exact match" : "Possible match"}
        </span>{" "}
        {bank}
      </span>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => onReject(suggestion)}
        className="h-7 text-xs text-muted-foreground hover:text-foreground"
      >
        <X className="h-3 w-3 mr-1" />
        Reject
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => onAccept(suggestion)}
        className="h-7 text-xs text-emerald-700 dark:text-emerald-400"
      >
        <Check className="h-3 w-3 mr-1" />
        Accept
      </Button>
    </div>
  );
}
