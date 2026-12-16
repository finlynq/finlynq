"use client";

/**
 * SimpleFIN pending charges (holds / not-yet-posted) — shared by Settings → Bank
 * feeds (every account) and the account page (one account, GH #421).
 *
 * Pending charges are a LIVE snapshot (`simplefin_pending_transactions`,
 * replaced on every sync) and are never booked as transactions: a hold can be
 * reversed or re-posted as a different charge, so it only reaches the ledger
 * once the bank posts it. Nothing here is counted in a balance or total.
 */

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Clock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/currency";
import { safeName } from "@/lib/safe-name";
import { balanceAfterPending, pendingSummary } from "@/lib/accounts/pending-summary";

export interface PendingCharge {
  accountId: number | null;
  accountName: string;
  fitId: string;
  date: string;
  amount: number;
  currency: string;
  payee: string | null;
  description: string | null;
  syncedAt: string;
}

/** Fetch the pending snapshot, all accounts or one. A failure reads as "none". */
export async function fetchPendingCharges(accountId?: number): Promise<PendingCharge[]> {
  const qs = accountId != null ? `?accountId=${accountId}` : "";
  try {
    const res = await fetch(`/api/settings/bank-feeds/simplefin/pending${qs}`);
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: { pending?: PendingCharge[] } };
    return json.data?.pending ?? [];
  } catch {
    return [];
  }
}

/** The rows. `showAccount` adds the account name under each payee. */
export function PendingChargesList({
  rows,
  showAccount = true,
}: {
  rows: PendingCharge[];
  showAccount?: boolean;
}) {
  const t = useTranslations("accounts.pending");
  return (
    <div className="rounded-xl border divide-y">
      {rows.map((p) => (
        <div
          key={`${p.accountId ?? "x"}-${p.fitId}`}
          className="flex items-center justify-between gap-3 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium truncate"><bdi>{safeName(p.payee, "charge", 0)}</bdi></p>
            <p className="text-xs text-muted-foreground truncate">
              {[p.date || null, showAccount ? p.accountName : null].filter(Boolean).join(" · ") ||
                t("fallbackLabel")}
            </p>
          </div>
          <span className="text-sm font-medium tabular-nums shrink-0 text-muted-foreground">
            {formatCurrency(p.amount, p.currency)}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * The account page's card: renders nothing until the account has at least one
 * pending charge (most accounts have no bank feed), and nothing on a failure.
 */
export function AccountPendingChargesCard({
  accountId,
  balance,
  currency,
}: {
  accountId: number;
  /** The account's current balance in its own currency, for "after pending". */
  balance?: number | null;
  currency?: string | null;
}) {
  const t = useTranslations("accounts.pending");
  const [rows, setRows] = useState<PendingCharge[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetchPendingCharges(accountId).then((r) => {
      if (!cancelled) setRows(r);
    });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (rows.length === 0) return null;

  // GH #497: how many and how much, and where the balance lands once they post.
  const { count, totals } = pendingSummary(rows);
  const after = balanceAfterPending(balance, currency, totals);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <Clock className="h-5 w-5" />
          </div>
          {/* GH #504: flex-1 so the title row spans the header and the total
              sits at the right edge, lined up with the amounts below. */}
          <div className="min-w-0 flex-1">
            <CardTitle className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-base">
              <span>{t("title", { count })}</span>
              <span className="ms-auto font-mono text-sm font-semibold tabular-nums">
                {t("total", { amount: totals.map((x) => formatCurrency(x.total, x.currency)).join(" + ") })}
              </span>
            </CardTitle>
            <CardDescription>
              {t("description")}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <PendingChargesList rows={rows} showAccount={false} />
        {after != null && currency && (
          <p className="mt-3 flex items-baseline justify-between gap-3 px-4 text-sm text-muted-foreground">
            <span>{t("balanceAfter")}</span>
            <span className="font-mono tabular-nums">{formatCurrency(after, currency)}</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
