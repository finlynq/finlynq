"use client";

/**
 * TransactionTable (FINLYNQ-111 Phase 2).
 *
 * The transactions list table — header (sort + per-column filter + drag-reorder)
 * + body (per-column cell render switch). Extracted verbatim from
 * transactions/page.tsx; all state + handlers are threaded as props, so
 * behaviour (rendering, selection, sort/filter, drag) is unchanged.
 */

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { formatCurrency, formatDate } from "@/lib/currency";
import { formatAccountLabel } from "@/lib/account-label";
import { Trash2, Pencil, Copy, Receipt, Scissors, Link2, ArrowUp, ArrowDown, Check, Inbox } from "lucide-react";
import { isBackdated } from "@/lib/transactions/review-inbox";
import {
  COLUMN_LABELS as SHARED_COLUMN_LABELS,
  TOGGLEABLE_COLUMN_IDS as SHARED_TOGGLEABLE_COLUMN_IDS,
  FILTER_COLUMN_TYPES,
  isSortableColumnId,
  type ColumnId,
  type SortableColumnId,
} from "@/lib/transactions/columns";
import { AccountAvatar, useAccountLogos } from "@/components/accounts/account-logo";
import { PayeeAvatar, usePayeeLogos } from "@/components/payees/payee-logo";
import { ColumnFilterPopover } from "./column-filter-popover";
import { SplitBadge } from "./split-badge";
import { opensRow } from "@/lib/utils/row-click";
import type { Transaction, Account, Category, ColFilterShape, SortPref, ColumnPref } from "../_types";
import { intlTag, flowArrow } from "@/lib/i18n/format-locale";
import { useTranslations } from "next-intl";

// Column ids map 1:1 to `transactions.columns.*` (the English values are
// SHARED_COLUMN_LABELS, kept as the source of truth for non-UI callers).
void SHARED_COLUMN_LABELS;
const TOGGLEABLE_COLUMNS = new Set<ColumnId>(SHARED_TOGGLEABLE_COLUMN_IDS);

const categoryColorMap: Record<string, string> = {
  income: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  expense: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-300",
  transfer: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-300",
  investment: "border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-300",
};

export function getCategoryBadgeClass(categoryType: string): string {
  const key = categoryType?.toLowerCase() ?? "";
  return categoryColorMap[key] ?? "border-zinc-300 bg-zinc-50 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300";
}

function TableSkeleton() {
  return (
    <div className="p-4 space-y-3">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4">
          <div className="h-4 w-20 rounded bg-muted animate-pulse" />
          <div className="h-4 w-24 rounded bg-muted animate-pulse" />
          <div className="h-5 w-16 rounded-full bg-muted animate-pulse" />
          <div className="h-4 w-28 rounded bg-muted animate-pulse" />
          <div className="h-4 w-32 rounded bg-muted animate-pulse flex-1" />
          <div className="h-4 w-20 rounded bg-muted animate-pulse ms-auto" />
          <div className="h-6 w-14 rounded bg-muted animate-pulse" />
        </div>
      ))}
    </div>
  );
}

export function TransactionTable({
  loading,
  txns,
  columnPrefs,
  accounts,
  categories,
  selected,
  allSelected,
  draggingCol,
  sortPref,
  filters,
  setFilters,
  setPage,
  toggleAll,
  toggleOne,
  cycleSort,
  findColFilter,
  setColFilter,
  onColDragStart,
  onColDragOver,
  onColDragEnd,
  startEdit,
  duplicateTransaction,
  openSplitDialog,
  confirmDelete,
  review,
}: {
  loading: boolean;
  txns: Transaction[];
  columnPrefs: ColumnPref[];
  accounts: Account[];
  categories: Category[];
  selected: Set<number>;
  allSelected: boolean;
  draggingCol: ColumnId | null;
  sortPref: SortPref;
  filters: { tag: string } & Record<string, string>;
  setFilters: (f: Record<string, string>) => void;
  setPage: (p: number) => void;
  toggleAll: () => void;
  toggleOne: (id: number) => void;
  cycleSort: (columnId: SortableColumnId) => void;
  findColFilter: (columnId: ColumnId) => ColFilterShape | undefined;
  setColFilter: (filter: ColFilterShape | null, columnId: ColumnId) => void;
  onColDragStart: (id: ColumnId) => (e: React.DragEvent<HTMLTableCellElement>) => void;
  onColDragOver: (id: ColumnId) => (e: React.DragEvent<HTMLTableCellElement>) => void;
  onColDragEnd: () => void;
  startEdit: (t: Transaction) => void;
  duplicateTransaction: (t: Transaction) => void;
  openSplitDialog: (t: Transaction) => void;
  confirmDelete: (t: Transaction) => void;
  // GH #474 — set in the New review list: dates show when each row arrived
  // (and a Backdated badge), and each row gets a Reviewed button.
  review?: { onReviewed: (t: Transaction) => void };
}) {
  // GH #455: the same icon as the Accounts page, next to each row's account.
  // One fetch per table; no logo (or no key to read it) = the letter avatar.
  const { versions: logoVersions } = useAccountLogos();
  // GH #539: the icons the user gave their payees; a payee without one shows
  // just its name.
  const { logoFor } = usePayeeLogos();
  const tr = useTranslations("transactions");
  if (loading) return <TableSkeleton />;
  if (txns.length === 0 && review) {
    return (
      <EmptyState
        icon={Inbox}
        title={tr("table.reviewEmptyTitle")}
        description={tr("table.reviewEmptyDescription")}
      />
    );
  }
  if (txns.length === 0) {
    return (
      <EmptyState
        icon={Receipt}
        title={tr("table.emptyTitle")}
        description={tr("table.emptyDescription")}
        action={{ label: tr("table.importData"), href: "/import" }}
      />
    );
  }
  return (
    <div className="overflow-x-auto">
    <Table>
      <TableHeader>
        <TableRow>
          {columnPrefs.filter((c) => c.visible).map((c) => {
            const isDraggable = TOGGLEABLE_COLUMNS.has(c.id);
            const isAmount = c.id === "amount" || c.id === "quantity";
            const widthClass =
              c.id === "select" ? "w-10" :
              c.id === "actions" ? "w-32" :
              "";
            const isDragging = draggingCol === c.id;
            const sortable = isSortableColumnId(c.id);
            const filterType = FILTER_COLUMN_TYPES[c.id];
            const activeFilter = findColFilter(c.id);
            const sortActive = sortPref.columnId === c.id ? sortPref.direction : null;
            return (
              <TableHead
                key={c.id}
                className={`${widthClass} ${isAmount ? "text-end" : ""} ${isDraggable ? "select-none" : ""} ${isDragging ? "opacity-50" : ""}`}
                draggable={isDraggable}
                onDragStart={isDraggable ? onColDragStart(c.id) : undefined}
                onDragOver={isDraggable ? onColDragOver(c.id) : undefined}
                onDragEnd={isDraggable ? onColDragEnd : undefined}
              >
                {c.id === "select" ? (
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    className="h-4 w-4 rounded border-input cursor-pointer"
                    title={tr("table.selectAll")}
                  />
                ) : c.id === "actions" ? (
                  ""
                ) : (
                  <div className={`flex items-center gap-1 ${isAmount ? "justify-end" : ""}`}>
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => cycleSort(c.id as SortableColumnId)}
                        className="inline-flex items-center gap-0.5 hover:text-foreground transition-colors"
                        title={tr("table.clickToSort")}
                      >
                        <span>{tr(`columns.${c.id}`)}</span>
                        {sortActive === "asc" && <ArrowUp className="h-3 w-3 text-primary" />}
                        {sortActive === "desc" && <ArrowDown className="h-3 w-3 text-primary" />}
                      </button>
                    ) : (
                      <span>{tr(`columns.${c.id}`)}</span>
                    )}
                    {filterType && (
                      <ColumnFilterPopover
                        columnId={c.id}
                        filterType={filterType}
                        activeFilter={activeFilter}
                        onChange={(f) => setColFilter(f, c.id)}
                        accounts={accounts}
                        categories={categories}
                      />
                    )}
                  </div>
                )}
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {txns.map((t) => (
          // GH #490: a click anywhere on the row opens it for editing. The
          // pencil stays as the keyboard way in.
          <TableRow
            key={t.id}
            onClick={(e) => {
              if (opensRow(e)) startEdit(t);
            }}
            className={`group cursor-pointer hover:bg-accent/70 active:bg-accent ${selected.has(t.id) ? "bg-primary/5" : ""}`}
          >
            {columnPrefs.filter((c) => c.visible).map((c) => {
              switch (c.id) {
                case "select":
                  return (
                    <TableCell key={c.id} data-no-row-click className="p-0">
                      {/* The whole cell ticks the box, so a near miss never opens the row. */}
                      <label className="flex cursor-pointer items-center p-2">
                        <input
                          type="checkbox"
                          checked={selected.has(t.id)}
                          onChange={() => toggleOne(t.id)}
                          aria-label={tr("table.selectRow", { name: t.payee || tr("table.transactionFallback") })}
                          className="h-4 w-4 rounded border-input cursor-pointer"
                        />
                      </label>
                    </TableCell>
                  );
                case "date":
                  return (
                    <TableCell key={c.id} className="text-sm">
                      {formatDate(t.date)}
                      {review && t.createdAt && (
                        <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                          {tr("table.arrived", { date: formatDate(t.createdAt.split("T")[0]) })}
                          {isBackdated(t.date, t.createdAt) && (
                            <Badge variant="outline" className="h-4 border-amber-500/50 px-1 text-[10px] text-amber-600 dark:text-amber-400">
                              {tr("table.backdated")}
                            </Badge>
                          )}
                        </span>
                      )}
                    </TableCell>
                  );
                case "account":
                  return (
                    <TableCell key={c.id} className="text-sm">
                      <span className="flex items-center gap-2 min-w-0">
                        <AccountAvatar
                          accountId={t.accountId}
                          name={t.accountName}
                          logoVersion={logoVersions[t.accountId]}
                          className="h-5 w-5 rounded text-[10px]"
                          letterClassName="bg-muted text-muted-foreground"
                        />
                        <span className="truncate">
                          <bdi>{formatAccountLabel({ name: t.accountName, alias: t.accountAlias, type: t.accountType })}</bdi>
                        </span>
                      </span>
                    </TableCell>
                  );
                case "accountType":
                  return (
                    <TableCell key={c.id} className="text-sm text-muted-foreground">
                      {t.accountType ? <bdi>{t.accountType}</bdi> : "-"}
                    </TableCell>
                  );
                case "accountName":
                  return (
                    <TableCell key={c.id} className="text-sm">{t.accountName ? <bdi>{t.accountName}</bdi> : "-"}</TableCell>
                  );
                case "accountAlias":
                  return (
                    <TableCell key={c.id} className="text-sm text-muted-foreground">
                      {t.accountAlias ? <bdi>{t.accountAlias}</bdi> : "-"}
                    </TableCell>
                  );
                case "category":
                  return (
                    <TableCell key={c.id} className="text-sm">
                      <span className="flex items-center gap-1">
                        {/* A split shows "Split (N)" instead of its own category,
                            which only covers part of the money (feedback #37). */}
                        {t.splits && t.splits.length > 0 ? (
                          <SplitBadge splits={t.splits} currency={t.currency} />
                        ) : (
                          t.categoryName && (
                            <Badge variant="outline" className={`text-xs ${getCategoryBadgeClass(t.categoryType)}`}><bdi>{t.categoryName}</bdi></Badge>
                          )
                        )}
                        {t.linkId && (
                          <Link2 className="h-3 w-3 text-sky-500 shrink-0" aria-label={tr("table.linkedTransaction")} />
                        )}
                      </span>
                    </TableCell>
                  );
                case "payee": {
                  const payeeLogo = logoFor(t.payee);
                  return (
                    <TableCell key={c.id} className="text-sm">
                      {payeeLogo ? (
                        <span className="flex min-w-0 items-center gap-2">
                          <PayeeAvatar name={t.payee} logo={payeeLogo} className="h-5 w-5 rounded text-[10px]" />
                          <bdi>{t.payee}</bdi>
                        </span>
                      ) : t.payee ? (
                        <bdi>{t.payee}</bdi>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                  );
                }
                case "portfolio":
                  return (
                    <TableCell key={c.id} className="text-sm text-muted-foreground">
                      {t.portfolioHolding ? <bdi>{t.portfolioHolding}</bdi> : "-"}
                    </TableCell>
                  );
                case "portfolioTicker":
                  return (
                    <TableCell key={c.id} className="text-sm font-mono text-muted-foreground">
                      {t.portfolioHoldingSymbol || "-"}
                    </TableCell>
                  );
                case "note":
                  return (
                    <TableCell key={c.id} className="text-sm text-muted-foreground max-w-60">
                      {t.note ? <bdi className="truncate block">{t.note}</bdi> : <span>-</span>}
                    </TableCell>
                  );
                case "tags":
                  return (
                    <TableCell key={c.id} className="text-sm text-muted-foreground">
                      {t.tags ? (
                        <div className="flex flex-wrap gap-1">
                          {t.tags.split(",").map((rawTag) => rawTag.trim()).filter(Boolean).map((tagValue) => (
                            <button
                              key={tagValue}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFilters({ ...filters, tag: tagValue });
                                setPage(0);
                              }}
                              className="inline-flex items-center rounded-md border border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300 px-1.5 py-0 text-[10px] font-mono hover:border-sky-400 hover:bg-sky-100 dark:hover:bg-sky-900 transition-colors"
                              title={tr("table.filterByTag", { tag: tagValue })}
                            >
                              <bdi>{tagValue}</bdi>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span>-</span>
                      )}
                    </TableCell>
                  );
                case "quantity":
                  return (
                    <TableCell key={c.id} className="text-end font-mono text-xs text-muted-foreground">
                      {t.quantity != null && t.quantity !== 0
                        ? t.quantity.toLocaleString(intlTag("en-CA"), {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: t.quantity % 1 === 0 ? 0 : 4,
                          })
                        : "-"}
                    </TableCell>
                  );
                case "amount": {
                  // Show the entered side (what the user typed); fall
                  // back to amount/currency on legacy rows. When the
                  // settlement currency differs, append a muted
                  // converted label so both the trade and settlement
                  // are visible.
                  const enteredAmt = t.enteredAmount ?? t.amount;
                  const enteredCcy = t.enteredCurrency ?? t.currency;
                  const showSecondary = enteredCcy !== t.currency;
                  // Filtered by category, a split transaction shows the part
                  // in those categories first, then the whole (feedback #37).
                  const part = t.splitMatchAmount;
                  if (part != null) {
                    return (
                      <TableCell key={c.id} className={`text-end font-mono text-sm font-semibold ${part >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                        <div className="flex flex-col items-end">
                          <span>{formatCurrency(part, t.currency)}</span>
                          <span className="text-[10px] font-normal text-muted-foreground">
                            {tr("table.splitPartOf", { total: formatCurrency(t.amount, t.currency) })}
                          </span>
                        </div>
                      </TableCell>
                    );
                  }
                  return (
                    <TableCell key={c.id} className={`text-end font-mono text-sm font-semibold ${t.amount >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      <div className="flex flex-col items-end">
                        <span>{formatCurrency(enteredAmt, enteredCcy)}</span>
                        {showSecondary && (
                          <span className="text-[10px] font-normal text-muted-foreground">
                            {flowArrow()} {formatCurrency(t.amount, t.currency)}
                          </span>
                        )}
                      </div>
                    </TableCell>
                  );
                }
                case "createdAt":
                  return (
                    <TableCell key={c.id} className="text-sm text-muted-foreground whitespace-nowrap">
                      {t.createdAt ? formatDate(t.createdAt.split("T")[0]) : "-"}
                    </TableCell>
                  );
                case "updatedAt":
                  return (
                    <TableCell key={c.id} className="text-sm text-muted-foreground whitespace-nowrap">
                      {t.updatedAt ? formatDate(t.updatedAt.split("T")[0]) : "-"}
                    </TableCell>
                  );
                case "source":
                  return (
                    <TableCell key={c.id} className="text-sm">
                      {t.source ? (
                        <Badge variant="outline" className="text-[10px]">
                          {tr(`sources.${t.source}`)}
                        </Badge>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                  );
                case "kind": {
                  // Phase 2 canonicalization tag — surfaces what the
                  // /settings/backfill coverage dashboard reads from.
                  // Empty = not yet canonicalized (legacy/pre-Phase-2
                  // or pre-backfill). A coloured pill means the row
                  // has a portfolio-op shape the lot engine recognizes.
                  // `opening_balance` (violet) is distinct from `buy`
                  // (amber) so users can tell carried-in positions
                  // from regular buys at a glance.
                  //
                  // Solid border = row is coverage-canonical
                  // (PAIRLESS kind OR trade_link_id OR link_id).
                  // Dashed border = kind is set but the row is still
                  // coverage-pending (needs a pair / is missing
                  // canonical shape). Mirror of
                  // PAIRLESS_CANONICAL_KINDS in
                  // src/lib/portfolio/backfill/types.ts — keep in
                  // sync with the coverage SQL predicate.
                  const PAIRLESS_KINDS = new Set([
                    "dividend",
                    "interest",
                    "portfolio_income",
                    "portfolio_expense",
                    "opening_balance",
                    "balance_adjustment",
                  ]);
                  const isCanonical =
                    !!t.kind &&
                    (PAIRLESS_KINDS.has(t.kind) ||
                      t.tradeLinkId != null ||
                      t.linkId != null);
                  // Badge already renders `border` (1px). Add
                  // `border-dashed` for pending rows; default solid
                  // for canonical rows.
                  const borderStyle = isCanonical ? "" : "border-dashed";
                  return (
                    <TableCell key={c.id} className="text-sm">
                      {t.kind ? (
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${borderStyle} ${
                            /_cash_leg$/.test(t.kind)
                              ? "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                              : t.kind === "dividend" || t.kind === "interest"
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : t.kind === "opening_balance"
                                  ? "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                                  : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          }`}
                          title={
                            isCanonical
                              ? t.kind
                              : tr("table.kindPendingTitle", { kind: t.kind })
                          }
                        >
                          {t.kind}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground/50">—</span>
                      )}
                    </TableCell>
                  );
                }
                case "canonical": {
                  // 2026-06-09 — companion to the `kind` column.
                  // Mirrors the predicate the /settings/backfill
                  // coverage dashboard uses to count canonical vs
                  // pending vs not-yet-classified rows. Keep this
                  // PAIRLESS set in sync with PAIRLESS_CANONICAL_KINDS
                  // in src/lib/portfolio/backfill/types.ts and with
                  // the duplicate set above in the `kind` case —
                  // ideally hoist to module scope on next touch.
                  const PAIRLESS_KINDS = new Set([
                    "dividend",
                    "interest",
                    "portfolio_income",
                    "portfolio_expense",
                    "opening_balance",
                    "balance_adjustment",
                  ]);
                  const status: "canonical" | "pending" | "none" =
                    t.kind == null
                      ? "none"
                      : PAIRLESS_KINDS.has(t.kind) ||
                          t.tradeLinkId != null ||
                          t.linkId != null
                        ? "canonical"
                        : "pending";
                  return (
                    <TableCell key={c.id} className="text-sm">
                      {status === "canonical" ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          title={tr("table.canonicalTitle")}
                        >
                          {tr("table.canonical")}
                        </Badge>
                      ) : status === "pending" ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 border-dashed"
                          title={tr("table.pendingTitle", { kind: t.kind ?? "" })}
                        >
                          {tr("table.pending")}
                        </Badge>
                      ) : (
                        <span
                          className="text-muted-foreground/50"
                          title={tr("table.noKindTitle")}
                        >
                          —
                        </span>
                      )}
                    </TableCell>
                  );
                }
                case "actions":
                  return (
                    <TableCell key={c.id} data-no-row-click className="cursor-default">
                      <div className="flex gap-0.5">
                        {review && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-emerald-600 dark:text-emerald-400"
                            onClick={() => review.onReviewed(t)}
                            title={tr("table.markReviewed")}
                            aria-label={tr("table.markReviewed")}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" className="h-7 w-7 group-hover:text-primary" onClick={() => startEdit(t)} title={tr("table.edit")} aria-label={tr("table.edit")}>
                          <Pencil className="h-3 w-3" />
                        </Button>
                        {!t.linkId && !t.kind && t.quantity == null && !t.portfolioHolding && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => duplicateTransaction(t)}
                            title={tr("table.duplicate")}
                            aria-label={tr("table.duplicateTransaction")}
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-violet-500" onClick={() => openSplitDialog(t)} title={tr("table.split")}>
                          <Scissors className="h-3 w-3" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => confirmDelete(t)} title={tr("table.delete")}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </TableCell>
                  );
              }
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </div>
  );
}
