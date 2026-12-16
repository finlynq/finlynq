"use client";

/**
 * InvestmentOpPreviewDialog (FINLYNQ-208) — preview-before-record for an
 * investment bank row that a `record_investment_op` rule matched.
 *
 * Mirrors normal bank reconciliation: clicking "Create" on a reconcile row
 * shows what WILL be recorded and waits for an explicit confirm — it never
 * auto-records. The preview is built from the captured row data + the matched
 * op (the rule's default bindings read qty/amount straight off the row, which
 * is what the executor records).
 *
 * Neutral (non-destructive) styling — recording a transaction isn't a delete,
 * so this intentionally does NOT reuse the destructive ConfirmDialog.
 */

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/currency";

export interface InvestmentOpPreview {
  /** Op the matched rule will record (buy/sell/dividend/interest/fee/…). */
  op: string;
  ticker: string | null;
  securityName: string | null;
  /** Captured share/unit quantity (signed). */
  quantity: number | null;
  /** Bank row signed amount. */
  amount: number;
  currency: string;
  /** Display name of the investment account the op books into. */
  accountName: string;
}

function fmtQty(q: number | null): string {
  if (q == null || !Number.isFinite(q)) return "—";
  return String(Number(Math.abs(q).toFixed(6)));
}

export function InvestmentOpPreviewDialog({
  open,
  onOpenChange,
  preview,
  onConfirm,
  busy = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preview: InvestmentOpPreview | null;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const t = useTranslations("import.reconcile.investmentOp");
  const tc = useTranslations("common");
  if (!preview) return null;
  const op = preview.op;
  const isTrade = op === "buy" || op === "sell";
  // Income settled as shares (DRIP) — the suggestion label carries "(shares)".
  const isShares = /\(shares\)\s*$/.test(op);
  const showSecurityQty = isTrade || isShares;
  const security = preview.ticker || preview.securityName || "—";
  const amountAbs = formatCurrency(Math.abs(preview.amount), preview.currency || "CAD");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy && !next) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <div className="text-sm space-y-3">
          <p className="text-muted-foreground">
            {t("intro")}
          </p>
          <dl className="rounded-md border bg-muted/20 p-3 grid grid-cols-[7rem_1fr] gap-y-1.5 gap-x-3">
            <dt className="text-muted-foreground">{t("operation")}</dt>
            <dd className="font-semibold uppercase tracking-wide">{op}</dd>
            {showSecurityQty && (
              <>
                <dt className="text-muted-foreground">{t("security")}</dt>
                <dd className="font-mono">{security}</dd>
                <dt className="text-muted-foreground">{t("quantity")}</dt>
                <dd className="tabular-nums">{fmtQty(preview.quantity)}</dd>
              </>
            )}
            {!showSecurityQty && security !== "—" && (
              <>
                <dt className="text-muted-foreground">{t("security")}</dt>
                <dd className="font-mono">{security}</dd>
              </>
            )}
            <dt className="text-muted-foreground">{t("amount")}</dt>
            <dd className="tabular-nums">{amountAbs}</dd>
            <dt className="text-muted-foreground">{t("account")}</dt>
            <dd><bdi>{preview.accountName}</bdi></dd>
          </dl>
          <p className="text-xs text-muted-foreground italic">
            {isTrade
              ? t("tradeNote")
              : isShares
                ? t("sharesNote")
                : t("cashNote")}
          </p>
        </div>
        <div className="flex gap-2 mt-2">
          <Button
            variant="outline"
            className="flex-1"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {tc("cancel")}
          </Button>
          <Button
            className="flex-1"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? t("recording") : t("record", { op })}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
