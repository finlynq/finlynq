"use client";

/**
 * "Table" tab of a loan's schedule panel (2026-10-12): the schedule, and the
 * two ways to make it the user's own.
 *
 *   - Calculated schedule: every row's payment and interest can be edited on
 *     its own. A different payment (more, less, or a skipped one) keeps the
 *     interest calculated from the balance owed; a different interest (what
 *     the lender actually charged) keeps the payment. Either way the principal
 *     and every later balance follow, and the payoff date moves.
 *   - Manual schedule: the user's own rows replace the calculation. They can
 *     be typed in here, or edited in a spreadsheet: "Download template" gives
 *     a CSV of the current schedule and "Upload schedule" reads it back. There
 *     is no column mapping; the template's first line is the format.
 *
 * All saves go to PUT /api/loans/schedule, which validates by building the
 * resulting schedule. The parent re-fetches the schedule after every change.
 */

import { ltrIsolate } from "@/lib/i18n/format-locale";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localizedServerText } from "@/lib/i18n/server-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency } from "@/lib/currency";
import { exportCsv } from "@/lib/csv-export";
import { parseSaveError } from "@/lib/save-error";
import {
  parseScheduleCsv,
  scheduleTemplateRows,
  SCHEDULE_CSV_COLUMNS,
} from "@/lib/loans/manual-schedule";

type Row = {
  period: number;
  date: string;
  payment: number;
  principal: number;
  interest: number;
  balance: number;
  interestOverridden?: boolean;
  paymentOverridden?: boolean;
};
type Field = "payment" | "interest";
type DraftRow = { date: string; payment: string; interest: string };
type Pending =
  | { kind: "upload"; rows: { date: string; payment: number; interest: number }[]; file: string }
  | { kind: "to-manual" }
  | { kind: "to-calculated" }
  | { kind: "reset-interest" }
  | { kind: "reset-payments" };

export function LoanScheduleEditor({
  loan,
  schedule,
  mode,
  onChanged,
}: {
  loan: { id: number; name: string; currency: string };
  schedule: Row[];
  mode: "calculated" | "manual";
  /** Called after any saved change, so the page rebuilds the schedule. */
  onChanged: () => void;
}) {
  const t = useTranslations("loans.schedule");
  const tc = useTranslations("common");
  const tsm = useTranslations("serverMessages");
  const english = useLocale() === "en";
  const fileRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  // Calculated mode: the cell (row date + field) being edited, and its text.
  const [editing, setEditing] = useState<{ date: string; field: Field } | null>(null);
  const [editValue, setEditValue] = useState("");
  // Manual mode: local copy of the rows while they are being edited.
  const [draft, setDraft] = useState<DraftRow[] | null>(null);

  const overridden = schedule.filter((r) => r.interestOverridden).length;
  const editedPayments = schedule.filter((r) => r.paymentOverridden).length;
  const fmt = (n: number) => formatCurrency(n, loan.currency);

  /** PUT a change; returns true when it was saved. Keeps the user's input on failure. */
  async function save(change: Record<string, unknown>): Promise<boolean> {
    if (saving) return false;
    setSaving(true);
    setError("");
    setProblems([]);
    try {
      const res = await fetch("/api/loans/schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loanId: loan.id, ...change }),
      });
      if (!res.ok) {
        setError(await parseSaveError(res, t("errors.save")));
        return false;
      }
      onChanged();
      return true;
    } catch {
      setError(t("errors.network"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function downloadTemplate() {
    const safe = loan.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "loan";
    exportCsv(
      scheduleTemplateRows(schedule),
      SCHEDULE_CSV_COLUMNS.map((c) => ({ header: c, accessor: (r) => r[c] })),
      `${safe}-schedule.csv`,
      // No BOM: the first cell must read exactly "date" when it comes back.
      { bom: false },
    );
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // let the same file be picked again after a fix
    if (!file) return;
    setError("");
    const parsed = parseScheduleCsv(await file.text());
    if (!parsed.ok) {
      setProblems(
        parsed.errors.map((line, i) =>
          localizedServerText(tsm, english, line, parsed.problems[i]?.key, parsed.problems[i]?.values),
        ),
      );
      return;
    }
    setProblems([]);
    setPending({ kind: "upload", rows: parsed.rows, file: file.name });
  }

  async function confirmPending() {
    if (!pending) return;
    const ok =
      pending.kind === "upload"
        ? await save({ manualSchedule: pending.rows })
        : pending.kind === "to-manual"
          ? await save({
              manualSchedule: schedule.map((r) => ({ date: r.date, payment: r.payment, interest: r.interest })),
            })
          : pending.kind === "to-calculated"
            ? await save({ manualSchedule: null })
            : pending.kind === "reset-payments"
              ? await save({ clearPaymentOverrides: true })
              : await save({ clearInterestOverrides: true });
    setPending(null);
    if (ok) setDraft(null);
  }

  /** Save (or with `raw` null, reset) one calculated row's payment or interest. */
  async function saveOverride(field: Field, date: string, raw: string | null) {
    const amount = raw == null ? null : parseFloat(raw);
    if (amount != null && (!Number.isFinite(amount) || amount < 0)) {
      setError(field === "payment" ? t("errors.paymentNumber") : t("errors.interestNumber"));
      return;
    }
    const key = field === "payment" ? "paymentOverrides" : "interestOverrides";
    if (await save({ [key]: { [date]: amount } })) setEditing(null);
  }

  /** A calculated row's payment or interest, with its Edit / Reset controls. */
  function overrideCell(r: Row, field: Field) {
    const value = r[field];
    const edited = field === "payment" ? r.paymentOverridden : r.interestOverridden;
    if (editing?.date === r.date && editing.field === field) {
      return (
        <span className="flex items-center gap-1">
          <Input
            type="number"
            step="0.01"
            min="0"
            autoFocus
            className="h-8 w-28"
            aria-label={field === "payment" ? t("aria.paymentFor", { date: r.date }) : t("aria.interestFor", { date: r.date })}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void saveOverride(field, r.date, editValue);
              if (e.key === "Escape") setEditing(null);
            }}
          />
          <Button size="sm" onClick={() => void saveOverride(field, r.date, editValue)} disabled={saving}>{tc("save")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={saving}>{tc("cancel")}</Button>
        </span>
      );
    }
    return (
      <span className="flex items-center gap-2">
        {fmt(value)}
        {edited && <Badge variant="outline" className="text-[10px]">{t("edited")}</Badge>}
        {mode === "calculated" && (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs text-muted-foreground"
              onClick={() => { setEditing({ date: r.date, field }); setEditValue(String(value)); setError(""); }}
              aria-label={field === "payment" ? t("aria.editPayment", { date: r.date }) : t("aria.editInterest", { date: r.date })}
            >
              {tc("edit")}
            </Button>
            {edited && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs text-muted-foreground"
                onClick={() => void saveOverride(field, r.date, null)}
                disabled={saving}
                aria-label={field === "payment" ? t("aria.resetPayment", { date: r.date }) : t("aria.resetInterest", { date: r.date })}
              >
                {tc("reset")}
              </Button>
            )}
          </>
        )}
      </span>
    );
  }

  async function saveDraft() {
    if (!draft) return;
    const rows = draft.map((r) => ({
      date: r.date,
      payment: parseFloat(r.payment),
      interest: parseFloat(r.interest),
    }));
    if (rows.some((r) => !r.date || !Number.isFinite(r.payment) || !Number.isFinite(r.interest))) {
      setError(t("errors.rowIncomplete"));
      return;
    }
    if (await save({ manualSchedule: rows })) setDraft(null);
  }

  const setDraftCell = (i: number, key: keyof DraftRow, value: string) =>
    setDraft((cur) => (cur ? cur.map((r, j) => (j === i ? { ...r, [key]: value } : r)) : cur));

  const confirmCopy: Record<Pending["kind"], { title: string; body: string; label: string }> = {
    upload: {
      title: t("confirm.upload.title"),
      body:
        pending?.kind === "upload"
          ? t("confirm.upload.body", {
              count: pending.rows.length,
              file: pending.file,
              from: ltrIsolate(pending.rows[0].date),
              to: ltrIsolate(pending.rows[pending.rows.length - 1].date),
            })
          : "",
      label: t("confirm.upload.label"),
    },
    "to-manual": {
      title: t("confirm.toManual.title"),
      body: t("confirm.toManual.body"),
      label: t("switchToManual"),
    },
    "to-calculated": {
      title: t("confirm.toCalculated.title"),
      body: t("confirm.toCalculated.body"),
      label: t("confirm.toCalculated.label"),
    },
    "reset-interest": {
      title: t("confirm.resetInterest.title"),
      body: t("confirm.resetInterest.body", { count: overridden }),
      label: tc("reset"),
    },
    "reset-payments": {
      title: t("confirm.resetPayments.title"),
      body: t("confirm.resetPayments.body", { count: editedPayments }),
      label: tc("reset"),
    },
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={mode === "manual" ? "default" : "secondary"}>
          {mode === "manual" ? t("manualSchedule") : t("calculatedSchedule")}
        </Badge>
        {mode === "calculated" && editedPayments > 0 && (
          <span className="text-xs text-muted-foreground">
            {t("editedPayments", { count: editedPayments })}
          </span>
        )}
        {mode === "calculated" && overridden > 0 && (
          <span className="text-xs text-muted-foreground">
            {t("editedInterest", { count: overridden })}
          </span>
        )}
        <div className="ms-auto flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={downloadTemplate} disabled={schedule.length === 0}>
            {t("downloadTemplate")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={saving}>
            {t("uploadSchedule")}
          </Button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} aria-label={t("uploadAria")} />
          {mode === "calculated" ? (
            <>
              {editedPayments > 0 && (
                <Button size="sm" variant="outline" onClick={() => setPending({ kind: "reset-payments" })} disabled={saving}>
                  {t("resetEditedPayments")}
                </Button>
              )}
              {overridden > 0 && (
                <Button size="sm" variant="outline" onClick={() => setPending({ kind: "reset-interest" })} disabled={saving}>
                  {t("resetEditedInterest")}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setPending({ kind: "to-manual" })} disabled={saving}>
                {t("switchToManual")}
              </Button>
            </>
          ) : draft ? (
            <>
              <Button size="sm" variant="outline" onClick={() => { setDraft(null); setError(""); }} disabled={saving}>
                {t("discardChanges")}
              </Button>
              <Button size="sm" onClick={() => void saveDraft()} disabled={saving}>
                {saving ? tc("saving") : t("saveSchedule")}
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setDraft(schedule.map((r) => ({ date: r.date, payment: String(r.payment), interest: String(r.interest) })))
                }
                disabled={saving}
              >
                {t("editRows")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPending({ kind: "to-calculated" })} disabled={saving}>
                {t("backToCalculated")}
              </Button>
            </>
          )}
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {mode === "manual" ? t("hint.manual") : t("hint.calculated")}{" "}
        {t("hint.spreadsheet")}
      </p>

      {mode === "manual" && !draft && schedule.length > 0 && schedule[schedule.length - 1].balance > 0.5 && (
        <p className="rounded-lg border border-amber-500/40 p-3 text-sm">
          {t.rich("stopsEarly", {
            date: schedule[schedule.length - 1].date,
            amount: fmt(schedule[schedule.length - 1].balance),
            mono: (c) => <bdi className="font-mono">{c}</bdi>,
          })}
        </p>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}
      {problems.length > 0 && (
        <div className="rounded-lg border border-destructive/40 p-3 text-sm">
          <p className="font-medium text-destructive">{t("uploadProblems")}</p>
          <ul className="mt-1 list-disc ps-5 text-muted-foreground">
            {problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
        </div>
      )}

      <div className="max-h-96 overflow-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>{t("columns.date")}</TableHead>
              <TableHead>{t("columns.payment")}</TableHead>
              {!draft && <TableHead>{t("columns.principal")}</TableHead>}
              <TableHead>{t("columns.interest")}</TableHead>
              {!draft && <TableHead>{t("columns.balance")}</TableHead>}
              {draft && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {draft
              ? draft.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell>{i + 1}</TableCell>
                    <TableCell>
                      <Input type="date" className="h-8 w-40" aria-label={t("aria.rowDate", { row: i + 1 })} value={r.date} onChange={(e) => setDraftCell(i, "date", e.target.value)} />
                    </TableCell>
                    <TableCell>
                      <Input type="number" step="0.01" min="0" className="h-8 w-28" aria-label={t("aria.rowPayment", { row: i + 1 })} value={r.payment} onChange={(e) => setDraftCell(i, "payment", e.target.value)} />
                    </TableCell>
                    <TableCell>
                      <Input type="number" step="0.01" min="0" className="h-8 w-28" aria-label={t("aria.rowInterest", { row: i + 1 })} value={r.interest} onChange={(e) => setDraftCell(i, "interest", e.target.value)} />
                    </TableCell>
                    <TableCell className="text-end">
                      <Button size="sm" variant="ghost" onClick={() => setDraft((cur) => (cur ? cur.filter((_, j) => j !== i) : cur))} aria-label={t("aria.removeRow", { row: i + 1 })}>
                        {t("remove")}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              : schedule.map((r) => (
                  <TableRow key={r.period}>
                    <TableCell>{r.period}</TableCell>
                    <TableCell>{r.date}</TableCell>
                    <TableCell>{overrideCell(r, "payment")}</TableCell>
                    <TableCell className="text-emerald-600">{fmt(r.principal)}</TableCell>
                    <TableCell className="text-rose-600">{overrideCell(r, "interest")}</TableCell>
                    <TableCell className="font-mono">{fmt(r.balance)}</TableCell>
                  </TableRow>
                ))}
          </TableBody>
        </Table>
      </div>

      {draft && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setDraft((cur) => (cur ? [...cur, { date: "", payment: cur[cur.length - 1]?.payment ?? "", interest: "" }] : cur))}
        >
          {t("addRow")}
        </Button>
      )}

      <ConfirmDialog
        open={pending != null}
        onOpenChange={(open) => { if (!open) setPending(null); }}
        title={pending ? confirmCopy[pending.kind].title : ""}
        description={pending ? confirmCopy[pending.kind].body : ""}
        confirmLabel={pending ? confirmCopy[pending.kind].label : tc("confirm")}
        busy={saving}
        busyLabel={tc("saving")}
        onConfirm={() => void confirmPending()}
      />
    </div>
  );
}
