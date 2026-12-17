"use client";

/**
 * SplitBadge: "Split (N)" in the Category column for a split transaction
 * (feedback #37), with its split rows on hover. It takes the place of the
 * transaction's own category, which only covers part of the money once it is
 * split. The rows come with the list (`GET /api/transactions` → `splits`), so
 * there is no request per row.
 */

import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { formatCurrency } from "@/lib/currency";
import { Scissors } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Transaction } from "../_types";

export function SplitBadge({ splits, currency }: { splits: NonNullable<Transaction["splits"]>; currency: string }) {
  const tr = useTranslations("transactions");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className="inline-flex"
            aria-label={tr("table.splitCountAria", { count: splits.length })}
          />
        }
      >
        <Badge variant="outline" className="text-xs gap-1 border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-300">
          <Scissors className="h-3 w-3" aria-hidden="true" />
          {tr("table.splitCount", { count: splits.length })}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        <div className="space-y-0.5">
          {splits.map((s, i) => (
            <div key={i} className="flex justify-between gap-4">
              <bdi>{s.categoryName ?? tr("table.splitNoCategory")}</bdi>
              <span className="font-mono">{formatCurrency(s.amount, currency)}</span>
            </div>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
