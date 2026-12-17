"use client";

/**
 * Events editor (plan section 6): dated changes such as a one-off amount, a
 * new monthly line, a pay change, moving money to investments, extra loan
 * payments, a new loan, refinancing, buying a home, and a debt strategy.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { eventSchema, type EventKind, type ForecastEvent } from "@/lib/forecast/config";
import type { ForecastLineDef } from "@/lib/forecast/types";
import { cn } from "@/lib/utils";
import { ltrIsolate } from "@/lib/i18n/format-locale";
import { monthLong } from "./forecast-overview";
import {
  ArrowUpDown, BarChart3, Bot, Car, Clock, Home, ListOrdered, Pencil, Plus, RefreshCw, Repeat, Trash2, TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { formatPercent } from "@/lib/currency";

type EventsT = ReturnType<typeof useTranslations<"forecast.events">>;

/** The default name a new event gets (stored with the scenario, so English); shown translated by useEventLabel. */
export const EVENT_LABEL: Record<EventKind, string> = {
  one_off: "One-off amount",
  recurring_item: "New monthly line",
  income_change: "Pay change",
  move_money: "Move money to/from investments",
  extra_debt_payment: "Extra loan payment",
  new_loan: "New loan",
  refinance: "Refinance a loan",
  buy_home: "Buy a home",
  debt_strategy: "Debt payoff strategy",
  retire: "Retire",
};

/**
 * An event's name for display: a name the user typed as it is, the default
 * name (EVENT_LABEL, stored in English) in the UI language.
 */
export function useEventLabel(): (e: { kind: EventKind; label?: string | null }) => string {
  const t = useTranslations("forecast.events");
  return (e) => (!e.label || e.label === EVENT_LABEL[e.kind] ? t(`kinds.${e.kind}`) : e.label);
}

/** The Add event picker: event kinds in three groups, with a short line each (text in forecast.events.picker). */
const PICKER_GROUPS: Array<{ id: "money" | "debt" | "big"; items: Array<{ kind: Exclude<EventKind, "retire">; icon: LucideIcon }> }> = [
  {
    id: "money",
    items: [
      { kind: "one_off", icon: ArrowUpDown },
      { kind: "recurring_item", icon: Repeat },
      { kind: "income_change", icon: TrendingUp },
    ],
  },
  {
    id: "debt",
    items: [
      { kind: "extra_debt_payment", icon: Plus },
      { kind: "refinance", icon: RefreshCw },
      { kind: "debt_strategy", icon: ListOrdered },
    ],
  },
  {
    id: "big",
    items: [
      { kind: "buy_home", icon: Home },
      { kind: "new_loan", icon: Car },
      { kind: "move_money", icon: BarChart3 },
    ],
  },
];

export type LoanOption = { key: string; label: string };

function nextMonth(): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + 1, 1);
  return d.toISOString().slice(0, 7);
}

export function newEvent(kind: EventKind, month = nextMonth(), loans: LoanOption[] = []): ForecastEvent {
  const id = `${kind}-${Math.random().toString(36).slice(2, 8)}`;
  const base = { id, label: EVENT_LABEL[kind], enabled: true, month, updatedBy: "user" as const };
  const firstLoan = loans[0]?.key ?? "debt:0";
  const params: Record<EventKind, object> = {
    one_off: { direction: "out", amount: 1000 },
    recurring_item: { type: "expense", amount: 500, growthPct: 0 },
    income_change: { lineKeys: [], op: "scale", value: 1.03 },
    move_money: { direction: "to_investments", amount: 500, frequency: "monthly" },
    extra_debt_payment: { loanKey: firstLoan, amount: 200, frequency: "monthly" },
    new_loan: { principal: 20000, annualRatePct: 6, termMonths: 60, cashIn: true },
    refinance: { loanKey: firstLoan, annualRatePct: 4, termMonths: 240 },
    buy_home: { price: 500000, downPayment: 100000, mortgageRatePct: 5, mortgageTermMonths: 300, yearlyCostsPct: 1.5, stopLineKeys: [] },
    debt_strategy: { method: "avalanche", extraPerMonth: 300 },
    retire: { stopIncomeLineKeys: [], spendingFactor: 0.8, pensions: [], stopContributions: true, withdrawal: { method: "cover_shortfall" } },
  };
  return eventSchema.parse({ ...base, kind, params: params[kind] });
}

const monthLabel = (ym?: string) => (ym ? monthLong(ym) : "");
const pct = (v: unknown) => (typeof v === "number" ? formatPercent(v) : ltrIsolate(`${v}%`));

function summary(e: ForecastEvent, loanName: (k: string) => string, t: EventsT): string {
  const p = e.params as Record<string, unknown>;
  const month = monthLabel(e.month);
  const to = p.to ? t("summary.until", { month: monthLabel(p.to as string) }) : "";
  const freq = p.frequency === "once" ? t("summary.once") : t("summary.monthly");
  switch (e.kind) {
    case "one_off": return t(p.direction === "in" ? "summary.oneOffIn" : "summary.oneOffOut", { amount: String(p.amount), month });
    case "recurring_item": return t(p.type === "income" ? "summary.recurringIncome" : "summary.recurringExpense", { amount: String(p.amount), month, to });
    case "income_change": return p.op === "scale"
      ? t("summary.incomeScale", { value: String(p.value), month, to })
      : t("summary.incomeSet", { value: String(p.value), month, to });
    case "move_money": return t(p.direction === "to_investments" ? "summary.moveTo" : "summary.moveFrom", { amount: String(p.amount), freq, month, to });
    case "extra_debt_payment": return t("summary.extraPayment", { amount: String(p.amount), loan: loanName(p.loanKey as string), freq, month, to });
    case "new_loan": return t("summary.newLoan", { principal: String(p.principal), rate: pct(p.annualRatePct), term: String(p.termMonths), month });
    case "refinance": return t("summary.refinance", { loan: loanName(p.loanKey as string), rate: pct(p.annualRatePct), term: String(p.termMonths), month });
    case "buy_home": return t("summary.buyHome", { price: String(p.price), down: String(p.downPayment), rate: pct(p.mortgageRatePct), term: String(p.mortgageTermMonths), month });
    case "debt_strategy": return t("summary.debtStrategy", { method: p.method === "snowball" ? t("snowball") : t("avalanche"), extra: String(p.extraPerMonth), month });
    case "retire": {
      const w = p.withdrawal as { method: string; pct?: number; amount?: number };
      const how = w.method === "fixed_pct" ? t("summary.howPct", { pct: pct(w.pct) })
        : w.method === "fixed_amount" ? t("summary.howAmount", { amount: String(w.amount) })
        : t("summary.howCover");
      const pens = (p.pensions as unknown[]).length;
      return t("summary.retire", { month, spending: pct(Math.round(Number(p.spendingFactor) * 100)), pensions: t("summary.pensions", { count: pens }), how });
    }
  }
}

export function EventsPanel({
  events,
  lines,
  loans,
  onChange,
}: {
  events: ForecastEvent[];
  lines: ForecastLineDef[];
  loans: LoanOption[];
  onChange: (events: ForecastEvent[]) => void;
}) {
  const t = useTranslations("forecast.events");
  const eventLabel = useEventLabel();
  const [editing, setEditing] = useState<ForecastEvent | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Loans this scenario creates can take extra payments / be refinanced too.
  const allLoans: LoanOption[] = [
    ...loans,
    ...events.filter((e) => e.kind === "new_loan").map((e) => ({ key: `newloan:${e.id}`, label: eventLabel(e) })),
    ...events.filter((e) => e.kind === "buy_home").map((e) => ({ key: `newloan:${e.id}`, label: t("mortgageOf", { name: e.label ? eventLabel(e) : t("homeFallback") }) })),
  ];
  const loanName = (k: string) => allLoans.find((l) => l.key === k)?.label ?? t("aLoan");
  const sorted = [...events].sort((a, b) => a.month.localeCompare(b.month));

  const startNew = (k: EventKind) => {
    setPickerOpen(false);
    setEditing(newEvent(k, undefined, allLoans));
    setIsNew(true);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t("title")}</h3>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-primary" onClick={() => setPickerOpen(true)}>
          <Plus className="h-3.5 w-3.5 me-1" /> {t("addEvent")}
        </Button>
      </div>
      {sorted.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
      {sorted.length > 0 && (
        <ol className="ms-1.5 border-s-2 border-border">
          {sorted.map((e) => (
            <li key={e.id} className={cn("relative flex items-start gap-2 py-1.5 ps-4", !e.enabled && "opacity-60")}>
              <span
                aria-hidden="true"
                className={cn(
                  "absolute -start-[7px] top-3 h-3 w-3 rounded-full border-2",
                  e.enabled ? "border-primary bg-primary" : "border-dashed border-muted-foreground bg-card",
                )}
              />
              <input
                type="checkbox"
                className="mt-1 shrink-0"
                aria-label={t("useEvent", { name: eventLabel(e) })}
                checked={e.enabled}
                onChange={(ev) => onChange(events.map((x) => (x.id === e.id ? { ...x, enabled: ev.target.checked } : x)))}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium flex items-center gap-1.5">
                  <bdi>{eventLabel(e)}</bdi>
                  {!e.enabled && <span className="text-xs font-normal text-muted-foreground">{t("off")}</span>}
                  {e.updatedBy === "assistant" && <Bot className="h-3.5 w-3.5 text-muted-foreground" aria-label={t("byAssistant")} />}
                </p>
                <p className="text-xs text-muted-foreground">{summary(e, loanName, t)}</p>
              </div>
              <div className="flex shrink-0">
                <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t("editEvent")} onClick={() => { setEditing(e); setIsNew(false); }}><Pencil className="h-3.5 w-3.5" /></Button>
                <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label={t("removeEvent")} onClick={() => onChange(events.filter((x) => x.id !== e.id))}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <EventPicker open={pickerOpen} onOpenChange={setPickerOpen} hasLoans={allLoans.length > 0} onPick={startNew} />
      {editing && (
        <EventDialog
          event={editing}
          lines={lines}
          loans={allLoans.filter((l) => l.key !== `newloan:${editing.id}`)}
          title={isNew ? t("addTitle", { kind: t(`kinds.${editing.kind}`) }) : t("editTitle", { name: eventLabel(editing) })}
          onCancel={() => setEditing(null)}
          onSave={(saved) => {
            onChange(isNew ? [...events, saved] : events.map((x) => (x.id === saved.id ? saved : x)));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/** "What happens?": pick an event kind, then its dialog opens. */
export function EventPicker({
  open,
  onOpenChange,
  hasLoans,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hasLoans: boolean;
  onPick: (kind: EventKind) => void;
}) {
  const t = useTranslations("forecast.events");
  const needsLoan = (k: EventKind) => (k === "extra_debt_payment" || k === "refinance") && !hasLoans;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("picker.title")}</DialogTitle>
          <DialogDescription>{t("picker.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {PICKER_GROUPS.map((g) => (
            <div key={g.id} className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(`picker.groups.${g.id}`)}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {g.items.map(({ kind, icon: Icon }) => (
                  <button
                    key={kind}
                    type="button"
                    disabled={needsLoan(kind)}
                    title={needsLoan(kind) ? t("picker.noLoans") : undefined}
                    onClick={() => onPick(kind)}
                    className="flex flex-col items-start gap-1 rounded-lg border bg-muted/30 p-3 text-start transition-colors hover:border-primary/60 hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span className="text-sm font-medium">{t(`picker.items.${kind}.title`)}</span>
                    <span className="text-xs text-muted-foreground">{t(`picker.items.${kind}.hint`)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() => onPick("retire")}
            className="flex w-full items-center gap-3 rounded-lg border border-primary/50 bg-primary/10 p-3 text-start transition-colors hover:bg-primary/15"
          >
            <Clock className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <span className="flex-1">
              <span className="block text-sm font-medium">{t("picker.retireTitle")}</span>
              <span className="block text-xs text-muted-foreground">{t("picker.retireHint")}</span>
            </span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EventDialog({
  event,
  lines,
  loans,
  title,
  onCancel,
  onSave,
}: {
  event: ForecastEvent;
  lines: ForecastLineDef[];
  loans: LoanOption[];
  title: string;
  onCancel: () => void;
  onSave: (e: ForecastEvent) => void;
}) {
  const t = useTranslations("forecast.events");
  const [draft, setDraft] = useState<Record<string, unknown>>(() => JSON.parse(JSON.stringify(event)));
  const [error, setError] = useState("");
  const p = (draft.params ?? {}) as Record<string, unknown>;
  const set = (k: string, v: unknown) => setDraft({ ...draft, params: { ...p, [k]: v } });
  const kind = event.kind;

  const numField = (key: string, label: string, opts: { step?: string; allowBlank?: boolean } = {}) => (
    <div className="space-y-1">
      <Label className="text-xs" htmlFor={`ev-${key}`}>{label}</Label>
      <Input
        id={`ev-${key}`}
        type="number"
        step={opts.step ?? "any"}
        className="h-8"
        value={p[key] == null ? "" : String(p[key])}
        onChange={(e) => set(key, e.target.value.trim() === "" ? (opts.allowBlank ? null : 0) : Number(e.target.value))}
      />
    </div>
  );
  const pick = (key: string, label: string, options: Array<[string, string]>) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Select value={String(p[key] ?? options[0][0])} onValueChange={(v) => set(key, v)}>
        <SelectTrigger className="h-8 text-xs" aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
  const toField = (label = t("dialog.until")) => (
    <div className="space-y-1">
      <Label className="text-xs" htmlFor="ev-to">{label}</Label>
      <Input id="ev-to" type="month" className="h-8" value={String(p.to ?? "")} onChange={(e) => set("to", e.target.value || undefined)} />
    </div>
  );
  const lineChecks = (key: string, type: "income" | "expense", help: string) => {
    const chosen = new Set((p[key] as string[]) ?? []);
    const options = lines.filter((l) => l.type === type);
    return (
      <div className="space-y-1">
        <Label className="text-xs">{help}</Label>
        <div className="max-h-36 overflow-y-auto rounded border p-2 space-y-1">
          {options.length === 0 && <p className="text-xs text-muted-foreground">{t("dialog.noLines")}</p>}
          {options.map((l) => (
            <label key={l.key} className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={chosen.has(l.key)} onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(l.key); else next.delete(l.key);
                set(key, [...next]);
              }} />
              <bdi>{l.label}</bdi> <span className="text-muted-foreground">(<bdi>{l.group || t(`dialog.lineType.${type}`)}</bdi>)</span>
            </label>
          ))}
        </div>
      </div>
    );
  };

  const save = () => {
    const parsed = eventSchema.safeParse({ ...draft, updatedBy: "user" });
    if (!parsed.success) {
      setError(t("dialog.invalid"));
      return;
    }
    onSave(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{t(`help.${kind}`)}</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="ev-label">{t("dialog.name")}</Label>
              <Input id="ev-label" className="h-8" value={String(draft.label ?? "")} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="ev-month">{kind === "buy_home" ? t("dialog.purchaseMonth") : t("dialog.fromMonth")}</Label>
              <Input id="ev-month" type="month" className="h-8" value={String(draft.month ?? "")} onChange={(e) => setDraft({ ...draft, month: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {kind === "one_off" && (<>{pick("direction", t("dialog.direction"), [["out", t("dialog.moneyOut")], ["in", t("dialog.moneyIn")]])}{numField("amount", t("dialog.amount"))}</>)}
            {kind === "recurring_item" && (<>
              {pick("type", t("dialog.type"), [["expense", t("dialog.expense")], ["income", t("dialog.income")]])}
              {numField("amount", t("dialog.amountPerMonth"))}
              {toField()}
              {numField("growthPct", t("dialog.growsPct"), { allowBlank: true, step: "0.1" })}
            </>)}
            {kind === "income_change" && (<>
              {pick("op", t("dialog.change"), [["scale", t("dialog.multiplyBy")], ["set", t("dialog.setTo")]])}
              {numField("value", p.op === "set" ? t("dialog.amountPerMonthNoIncome") : t("dialog.factor"))}
              {toField()}
            </>)}
            {kind === "move_money" && (<>
              {pick("direction", t("dialog.direction"), [["to_investments", t("dialog.cashToInvestments")], ["from_investments", t("dialog.investmentsToCash")]])}
              {numField("amount", t("dialog.amount"))}
              {pick("frequency", t("dialog.howOften"), [["monthly", t("dialog.everyMonth")], ["once", t("dialog.once")]])}
              {p.frequency !== "once" && toField()}
            </>)}
            {(kind === "extra_debt_payment" || kind === "refinance") && (
              <div className="space-y-1 col-span-2">
                <Label className="text-xs">{t("dialog.loan")}</Label>
                <Select value={String(p.loanKey ?? "")} onValueChange={(v) => set("loanKey", v)}>
                  <SelectTrigger className="h-8 text-xs" aria-label={t("dialog.loan")}><SelectValue placeholder={t("dialog.pickLoan")} /></SelectTrigger>
                  <SelectContent>{loans.map((l) => <SelectItem key={l.key} value={l.key}>{l.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {kind === "extra_debt_payment" && (<>
              {numField("amount", t("dialog.extraAmount"))}
              {pick("frequency", t("dialog.howOften"), [["monthly", t("dialog.everyMonth")], ["once", t("dialog.once")]])}
              {p.frequency !== "once" && toField()}
            </>)}
            {kind === "refinance" && (<>{numField("annualRatePct", t("dialog.newRate"), { step: "0.01" })}{numField("termMonths", t("dialog.newTerm"), { step: "1" })}</>)}
            {kind === "new_loan" && (<>
              {numField("principal", t("dialog.amountBorrowed"))}
              {numField("annualRatePct", t("dialog.rate"), { step: "0.01" })}
              {numField("termMonths", t("dialog.term"), { step: "1" })}
              {pick("cashIn", t("dialog.theMoney"), [["true", t("dialog.landsInCash")], ["false", t("dialog.spentAtOnce")]])}
            </>)}
            {kind === "buy_home" && (<>
              {numField("price", t("dialog.price"))}
              {numField("downPayment", t("dialog.downPayment"))}
              {numField("mortgageRatePct", t("dialog.mortgageRate"), { step: "0.01" })}
              {numField("mortgageTermMonths", t("dialog.mortgageTerm"), { step: "1" })}
              {numField("yearlyCostsPct", t("dialog.yearlyCosts"), { step: "0.1" })}
            </>)}
            {kind === "debt_strategy" && (<>
              {pick("method", t("dialog.order"), [["avalanche", t("dialog.avalancheOption")], ["snowball", t("dialog.snowballOption")]])}
              {numField("extraPerMonth", t("dialog.extraPerMonth"))}
            </>)}
          </div>
          {kind === "retire" && (
            <RetireFields params={p} set={set} />
          )}
          {kind === "retire" && lineChecks("stopIncomeLineKeys", "income", t("dialog.incomeStops"))}
          {kind === "income_change" && lineChecks("lineKeys", "income", t("dialog.whichIncome"))}
          {kind === "buy_home" && lineChecks("stopLineKeys", "expense", t("dialog.linesStop"))}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>{t("dialog.cancel")}</Button>
          <Button onClick={() => {
            // The cash-in select stores a string; the schema wants a boolean.
            if (kind === "new_loan" && typeof p.cashIn === "string") {
              const fixed = { ...draft, params: { ...p, cashIn: p.cashIn === "true" } };
              const parsed = eventSchema.safeParse({ ...fixed, updatedBy: "user" });
              if (!parsed.success) { setError(t("dialog.invalid")); return; }
              onSave(parsed.data);
              return;
            }
            save();
          }}>{t("dialog.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Pension = { label?: string; amount: number; startMonth?: string; growthPct?: number | null };

/** Retire event fields: spending, pensions, contributions, withdrawals. */
function RetireFields({ params, set }: { params: Record<string, unknown>; set: (k: string, v: unknown) => void }) {
  const t = useTranslations("forecast.events.retire");
  const pensions = ((params.pensions as Pension[]) ?? []).slice();
  const w = (params.withdrawal ?? { method: "cover_shortfall" }) as { method: string; pct?: number; amount?: number; growWithInflation?: boolean };
  const setPension = (i: number, patch: Partial<Pension>) => {
    const next = pensions.map((x, k) => (k === i ? { ...x, ...patch } : x));
    set("pensions", next);
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-xs" htmlFor="ev-spend">{t("spending")}</Label>
          <Input id="ev-spend" type="number" step="1" className="h-8" value={String(Math.round(Number(params.spendingFactor ?? 1) * 100))}
            onChange={(e) => set("spendingFactor", Number(e.target.value) / 100)} />
        </div>
        <label className="flex items-end gap-2 text-sm pb-1.5">
          <input type="checkbox" checked={params.stopContributions !== false} onChange={(e) => set("stopContributions", e.target.checked)} />
          {t("stopSaving")}
        </label>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs">{t("pensions")}</Label>
          <Button type="button" variant="ghost" size="sm" className="h-6 text-xs" disabled={pensions.length >= 10}
            onClick={() => set("pensions", [...pensions, { label: t("defaultPension"), amount: 1000, growthPct: null }])}>{t("add")}</Button>
        </div>
        {pensions.length === 0 && <p className="text-xs text-muted-foreground">{t("none")}</p>}
        {pensions.map((pen, i) => (
          <div key={i} className="grid grid-cols-[1fr_6rem_8rem_auto] gap-2 items-center">
            <Input aria-label={t("pensionName", { n: i + 1 })} className="h-8" value={pen.label ?? ""} onChange={(e) => setPension(i, { label: e.target.value })} />
            <Input aria-label={t("pensionAmount", { n: i + 1 })} type="number" step="any" className="h-8" value={String(pen.amount ?? 0)} onChange={(e) => setPension(i, { amount: Number(e.target.value) })} />
            <Input aria-label={t("pensionStarts", { n: i + 1 })} type="month" className="h-8" value={pen.startMonth ?? ""} onChange={(e) => setPension(i, { startMonth: e.target.value || undefined })} />
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label={t("removePension", { n: i + 1 })}
              onClick={() => set("pensions", pensions.filter((_, k) => k !== i))}><Trash2 className="h-3.5 w-3.5" /></Button>
          </div>
        ))}
        {pensions.length > 0 && <p className="text-xs text-muted-foreground">{t("startBlank")}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1 col-span-2">
          <Label className="text-xs">{t("payingFrom")}</Label>
          <Select value={w.method} onValueChange={(v) => set("withdrawal",
            v === "fixed_pct" ? { method: "fixed_pct", pct: 4, growWithInflation: true }
            : v === "fixed_amount" ? { method: "fixed_amount", amount: 2000, growWithInflation: true }
            : { method: "cover_shortfall" })}>
            <SelectTrigger className="h-8 text-xs" aria-label={t("withdrawal")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="cover_shortfall">{t("coverShortfall")}</SelectItem>
              <SelectItem value="fixed_pct">{t("fixedPct")}</SelectItem>
              <SelectItem value="fixed_amount">{t("fixedAmount")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {w.method === "fixed_pct" && (
          <div className="space-y-1">
            <Label className="text-xs" htmlFor="ev-wpct">{t("pctOfInvestments")}</Label>
            <Input id="ev-wpct" type="number" step="0.1" className="h-8" value={String(w.pct ?? 4)} onChange={(e) => set("withdrawal", { ...w, pct: Number(e.target.value) })} />
          </div>
        )}
        {w.method === "fixed_amount" && (
          <div className="space-y-1">
            <Label className="text-xs" htmlFor="ev-wamt">{t("amountPerMonth")}</Label>
            <Input id="ev-wamt" type="number" step="any" className="h-8" value={String(w.amount ?? 0)} onChange={(e) => set("withdrawal", { ...w, amount: Number(e.target.value) })} />
          </div>
        )}
      </div>
    </div>
  );
}
