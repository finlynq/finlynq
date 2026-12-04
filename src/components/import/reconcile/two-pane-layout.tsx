"use client";

/**
 * TwoPaneLayout — side-by-side container for the FilePane (right) +
 * DbPane (left) on /import/pending (FINLYNQ-56).
 *
 * When there is room for both, the panes sit side-by-side with the DB pane
 * (existing transactions) on the left and the File pane (staged rows) on
 * the right — matching the user's mental model of "what I had → what
 * the bank sent." Otherwise the layout stacks (DB on top). "Room" is the
 * width of this container, not of the window: the sidebar takes a share, and
 * two panes squeezed in next to it cut their rows off.
 *
 * The panes are equal-width columns; the parent owns each pane's
 * internal scroll. No content-clipping happens here — long lists scroll
 * within their pane to keep the action bar above the fold.
 */

import type { ReactNode } from "react";

export function TwoPaneLayout({
  leftLabel,
  left,
  rightLabel,
  right,
  rightWide = false,
}: {
  leftLabel: ReactNode;
  left: ReactNode;
  rightLabel: ReactNode;
  right: ReactNode;
  /** When true, the right pane gets ~60% of the width instead of an even
   *  50/50 split — used by the investment reconcile view whose bank ledger
   *  carries extra Ticker / Security / Qty columns that don't fit at 50%. */
  rightWide?: boolean;
}) {
  return (
    <div className="@container">
      <div
        className={`grid grid-cols-1 gap-4 ${
          rightWide
            ? "@[58rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
            : "@[58rem]:grid-cols-2"
        }`}
      >
        <section className="flex flex-col min-h-0 min-w-0">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {leftLabel}
            </h2>
          </div>
          <div className="flex-1 min-h-0 border rounded-lg bg-card overflow-hidden @container/pane">
            {left}
          </div>
        </section>
        <section className="flex flex-col min-h-0 min-w-0">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {rightLabel}
            </h2>
          </div>
          <div className="flex-1 min-h-0 border rounded-lg bg-card overflow-hidden @container/pane">
            {right}
          </div>
        </section>
      </div>
    </div>
  );
}
