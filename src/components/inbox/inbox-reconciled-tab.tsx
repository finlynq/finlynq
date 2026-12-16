"use client";

/**
 * InboxReconciledTab — Reconciled tab body for /inbox.
 *
 * Read-only list of bank rows that already have a `transaction_bank_links`
 * row in the snapshot returned by /api/reconcile/suggestions.
 *
 * Two data sources, exactly one wins per render:
 *   1. `data` prop — passed by the parent when the Manual-lens Reconcile
 *      tab has already fetched the snapshot. Sharing it across tabs
 *      avoids a redundant fetch on Manual.
 *   2. `accountId` prop — used by the Approve-each lens (Phase 3) and
 *      Auto-pilot lens (Phase 4) where the sibling tabs don't pre-fetch
 *      this data. The component self-fetches /api/reconcile/suggestions
 *      and re-fetches whenever the accountId changes.
 *
 * Filters down to the rows where `linked.length > 0`.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Check, Inbox } from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import type { ReconcileData } from "./inbox-reconcile-tab";
import { AutoRuleBanner } from "./auto-rule-banner";

export function InboxReconciledTab({
  data,
  accountId,
  showAutoRuleBanner = false,
}: {
  data?: ReconcileData | null;
  accountId?: number;
  /** Phase 4 — render the "X rows auto-applied" banner on top of the
   *  reconciled list. Lit up by the Inbox page when lens === 'auto'. */
  showAutoRuleBanner?: boolean;
}) {
  const router = useRouter();
  const [fetched, setFetched] = useState<ReconcileData | null>(null);
  const [loading, setLoading] = useState(false);

  // Self-fetch when the parent doesn't pre-load the snapshot (Approve/Auto
  // lenses). `data` is preferred when present so Manual lens keeps the
  // lifted-up sharing optimization.
  useEffect(() => {
    if (data !== undefined || accountId == null) return;
    let cancelled = false;
    setLoading(true);
    fetch(`/api/reconcile/suggestions?accountId=${accountId}`)
      .then((r) => (r.ok ? r.json() : { success: false }))
      .then((body) => {
        if (cancelled) return;
        if (body?.success) setFetched(body.data as ReconcileData);
        else setFetched(null);
      })
      .catch(() => {
        if (cancelled) return;
        setFetched(null);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [data, accountId]);

  const effective = data ?? fetched;

  if (!effective) {
    return (
      <Card>
        <CardContent className="py-8 text-sm text-muted-foreground text-center">
          {loading ? "Loading…" : "No data."}
        </CardContent>
      </Card>
    );
  }
  // Rename so the rest of the function reads identically to the pre-refactor
  // version (which referenced `data` locally).
  const reconcileSnapshot = effective;

  // Each bank row may appear in `linked` more than once when the user
  // attached an "extra" link in addition to the primary FK row. Surface
  // each (bank, tx) pair as one reconciled-row entry for transparency.
  const rows = reconcileSnapshot.linked
    .map((l) => {
      const bank = reconcileSnapshot.bankTransactions[l.bankTransactionId];
      const tx = reconcileSnapshot.transactions[l.transactionId];
      if (!bank || !tx) return null;
      return { link: l, bank, tx };
    })
    .filter(
      (r): r is NonNullable<typeof r> => r !== null,
    )
    .sort((a, b) => b.bank.date.localeCompare(a.bank.date));

  const handleAutoRuleRowClick = (transactionId: number) => {
    // Navigate to /transactions filtered to this account so the user can
    // find + edit the rule-fired row. Hard navigation keeps the existing
    // edit flow intact; the inbox surface doesn't itself own a
    // TransactionDialog open-by-id path.
    router.push(`/transactions?focusId=${transactionId}`);
  };

  if (rows.length === 0) {
    return (
      <div className="space-y-3">
        {showAutoRuleBanner && accountId != null && (
          <AutoRuleBanner
            accountId={accountId}
            onRowClick={handleAutoRuleRowClick}
          />
        )}
        <Card>
          <CardContent className="py-12 text-center space-y-3">
            <Inbox className="h-10 w-10 text-muted-foreground mx-auto" />
            <div>
              <p className="text-sm font-medium">
                Nothing reconciled yet on this account
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Once you accept a suggestion or bulk-link rows on the Reconcile
                tab, they&apos;ll show up here.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {showAutoRuleBanner && accountId != null && (
        <AutoRuleBanner
          accountId={accountId}
          onRowClick={handleAutoRuleRowClick}
        />
      )}
      <p className="text-xs text-muted-foreground">
        Fully reconciled rows — in your bank ledger AND in your transaction
        history. {rows.length} link{rows.length === 1 ? "" : "s"}.
      </p>
      <div className="space-y-1.5">
        {rows.map(({ link, bank, tx }) => (
          <div
            key={`${link.transactionId}:${link.bankTransactionId}`}
            className="rounded-lg border bg-muted/20 px-4 py-2.5 opacity-90 hover:opacity-100 transition-opacity"
          >
            <div className="flex items-baseline gap-3 flex-wrap">
              <span className="text-xs font-mono text-muted-foreground w-24 shrink-0">
                {bank.date}
              </span>
              <span className="text-sm truncate flex-1 min-w-0">
                {bank.payee ?? tx.payee ?? "(no payee)"}
              </span>
              <Badge
                variant="outline"
                className="gap-1 text-[10px] font-mono uppercase border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
              >
                <Check className="h-2.5 w-2.5" />
                {link.linkType === "primary" ? "primary" : "extra"}
              </Badge>
              {tx.categoryName && (
                <Badge variant="secondary" className="text-[10px] font-mono">
                  {tx.categoryName}
                </Badge>
              )}
              <span
                className={`text-sm font-mono w-28 text-end shrink-0 ${
                  bank.amount < 0 ? "text-rose-500" : "text-emerald-500"
                }`}
              >
                {formatCurrency(bank.amount, bank.currency)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
