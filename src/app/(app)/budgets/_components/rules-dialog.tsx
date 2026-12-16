"use client";

/**
 * A budget line's rules (plan/budget-rules.md): list, add, edit, delete, and
 * what the next 12 months come to. Rules fill the current month and later;
 * months that have ended keep their budgets whatever is changed here.
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency, getMonthLabel } from "@/lib/currency";
import { monthNames } from "@/lib/i18n/format";
import { ltrIsolate } from "@/lib/i18n/format-locale";
import { describeIncrease, type IncreaseWords, type RuleIncrease } from "@/lib/budgets/rules";
import { useBudgetApi, type LineRulesView, type RuleInput } from "./budget-api";
import { parseSignedAmount } from "./rule-budget-cell";

type Draft = {
  id: number | null;
  amount: string;
  startMonth: string;
  noEnd: boolean;
  endMonth: string;
  incMode: "none" | "percent" | "amount";
  incValue: string;
  every: "month" | "year";
  stepMonth: string;
};

const emptyDraft = (start: string): Draft => ({
  id: null,
  amount: "",
  startMonth: start,
  noEnd: true,
  endMonth: start,
  incMode: "none",
  incValue: "",
  every: "year",
  stepMonth: "1",
});

/** The `budgets.shared` translator, narrowed to what `ruleRange` reads. */
export type RuleRangeT = (key: "range" | "rangeNoEnd", values: { start: string; end?: string }) => string;

export function ruleRange(t: RuleRangeT, startMonth: string, endMonth: string | null): string {
  return endMonth
    ? t("range", { start: getMonthLabel(startMonth), end: getMonthLabel(endMonth) })
    : t("rangeNoEnd", { start: getMonthLabel(startMonth) });
}

/** `describeIncrease`'s words in the active language ("+3% every January"). */
export function useIncreaseWords(): IncreaseWords {
  const tw = useTranslations("serverText.budgetRules");
  return {
    monthNames: monthNames("long"),
    everyMonth: (size) => tw("everyMonth", { size: ltrIsolate(size) }),
    everyYear: (size, month) => tw("everyYear", { size: ltrIsolate(size), month }),
  };
}

export function RulesDialog({
  target,
  month,
  onClose,
  onChanged,
}: {
  target: { key: string; name: string } | null;
  month: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("budgets.rules");
  const tr = useTranslations("budgets.shared");
  const budgetApi = useBudgetApi();
  const MONTH_NAMES = monthNames("long");
  const increaseWords = useIncreaseWords();
  const [view, setView] = useState<LineRulesView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toDelete, setToDelete] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!target) return;
    try {
      setView(await budgetApi.rules(target.key, month));
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : t("loadError"));
    }
  }, [target, month, budgetApi, t]);

  useEffect(() => {
    setView(null);
    setDraft(null);
    setError("");
    void load();
  }, [load]);

  const cur = view?.currency ?? "USD";
  const fmt = (n: number) => formatCurrency(n, cur);

  function edit(r: LineRulesView["rules"][number]) {
    setError("");
    setDraft({
      id: r.id,
      amount: String(r.amount),
      startMonth: r.startMonth,
      noEnd: r.endMonth == null,
      endMonth: r.endMonth ?? r.startMonth,
      incMode: r.increase ? r.increase.mode : "none",
      incValue: r.increase ? String(r.increase.value) : "",
      every: r.increase?.every ?? "year",
      stepMonth: String(r.increase?.stepMonth ?? 1),
    });
  }

  async function save() {
    if (!draft || !target) return;
    const amount = parseSignedAmount(draft.amount);
    if (amount == null || Number.isNaN(amount) || amount < 0) {
      setError(t("enterAmount"));
      return;
    }
    const incValue = parseSignedAmount(draft.incValue);
    if (draft.incMode !== "none" && (incValue == null || Number.isNaN(incValue))) {
      setError(t("enterIncrease"));
      return;
    }
    if (!draft.noEnd && draft.endMonth < draft.startMonth) {
      setError(t("endBeforeStart"));
      return;
    }
    const increase: RuleIncrease | null =
      draft.incMode === "none" || !incValue
        ? null
        : { mode: draft.incMode, value: incValue, every: draft.every, ...(draft.every === "year" ? { stepMonth: Number(draft.stepMonth) } : {}) };
    const input: RuleInput = { amount, startMonth: draft.startMonth, endMonth: draft.noEnd ? null : draft.endMonth, increase };
    setBusy(true);
    setError("");
    try {
      if (draft.id == null) await budgetApi.createRule(target.key, input);
      else await budgetApi.updateRule(draft.id, input);
      setDraft(null);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (toDelete == null) return;
    setBusy(true);
    try {
      await budgetApi.deleteRule(toDelete);
      setToDelete(null);
      if (draft?.id === toDelete) setDraft(null);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("deleteError"));
      setToDelete(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <Dialog open={target != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.rich("title", { name: target?.name ?? "", bdi: (c) => <bdi>{c}</bdi> })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <p className="text-xs text-muted-foreground">
            {t("intro")}
          </p>
          {loadError && <p className="text-destructive">{loadError}</p>}
          {!view && !loadError && <p className="text-muted-foreground">{t("loading")}</p>}

          {view && (
            <>
              <div className="space-y-1.5">
                {view.rules.length === 0 && !draft && <p className="text-muted-foreground">{t("noRules")}</p>}
                {view.rules.map((r) => (
                  <div key={r.id} className="flex items-start justify-between gap-2 rounded-md border px-3 py-2">
                    <div className="min-w-0">
                      <div className="font-medium">
                        {tr("perMonth", { amount: formatCurrency(r.amount, r.currency) })}
                        {r.increase && <span className="font-normal text-muted-foreground"> · {describeIncrease(r.increase, fmt, increaseWords)}</span>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {ruleRange(tr, r.startMonth, r.endMonth)}
                        {r.fromMonthAmount != null && ` · ${getMonthLabel(view.from)}: ${fmt(r.fromMonthAmount)}`}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t("editRule")} onClick={() => edit(r)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t("deleteRule")} onClick={() => setToDelete(r.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {draft ? (
                <div className="space-y-3 rounded-md border bg-muted/30 p-3">
                  <div className="font-medium">{draft.id == null ? t("newRule") : t("editRule")}</div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <Label>{t("amountPerMonth")}</Label>
                      <Input inputMode="decimal" placeholder="100" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
                    </div>
                    <div>
                      <Label>{t("from")}</Label>
                      <Input type="month" value={draft.startMonth} onChange={(e) => e.target.value && setDraft({ ...draft, startMonth: e.target.value })} className="min-w-0" />
                    </div>
                    <div>
                      <Label>{t("to")}</Label>
                      {draft.noEnd ? (
                        <div className="flex h-8 items-center text-muted-foreground">{t("noEnd")}</div>
                      ) : (
                        <Input type="month" value={draft.endMonth} onChange={(e) => e.target.value && setDraft({ ...draft, endMonth: e.target.value })} className="min-w-0" />
                      )}
                      <label className="mt-1 flex items-center gap-1.5 text-xs">
                        <input type="checkbox" checked={draft.noEnd} onChange={(e) => setDraft({ ...draft, noEnd: e.target.checked })} />
                        {t("noEnd")}
                      </label>
                    </div>
                  </div>
                  <div>
                    <Label>{t("increase")}</Label>
                    <div className="flex flex-wrap gap-2">
                      <Select value={draft.incMode} onValueChange={(v) => setDraft({ ...draft, incMode: (v ?? "none") as Draft["incMode"] })}>
                        <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t("noIncrease")}</SelectItem>
                          <SelectItem value="percent">{tr("byPercent")}</SelectItem>
                          <SelectItem value="amount">{tr("byAmount")}</SelectItem>
                        </SelectContent>
                      </Select>
                      {draft.incMode !== "none" && (
                        <>
                          <Input
                            className="w-24"
                            inputMode="decimal"
                            placeholder={draft.incMode === "percent" ? "3" : "25"}
                            aria-label={draft.incMode === "percent" ? tr("percent") : tr("amount")}
                            value={draft.incValue}
                            onChange={(e) => setDraft({ ...draft, incValue: e.target.value })}
                          />
                          <Select value={draft.every} onValueChange={(v) => setDraft({ ...draft, every: (v ?? "year") as Draft["every"] })}>
                            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="month">{tr("everyMonth")}</SelectItem>
                              <SelectItem value="year">{tr("everyYear")}</SelectItem>
                            </SelectContent>
                          </Select>
                          {draft.every === "year" && (
                            <Select value={draft.stepMonth} onValueChange={(v) => setDraft({ ...draft, stepMonth: v ?? "1" })}>
                              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {MONTH_NAMES.map((n, i) => (
                                  <SelectItem key={n} value={String(i + 1)}>{tr("inMonth", { month: n })}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("increaseHelp")}
                    </p>
                  </div>
                  {error && <p className="text-xs text-destructive">{error}</p>}
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setDraft(null)} disabled={busy}>{t("cancel")}</Button>
                    <Button size="sm" onClick={save} disabled={busy}>{busy ? t("saving") : draft.id == null ? t("addRule") : t("saveRule")}</Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" size="sm" onClick={() => { setError(""); setDraft(emptyDraft(view.from)); }}>
                  <Plus className="me-1 h-4 w-4" /> {t("addARule")}
                </Button>
              )}

              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">{t("next12")}</div>
                <div className="max-h-64 overflow-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-muted text-muted-foreground">
                      <tr>
                        <th className="px-2 py-1 text-start font-medium">{t("colMonth")}</th>
                        <th className="px-2 py-1 text-end font-medium">{t("colRules")}</th>
                        <th className="px-2 py-1 text-end font-medium">{t("colTyped")}</th>
                        <th className="px-2 py-1 text-end font-medium">{t("colBudget")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.months.map((m) => (
                        <tr key={m.month} className="border-t">
                          <td className="px-2 py-1">{getMonthLabel(m.month)}</td>
                          <td className={`px-2 py-1 text-end font-mono ${m.override ? "text-muted-foreground line-through" : ""}`}>{m.fromRules ? fmt(m.fromRules) : "—"}</td>
                          <td className="px-2 py-1 text-end font-mono">
                            {m.override ? t("onlyThis") : m.adjustment ? `${m.adjustment > 0 ? "+" : ""}${fmt(m.adjustment)}` : "—"}
                          </td>
                          <td className={`px-2 py-1 text-end font-mono font-medium ${m.total != null && m.total < 0 ? "text-rose-600 dark:text-rose-400" : ""}`}>
                            {m.total == null ? "—" : fmt(m.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
      <ConfirmDialog
        open={toDelete != null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("deleteTitle")}
        description={t("deleteDescription")}
        confirmLabel={t("deleteRule")}
        busy={busy}
        onConfirm={confirmDelete}
      />
    </>
  );
}
