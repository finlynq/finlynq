"use client";

/**
 * InboxReconcileTab — Manual-lens Reconcile tab body for /inbox.
 *
 * Embeds the same BankPane / TransactionsPane / SuggestionCard /
 * BulkLinkActionBar / ConfirmDeleteBankRow / RecentUploadsPanel /
 * TransactionDialog components shipped under /reconcile (Phase 2 of the
 * import-modes refactor + 2026-05-27 per-row delete + N×M bulk-link
 * cohort). The orchestration mirrors `src/app/(app)/reconcile/page.tsx`
 * but is account-pre-scoped via the `accountId` prop (no internal account
 * picker; the parent page owns it). Date window still configurable here
 * via the chip group — reconciling a year-old upload is a real use case.
 *
 * /reconcile and this tab share every API route + every pane component:
 *   GET /api/reconcile/suggestions
 *   GET /api/reconcile/balance-summary
 *   POST /api/reconcile/links        (accept)
 *   DELETE /api/reconcile/links      (unlink)
 *   POST /api/reconcile/links/bulk   (N×M bulk-link)
 *   DELETE /api/bank-transactions/[bankId]  (per-row delete + 409 modal)
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { TwoPaneLayout } from "@/components/import/reconcile/two-pane-layout";
import { BankPane, type BankRow } from "@/components/reconcile/bank-pane";
import {
  InvestmentOpPreviewDialog,
  type InvestmentOpPreview,
} from "@/components/reconcile/investment-op-preview-dialog";
import {
  TransactionsPane,
  type TxRow,
} from "@/components/reconcile/transactions-pane";
import type { SuggestionDisplay } from "@/components/reconcile/suggestion-card";
import type { ReconcileBadgeVariant } from "@/components/reconcile/match-pill";
import {
  TransactionDialog,
  type TransactionDialogInitialState,
  type DialogCategory,
  type DialogHolding,
} from "@/components/transactions/transaction-dialog";
import { bankRowDialogState, linkSavedToBankRow } from "./bank-row-dialog";
import {
  BalanceSummaryCard,
  type BalanceSummary,
} from "@/components/reconcile/balance-summary-card";
import { RecentUploadsPanel } from "@/components/reconcile/recent-uploads-panel";
import { ConfirmDeleteBankRow } from "@/components/reconcile/confirm-delete-bank-row";
import { BulkLinkActionBar } from "@/components/reconcile/bulk-link-action-bar";
import { safeAccountName } from "@/lib/safe-name";
import { bankRowCreateHref, stashBankRowPrefill } from "@/lib/reconcile/bank-row-prefill";
import { orderBankRows, reconcilePayee } from "@/lib/reconcile/pane-rows";
import { fetchEditableTransaction, loadEditTarget } from "@/lib/transactions/edit-target";

interface Account {
  id: number;
  name: string | null;
  alias?: string | null;
  currency: string;
  archived?: boolean;
  isInvestment?: boolean;
}

const LOOKBACK_OPTIONS: Array<{
  label: "30d" | "60d" | "90d" | "6mo" | "All";
  value: number | null;
}> = [
  { label: "30d", value: 30 },
  { label: "60d", value: 60 },
  { label: "90d", value: 90 },
  { label: "6mo", value: 180 },
  { label: "All", value: null },
];
const DEFAULT_LOOKBACK_DAYS = 60;

function shiftDaysFromToday(deltaDays: number): string {
  const ms = Date.now() + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

interface ReconcileLink {
  transactionId: number;
  bankTransactionId: string;
  linkType: "primary" | "extra";
  source: string;
  createdAt: string;
}

interface ReconcileSuggestion {
  transactionId: number;
  bankTransactionId: string;
  strategy: "join_existing" | "exact_hash" | "fuzzy";
  score: number;
  reason: string;
  daysOff: number;
  amountDeltaAbs: number;
}

interface TxSnapshot {
  id: number;
  date: string;
  amount: number;
  currency: string;
  payee: string | null;
  categoryName: string | null;
  categoryType: string | null;
  importHash: string | null;
  accountId: number;
  /** The account on the other side, when this is one leg of a transfer. */
  transferAccountName?: string | null;
  linkId: string | null;
  tradeLinkId: string | null;
  swapLinkId: string | null;
}

interface BankSnapshot {
  id: string;
  date: string;
  amount: number;
  currency: string;
  payee: string | null;
  importHash: string;
  accountId: number;
  seenCount: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  suggestedCategoryId: number | null;
  suggestedTransferAccountId: number | null;
  // FINLYNQ-207 — investment-import capture, present only on investment-account
  // rows (absent on cash snapshots).
  ticker?: string | null;
  securityName?: string | null;
  quantity?: number | null;
  // FINLYNQ-208 — the op a matching `record_investment_op` rule would record
  // (buy/sell/dividend/…). Drives the investment-row "Create" → apply-rule path.
  suggestedInvestmentOp?: string | null;
}

export interface ReconcileData {
  linked: ReconcileLink[];
  suggestions: ReconcileSuggestion[];
  bankOnly: string[];
  txOnly: number[];
  transactions: Record<number, TxSnapshot>;
  bankTransactions: Record<string, BankSnapshot>;
  thresholds: {
    dateToleranceDays: number;
    amountTolerancePct: number;
    amountToleranceFloor: number;
    scoreThreshold: number;
  };
  lookbackDays: number | null;
  dateMin: string | null;
  dateMax: string | null;
}

export function InboxReconcileTab({
  accountId,
  accounts,
  onReconcileDataChange,
  initialAllTime = false,
}: {
  accountId: number;
  accounts: Account[];
  /** Lifted-up snapshot for the sibling Reconciled tab so we don't
   *  refetch the same endpoint twice. The parent caches the data and
   *  the Reconciled tab filters it client-side. */
  onReconcileDataChange?: (data: ReconcileData | null) => void;
  /** Open on the "All time" window instead of the default 60-day lookback
   *  (`/import?...&window=all`, GH #332). The dashboard Action Center counts
   *  unrecorded rows over ALL history, so a card deep-linking here has to open
   *  the window that shows them — otherwise it points at an empty screen and
   *  reads as a phantom alert, which is exactly what was reported. Only the
   *  INITIAL value: the user's own preset clicks take over from there. */
  initialAllTime?: boolean;
}) {
  const [data, setData] = useState<ReconcileData | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FINLYNQ-208 — transient success/info notice for the per-row record action.
  const [ruleNotice, setRuleNotice] = useState<string | null>(null);
  // FINLYNQ-208 — investment-op preview-before-record (mirrors normal
  // reconciliation: Create shows a preview; recording waits for confirm).
  const [opPreview, setOpPreview] = useState<
    { bankId: string; preview: InvestmentOpPreview } | null
  >(null);
  const [recordingOp, setRecordingOp] = useState(false);
  const [busySuggestionKey, setBusySuggestionKey] = useState<string | null>(
    null,
  );
  const [busyBankId, setBusyBankId] = useState<string | null>(null);
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const [dateFrom, setDateFrom] = useState<string | null>(
    initialAllTime ? null : shiftDaysFromToday(-DEFAULT_LOOKBACK_DAYS),
  );
  const [dateTo, setDateTo] = useState<string | null>(null);
  const [categories, setCategories] = useState<DialogCategory[]>([]);
  const [holdings, setHoldings] = useState<DialogHolding[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogInitial, setDialogInitial] =
    useState<TransactionDialogInitialState | null>(null);
  const [materializeBank, setMaterializeBank] = useState<
    { id: string; accountId: number } | null
  >(null);
  const [editingTxId, setEditingTxId] = useState<number | null>(null);
  const [editAccounts, setEditAccounts] = useState<Account[] | null>(null);
  const router = useRouter();
  const t = useTranslations("import.reconcileTab");

  // FINLYNQ-207 — whether the currently-reconciled account is an investment
  // account. Drives the gated Ticker / Security / Qty columns in the BankPane.
  const isInvestmentAccount = useMemo(
    () => accounts.find((a) => a.id === accountId)?.isInvestment === true,
    [accounts, accountId],
  );

  const [highlightedTxIds, setHighlightedTxIds] = useState<
    ReadonlySet<number>
  >(() => new Set());
  const [highlightedBankIds, setHighlightedBankIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [highlightAnchor, setHighlightAnchor] = useState<string | null>(null);

  const [deleteConfirm, setDeleteConfirm] = useState<{
    bankId: string;
    date: string;
    amount: number;
    currency: string;
    payee: string | null;
    linkedTransactionCount: number;
  } | null>(null);

  const [selectedTxIds, setSelectedTxIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [selectedBankIds, setSelectedBankIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [bulkLinking, setBulkLinking] = useState(false);

  const [balanceSummary, setBalanceSummary] = useState<BalanceSummary | null>(
    null,
  );
  const [balanceSummaryLoading, setBalanceSummaryLoading] = useState(false);

  // Reset all session state when the parent flips accounts under us.
  useEffect(() => {
    setRejected(new Set());
    setSelectedTxIds(new Set());
    setSelectedBankIds(new Set());
    setHighlightAnchor(null);
    setHighlightedTxIds(new Set());
    setHighlightedBankIds(new Set());
  }, [accountId]);

  const computeNeighborhoodFromTx = useCallback(
    (txId: number) => {
      const txIds = new Set<number>([txId]);
      const bankIds = new Set<string>();
      if (!data) return { txIds, bankIds };
      const anchor = data.transactions[txId];
      if (anchor) {
        const matchKeys: Array<[keyof TxSnapshot, string]> = [
          ["linkId", anchor.linkId ?? ""],
          ["tradeLinkId", anchor.tradeLinkId ?? ""],
          ["swapLinkId", anchor.swapLinkId ?? ""],
        ];
        for (const [key, val] of matchKeys) {
          if (!val) continue;
          for (const other of Object.values(data.transactions)) {
            if (other[key] === val) txIds.add(other.id);
          }
        }
      }
      for (const link of data.linked) {
        if (txIds.has(link.transactionId)) bankIds.add(link.bankTransactionId);
      }
      return { txIds, bankIds };
    },
    [data],
  );

  const computeNeighborhoodFromBank = useCallback(
    (bankId: string) => {
      const txIds = new Set<number>();
      const bankIds = new Set<string>([bankId]);
      if (!data) return { txIds, bankIds };
      for (const link of data.linked) {
        if (link.bankTransactionId === bankId) txIds.add(link.transactionId);
      }
      const seedTxIds = [...txIds];
      for (const seedId of seedTxIds) {
        const seed = data.transactions[seedId];
        if (!seed) continue;
        const matchKeys: Array<[keyof TxSnapshot, string]> = [
          ["linkId", seed.linkId ?? ""],
          ["tradeLinkId", seed.tradeLinkId ?? ""],
          ["swapLinkId", seed.swapLinkId ?? ""],
        ];
        for (const [key, val] of matchKeys) {
          if (!val) continue;
          for (const other of Object.values(data.transactions)) {
            if (other[key] === val) txIds.add(other.id);
          }
        }
      }
      for (const link of data.linked) {
        if (txIds.has(link.transactionId)) bankIds.add(link.bankTransactionId);
      }
      return { txIds, bankIds };
    },
    [data],
  );

  const onTxRowClick = useCallback(
    (txId: number) => {
      const anchorKey = `tx:${txId}`;
      if (highlightAnchor === anchorKey) {
        setHighlightAnchor(null);
        setHighlightedTxIds(new Set());
        setHighlightedBankIds(new Set());
        return;
      }
      const { txIds, bankIds } = computeNeighborhoodFromTx(txId);
      setHighlightAnchor(anchorKey);
      setHighlightedTxIds(txIds);
      setHighlightedBankIds(bankIds);
    },
    [highlightAnchor, computeNeighborhoodFromTx],
  );

  const onBankRowClick = useCallback(
    (bankId: string) => {
      const anchorKey = `bank:${bankId}`;
      if (highlightAnchor === anchorKey) {
        setHighlightAnchor(null);
        setHighlightedTxIds(new Set());
        setHighlightedBankIds(new Set());
        return;
      }
      const { txIds, bankIds } = computeNeighborhoodFromBank(bankId);
      setHighlightAnchor(anchorKey);
      setHighlightedTxIds(txIds);
      setHighlightedBankIds(bankIds);
    },
    [highlightAnchor, computeNeighborhoodFromBank],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/categories");
        if (!res.ok) return;
        const rows = (await res.json()) as Array<{
          id: number;
          name: string | null;
          type: string;
          group?: string | null;
        }>;
        if (cancelled) return;
        setCategories(
          rows.map((r) => ({
            id: r.id,
            name: r.name?.trim() ? r.name : t("categoryFallback", { id: r.id }),
            type: r.type,
            group: r.group ?? "",
          })),
        );
      } catch {
        /* non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/portfolio")
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (cancelled) return;
        setHoldings(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        /* non-fatal */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async () => {
    setDataLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ accountId: String(accountId) });
      if (dateFrom) qs.set("dateMin", dateFrom);
      if (dateTo) qs.set("dateMax", dateTo);
      const res = await fetch(`/api/reconcile/suggestions?${qs.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const body = await res.json();
      if (!body.success) {
        throw new Error(body.error ?? t("unknownError"));
      }
      const next = body.data as ReconcileData;
      setData(next);
      onReconcileDataChange?.(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setData(null);
      onReconcileDataChange?.(null);
    } finally {
      setDataLoading(false);
    }
  }, [accountId, dateFrom, dateTo, onReconcileDataChange, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    setBalanceSummaryLoading(true);
    fetch(`/api/reconcile/balance-summary?accountId=${accountId}`)
      .then((r) => r.json())
      .then((body) => {
        if (cancelled) return;
        if (body?.success) setBalanceSummary(body.data as BalanceSummary);
        else setBalanceSummary(null);
      })
      .catch(() => {
        if (cancelled) return;
        setBalanceSummary(null);
      })
      .finally(() => {
        if (cancelled) return;
        setBalanceSummaryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, data]);

  const { bankRows, txRows, counts } = useMemo(() => {
    if (!data)
      return {
        bankRows: [] as BankRow[],
        txRows: [] as TxRow[],
        counts: { linked: 0, suggested: 0, bankOnly: 0, txOnly: 0 },
      };

    const linkByTx = new Map<number, ReconcileLink>();
    const linkByBank = new Map<string, ReconcileLink>();
    for (const l of data.linked) {
      linkByTx.set(l.transactionId, l);
      linkByBank.set(l.bankTransactionId, l);
    }
    const liveSuggestions = data.suggestions.filter(
      (s) => !rejected.has(`${s.transactionId}:${s.bankTransactionId}`),
    );
    const suggestionByTx = new Map<number, ReconcileSuggestion>();
    const suggestionByBank = new Map<string, ReconcileSuggestion>();
    for (const s of liveSuggestions) {
      if (!suggestionByTx.has(s.transactionId)) {
        suggestionByTx.set(s.transactionId, s);
      }
      if (!suggestionByBank.has(s.bankTransactionId)) {
        suggestionByBank.set(s.bankTransactionId, s);
      }
    }

    const txIds = Object.keys(data.transactions).map((s) => parseInt(s, 10));
    txIds.sort((a, b) => {
      const da = data.transactions[a].date;
      const db = data.transactions[b].date;
      return db.localeCompare(da);
    });
    const orderedBank = orderBankRows(
      Object.values(data.bankTransactions),
      txIds,
      (id) => (linkByBank.get(id) ?? suggestionByBank.get(id))?.transactionId,
    );
    const bankRows: BankRow[] = orderedBank.map((b) => {
      const id = b.id;
      const link = linkByBank.get(id);
      const sug = suggestionByBank.get(id);
      let status: ReconcileBadgeVariant;
      if (link) {
        status =
          link.linkType === "primary" ? "linked_primary" : "linked_extra";
      } else if (sug) {
        status =
          sug.strategy === "exact_hash" ? "suggested_exact" : "suggested_fuzzy";
      } else {
        status = "bank_only";
      }
      return {
        id: b.id,
        date: b.date,
        amount: b.amount,
        currency: b.currency,
        payee: b.payee,
        status,
        linkedTransactionId: link?.transactionId ?? null,
        suggestedTransactionId: sug?.transactionId ?? null,
        seenCount: b.seenCount,
        suggestedCategoryId: b.suggestedCategoryId,
        accountId: b.accountId,
        // FINLYNQ-207 — undefined on cash rows (the BankPane only renders
        // these when isInvestment is true).
        ticker: b.ticker ?? null,
        securityName: b.securityName ?? null,
        quantity: b.quantity ?? null,
        // FINLYNQ-208 — the op a matching investment rule would record; shown
        // as a per-row suggestion chip, applied via the row's Create action.
        suggestedInvestmentOp: b.suggestedInvestmentOp ?? null,
      };
    });

    const txRows: TxRow[] = txIds.map((id) => {
      const t = data.transactions[id];
      const payee = reconcilePayee(t);
      const link = linkByTx.get(id);
      const sug = suggestionByTx.get(id);
      let status: ReconcileBadgeVariant;
      if (link) {
        status =
          link.linkType === "primary" ? "linked_primary" : "linked_extra";
      } else if (sug) {
        status =
          sug.strategy === "exact_hash" ? "suggested_exact" : "suggested_fuzzy";
      } else {
        status = "tx_only";
      }
      let suggestion: SuggestionDisplay | null = null;
      if (sug) {
        const bank = data.bankTransactions[sug.bankTransactionId];
        if (bank) {
          suggestion = {
            transactionId: sug.transactionId,
            bankTransactionId: sug.bankTransactionId,
            strategy: sug.strategy === "exact_hash" ? "exact_hash" : "fuzzy",
            score: sug.score,
            reason: sug.reason,
            daysOff: sug.daysOff,
            amountDeltaAbs: sug.amountDeltaAbs,
            bankDate: bank.date,
            bankAmount: bank.amount,
            bankCurrency: bank.currency,
            bankPayee: bank.payee,
          };
        }
      }
      return {
        id: t.id,
        date: t.date,
        amount: t.amount,
        currency: t.currency,
        payee,
        category: t.categoryName,
        status,
        linkedBankTransactionId: link?.bankTransactionId ?? null,
        suggestion,
      };
    });

    const counts = {
      linked: data.linked.length,
      suggested: liveSuggestions.length,
      bankOnly: bankRows.filter((r) => r.status === "bank_only").length,
      txOnly: txRows.filter((r) => r.status === "tx_only").length,
    };

    return { bankRows, txRows, counts };
  }, [data, rejected]);

  const onAccept = useCallback(
    async (s: SuggestionDisplay) => {
      const key = `${s.transactionId}:${s.bankTransactionId}`;
      setBusySuggestionKey(key);
      try {
        const res = await fetch("/api/reconcile/links", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactionId: s.transactionId,
            bankTransactionId: s.bankTransactionId,
            linkType: "primary",
          }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusySuggestionKey(null);
      }
    },
    [refresh],
  );

  const onReject = useCallback((s: SuggestionDisplay) => {
    setRejected((prev) => {
      const next = new Set(prev);
      next.add(`${s.transactionId}:${s.bankTransactionId}`);
      return next;
    });
  }, []);

  const onUnlink = useCallback(
    async (bankId: string, transactionId: number) => {
      setBusyBankId(bankId);
      try {
        const res = await fetch("/api/reconcile/links", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactionId,
            bankTransactionId: bankId,
          }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyBankId(null);
      }
    },
    [refresh],
  );

  const deleteBankRow = useCallback(
    async (bankId: string, deleteLinkedTransactions: boolean | null) => {
      setBusyBankId(bankId);
      try {
        const body: Record<string, unknown> = {};
        if (deleteLinkedTransactions != null) {
          body.deleteLinkedTransactions = deleteLinkedTransactions;
        }
        const res = await fetch(
          `/api/bank-transactions/${encodeURIComponent(bankId)}`,
          {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        if (res.status === 409) {
          const payload = await res.json();
          const snap = data?.bankTransactions[bankId];
          setDeleteConfirm({
            bankId,
            date: payload.bankDate ?? snap?.date ?? "",
            amount: payload.bankAmount ?? snap?.amount ?? 0,
            currency: payload.bankCurrency ?? snap?.currency ?? "CAD",
            payee: snap?.payee ?? null,
            linkedTransactionCount: payload.linkedTransactionCount ?? 0,
          });
          return;
        }
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody.error ?? `HTTP ${res.status}`);
        }
        setSelectedBankIds((prev) => {
          if (!prev.has(bankId)) return prev;
          const next = new Set(prev);
          next.delete(bankId);
          return next;
        });
        setDeleteConfirm(null);
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyBankId(null);
      }
    },
    [data, refresh],
  );

  const onBankDelete = useCallback(
    (bankId: string) => {
      void deleteBankRow(bankId, null);
    },
    [deleteBankRow],
  );

  const onToggleBankSelect = useCallback((bankId: string) => {
    setSelectedBankIds((prev) => {
      const next = new Set(prev);
      if (next.has(bankId)) next.delete(bankId);
      else next.add(bankId);
      return next;
    });
  }, []);

  const onToggleTxSelect = useCallback((txId: number) => {
    setSelectedTxIds((prev) => {
      const next = new Set(prev);
      if (next.has(txId)) next.delete(txId);
      else next.add(txId);
      return next;
    });
  }, []);

  const onToggleAllBank = useCallback(
    (checked: boolean) => {
      if (!checked) {
        setSelectedBankIds(new Set());
        return;
      }
      setSelectedBankIds(new Set(Object.keys(data?.bankTransactions ?? {})));
    },
    [data],
  );

  const onToggleAllTx = useCallback(
    (checked: boolean) => {
      if (!checked) {
        setSelectedTxIds(new Set());
        return;
      }
      setSelectedTxIds(
        new Set(
          Object.keys(data?.transactions ?? {}).map((s) => parseInt(s, 10)),
        ),
      );
    },
    [data],
  );

  const clearSelection = useCallback(() => {
    setSelectedTxIds(new Set());
    setSelectedBankIds(new Set());
  }, []);

  const bulkSelectionSums = useMemo(() => {
    let txSum = 0;
    let bankSum = 0;
    let currency = "CAD";
    if (data) {
      for (const id of selectedTxIds) {
        const t = data.transactions[id];
        if (t) {
          txSum += t.amount;
          currency = t.currency || currency;
        }
      }
      for (const id of selectedBankIds) {
        const b = data.bankTransactions[id];
        if (b) {
          bankSum += b.amount;
          currency = b.currency || currency;
        }
      }
    }
    const acct = accounts.find((a) => a.id === accountId);
    if (acct?.currency) currency = acct.currency;
    return { txSum, bankSum, currency };
  }, [data, selectedTxIds, selectedBankIds, accounts, accountId]);

  const onBulkReconcile = useCallback(async () => {
    if (selectedTxIds.size === 0 || selectedBankIds.size === 0) return;
    setBulkLinking(true);
    try {
      const res = await fetch("/api/reconcile/links/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactionIds: [...selectedTxIds],
          bankTransactionIds: [...selectedBankIds],
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      clearSelection();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBulkLinking(false);
    }
  }, [selectedTxIds, selectedBankIds, clearSelection, refresh]);

  // Edit a transaction in place: the same dialog the Transactions page opens.
  // The page's account list leaves archived accounts out; a transaction or the
  // other side of a transfer can sit on one, so the full list is loaded once.
  const onEditTransaction = useCallback(
    async (txId: number) => {
      setEditingTxId(txId);
      setError(null);
      try {
        const [tx, allAccounts] = await Promise.all([
          fetchEditableTransaction(txId),
          editAccounts ??
            fetch("/api/accounts?includeArchived=1").then((r) =>
              r.ok ? (r.json() as Promise<Account[]>) : null,
            ),
        ]);
        if (!tx) throw new Error(t("txGone"));
        if (allAccounts) setEditAccounts(allAccounts);
        // GH #512 — the portfolio form comes back to this tab.
        const target = await loadEditTarget(tx, {
          returnTo: `${window.location.pathname}${window.location.search}`,
        });
        if (target.kind === "page") {
          router.push(target.href);
          return;
        }
        setMaterializeBank(null);
        setDialogInitial(target.state);
        setDialogOpen(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setEditingTxId(null);
      }
    },
    [editAccounts, router, t],
  );

  const onMaterialize = useCallback(
    async (bankId: string) => {
      if (!data) return;
      const snap = data.bankTransactions[bankId];
      if (!snap) return;
      const acct = accounts.find((a) => a.id === snap.accountId);
      if (acct?.isInvestment === true) {
        // FINLYNQ-208 — if a user rule matches this row with a
        // `record_investment_op` action, open a PREVIEW of the op before
        // recording (mirrors normal bank reconciliation — never auto-records on
        // Create). Confirm runs the executor via /api/reconcile/apply-rules.
        // No matching rule → fall back to the manual portfolio flow.
        if (snap.suggestedInvestmentOp) {
          setRuleNotice(null);
          setError(null);
          setOpPreview({
            bankId: snap.id,
            preview: {
              op: snap.suggestedInvestmentOp,
              ticker: snap.ticker ?? null,
              securityName: snap.securityName ?? null,
              quantity: snap.quantity ?? null,
              amount: snap.amount,
              currency: snap.currency,
              accountName: safeAccountName(acct),
            },
          });
          return;
        }
        // GH #488: the form opens with this row's account, date, amount and
        // payee, and links what it saves back to the row.
        stashBankRowPrefill({
          bankId: snap.id,
          accountId: snap.accountId,
          date: snap.date,
          amount: snap.amount,
          currency: snap.currency,
          payee: snap.payee,
        });
        router.push(bankRowCreateHref(snap.id, snap.accountId));
        return;
      }
      // Issue A + B (2026-06-04): the Transfer tab is always seeded too (see
      // bankRowDialogState), and when a rule's `create_transfer` action names
      // a destination the dialog opens directly in Transfer mode with it
      // pre-filled.
      const transferDestId = snap.suggestedTransferAccountId;
      const destAcct =
        transferDestId != null
          ? accounts.find((a) => a.id === transferDestId)
          : undefined;
      // Only auto-route to Transfer mode for an OUTFLOW row (amount < 0),
      // matching the server-side transfer materializer and mobile, which
      // apply a `create_transfer` rule to money leaving the account only.
      // Investment dests need a holding/qty a rule can't supply, so they fall
      // back to Transaction mode too (the Transfer tab is still seeded).
      const autoTransfer =
        !!destAcct &&
        destAcct.isInvestment !== true &&
        destAcct.id !== snap.accountId &&
        snap.amount < 0;
      setDialogInitial(
        bankRowDialogState(snap, {
          transferAccountId: autoTransfer ? destAcct.id : undefined,
        }),
      );
      setMaterializeBank({ id: snap.id, accountId: snap.accountId });
      setDialogOpen(true);
    },
    [data, accounts, router, refresh],
  );

  // FINLYNQ-208 — confirm + record the previewed investment op. Runs the
  // executor via the single-row apply-rules route, then refreshes.
  const confirmRecordOp = useCallback(async () => {
    if (!opPreview) return;
    setRecordingOp(true);
    setError(null);
    setRuleNotice(null);
    try {
      const res = await fetch("/api/reconcile/apply-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bankRowIds: [opPreview.bankId] }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) {
        setError(body.error ?? t("recordOpFailed", { status: res.status }));
        return;
      }
      const per = body.data?.perRow?.[0];
      if (per?.matched && per.transactionId) {
        setRuleNotice(t("recordedFromRule", { op: opPreview.preview.op }));
        setOpPreview(null);
        await refresh();
      } else {
        setError(
          t("ruleNoRecord", {
            reason: per?.skipReason ? ` (${per.skipReason})` : "",
            message: per?.skipMessage ? ` ${per.skipMessage}` : "",
          }),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRecordingOp(false);
    }
  }, [opPreview, refresh, t]);


  return (
    <div className="space-y-4">
      <div
        className="flex items-center gap-2 text-xs flex-wrap"
        role="group"
        aria-label={t("dateWindow")}
      >
        <label className="text-muted-foreground" htmlFor="inbox-date-from">
          {t("from")}
        </label>
        <input
          id="inbox-date-from"
          type="date"
          value={dateFrom ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            setDateFrom(v ? v : null);
            setRejected(new Set());
          }}
          className="h-7 px-2 text-xs border border-input rounded-md bg-background"
        />
        <span className="text-muted-foreground inline-block rtl-mirror">→</span>
        <label className="text-muted-foreground" htmlFor="inbox-date-to">
          {t("to")}
        </label>
        <input
          id="inbox-date-to"
          type="date"
          value={dateTo ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            setDateTo(v ? v : null);
            setRejected(new Set());
          }}
          className="h-7 px-2 text-xs border border-input rounded-md bg-background"
        />
        <div
          className="flex items-center gap-1 ms-2"
          role="group"
          aria-label={t("quickPresets")}
        >
          {LOOKBACK_OPTIONS.map((opt) => {
            let active = false;
            if (opt.value === null) {
              active = dateFrom === null && dateTo === null;
            } else if (dateTo === todayIso()) {
              active = dateFrom === shiftDaysFromToday(-opt.value);
            }
            return (
              <Button
                key={opt.label}
                size="sm"
                variant={active ? "default" : "outline"}
                onClick={() => {
                  if (opt.value === null) {
                    setDateFrom(null);
                    setDateTo(null);
                  } else {
                    setDateFrom(shiftDaysFromToday(-opt.value));
                    setDateTo(todayIso());
                  }
                  setRejected(new Set());
                }}
                className="h-7 px-2 text-xs"
              >
                {t(`lookback.${opt.label}`)}
              </Button>
            );
          })}
        </div>
      </div>

      {ruleNotice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {ruleNotice}
        </div>
      )}

      {error && (
        <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      <BalanceSummaryCard
        summary={balanceSummary}
        loading={balanceSummaryLoading && !balanceSummary}
      />

      <TwoPaneLayout
        rightWide={isInvestmentAccount}
        leftLabel={t("transactions")}
        left={
          <TransactionsPane
            rows={txRows}
            loading={dataLoading}
            onAccept={onAccept}
            onReject={onReject}
            onRowClick={onTxRowClick}
            onEdit={(id) => void onEditTransaction(id)}
            editingTxId={editingTxId}
            highlightedTxIds={highlightedTxIds}
            busySuggestionKey={busySuggestionKey}
            selectedTxIds={selectedTxIds}
            onToggleSelect={onToggleTxSelect}
            onToggleSelectAll={onToggleAllTx}
          />
        }
        rightLabel={t("bankLedger")}
        right={
          <BankPane
            rows={bankRows}
            loading={dataLoading}
            onMaterialize={onMaterialize}
            onUnlink={onUnlink}
            onDelete={onBankDelete}
            onRowClick={onBankRowClick}
            highlightedBankIds={highlightedBankIds}
            busyBankId={busyBankId}
            selectedBankIds={selectedBankIds}
            onToggleSelect={onToggleBankSelect}
            onToggleSelectAll={onToggleAllBank}
            isInvestment={isInvestmentAccount}
          />
        }
      />

      <RecentUploadsPanel
        accountId={accountId}
        onChange={() => {
          void refresh();
        }}
      />

      <div className="flex items-center gap-4 text-xs text-muted-foreground border-t pt-3">
        <span>{t("countLinked", { count: counts.linked })}</span>
        <span>·</span>
        <span>{t("countSuggested", { count: counts.suggested })}</span>
        <span>·</span>
        <span>{t("countBankOnly", { count: counts.bankOnly })}</span>
        <span>·</span>
        <span>{t("countTxOnly", { count: counts.txOnly })}</span>
      </div>

      {deleteConfirm && (
        <ConfirmDeleteBankRow
          open
          linkedTransactionCount={deleteConfirm.linkedTransactionCount}
          bankDate={deleteConfirm.date}
          bankAmount={deleteConfirm.amount}
          bankCurrency={deleteConfirm.currency}
          bankPayee={deleteConfirm.payee}
          busy={busyBankId === deleteConfirm.bankId}
          onConfirm={(deleteLinked) => {
            void deleteBankRow(deleteConfirm.bankId, deleteLinked);
          }}
          onCancel={() => setDeleteConfirm(null)}
        />
      )}

      <InvestmentOpPreviewDialog
        open={!!opPreview}
        onOpenChange={(o) => {
          if (!o) setOpPreview(null);
        }}
        preview={opPreview?.preview ?? null}
        onConfirm={() => void confirmRecordOp()}
        busy={recordingOp}
      />

      <BulkLinkActionBar
        txCount={selectedTxIds.size}
        bankCount={selectedBankIds.size}
        txSum={bulkSelectionSums.txSum}
        bankSum={bulkSelectionSums.bankSum}
        currency={bulkSelectionSums.currency}
        busy={bulkLinking}
        onReconcile={() => void onBulkReconcile()}
        onClear={clearSelection}
      />

      <TransactionDialog
        open={dialogOpen}
        offerRuleSuggestion
        onOpenChange={(o) => {
          setDialogOpen(o);
          if (!o) {
            setDialogInitial(null);
            setMaterializeBank(null);
          }
        }}
        accounts={(editAccounts ?? accounts).map((a) => ({
          id: a.id,
          name: safeAccountName(a),
          currency: a.currency,
          isInvestment: a.isInvestment,
          archived: a.archived,
        }))}
        categories={categories}
        holdings={holdings}
        initialState={dialogInitial}
        // The dialog reads its opening state only when it opens, so close it
        // before moving to another leg of the same group.
        onLinkedSiblingClick={(s) => {
          setDialogOpen(false);
          void onEditTransaction(s.id);
        }}
        onSaved={async (txId, ctx) => {
          const linkError = materializeBank
            ? await linkSavedToBankRow(materializeBank, txId, ctx)
            : null;
          setMaterializeBank(null);
          // refresh() clears the error, so report a failed link after it.
          await refresh();
          if (linkError) setError(linkError);
        }}
      />
    </div>
  );
}
