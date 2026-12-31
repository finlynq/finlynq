"use client";

/**
 * The bar above the New review list (GH #474): what is on the list, the
 * "Include rows added by AI assistants" setting (GH #519) and Mark all
 * reviewed.
 *
 * GH #543: the setting, its count and the rows come from two requests. While a
 * toggle is being saved the bar keeps the sentence it had and shows the box as
 * the user left it, and moves to the new state once both answers are in, so no
 * in-between text flashes.
 */

import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Summary = { count: number; includeMcp: boolean };

export function ReviewToolbar({
  total,
  hasRows,
  includeMcp,
  assistantCount,
  setIncludeMcp,
  reloadRows,
  onMarkAllReviewed,
}: {
  /** Rows on the whole list, not just this page. */
  total: number;
  hasRows: boolean;
  includeMcp: boolean;
  assistantCount: number;
  /** Save the setting; resolves once this bar's own numbers are re-read. */
  setIncludeMcp: (next: boolean) => Promise<boolean>;
  /** Refetch the list; resolves once the new rows are in. */
  reloadRows: () => Promise<void>;
  onMarkAllReviewed: () => void | Promise<void>;
}) {
  const tr = useTranslations("transactions");
  // Set while a toggle is in flight.
  const [pending, setPending] = useState<{ checked: boolean; summary: Summary | null } | null>(null);
  const [error, setError] = useState("");

  const current: Summary | null = hasRows ? { count: total, includeMcp } : null;
  const summary = pending ? pending.summary : current;

  async function toggle(checked: boolean) {
    if (pending) return;
    setPending({ checked, summary: current });
    setError("");
    try {
      if (await setIncludeMcp(checked)) await reloadRows();
      else setError(tr("review.saveSettingError"));
    } catch {
      setError(tr("review.saveSettingError"));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-4 py-2.5 text-sm">
      {summary ? (
        <span className="text-muted-foreground">
          {tr("review.summary", { count: summary.count, mcp: summary.includeMcp ? "yes" : "no" })}
        </span>
      ) : null}
      {/* GH #533: `ms-auto` pins this group to the end of its line, even when
          it wraps onto a line of its own, so ticking the box never moves it. */}
      <div className="ms-auto flex flex-wrap items-center gap-3">
        {/* GH #519: rows an assistant recorded over MCP; on by default. */}
        <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={pending ? pending.checked : includeMcp}
            disabled={pending !== null}
            onChange={(e) => void toggle(e.target.checked)}
          />
          {tr("review.includeMcp")}
          {/* GH #533: say assistant rows are waiting, above all while they're hidden. */}
          {assistantCount > 0 && (
            <Badge variant="secondary" className="font-normal">
              {tr("review.assistantCount", { count: assistantCount })}
            </Badge>
          )}
        </label>
        {error && <span className="text-destructive">{error}</span>}
        {/* Always rendered (disabled when empty) so the toolbar keeps its shape. */}
        <Button size="sm" variant="outline" disabled={!hasRows} onClick={() => void onMarkAllReviewed()}>
          <CheckCheck className="h-4 w-4" /> {tr("review.markAllReviewed")}
        </Button>
      </div>
    </div>
  );
}
