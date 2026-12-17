"use client";

/**
 * ConfirmDeleteBankRow — shared 409-confirmation modal for the
 * `DELETE /api/bank-transactions/[bankId]` per-row delete flow
 * (2026-05-27).
 *
 * Mirrors the pattern used by the batch-undo modal in
 * `recent-uploads-panel.tsx` so per-row + per-batch delete share the
 * same visual contract:
 *   - Delete all  → POST with { deleteLinkedTransactions: true }
 *   - Keep tx     → POST with { deleteLinkedTransactions: false }
 *   - Cancel      → no-op
 *
 * Used from:
 *   - BankPane (/reconcile)
 *   - DbPane parent (/import/pending)
 *
 * The parent component owns the actual fetch call — this component is
 * pure presentation + a 3-way callback.
 */

import { ltrIsolate } from "@/lib/i18n/format-locale";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/currency";

export interface ConfirmDeleteBankRowProps {
  open: boolean;
  /** Counts surfaced by the 409 response payload. */
  linkedTransactionCount: number;
  /** Bank row identifier — date/amount/currency are surfaced in the
   *  modal copy so the user can confirm they're deleting the right row. */
  bankDate: string;
  bankAmount: number;
  bankCurrency: string;
  bankPayee: string | null;
  /** True while a delete fetch is in flight — disables buttons. */
  busy: boolean;
  onConfirm: (deleteLinkedTransactions: boolean) => void;
  onCancel: () => void;
}

export function ConfirmDeleteBankRow({
  open,
  linkedTransactionCount,
  bankDate,
  bankAmount,
  bankCurrency,
  bankPayee,
  busy,
  onConfirm,
  onCancel,
}: ConfirmDeleteBankRowProps) {
  const t = useTranslations("import.reconcile.confirmDelete");
  const tc = useTranslations("common");
  if (!open) return null;

  const count = linkedTransactionCount;
  const b = (chunks: React.ReactNode) => <strong>{chunks}</strong>;
  const amount = formatCurrency(bankAmount, bankCurrency || "CAD");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="w-full max-w-md rounded-lg border bg-card p-5 shadow-lg">
        <h3 className="text-base font-semibold">
          {t("title", { count })}
        </h3>
        <p className="mt-2 text-sm text-muted-foreground">
          {bankPayee
            ? t.rich("deletingWithPayee", {
                amount,
                date: bankDate,
                payee: bankPayee,
                b,
                i: (chunks) => (
                  <span className="italic">
                    <bdi>{chunks}</bdi>
                  </span>
                ),
              })
            : t.rich("deleting", { amount, date: ltrIsolate(bankDate), b })}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {t.rich("linkedTo", { count, b })}
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          {t("howHandle", { count })}
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <Button
            onClick={() => onConfirm(true)}
            disabled={busy}
            className="bg-rose-700 hover:bg-rose-800 text-white"
          >
            {t("deleteAll", { count })}
          </Button>
          <Button
            variant="outline"
            onClick={() => onConfirm(false)}
            disabled={busy}
          >
            {t("keep", { count })}
          </Button>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {tc("cancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}
