/**
 * FINLYNQ-176 — lot inspector dialog. FINLYNQ-178 — manual lot reassignment.
 *
 * Opened from a per-account holding row in the portfolio All-Holdings table.
 * Fetches GET /api/portfolio/holdings/[holdingId]/lots?accountId=N and shows
 * every lot (open qty, cost basis, side, status) together with the closures
 * that consume it (the sell / transfer-out, with per-closure qty + realized
 * gain).
 *
 * FINLYNQ-178: each SELL closure now carries an "Edit allocation" affordance
 * that opens a lot picker pre-seeded with the closure's current allocation.
 * The user re-points the closure onto lots of their choosing; a preview
 * (opened shorts + restated realized gain) is fetched before they commit
 * (preview-then-commit, mirroring FINLYNQ-176). Posts to
 * POST /api/portfolio/holdings/[holdingId]/lots/reassign. Same-account only.
 *
 * The lot picker lists what `saleLotChoices` (lib/portfolio/lots/
 * sale-lot-choices.ts, shared with the server's refusal) allows: every lot the
 * sale already uses, including one it used up, plus lots bought on or before
 * the sale that still hold shares. It used to list only lots still open, so a
 * sale that used up its lot kept those shares in the total with no field to
 * lower them, and could never be re-matched.
 *
 * A sale that sold more than was held opened a short for the rest: it gets a
 * "Sold short" row (sent as lot 0) and the total is the whole sale, so saving
 * opens the short again. Once a later buy has closed some of that short the
 * editor explains and offers nothing to save; the server refuses it too
 * (`short_already_covered`), since re-matching would erase that closing.
 */

"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LotAllocationMatrix } from "@/components/portfolio/lot-allocation-matrix";
import { formatCurrency } from "@/lib/currency";
import { saleLotChoices, shortOpenedBySale } from "@/lib/portfolio/lots/sale-lot-choices";
import { SHORT_LOT_ID } from "@/lib/portfolio/lots/allocate";
import { coveredShortMessage } from "@/lib/portfolio/lots/reassign-errors";
import { intlTag, ltrIsolate } from "@/lib/i18n/format-locale";

interface LotRow {
  id: number;
  accountId: number;
  openTxId: number;
  openDate: string;
  side: "long" | "short";
  origin: string;
  status: string;
  qtyOriginal: number;
  qtyRemaining: number;
  costPerShare: number;
  currency: string;
}
interface ClosureRow {
  id: number;
  lotId: number;
  closeTxId: number;
  closeDate: string;
  qtyClosed: number;
  proceedsPerShare: number;
  costPerShare: number;
  realizedGain: number;
  currency: string;
  closeKind: string;
  /** True when this closure consumes a lot that opened AFTER the close date
   *  — the fingerprint of an out-of-order import. Warn-but-allow. */
  openAfterClose?: boolean;
}

interface RebuildResult {
  lotsWritten: number;
  closuresWritten: number;
  txProcessed: number;
  warnings: string[];
}

interface ReassignPreview {
  proposedClosures: Array<{
    lotId: number;
    qtyClosed: number;
    realizedGain: number;
    isNewShortLot: boolean;
  }>;
  openedShortLots: Array<{ qty: number; currency: string }>;
  realizedGainDeltaByYear: Record<string, number>;
}

const EPS = 1e-6;

export function LotInspectorDialog({
  open,
  onOpenChange,
  holdingId,
  accountId,
  holdingName,
  accountName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  holdingId: number | null;
  accountId: number | null;
  holdingName?: string;
  accountName?: string;
}) {
  const t = useTranslations("portfolio");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lots, setLots] = useState<LotRow[]>([]);
  const [closures, setClosures] = useState<ClosureRow[]>([]);
  const [reloadKey, setReloadKey] = useState(0);

  // FINLYNQ-178 reassignment editor state. `editTxId` is the closeTxId being
  // reallocated; `alloc` maps lotId → qty the user has chosen.
  const [editTxId, setEditTxId] = useState<number | null>(null);
  const [alloc, setAlloc] = useState<Record<number, string>>({});
  const [reassignBusy, setReassignBusy] = useState(false);
  const [reassignError, setReassignError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReassignPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  // Rebuild-this-ticker state (FINLYNQ — out-of-order-import fix).
  const [rebuildConfirmOpen, setRebuildConfirmOpen] = useState(false);
  const [rebuildBusy, setRebuildBusy] = useState(false);
  const [rebuildError, setRebuildError] = useState<string | null>(null);
  const [rebuildResult, setRebuildResult] = useState<RebuildResult | null>(null);
  // Whole-ticker allocation matrix (FINLYNQ — "Edit all allocations").
  const [showMatrix, setShowMatrix] = useState(false);

  useEffect(() => {
    if (!open || holdingId == null) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const qs = accountId != null ? `?accountId=${accountId}` : "";
    fetch(`/api/portfolio/holdings/${holdingId}/lots${qs}`)
      .then(async (res) => {
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d?.error ?? t("inspector.loadFailedStatus", { status: res.status }));
        }
        return res.json();
      })
      .then((data: { lots: LotRow[]; closures: ClosureRow[] }) => {
        if (cancelled) return;
        setLots(data.lots ?? []);
        setClosures(data.closures ?? []);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : t("inspector.loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t is only read for an error fallback
  }, [open, holdingId, accountId, reloadKey]);

  // Reset the editor whenever the dialog (re)opens or the holding changes.
  useEffect(() => {
    setEditTxId(null);
    setAlloc({});
    setPreview(null);
    setReassignError(null);
    setRebuildError(null);
    setRebuildResult(null);
    setRebuildConfirmOpen(false);
    setShowMatrix(false);
  }, [open, holdingId, accountId]);

  const closuresByLot = new Map<number, ClosureRow[]>();
  for (const c of closures) {
    const arr = closuresByLot.get(c.lotId) ?? [];
    arr.push(c);
    closuresByLot.set(c.lotId, arr);
  }

  // Closures grouped by the sell tx that produced them (a sell may span lots).
  const closuresByTx = useMemo(() => {
    const m = new Map<number, ClosureRow[]>();
    for (const c of closures) {
      const arr = m.get(c.closeTxId) ?? [];
      arr.push(c);
      m.set(c.closeTxId, arr);
    }
    return m;
  }, [closures]);

  // The lots the sale being edited can use (the reassignment target pool):
  // every lot it already uses, including one it used up, plus lots bought on
  // or before the sale that still hold shares. Same-account only — the GET
  // already scopes them. Rule shared with the server in sale-lot-choices.ts.
  const editCloseDate = editTxId == null ? null : closuresByTx.get(editTxId)?.[0]?.closeDate ?? null;
  const editChoices = useMemo(() => {
    if (editTxId == null || editCloseDate == null) return [];
    return saleLotChoices(lots, {
      closeDate: editCloseDate,
      closures: closuresByTx.get(editTxId) ?? [],
    });
  }, [lots, closuresByTx, editTxId, editCloseDate]);

  // The short this sale opened for the part no lot covered (sold short).
  const editShort = useMemo(
    () => (editTxId == null ? { qty: 0, covered: 0 } : shortOpenedBySale(lots, editTxId)),
    [lots, editTxId],
  );
  const shortCovered = editShort.covered > EPS;

  // A lot bought after the sale may keep only what the sale already takes
  // from it; the server refuses more, so don't offer to send it.
  const laterLotOverLimit = editChoices.some(
    (ch) => ch.boughtAfterSale && Number(alloc[ch.lot.id] || 0) > ch.available + EPS,
  );

  function startEdit(closeTxId: number) {
    const txClosures = closuresByTx.get(closeTxId) ?? [];
    const seed: Record<number, string> = {};
    for (const c of txClosures) {
      const next = (seed[c.lotId] ? Number(seed[c.lotId]) : 0) + c.qtyClosed;
      seed[c.lotId] = String(Math.round(next * 1e6) / 1e6);
    }
    const soldShort = shortOpenedBySale(lots, closeTxId).qty;
    if (soldShort > EPS) seed[SHORT_LOT_ID] = String(soldShort);
    setEditTxId(closeTxId);
    setAlloc(seed);
    setPreview(null);
    setReassignError(null);
  }

  function cancelEdit() {
    setEditTxId(null);
    setAlloc({});
    setPreview(null);
    setReassignError(null);
  }

  // The whole sale: shares taken from lots + any sold short.
  const saleTotalForEdit = useMemo(() => {
    if (editTxId == null) return 0;
    const fromLots = (closuresByTx.get(editTxId) ?? []).reduce((s, c) => s + c.qtyClosed, 0);
    return Math.round((fromLots + editShort.qty) * 1e6) / 1e6;
  }, [editTxId, closuresByTx, editShort]);

  const allocTotal = useMemo(
    () =>
      Object.values(alloc).reduce((s, v) => {
        const n = Number(v);
        return s + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0),
    [alloc],
  );

  const sumMatches = Math.abs(allocTotal - saleTotalForEdit) <= EPS;

  function buildPerLotQty() {
    return Object.entries(alloc)
      .map(([lotId, v]) => ({ lotId: Number(lotId), qty: Number(v) }))
      .filter((p) => Number.isFinite(p.qty) && p.qty > EPS);
  }

  async function fetchPreview() {
    if (editTxId == null || holdingId == null) return;
    setPreviewBusy(true);
    setReassignError(null);
    setPreview(null);
    try {
      const res = await fetch(`/api/portfolio/holdings/${holdingId}/lots/reassign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ closeTxId: editTxId, perLotQty: buildPerLotQty(), preview: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? t("inspector.previewFailedStatus", { status: res.status }));
      setPreview(data.preview as ReassignPreview);
    } catch (e: unknown) {
      setReassignError(e instanceof Error ? e.message : t("inspector.previewFailed"));
    } finally {
      setPreviewBusy(false);
    }
  }

  async function commitReassign() {
    if (editTxId == null || holdingId == null) return;
    setReassignBusy(true);
    setReassignError(null);
    try {
      const res = await fetch(`/api/portfolio/holdings/${holdingId}/lots/reassign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ closeTxId: editTxId, perLotQty: buildPerLotQty(), preview: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? t("inspector.reassignFailedStatus", { status: res.status }));
      // Reload the inspector to reflect the new allocation.
      cancelEdit();
      setReloadKey((k) => k + 1);
    } catch (e: unknown) {
      setReassignError(e instanceof Error ? e.message : t("inspector.reassignFailed"));
    } finally {
      setReassignBusy(false);
    }
  }

  // Any closure consuming a lot that opened after its close date → the
  // out-of-order-import fingerprint a rebuild fixes.
  const hasTemporalWarning = useMemo(
    () => closures.some((c) => c.openAfterClose),
    [closures],
  );

  async function runRebuild() {
    if (holdingId == null) return;
    setRebuildBusy(true);
    setRebuildError(null);
    setRebuildResult(null);
    try {
      const res = await fetch(`/api/portfolio/holdings/${holdingId}/lots/rebuild`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? t("inspector.rebuildFailedStatus", { status: res.status }));
      setRebuildResult({
        lotsWritten: data.lotsWritten ?? 0,
        closuresWritten: data.closuresWritten ?? 0,
        txProcessed: data.txProcessed ?? 0,
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
      });
      setRebuildConfirmOpen(false);
      // Reload the inspector to reflect the rebuilt lots.
      cancelEdit();
      setReloadKey((k) => k + 1);
    } catch (e: unknown) {
      setRebuildError(e instanceof Error ? e.message : t("rebuild.failed"));
    } finally {
      setRebuildBusy(false);
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={showMatrix ? "sm:max-w-[97vw] w-[97vw] h-[95vh] max-h-[95vh] flex flex-col overflow-hidden overflow-y-hidden" : "sm:max-w-2xl"}>
        <DialogHeader>
          <DialogTitle className="text-base">
            {t("inspector.title")}
            {holdingName ? <span className="text-muted-foreground font-normal"> — <bdi>{holdingName}</bdi></span> : null}
            {accountName ? <span className="text-muted-foreground font-normal text-sm"> (<bdi>{accountName}</bdi>)</span> : null}
          </DialogTitle>
        </DialogHeader>

        {loading && <p className="text-sm text-muted-foreground">{t("inspector.loadingLots")}</p>}
        {error && !loading && (
          <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
        )}
        {!loading && !error && lots.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t("inspector.noLots")}
          </p>
        )}

        {/* Whole-ticker allocation matrix ("Edit all allocations") */}
        {!loading && !error && editTxId == null && showMatrix && holdingId != null && accountId != null && (
          <LotAllocationMatrix
            holdingId={holdingId}
            accountId={accountId}
            lots={lots}
            closures={closures}
            onCancel={() => setShowMatrix(false)}
            onApplied={() => {
              setShowMatrix(false);
              setReloadKey((k) => k + 1);
            }}
          />
        )}

        {/* Rebuild this ticker + out-of-order warning banner (lot-list view only) */}
        {!loading && !error && editTxId == null && !showMatrix && lots.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {t("inspector.rebuildIntro")}
              </p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setShowMatrix(true)}>
                  {t("matrix.title")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setRebuildResult(null);
                    setRebuildError(null);
                    setRebuildConfirmOpen(true);
                  }}
                  disabled={rebuildBusy}
                >
                  {rebuildBusy ? t("rebuild.rebuilding") : t("inspector.rebuildLots")}
                </Button>
              </div>
            </div>
            {hasTemporalWarning && (
              <div className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {t.rich("inspector.temporalWarning", { strong: (chunks) => <strong>{chunks}</strong> })}
              </div>
            )}
            {rebuildError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{rebuildError}</p>
            )}
            {rebuildResult && (
              <div className="rounded-md border border-emerald-300 dark:border-emerald-700 bg-emerald-50/60 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300 space-y-1">
                <p>
                  {t("inspector.rebuildResult", {
                    lots: rebuildResult.lotsWritten,
                    closures: rebuildResult.closuresWritten,
                    txs: rebuildResult.txProcessed,
                  })}
                </p>
                {rebuildResult.warnings.length > 0 && (
                  <ul className="list-disc ps-4 text-amber-700 dark:text-amber-400">
                    {rebuildResult.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {/* FINLYNQ-178 — reassignment editor (replaces the lot list while open) */}
        {!loading && !error && editTxId != null && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">
                {t("inspector.reassignTitle", { id: editTxId })}
                {editCloseDate ? (
                  <span className="text-muted-foreground font-normal"> · {t("inspector.soldOn", { date: ltrIsolate(editCloseDate) })}</span>
                ) : null}
              </h3>
              <span
                className={`text-xs font-mono ${sumMatches ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
              >
                {t("inspector.allocOfTotal", { alloc: allocTotal.toLocaleString(intlTag(null)), total: saleTotalForEdit.toLocaleString(intlTag(null)) })}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("inspector.reassignIntro", { total: saleTotalForEdit.toLocaleString(intlTag(null)) })}
            </p>

            {shortCovered && (
              <div className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {coveredShortMessage({ shortQty: editShort.qty, coveredQty: editShort.covered })}
              </div>
            )}

            {!shortCovered && (
            <div className="space-y-1.5 max-h-[40vh] overflow-y-auto">
              {editChoices.length === 0 && editShort.qty <= EPS && (
                <p className="text-xs text-muted-foreground">
                  {t("inspector.noChoices")}
                </p>
              )}
              {editChoices.map(({ lot, current, available, boughtAfterSale }) => (
                <div
                  key={lot.id}
                  data-testid={`reassign-lot-${lot.id}`}
                  className="rounded-md border border-border px-3 py-1.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-medium">{t("matrix.lotNumber", { id: lot.id })}</span>
                      <span className="text-muted-foreground">
                        {t("inspector.choiceDetail", {
                          date: ltrIsolate(lot.openDate),
                          available: available.toLocaleString(intlTag(null)),
                          price: formatCurrency(lot.costPerShare, lot.currency),
                        })}
                        {current > EPS ? t("inspector.choiceCurrent", { qty: current.toLocaleString(intlTag(null)) }) : ""}
                      </span>
                    </span>
                    <Input
                      type="number"
                      min={0}
                      max={boughtAfterSale ? available : undefined}
                      step="any"
                      aria-label={t("inspector.sharesFromLot", { id: lot.id })}
                      className="h-7 w-24 shrink-0 text-end"
                      value={alloc[lot.id] ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        setPreview(null);
                        setAlloc((a) => ({ ...a, [lot.id]: v }));
                      }}
                    />
                  </div>
                  {boughtAfterSale && (
                    <p className="text-amber-700 dark:text-amber-400">
                      ⚠ {t("inspector.boughtAfter", { available: available.toLocaleString(intlTag(null)) })}
                    </p>
                  )}
                </div>
              ))}
              {editShort.qty > EPS && (
                <div
                  data-testid="reassign-lot-short"
                  className="flex items-center justify-between gap-3 rounded-md border border-rose-300/70 dark:border-rose-800/70 px-3 py-1.5 text-xs"
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium text-rose-700 dark:text-rose-400">{t("inspector.soldShort")}</span>
                    <span className="text-muted-foreground">
                      {t("inspector.soldShortDetail", { qty: editShort.qty.toLocaleString(intlTag(null)) })}
                    </span>
                  </span>
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    aria-label={t("inspector.sharesSoldShort")}
                    className="h-7 w-24 shrink-0 text-end"
                    value={alloc[SHORT_LOT_ID] ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPreview(null);
                      setAlloc((a) => ({ ...a, [SHORT_LOT_ID]: v }));
                    }}
                  />
                </div>
              )}
            </div>
            )}

            {reassignError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{reassignError}</p>
            )}

            {preview && (
              <div className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30 px-3 py-2 text-xs space-y-1">
                <p className="font-medium text-amber-800 dark:text-amber-300">{t("inspector.preview")}</p>
                {preview.openedShortLots.length > 0 ? (
                  <p>
                    {t("inspector.opensShorts", {
                      count: preview.openedShortLots.length,
                      qtys: preview.openedShortLots.map((s) => s.qty.toLocaleString(intlTag(null))).join(", "),
                    })}
                  </p>
                ) : (
                  <p>{t("inspector.noShorts")}</p>
                )}
                {Object.keys(preview.realizedGainDeltaByYear).length > 0 ? (
                  <p>
                    {t("inspector.restates", {
                      years: Object.entries(preview.realizedGainDeltaByYear)
                        .map(([y, d]) => ltrIsolate(`${y}: ${d >= 0 ? "+" : ""}${d.toLocaleString(intlTag(null))}`))
                        .join(", "),
                    })}
                  </p>
                ) : (
                  <p>{t("inspector.unchanged")}</p>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={cancelEdit} disabled={reassignBusy}>
                {t("matrix.cancel")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={fetchPreview}
                disabled={!sumMatches || laterLotOverLimit || shortCovered || previewBusy || reassignBusy}
              >
                {previewBusy ? t("inspector.previewing") : t("inspector.preview")}
              </Button>
              <Button
                size="sm"
                onClick={commitReassign}
                disabled={!sumMatches || laterLotOverLimit || shortCovered || reassignBusy}
              >
                {reassignBusy ? t("costBasis.saving") : t("inspector.reassign")}
              </Button>
            </div>
          </div>
        )}

        {!loading && !error && editTxId == null && !showMatrix && lots.length > 0 && (
          <div className="space-y-3 max-h-[60vh] overflow-y-auto">
            {lots.map((lot) => {
              const lotClosures = closuresByLot.get(lot.id) ?? [];
              return (
                <div
                  key={lot.id}
                  className="rounded-md border border-border overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-3 py-2">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-medium">{t("matrix.lotNumber", { id: lot.id })}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {t(`inspector.side.${lot.side}`)}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {lot.origin}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${lot.status === "open" ? "border-emerald-500 text-emerald-600 dark:text-emerald-400" : ""}`}
                      >
                        {lot.status}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {t("inspector.openedOn", { date: ltrIsolate(lot.openDate) })}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-muted-foreground">
                      {t("inspector.allocOfTotal", { alloc: lot.qtyRemaining.toLocaleString(intlTag(null)), total: lot.qtyOriginal.toLocaleString(intlTag(null)) })}
                      {" @ "}
                      {formatCurrency(lot.costPerShare, lot.currency)}
                    </div>
                  </div>
                  {lotClosures.length > 0 ? (
                    <ul className="divide-y divide-border/60 text-xs">
                      {lotClosures.map((c) => (
                        <li
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5"
                        >
                          <span className="text-muted-foreground flex items-center gap-1.5">
                            {c.openAfterClose && (
                              <span
                                className="text-amber-600 dark:text-amber-400"
                                title={t("inspector.closureLaterTitle", { date: ltrIsolate(c.closeDate) })}
                              >
                                ⚠
                              </span>
                            )}
                            {c.closeKind} · {t("inspector.txNumber", { id: c.closeTxId })} · {c.closeDate}
                          </span>
                          <span className="flex items-center gap-3 font-mono">
                            <span>{t("inspector.shares", { qty: c.qtyClosed.toLocaleString(intlTag(null)) })}</span>
                            <span className="text-muted-foreground">
                              @ {formatCurrency(c.proceedsPerShare, c.currency)}
                            </span>
                            <span
                              className={
                                c.realizedGain >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }
                            >
                              {c.realizedGain >= 0 ? "+" : ""}
                              {formatCurrency(c.realizedGain, c.currency)}
                            </span>
                            {c.closeKind === "sell" && (
                              <button
                                type="button"
                                className="text-[11px] text-primary underline-offset-2 hover:underline"
                                onClick={() => startEdit(c.closeTxId)}
                              >
                                {t("inspector.editAllocation")}
                              </button>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="px-3 py-1.5 text-xs text-muted-foreground">
                      {t("inspector.noClosures")}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      open={rebuildConfirmOpen}
      onOpenChange={setRebuildConfirmOpen}
      title={t("inspector.rebuildConfirmTitle")}
      description={
        accountName
          ? t("inspector.rebuildConfirmInAccount", { holding: holdingName ?? t("inspector.thisHolding"), account: accountName })
          : t("inspector.rebuildConfirm", { holding: holdingName ?? t("inspector.thisHolding") })
      }
      confirmLabel={t("inspector.rebuildLots")}
      busyLabel={t("rebuild.rebuilding")}
      busy={rebuildBusy}
      onConfirm={runRebuild}
    />
    </>
  );
}
