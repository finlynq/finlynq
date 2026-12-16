"use client";

/**
 * ReconcileSummaryPanel (FINLYNQ-147) — collapsible per-account "what's up to
 * date / what's stale" table for the /import surface. Reads GET
 * /api/reconcile/summary (figures derived from existing tables, no new column).
 *
 * Each row: account name, current balance, last import date, last reconciled
 * date, pending (unreconciled) bank-row count, and a quick "Open" link that
 * selects that account on /import. Archived and hidden accounts are excluded
 * server-side (FINLYNQ-184) — the API route filters them before returning.
 *
 * FINLYNQ-196 — the table now renders via the shared sortable `DataTable`
 * (src/components/ui/data-table.tsx): every data column is click-to-sort, and a
 * Current balance column shows the per-account balance in the account's own
 * currency (investment accounts marked to MARKET via the FINLYNQ-151 overlay at
 * the API route — NOT a naive SUM(amount)). The "Open" column is a non-sortable
 * action column.
 *
 * Bespoke fetch/useState/useEffect per the FINLYNQ-118 money-page pattern (no
 * SWR). Lazy: only fetches when first expanded.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { formatCurrency } from "@/lib/currency";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { intlTag } from "@/lib/i18n/format-locale";

export interface ReconcileSummaryApiRow {
  accountId: number;
  accountName: string;
  currency: string;
  /** Current balance in the account's own currency (market for investment). */
  currentBalance: number;
  lastImportAt: string | null;
  lastReconciledAt: string | null;
  pendingCount: number;
  /** GH #422: the account's import policy. */
  mode?: "auto" | "approve" | "manual";
  /** GH #422: statement files still waiting in staging for this account. */
  pendingFiles?: number;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(intlTag(null), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function ReconcileSummaryPanel({
  onOpenAccount,
  reloadKey,
}: {
  /** Select an account on the parent /import surface. */
  onOpenAccount: (accountId: number) => void;
  /** Bump to force a refetch (e.g. after an upload). */
  reloadKey?: number;
}) {
  const t = useTranslations("import.summary");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ReconcileSummaryApiRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/reconcile/summary");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setRows(Array.isArray(data.rows) ? data.rows : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // Lazy-load on first expand; refetch when reloadKey changes while open.
  useEffect(() => {
    if (open) void load();
  }, [open, reloadKey, load]);

  const columns = useMemo<DataTableColumn<ReconcileSummaryApiRow>[]>(
    () => [
      {
        key: "account",
        header: t("account"),
        accessor: (r) => r.accountName,
        render: (r) => (
          <>
            <span className="font-medium"><bdi>{r.accountName}</bdi></span>
            <span className="ms-1 text-xs text-muted-foreground">
              {r.currency}
            </span>
          </>
        ),
      },
      {
        key: "balance",
        header: t("currentBalance"),
        align: "right",
        accessor: (r) => r.currentBalance,
        render: (r) => formatCurrency(r.currentBalance, r.currency),
      },
      {
        key: "lastImport",
        header: t("lastImport"),
        accessor: (r) => r.lastImportAt,
        render: (r) => (
          <span className="text-muted-foreground">{fmtDate(r.lastImportAt)}</span>
        ),
      },
      {
        key: "lastReconciled",
        header: t("lastReconciled"),
        accessor: (r) => r.lastReconciledAt,
        render: (r) => (
          <span className="text-muted-foreground">
            {fmtDate(r.lastReconciledAt)}
          </span>
        ),
      },
      {
        key: "pending",
        header: t("pending"),
        align: "right",
        accessor: (r) => r.pendingCount,
        render: (r) =>
          r.pendingCount > 0 ? (
            <span className="font-medium text-amber-700 dark:text-amber-400">
              {r.pendingCount}
            </span>
          ) : (
            <span className="text-muted-foreground">0</span>
          ),
      },
      {
        key: "open",
        header: "",
        sortable: false,
        align: "right",
        accessor: () => null,
        render: (r) => (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => onOpenAccount(r.accountId)}
          >
            {t("open")}
          </Button>
        ),
      },
    ],
    [onOpenAccount, t],
  );

  return (
    <div className="rounded-xl border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 p-4 text-start"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          )}
          <span className="text-sm font-medium">{t("title")}</span>
          <span className="text-xs text-muted-foreground">
            {t("subtitle")}
          </span>
        </div>
        {open && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              void load();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                void load();
              }
            }}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("refresh")}
          </span>
        )}
      </button>

      {open && (
        <div className="border-t px-4 pb-4">
          {error && (
            <p className="py-3 text-sm text-rose-700 dark:text-rose-400">
              {error}
            </p>
          )}
          {!error && loading && !rows && (
            <p className="py-3 text-sm text-muted-foreground">{tc("loading")}</p>
          )}
          {!error && rows && rows.length === 0 && (
            <p className="py-3 text-sm text-muted-foreground">
              {t("empty")}
            </p>
          )}
          {!error && rows && rows.length > 0 && (
            <div className="mt-3">
              <DataTable
                columns={columns}
                rows={rows}
                rowKey={(r) => r.accountId}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
