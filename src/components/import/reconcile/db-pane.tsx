"use client";

/**
 * DbPane — left pane of the /import/pending two-pane UI.
 *
 * Renders the user's continuous bank-side ledger (`bank_transactions`) for
 * the currently-selected account. Powered by `GET /api/import/bank-ledger`
 * (2026-05-22 two-ledger refactor) — previously this pane showed live
 * `transactions` in a ±7-day window via /api/transactions/reconciliation;
 * post-refactor we show the full bank-side history so the user sees
 * "continuous statement from the bank side" alongside the new upload on
 * the right.
 *
 * Each row surfaces:
 *   - the linked system-side transaction's id when present (rendered as
 *     "Matches #X"); bank-only rows whose transaction was deleted display
 *     without it,
 *   - a "linked to staged #X" indicator when the current upload's staged
 *     row was manually linked to this bank row's system-side transaction,
 *   - a "flagged" badge when `transaction_reconciliation_flags` carries a
 *     `missing_from_statement` row,
 *   - amount + decoded payee + decoded category name (when linked tx).
 */

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/currency";
import { matchRowClass, type PaneMatchStatus } from "./match-status";
import { PANE_FLEX_CELL, PANE_ROW_TWO_LINE } from "./pane-table";

export interface DbTransactionRow {
  /**
   * Unique row identifier. Post the two-ledger refactor (2026-05-22) this
   * is the `bank_transactions.id` UUID — bank-side rows are the source of
   * truth for the pane. Pre-refactor consumers that key on a numeric
   * transactions.id should use `linkedTransactionId` instead.
   */
  id: string;
  /** UUID of the bank-ledger row this entry came from. Always present. */
  bankTransactionId: string;
  /**
   * `transactions.id` of the live system-side transaction linked to this
   * bank row. NULL when the bank ledger has the row but no transaction
   * currently references it (user deleted the transaction after approval).
   */
  linkedTransactionId: number | null;
  date: string;
  amount: number;
  currency: string;
  payee: string | null;
  category: string | null;
  note: string | null;
  txType: "E" | "I" | "R" | "T" | null;
  linkedStagedRowId: string | null;
  reconciliationFlag: { kind: string; note: string | null } | null;
  /** How many statements have included this row. Bumped on every re-import. */
  seenCount?: number;
  /**
   * End-of-day balance for this row's date, computed from the latest
   * bank_daily_balances anchor + cumulative sum of intervening amounts.
   * Same value appears on every row of a given date (server-side); the
   * pane renders it only on the FIRST row of each day in display order
   * to reduce noise (the "one balance per day" rule the user picked).
   * Null when the account has no anchor at all yet.
   */
  runningBalance?: number | null;
  /**
   * The actual loaded anchor for this row's date, when one exists in
   * `bank_daily_balances`. Surfaced alongside `runningBalance` so the
   * user can see "what the bank told us" vs "what we computed" on the
   * same row. Null when no anchor exists for this date.
   */
  anchorBalance?: number | null;
  anchorSource?: string | null;
}

export function DbPane({
  rows,
  loading,
  rowActions,
  header,
  onRowClick,
  highlightedBankIds,
  matchStatus,
}: {
  rows: DbTransactionRow[];
  loading: boolean;
  rowActions?: (row: DbTransactionRow) => React.ReactNode;
  header?: React.ReactNode;
  /** Click anywhere on a row body (not the action button / checkbox) —
   *  drives the cross-pane highlight UX (plan #5 Phase 3). */
  onRowClick?: (bankId: string) => void;
  /** Bank ids currently highlighted by a click-through. */
  highlightedBankIds?: ReadonlySet<string>;
  /** Persistent cross-pane match status per bank id (computePanePairing).
   *  'matched' = a file row covers it; 'only_ledger' = in-period, not in the
   *  file. Absent (out-of-window / no batch) → no tint. */
  matchStatus?: ReadonlyMap<string, PaneMatchStatus>;
}) {
  const t = useTranslations("import.pane");
  const tc = useTranslations("common");
  if (loading) {
    return (
      <>
        {header}
        <p className="p-6 text-sm text-muted-foreground text-center">
          {tc("loading")}
        </p>
      </>
    );
  }

  if (rows.length === 0) {
    return (
      <>
        {header}
        <p className="p-6 text-sm text-muted-foreground text-center">
          {t("dbEmpty")}
        </p>
      </>
    );
  }

  // 2026-05-24 — "one balance per day" rule: show balances only on the
  // FIRST row of each day in display order (rows are sorted newest-first
  // server-side). Tracked independently per column so a date with only a
  // calculated value still renders something on the first row of the day.
  //
  // 2026-05-22 — TWO separate columns: "Calculated" (runningBalance,
  // computed from the latest anchor walking transactions) vs "Loaded"
  // (anchorBalance, the bank's reported value for the exact date). Headers
  // always render; cells show "—" when the value is null. Side-by-side
  // visibility lets the user spot mismatches at a glance — the system's
  // running sum vs the bank's own report.
  const calcShownForDate = new Set<string>();
  const loadedShownForDate = new Set<string>();
  const dayFirstSeenForCalc = new Set<string>();
  const dayFirstSeenForLoaded = new Set<string>();

  return (
    <div className="flex flex-col h-full">
      {header}
      <div className="flex-1 overflow-auto">
        <Table className="min-w-[27rem] [&_td]:px-1.5 [&_th]:px-1.5">
          <TableHeader>
            <TableRow>
              <TableHead>{t("date")}</TableHead>
              <TableHead>{t("payee")}</TableHead>
              <TableHead className="text-end">{t("amount")}</TableHead>
              <TableHead
                className="text-end"
                title={t("calculatedHeaderTitle")}
              >
                {t("calculated")}
                {/* In a narrow pane the bank's own figure goes under ours. */}
                <span className="block text-[10px] leading-none font-normal text-muted-foreground @[36rem]/pane:hidden">
                  {t("loaded")}
                </span>
              </TableHead>
              <TableHead
                className="hidden text-end @[36rem]/pane:table-cell"
                title={t("loadedHeaderTitle")}
              >
                {t("loaded")}
              </TableHead>
              {rowActions && <TableHead className="text-end">{t("actions")}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const dimmed = r.linkedStagedRowId != null ? "opacity-70" : "";
              // Calculated column — first row of the day shows the value
              // when one is computed, otherwise "—" so the column still
              // signals where balances will appear.
              const showCalc =
                r.runningBalance != null && !calcShownForDate.has(r.date);
              if (showCalc) calcShownForDate.add(r.date);
              const isFirstOfDayCalcEmpty =
                r.runningBalance == null && !dayFirstSeenForCalc.has(r.date);
              if (isFirstOfDayCalcEmpty) dayFirstSeenForCalc.add(r.date);
              // Loaded column — same pattern: value or "—" on first of day.
              const showLoaded =
                r.anchorBalance != null && !loadedShownForDate.has(r.date);
              if (showLoaded) loadedShownForDate.add(r.date);
              const isFirstOfDayLoadedEmpty =
                r.anchorBalance == null && !dayFirstSeenForLoaded.has(r.date);
              if (isFirstOfDayLoadedEmpty) dayFirstSeenForLoaded.add(r.date);
              const highlighted = highlightedBankIds?.has(r.id) ?? false;
              // Ring (not a bg) so the click highlight layers cleanly over the
              // persistent full-row match tint.
              const highlightClass = highlighted
                ? "ring-2 ring-inset ring-sky-500/60"
                : "";
              const ms = matchStatus?.get(r.id);
              const clickable = onRowClick != null;
              return (
                <TableRow
                  key={r.id}
                  className={`${PANE_ROW_TWO_LINE} ${dimmed} ${matchRowClass(ms)} ${highlightClass} ${clickable ? "cursor-pointer" : ""}`}
                  onClick={
                    clickable
                      ? (e) => {
                          // Defensive: rowActions render buttons (Pick / Flag /
                          // unflag) inside this row. Suppress the row-click
                          // when the target is inside any interactive child.
                          const target = e.target as HTMLElement;
                          if (target.closest("button")) return;
                          if (target.closest("input")) return;
                          onRowClick?.(r.id);
                        }
                      : undefined
                  }
                >
                  <TableCell className="font-mono text-xs">{r.date}</TableCell>
                  {/* Type and status sit under the payee, not in a column of
                      their own, so the whole row fits in half the page. */}
                  <TableCell
                    className={`text-xs ${PANE_FLEX_CELL}`}
                    title={[r.payee, r.category].filter(Boolean).join(" · ")}
                  >
                    <div className="truncate">
                      {r.payee ? <bdi>{r.payee}</bdi> : <span className="text-muted-foreground">—</span>}
                    </div>
                    <div className="flex items-center gap-1">
                      {r.txType === "R" ? (
                        <Badge variant="outline" className="text-[10px]">
                          {t("typeTransfer")}
                        </Badge>
                      ) : r.txType === "I" ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200"
                        >
                          {t("typeIncome")}
                        </Badge>
                      ) : r.txType === "T" ? (
                        <Badge variant="outline" className="text-[10px]">
                          {t("typeTrueUp")}
                        </Badge>
                      ) : r.txType === "E" ? (
                        <Badge variant="outline" className="text-[10px]">
                          {t("typeExpense")}
                        </Badge>
                      ) : null}
                      {r.linkedStagedRowId != null && (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200"
                          title={t("linkedToStaged", { id: r.linkedStagedRowId })}
                        >
                          {t("linked")}
                        </Badge>
                      )}
                      {r.reconciliationFlag && (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-rose-50 text-rose-700 border-rose-200"
                          title={r.reconciliationFlag.note ?? undefined}
                        >
                          {t("missingFromStatement")}
                        </Badge>
                      )}
                      {r.category && (
                        <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                          <bdi>{r.category}</bdi>
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-end font-mono text-xs">
                    {formatCurrency(r.amount, r.currency || "CAD")}
                  </TableCell>
                  <TableCell
                    className="text-end font-mono text-xs"
                    title={
                      showCalc
                        ? t("calculatedCellTitle", { date: r.date })
                        : isFirstOfDayCalcEmpty
                          ? t("noAnchorCalculated")
                          : undefined
                    }
                  >
                    {showCalc && r.runningBalance != null
                      ? formatCurrency(r.runningBalance, r.currency || "CAD")
                      : isFirstOfDayCalcEmpty
                        ? <span className="text-muted-foreground">—</span>
                        : ""}
                    {showLoaded && r.anchorBalance != null && (
                      <span
                        className="block text-muted-foreground @[36rem]/pane:hidden"
                        title={t("bankReportedFor", { date: r.date })}
                      >
                        {formatCurrency(r.anchorBalance, r.currency || "CAD")}
                      </span>
                    )}
                  </TableCell>
                  <TableCell
                    className="hidden text-end font-mono text-xs @[36rem]/pane:table-cell"
                    title={
                      showLoaded && r.anchorBalance != null
                        ? r.anchorSource
                          ? t("bankReportedForSource", { date: r.date, source: r.anchorSource })
                          : t("bankReportedFor", { date: r.date })
                        : isFirstOfDayLoadedEmpty
                          ? t("noBankAnchor")
                          : undefined
                    }
                  >
                    {showLoaded && r.anchorBalance != null
                      ? formatCurrency(r.anchorBalance, r.currency || "CAD")
                      : isFirstOfDayLoadedEmpty
                        ? <span className="text-muted-foreground">—</span>
                        : ""}
                  </TableCell>
                  {rowActions && (
                    <TableCell className="text-end">{rowActions(r)}</TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
