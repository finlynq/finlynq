"use client";

/**
 * TransactionsPane — right pane of the /reconcile UI.
 *
 * Renders the user's system-side `transactions` rows for the currently-
 * selected account, with reconcile status pills + an inline SuggestionCard
 * pinned to each tx that has a suggestion. Mirrors the layout pattern of
 * `pf-app/src/components/import/reconcile/file-pane.tsx` (the staged-side
 * right pane on /import/pending) without coupling to the staging shape.
 *
 * Per-row layout when a suggestion is present:
 *   ┌──────────────────────────────────────┐
 *   │ tx row · date · payee · amount       │
 *   ├──────────────────────────────────────┤
 *   │ SuggestionCard (sky-50)              │
 *   └──────────────────────────────────────┘
 *
 * For linked-via-extra rows we surface a "linked + extra link" badge but
 * don't render the SuggestionCard (the join already exists).
 */

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Fragment } from "react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  PANE_FLEX_CELL,
  PANE_NARROW_ONLY,
  PANE_ROW,
  PANE_WIDE_ONLY,
} from "@/components/import/reconcile/pane-table";
import { formatCurrency } from "@/lib/currency";
import { MatchPill, type ReconcileBadgeVariant } from "./match-pill";
import {
  SuggestionCard,
  SUGGESTION_ROW_TINT,
  type SuggestionDisplay,
} from "./suggestion-card";

export interface TxRow {
  /** `transactions.id`. */
  id: number;
  date: string;
  amount: number;
  currency: string;
  /** Payee as shown: a transfer names its other account (`reconcilePayee`). */
  payee: string | null;
  category: string | null;
  status: ReconcileBadgeVariant;
  /** Bank id this tx is linked to (when status is linked_*). */
  linkedBankTransactionId: string | null;
  /** Inline suggestion for this tx, if any. */
  suggestion: SuggestionDisplay | null;
}

export function TransactionsPane({
  rows,
  loading,
  onAccept,
  onReject,
  onRowClick,
  onEdit,
  editingTxId,
  highlightedTxIds,
  busySuggestionKey,
  selectedTxIds,
  onToggleSelect,
  onToggleSelectAll,
}: {
  rows: TxRow[];
  loading: boolean;
  onAccept: (s: SuggestionDisplay) => void;
  onReject: (s: SuggestionDisplay) => void;
  /** Click on the row body — drives cross-pane highlight (plan #5). */
  onRowClick?: (txId: number) => void;
  /** Pencil button: edit the transaction without leaving the page. */
  onEdit: (txId: number) => void;
  /** The transaction being loaded for editing; the pencils wait for it. */
  editingTxId: number | null;
  /** Transaction ids currently highlighted by a click-through. */
  highlightedTxIds?: ReadonlySet<number>;
  /** Composite "txId:bankId" key for the suggestion in flight. */
  busySuggestionKey: string | null;
  /** Transaction ids checked for bulk M:N reconcile (2026-05-27). */
  selectedTxIds?: ReadonlySet<number>;
  /** Toggle a single row's checked state. */
  onToggleSelect?: (txId: number) => void;
  /** Toggle every visible row's checked state at once (header checkbox). */
  onToggleSelectAll?: (checked: boolean) => void;
}) {
  const t = useTranslations("import.reconcile.txPane");
  const tp = useTranslations("import.pane");
  const tb = useTranslations("import.reconcile.bankPane");
  const tc = useTranslations("common");
  const selectionEnabled = !!onToggleSelect;
  const allChecked =
    selectionEnabled &&
    rows.length > 0 &&
    rows.every((r) => selectedTxIds?.has(r.id));
  const someChecked =
    selectionEnabled &&
    !allChecked &&
    rows.some((r) => selectedTxIds?.has(r.id));
  if (loading) {
    return (
      <p className="p-6 text-sm text-muted-foreground text-center">
        {tc("loading")}
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="p-6 text-sm text-muted-foreground text-center">
        {t("empty")}
      </p>
    );
  }
  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-auto">
        <Table className="min-w-[24rem] [&_td]:px-1.5 [&_th]:px-1.5">
          <TableHeader>
            <TableRow>
              {selectionEnabled && (
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    aria-label={t("selectAll")}
                    checked={allChecked}
                    ref={(el) => {
                      if (el) el.indeterminate = someChecked;
                    }}
                    onChange={(e) => onToggleSelectAll?.(e.target.checked)}
                    className="h-4 w-4 cursor-pointer"
                  />
                </TableHead>
              )}
              <TableHead>{tp("date")}</TableHead>
              <TableHead>{tp("payee")}</TableHead>
              <TableHead className={PANE_WIDE_ONLY}>{tb("status")}</TableHead>
              <TableHead className="text-end">{tp("amount")}</TableHead>
              <TableHead className="w-11">
                <span className="sr-only">{t("edit")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const suggestionKey = r.suggestion
                ? `${r.suggestion.transactionId}:${r.suggestion.bankTransactionId}`
                : null;
              const busy =
                suggestionKey != null && busySuggestionKey === suggestionKey;
              const highlighted = highlightedTxIds?.has(r.id) ?? false;
              const highlightClass = highlighted
                ? "bg-sky-500/10 outline outline-2 outline-sky-500/40"
                : "";
              const checked = selectedTxIds?.has(r.id) ?? false;
              const pill = (
                <MatchPill
                  variant={r.status}
                  title={
                    r.linkedBankTransactionId != null
                      ? t("linkedToBank")
                      : undefined
                  }
                />
              );
              return (
                <Fragment key={r.id}>
                  <TableRow
                    className={`${PANE_ROW} ${highlightClass} cursor-pointer`}
                    onClick={(e) => {
                      const target = e.target as HTMLElement;
                      if (target.closest("button")) return;
                      if (target.closest("input")) return;
                      onRowClick?.(r.id);
                    }}
                  >
                    {selectionEnabled && (
                      <TableCell className="w-10">
                        <input
                          type="checkbox"
                          aria-label={t("selectRow", { date: r.date, payee: r.payee ?? "" })}
                          checked={checked}
                          onChange={() => onToggleSelect?.(r.id)}
                          className="h-4 w-4 cursor-pointer"
                        />
                      </TableCell>
                    )}
                    <TableCell className="font-mono text-xs">
                      {r.date}
                    </TableCell>
                    <TableCell
                      className={`text-xs ${PANE_FLEX_CELL}`}
                      title={[r.payee, r.category].filter(Boolean).join(" · ")}
                    >
                      <div className="truncate">
                        {r.payee ? <bdi>{r.payee}</bdi> : <span className="text-muted-foreground">—</span>}
                        {r.category && (
                          <span className="text-muted-foreground"> · <bdi>{r.category}</bdi></span>
                        )}
                      </div>
                      <div className={PANE_NARROW_ONLY}>{pill}</div>
                    </TableCell>
                    <TableCell className={`text-xs ${PANE_WIDE_ONLY}`}>{pill}</TableCell>
                    <TableCell className="text-end font-mono text-xs">
                      {formatCurrency(r.amount, r.currency || "CAD")}
                    </TableCell>
                    <TableCell className="text-end">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={editingTxId != null}
                        onClick={() => onEdit(r.id)}
                        title={t("editTitle")}
                        aria-label={t("editAria", { date: r.date, payee: r.payee ?? "" }).trim()}
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                  {r.suggestion && (
                    <TableRow className={`${PANE_ROW} ${SUGGESTION_ROW_TINT}`}>
                      <TableCell
                        colSpan={selectionEnabled ? 6 : 5}
                        className="max-w-0 px-0"
                      >
                        <SuggestionCard
                          suggestion={r.suggestion}
                          onAccept={onAccept}
                          onReject={onReject}
                          busy={busy}
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
