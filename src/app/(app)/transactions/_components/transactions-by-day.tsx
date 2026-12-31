"use client";

/**
 * "By day" view of the Transactions page (GH #465): the same filtered, paged
 * rows as the List view, grouped under one header per day. Each header shows
 * the day's transaction count and its income / spending / net, totalled over
 * the WHOLE day under the current filters (GET /api/transactions?dayTotals=1,
 * see lib/transactions/day-totals.ts), so a day that runs onto the next page
 * shows the same full total on both pages. Clicking a row opens the same edit
 * flow as the List view.
 */

import { flowArrow } from "@/lib/i18n/format-locale";
import { useMemo, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { AccountAvatar, useAccountLogos } from "@/components/accounts/account-logo";
import { PayeeAvatar, usePayeeLogos } from "@/components/payees/payee-logo";
import { formatCurrency } from "@/lib/currency";
import { formatAccountLabel } from "@/lib/account-label";
import {
  formatDayHeading,
  groupTransactionsByDay,
  signedMoney,
  sumDayTotals,
  type DayTotal,
  type DayTotalsPayload,
} from "@/lib/transactions/by-day";
import { ChevronDown, ChevronRight, Link2, Receipt } from "lucide-react";
import { getCategoryBadgeClass } from "./transaction-table";
import { SplitBadge } from "./split-badge";
import type { Transaction } from "../_types";
import { useTranslations } from "next-intl";

/** "In +$1,200.00 · Out −$84.10 · Net +$1,115.90", leaving out what is zero. */
function MoneyParts({ income, spending, currency }: { income: number; spending: number; currency: string }) {
  const tr = useTranslations("transactions");
  const parts: ReactNode[] = [];
  if (income !== 0) {
    parts.push(
      <span key="in" className="text-emerald-600 dark:text-emerald-400">
        {tr("byDay.in", { amount: signedMoney(income, currency) })}
      </span>,
    );
  }
  if (spending > 0) {
    parts.push(
      <span key="out" className="text-rose-600 dark:text-rose-400">
        {tr("byDay.out", { amount: signedMoney(-spending, currency) })}
      </span>,
    );
  } else if (spending < 0) {
    // Refunds outweighed purchases that day: say so instead of "Out +$X".
    parts.push(
      <span key="out" className="text-emerald-600 dark:text-emerald-400">
        {tr("byDay.refunds", { amount: signedMoney(-spending, currency) })}
      </span>,
    );
  }
  if (income !== 0 && spending !== 0) {
    parts.push(
      <span key="net" className="font-semibold text-foreground">
        {tr("byDay.net", { amount: signedMoney(income - spending, currency) })}
      </span>,
    );
  }
  if (parts.length === 0) return null;
  return (
    <>
      {parts.map((p, i) => (
        <span key={i} className="whitespace-nowrap">
          <span className="mx-1.5 text-muted-foreground/60" aria-hidden>·</span>
          {p}
        </span>
      ))}
    </>
  );
}

function ByDaySkeleton() {
  return (
    <div className="space-y-4">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="rounded-xl border border-border/50 bg-card">
          <div className="h-10 border-b border-border/50 bg-muted/40 rounded-t-xl" />
          {Array.from({ length: 3 }).map((__, j) => (
            <div key={j} className="flex items-center gap-3 px-4 py-3">
              <div className="h-6 w-6 rounded bg-muted animate-pulse" />
              <div className="h-4 w-40 rounded bg-muted animate-pulse" />
              <div className="h-4 w-20 rounded bg-muted animate-pulse ms-auto" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function TransactionsByDay({
  loading,
  txns,
  dayTotals,
  sortAscending,
  sortOverridden,
  onEdit,
  showTags = false,
  onTagClick,
}: {
  loading: boolean;
  /** The current page of rows, already in date order. */
  txns: Transaction[];
  /** Whole-day totals for the days on this page; null while loading or unavailable. */
  dayTotals: DayTotalsPayload | null;
  /** The user sorted by date, oldest first. */
  sortAscending: boolean;
  /** The user had a non-date sort, which this view sets aside. */
  sortOverridden: boolean;
  onEdit: (t: Transaction) => void;
  /** GH #534: show each row's tags, when the Tags column is on in "Visible columns". */
  showTags?: boolean;
  /** Filter the list by a tag (a click on its chip), as in the List view. */
  onTagClick?: (tag: string) => void;
}) {
  const { versions: logoVersions } = useAccountLogos();
  const { logoFor } = usePayeeLogos();
  const tr = useTranslations("transactions");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const groups = useMemo(() => groupTransactionsByDay(txns), [txns]);
  const totalsByDate = useMemo(() => {
    const map = new Map<string, DayTotal>();
    for (const d of dayTotals?.days ?? []) map.set(d.date, d);
    return map;
  }, [dayTotals]);
  const currency = dayTotals?.displayCurrency ?? "USD";
  const pageDays = useMemo(
    () => groups.map((g) => totalsByDate.get(g.date)).filter((d): d is DayTotal => d != null),
    [groups, totalsByDate],
  );
  const pageSum = sumDayTotals(pageDays);

  if (loading && txns.length === 0) return <ByDaySkeleton />;
  if (txns.length === 0) {
    return (
      <div className="rounded-xl border border-border/50 bg-card">
        <EmptyState
          icon={Receipt}
          title={tr("byDay.emptyTitle")}
          description={tr("byDay.emptyDescription")}
          action={{ label: tr("table.importData"), href: "/import" }}
        />
      </div>
    );
  }

  const toggle = (date: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {tr("byDay.groupedBy", { order: sortAscending ? "oldest" : "newest" })}
        {sortOverridden && ` ${tr("byDay.sortOverridden")}`}
        {" "}{tr("byDay.totalsNote", { currency })}
      </p>

      {groups.map((g) => {
        const day = totalsByDate.get(g.date);
        const count = day?.count ?? g.rows.length;
        const isCollapsed = collapsed.has(g.date);
        const onOtherPages = count - g.rows.length;
        return (
          <section key={g.date} className="rounded-xl border border-border/50 bg-card" aria-label={formatDayHeading(g.date)}>
            <button
              type="button"
              onClick={() => toggle(g.date)}
              aria-expanded={!isCollapsed}
              className={`sticky top-0 z-10 flex w-full items-start gap-2 bg-muted/90 px-3 py-2 text-start text-sm backdrop-blur supports-[backdrop-filter]:bg-muted/75 sm:px-4 ${isCollapsed ? "rounded-xl" : "rounded-t-xl border-b border-border/50"}`}
            >
              {isCollapsed ? (
                <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 leading-6">
                <span className="font-semibold">{formatDayHeading(g.date)}</span>
                <span className="whitespace-nowrap">
                  <span className="mx-1.5 text-muted-foreground/60" aria-hidden>·</span>
                  <span className="text-muted-foreground">
                    {tr("byDay.count", { count })}
                    {onOtherPages > 0 && ` ${tr("byDay.onThisPage", { count: g.rows.length })}`}
                  </span>
                </span>
                {day && <MoneyParts income={day.income} spending={day.spending} currency={currency} />}
              </span>
            </button>

            {!isCollapsed && (
              <ul className="divide-y divide-border/50">
                {g.rows.map((t) => {
                  const enteredAmt = t.enteredAmount ?? t.amount;
                  const enteredCcy = t.enteredCurrency ?? t.currency;
                  const accountLabel = formatAccountLabel({ name: t.accountName, alias: t.accountAlias, type: t.accountType });
                  const payeeLogo = logoFor(t.payee);
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => onEdit(t)}
                        className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-muted/30 focus-visible:bg-muted/40 focus-visible:outline-none sm:px-4"
                      >
                        {payeeLogo ? (
                          // GH #539: the payee's icon leads, the account's sits on its corner.
                          <span className="relative shrink-0">
                            <PayeeAvatar name={t.payee} logo={payeeLogo} className="h-7 w-7 rounded-md text-xs" />
                            <AccountAvatar
                              accountId={t.accountId}
                              name={t.accountName}
                              logoVersion={logoVersions[t.accountId]}
                              className="absolute -bottom-1 -end-1 h-3.5 w-3.5 rounded-sm text-[8px] outline-2 outline-background"
                              letterClassName="bg-muted text-muted-foreground"
                            />
                          </span>
                        ) : (
                          <AccountAvatar
                            accountId={t.accountId}
                            name={t.accountName}
                            logoVersion={logoVersions[t.accountId]}
                            className="h-7 w-7 rounded-md text-xs"
                            letterClassName="bg-muted text-muted-foreground"
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {t.payee || t.portfolioHolding || t.note ? <bdi>{t.payee || t.portfolioHolding || t.note}</bdi> : tr("byDay.noPayee")}
                          </span>
                          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                            {t.splits && t.splits.length > 0 ? (
                              <SplitBadge splits={t.splits} currency={t.currency} />
                            ) : t.categoryName ? (
                              <Badge variant="outline" className={`shrink-0 text-[10px] ${getCategoryBadgeClass(t.categoryType)}`}>
                                <bdi>{t.categoryName}</bdi>
                              </Badge>
                            ) : (
                              <span className="shrink-0 italic">{tr("byDay.uncategorized")}</span>
                            )}
                            {t.linkId && <Link2 className="h-3 w-3 shrink-0 text-sky-500" aria-label={tr("table.linkedTransaction")} />}
                            <bdi className="truncate">{accountLabel}</bdi>
                            {showTags && t.tags && (
                              <span className="flex min-w-0 shrink items-center gap-1 overflow-hidden">
                                {t.tags.split(",").map((raw) => raw.trim()).filter(Boolean).map((tagValue) => (
                                  // A span, not a button: the whole row is already a button.
                                  <span
                                    key={tagValue}
                                    onClick={(e) => {
                                      if (!onTagClick) return;
                                      e.stopPropagation();
                                      onTagClick(tagValue);
                                    }}
                                    title={onTagClick ? tr("table.filterByTag", { tag: tagValue }) : undefined}
                                    className="inline-flex shrink-0 items-center rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0 font-mono text-[10px] text-sky-700 hover:border-sky-400 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300 dark:hover:bg-sky-900"
                                  >
                                    <bdi>{tagValue}</bdi>
                                  </span>
                                ))}
                              </span>
                            )}
                          </span>
                        </span>
                        {t.splitMatchAmount != null ? (
                          // Filtered by category: the split's part first, then the whole (feedback #37).
                          <span className={`shrink-0 text-end font-mono text-sm font-semibold ${t.splitMatchAmount >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                            <span className="block">{formatCurrency(t.splitMatchAmount, t.currency)}</span>
                            <span className="block text-[10px] font-normal text-muted-foreground">
                              {tr("table.splitPartOf", { total: formatCurrency(t.amount, t.currency) })}
                            </span>
                          </span>
                        ) : (
                        <span className={`shrink-0 text-end font-mono text-sm font-semibold ${t.amount >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                          <span className="block">{formatCurrency(enteredAmt, enteredCcy)}</span>
                          {enteredCcy !== t.currency && (
                            <span className="block text-[10px] font-normal text-muted-foreground">
                              {flowArrow()} {formatCurrency(t.amount, t.currency)}
                            </span>
                          )}
                        </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}

      {pageDays.length > 1 && (
        <div className="rounded-xl border border-dashed border-border/70 px-3 py-2 text-sm sm:px-4">
          <span className="font-medium">
            {tr("byDay.daysOnPage", { count: pageDays.length })}
          </span>
          <span className="whitespace-nowrap">
            <span className="mx-1.5 text-muted-foreground/60" aria-hidden>·</span>
            <span className="text-muted-foreground">
              {tr("byDay.count", { count: pageSum.count })}
            </span>
          </span>
          <MoneyParts income={pageSum.income} spending={pageSum.spending} currency={currency} />
        </div>
      )}
    </div>
  );
}
