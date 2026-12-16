"use client";

/**
 * Two-pane reconcile header + toolbar + re-apply-rules modal
 * (FINLYNQ-118 Phase 4).
 *
 * The batch-open header: title/subline, the Open-reconciliation link, the
 * Re-apply rules / Discard all / Send-to-bank-ledger action buttons, and the
 * FINLYNQ-88 re-apply confirmation Dialog. Extracted verbatim from
 * import/pending/page.tsx; all state + callbacks owned by the page.
 */

import { ltrIsolate, flowArrow } from "@/lib/i18n/format-locale";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  ArrowLeft, ArrowRight, Check, X, Sparkles,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { StagedDetail } from "../_types";

export function ReconcileHeader({
  detail,
  accountId,
  acting,
  reapplying,
  selectedCount,
  reapplyModalOpen,
  setReapplyModalOpen,
  closeDetail,
  reapplyRules,
  reject,
  approve,
}: {
  detail: StagedDetail | null;
  accountId: number | null;
  acting: boolean;
  reapplying: boolean;
  selectedCount: number;
  reapplyModalOpen: boolean;
  setReapplyModalOpen: (v: boolean) => void;
  closeDetail: () => void;
  reapplyRules: () => void;
  reject: () => void;
  approve: () => void;
}) {
  const t = useTranslations("import.staging.header");
  const tc = useTranslations("common");
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={closeDetail}
            className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="h-4 w-4" />
            {t("back")}
          </button>
          <h1 className="text-xl font-semibold tracking-tight">
            {detail
              ? detail.staged.source === "upload"
                ? detail.staged.originalFilename || t("uploadedFile")
                : detail.staged.subject || t("noSubject")
              : tc("loading")}
          </h1>
          {detail && (
            <p className="text-xs text-muted-foreground mt-0.5">
              {detail.staged.source === "upload" && detail.staged.fileFormat
                ? t("formatUpload", { format: ltrIsolate(detail.staged.fileFormat.toUpperCase()) })
                : t("from", { address: detail.staged.fromAddress || t("unknown") })}
              {" · "}
              {t("rows", { count: detail.rows.length })}
              {detail.staged.dateRangeStart && detail.staged.dateRangeEnd && (
                <>
                  {" · "}
                  {ltrIsolate(detail.staged.dateRangeStart ?? "")} {flowArrow()} {ltrIsolate(detail.staged.dateRangeEnd ?? "")}
                </>
              )}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Link
            href={
              accountId != null
                ? `/reconcile?account=${accountId}`
                : "/reconcile"
            }
            className={buttonVariants({ variant: "outline" })}
          >
            {t("openReconciliation")}
            <ArrowRight className="h-4 w-4 ms-1.5" />
          </Link>
          <Button
            variant="outline"
            onClick={() => setReapplyModalOpen(true)}
            disabled={acting || reapplying}
            title={t("reapplyTitle")}
          >
            <Sparkles className="h-4 w-4 me-1.5" />
            {t("reapplyRules")}
          </Button>
          <Button
            variant="ghost"
            onClick={reject}
            disabled={acting}
            className="text-rose-700 hover:text-rose-800 hover:bg-rose-50"
          >
            <X className="h-4 w-4 me-1.5" />
            {t("discardAll")}
          </Button>
          <Button onClick={approve} disabled={acting || selectedCount === 0}>
            <Check className="h-4 w-4 me-1.5" />
            {t("send")} {selectedCount > 0 && `(${selectedCount})`}
          </Button>
        </div>
      </div>

      {/* FINLYNQ-88 — Re-apply rules confirmation modal. */}
      <Dialog open={reapplyModalOpen} onOpenChange={setReapplyModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("reapplyDialogTitle")}</DialogTitle>
            <DialogDescription className="space-y-3 pt-2">
              <span className="block">
                {t("reapplyBody1")}
              </span>
              <span className="block">
                {t("reapplyBody2")}
              </span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setReapplyModalOpen(false)}
              disabled={reapplying}
            >
              {tc("cancel")}
            </Button>
            <Button onClick={reapplyRules} disabled={reapplying}>
              <Sparkles className="h-4 w-4 me-1.5" />
              {reapplying ? t("reapplying") : t("reapply")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
