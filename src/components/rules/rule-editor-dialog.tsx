"use client";

/**
 * Shared transaction-rule editor dialog (FINLYNQ-90).
 *
 * Extracted from `/settings/rules/page.tsx` so two call-sites can share the
 * exact same editor surface:
 *
 *   1. `/settings/rules` — full CRUD over the user's rule list. Submits
 *      to `POST/PUT /api/rules`.
 *   2. `/import/pending` UnresolvedCategoriesBanner — per-row "Create
 *      rule" button on the reconciliation banner. Submits to
 *      `POST /api/import/staged/[id]/create-rule` (legacy + v2 both
 *      accepted by that endpoint; this editor emits v2).
 *
 * Design rule (load-bearing):
 *
 *   The editor NEVER bakes in a URL. The caller's `onSubmit` callback owns
 *   the fetch and returns `{ ok, error? }`. On `{ ok: false }` the editor
 *   renders the error inline (via the existing AlertTriangle banner) and
 *   stays open. Without this, the two call-sites cannot share the form.
 *
 * Reuses (do NOT re-copy):
 *
 *   - `Condition`, `Action`, `ConditionGroup` from `@/lib/rules/schema`
 *   - `computePureActionPatch` from `@/lib/rules/execute` (live-preview panel)
 *   - shadcn primitives (Dialog / Select / Input / Button / Label / Combobox)
 *   - `useDropdownOrder("category")` from `@/components/dropdown-order-provider`
 *     (FINLYNQ-89 — category Combobox sorted by user's saved order)
 *
 * Phase-3 callers (banner) seed the editor with a payee/contains condition +
 * a pre-filled rule name. The editor does NOT pre-filter side-effect actions
 * (`set_account`, `create_transfer`) — the server is the authority on what
 * gets accepted, and the editor surfaces any refusal inline. This matches
 * the CLAUDE.md "Auto-categorize rules" gotcha decision (server-side gate,
 * UI shows the full surface).
 */

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { useDropdownOrder } from "@/components/dropdown-order-provider";
import {
  Plus, Trash2, AlertTriangle, ChevronUp, ChevronDown,
} from "lucide-react";
import { computePureActionPatch } from "@/lib/rules/execute";
import type { Condition, Action, ConditionGroup } from "@/lib/rules/schema";
import { defaultConditionForField, defaultActionForKind } from "@/lib/rules/schema";
import { merchantCategoryName } from "@/lib/transactions/merchant-category-names";

export type Category = { id: number; name: string; type: string; group: string };
export type Account = { id: number; name: string };
export type Holding = { id: number; name: string };

export type RuleSeed = {
  id?: number;
  name: string;
  conditions: ConditionGroup;
  actions: Action[];
  priority: number;
  isActive: boolean;
};

export type RuleEditorPayload = {
  name: string;
  conditions: ConditionGroup;
  actions: Action[];
  priority: number;
  isActive: boolean;
};

export type SubmitResult = { ok: true } | { ok: false; error: string };

export interface RuleEditorDialogProps {
  /** When set, the editor opens in edit-mode and uses the seed's id on submit. */
  rule?: RuleSeed | null;
  /** Seeds for fresh dialogs (banner call-site uses these). Ignored when `rule` is set. */
  initialName?: string;
  initialConditions?: Condition[];
  initialActions?: Action[];
  initialPriority?: number;
  initialIsActive?: boolean;
  categories: Category[];
  accounts: Account[];
  holdings: Holding[];
  onClose: (saved: boolean) => void;
  onSubmit: (payload: RuleEditorPayload) => Promise<SubmitResult>;
  /** Defaults to "Create rule" / "Update rule" based on whether `rule` is set. */
  submitLabel?: string;
  /** Defaults to "New rule" / "Edit rule" based on whether `rule` is set. */
  title?: string;
}

// Labels come from the catalog: settingsTools.ruleEditor.conditionFields.<value>.
export const CONDITION_FIELDS: Array<{ value: Condition["field"] }> = [
  { value: "payee" },
  { value: "note" },
  { value: "tags" },
  { value: "amount" },
  { value: "account" },
  { value: "currency" },
  { value: "date" },
  // FINLYNQ-208 — investment-import captured fields.
  { value: "ticker" },
  { value: "security_name" },
  { value: "quantity" },
  // GH #464 — the bank's merchant category code (SimpleFIN).
  { value: "merchant_category_code" },
];

// Labels come from the catalog: settingsTools.ruleEditor.actionKinds.<value>.
export const ACTION_KINDS: Array<{ value: Action["kind"]; sideEffect?: true }> = [
  { value: "set_category" },
  { value: "set_tags" },
  { value: "rename_payee" },
  { value: "set_entered_currency" },
  // `set_portfolio_holding` ("Set holding") intentionally NOT offered — removed
  // from the new-rule menu (FINLYNQ-208 feedback). The schema member + executor
  // support stay so any pre-existing rule that uses it keeps working.
  { value: "set_account", sideEffect: true },
  { value: "create_transfer", sideEffect: true },
  // FINLYNQ-208 — record a lot-aware investment op (buy/sell/dividend/…).
  { value: "record_investment_op", sideEffect: true },
  // GH #492 — bank rows only: set aside, never recorded.
  { value: "skip_row" },
];

/** Investment op types the action can record (mirrors the schema enum). */
const INVESTMENT_OPS = ["buy", "sell", "dividend", "interest", "fee", "deposit", "withdrawal"] as const;

/** Row-variable sources the user can bind a numeric param to. */
const VAR_SOURCES = ["row_amount", "row_quantity", "row_price", "fixed"] as const;

/** Text typed into a number field, read as a number (blank / "-" / "." read as 0). */
function readDecimal(text: string): number {
  const n = parseFloat(text);
  return Number.isFinite(n) ? n : 0;
}

/**
 * A number box that keeps what you type while you type it (GH #453). The old
 * fields fed `parseFloat(e.target.value) || 0` straight back as the value, so
 * "12.0" turned into "12" before you could finish "12.05", and with no `step`
 * the browser treated anything with cents as invalid. The typed text is shown
 * for as long as it still reads as the stored number; a value changed from
 * outside (a reset, another field) replaces it.
 */
export function DecimalInput({
  value,
  onValue,
  className,
  placeholder,
  ariaLabel,
}: {
  value: number | null | undefined;
  onValue: (n: number) => void;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const current = value ?? 0;
  const shown = text !== null && readDecimal(text) === current ? text : String(current);
  return (
    <Input
      type="number"
      inputMode="decimal"
      step="any"
      value={shown}
      onChange={(e) => {
        setText(e.target.value);
        onValue(readDecimal(e.target.value));
      }}
      className={className}
      placeholder={placeholder}
      aria-label={ariaLabel}
    />
  );
}

export function blankCondition(): Condition {
  return defaultConditionForField("payee");
}

export function blankAction(): Action {
  return defaultActionForKind("set_category", 0);
}

/**
 * Strip op-irrelevant + placeholder-zero FK fields from a
 * `record_investment_op` action before submit (FINLYNQ-208 fix).
 *
 * The op `Select` keeps the action's shape across op switches (e.g. selecting
 * Deposit reveals the Bank-account picker, which seeds `counterpartyAccountId`,
 * then switching back to Buy hides it again). The hidden field's value lingers,
 * and a `0` (the editor's "unset" sentinel from `parseInt(v ?? "0")`) is a
 * *present* value, so the server's `z.number().int().positive().optional()`
 * rejects it with the cryptic "Too small: expected number to be >0" instead of
 * the friendly per-op validator ever running. Drop any optional FK that the
 * current op can't use, or that is non-positive, so the wire payload matches
 * exactly the fields the op needs.
 */
function sanitizeActionForSubmit(action: Action): Action {
  if (action.kind !== "record_investment_op") return action;
  const a = { ...action };
  const isCashOnAccount = a.op === "deposit" || a.op === "withdrawal";
  const isIncome = a.op === "dividend" || a.op === "interest" || a.op === "fee";
  const canSettleAsShares = a.op === "dividend" || a.op === "interest";
  // Counterparty only applies to deposit/withdrawal.
  if (!isCashOnAccount || !a.counterpartyAccountId || a.counterpartyAccountId <= 0) {
    delete a.counterpartyAccountId;
  }
  // Explicit holding is dropped when resolving from the row ticker or when unset.
  if (a.useRowTicker || !a.holdingId || a.holdingId <= 0) {
    delete a.holdingId;
  }
  // Explicit category only applies to the income/cash ops.
  if (!isIncome || !a.categoryId || a.categoryId <= 0) {
    delete a.categoryId;
  }
  // Shares settle mode only applies to dividend/interest income.
  if (!canSettleAsShares) {
    delete a.settleAs;
  }
  return a;
}

export function RuleEditorDialog({
  rule,
  initialName,
  initialConditions,
  initialActions,
  initialPriority,
  initialIsActive,
  categories,
  accounts,
  holdings,
  onClose,
  onSubmit,
  submitLabel,
  title,
}: RuleEditorDialogProps) {
  const t = useTranslations("settingsTools.ruleEditor");
  const tc = useTranslations("common");
  const [name, setName] = useState(rule?.name ?? initialName ?? "");
  const [priority, setPriority] = useState(rule?.priority ?? initialPriority ?? 0);
  const [isActive, setIsActive] = useState(rule?.isActive ?? initialIsActive ?? true);
  const [conditions, setConditions] = useState<Condition[]>(
    rule?.conditions?.all ?? initialConditions ?? [blankCondition()],
  );
  const [actions, setActions] = useState<Action[]>(
    rule?.actions ?? initialActions ?? [blankAction()],
  );
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Live preview state.
  const [samplePayee, setSamplePayee] = useState("Whole Foods"); // i18n-ignore
  const [sampleAmount, setSampleAmount] = useState(100);
  const livePatch = useMemo(() => {
    return computePureActionPatch(actions);
  }, [actions]);

  function updateCondition(i: number, patch: Partial<Condition>) {
    const next = [...conditions];
    next[i] = { ...next[i], ...patch } as Condition;
    setConditions(next);
  }
  function moveAction(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= actions.length) return;
    const next = [...actions];
    [next[i], next[j]] = [next[j], next[i]];
    setActions(next);
  }
  function updateAction(i: number, patch: Partial<Action>) {
    const next = [...actions];
    next[i] = { ...next[i], ...patch } as Action;
    setActions(next);
  }

  async function handleSave() {
    setError("");
    if (!name.trim()) { setError(t("errors.nameRequired")); return; }
    if (conditions.length === 0) { setError(t("errors.conditionRequired")); return; }
    if (actions.length === 0) { setError(t("errors.actionRequired")); return; }
    setSubmitting(true);
    try {
      const result = await onSubmit({
        name: name.trim(),
        conditions: { all: conditions },
        actions: actions.map(sanitizeActionForSubmit),
        priority,
        isActive,
      });
      if (!result.ok) {
        setError(result.error ?? t("errors.saveFailed"));
        return;
      }
      onClose(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  const computedTitle = title ?? (rule ? t("titleEdit") : t("titleNew"));
  const computedSubmitLabel = submitLabel ?? (rule ? t("submitUpdate") : t("submitCreate"));

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(false); }}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{computedTitle}</DialogTitle>
        </DialogHeader>

        {error && (
          <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 px-3 py-2 rounded-lg">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("ruleName")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("ruleNamePlaceholder")} />
            </div>
            <div>
              <Label>{t("priority")}</Label>
              <Input type="number" value={priority} onChange={(e) => setPriority(parseInt(e.target.value) || 0)} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" id="rule-active" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            <Label htmlFor="rule-active">{t("active")}</Label>
          </div>

          {/* Conditions */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>{t("conditionsLabel")}</Label>
              <Button size="sm" variant="outline" onClick={() => setConditions([...conditions, blankCondition()])}>
                <Plus className="h-3 w-3 me-1" /> {t("addCondition")}
              </Button>
            </div>
            {conditions.map((cond, i) => (
              <ConditionRow
                key={i}
                cond={cond}
                accounts={accounts}
                onChange={(patch) => updateCondition(i, patch)}
                onRemove={() => setConditions(conditions.filter((_, j) => j !== i))}
              />
            ))}
          </div>

          {/* Actions */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>{t("actionsLabel")}</Label>
              <Button size="sm" variant="outline" onClick={() => setActions([...actions, blankAction()])}>
                <Plus className="h-3 w-3 me-1" /> {t("addAction")}
              </Button>
            </div>
            {actions.map((act, i) => (
              <ActionRow
                key={i}
                action={act}
                categories={categories}
                accounts={accounts}
                holdings={holdings}
                onChange={(patch) => updateAction(i, patch)}
                onRemove={() => setActions(actions.filter((_, j) => j !== i))}
                onMoveUp={i > 0 ? () => moveAction(i, -1) : undefined}
                onMoveDown={i < actions.length - 1 ? () => moveAction(i, 1) : undefined}
              />
            ))}
          </div>

          {/* Live preview */}
          <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
            <Label className="text-xs uppercase tracking-wide text-muted-foreground">{t("preview.label")}</Label>
            <div className="grid grid-cols-2 gap-2">
              <Input value={samplePayee} onChange={(e) => setSamplePayee(e.target.value)} placeholder={t("preview.samplePayee")} />
              <DecimalInput value={sampleAmount} onValue={setSampleAmount} placeholder={t("preview.sampleAmount")} />
            </div>
            <div className="text-xs space-y-0.5 text-muted-foreground">
              <p>
                {t.rich("preview.sample", {
                  payee: samplePayee || t("preview.empty"),
                  amount: String(sampleAmount),
                  mono: (c) => <span className="font-mono"><bdi>{c}</bdi></span>,
                })}
              </p>
              <p>
                {t.rich("preview.patch", {
                  patch: JSON.stringify(livePatch),
                  mono: (c) => <span className="font-mono">{c}</span>,
                })}
              </p>
              <p className="italic">{t("preview.sideEffectNote")}</p>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onClose(false)} disabled={submitting}>{tc("cancel")}</Button>
          <Button onClick={handleSave} disabled={submitting}>
            {submitting ? tc("saving") : computedSubmitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConditionRow({
  cond,
  accounts,
  onChange,
  onRemove,
}: {
  cond: Condition;
  accounts: Account[];
  onChange: (patch: Partial<Condition>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("settingsTools.ruleEditor");
  function setField(field: Condition["field"]) {
    // When switching field, blank to a fully-typed default for the new shape.
    // The factory map (rules/schema.ts) owns each variant's default, so a wrong
    // field on a variant is a compile error there instead of a silent type hole.
    onChange(defaultConditionForField(field, accounts[0]?.id ?? 0));
  }

  return (
    <div className="flex items-center gap-2">
      <Select value={cond.field} onValueChange={(v) => setField((v ?? "payee") as Condition["field"])}>
        <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
        <SelectContent>
          {CONDITION_FIELDS.map((f) => <SelectItem key={f.value} value={f.value}>{t(`conditionFields.${f.value}`)}</SelectItem>)}
        </SelectContent>
      </Select>

      {/* Operator + value vary per field. */}
      {(cond.field === "payee" || cond.field === "note" || cond.field === "tags" ||
        cond.field === "ticker" || cond.field === "security_name") && (
        <>
          <Select value={cond.op} onValueChange={(v) => onChange({ op: (v ?? "contains") as "contains" | "exact" | "regex" } as Partial<Condition>)}>
            <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="contains">{t("ops.contains")}</SelectItem>
              <SelectItem value="exact">{t("ops.exact")}</SelectItem>
              <SelectItem value="regex">{t("ops.regex")}</SelectItem>
            </SelectContent>
          </Select>
          <Input value={(cond as { value: string }).value ?? ""} onChange={(e) => onChange({ value: e.target.value } as Partial<Condition>)} className="flex-1" placeholder={cond.field === "ticker" ? "VTI" : ""} />
        </>
      )}

      {cond.field === "merchant_category_code" && (
        <>
          <Select value={cond.op} onValueChange={(v) => onChange({ op: (v ?? "is") as "is" | "starts_with" | "in" } as Partial<Condition>)}>
            <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="is">{t("ops.is")}</SelectItem>
              <SelectItem value="starts_with">{t("ops.startsWith")}</SelectItem>
              <SelectItem value="in">{t("ops.isOneOf")}</SelectItem>
            </SelectContent>
          </Select>
          <Input
            value={cond.value ?? ""}
            onChange={(e) => onChange({ value: e.target.value } as Partial<Condition>)}
            className="flex-1 font-mono"
            inputMode="numeric"
            aria-label={t("conditionFields.merchant_category_code")}
            placeholder={cond.op === "in" ? "5812, 5813, 5814" : cond.op === "starts_with" ? "581" : "5812"}
            title={cond.op === "is" ? merchantCategoryName(cond.value.trim()) ?? undefined : undefined}
          />
        </>
      )}

      {cond.field === "quantity" && cond.op !== "between" && (
        <>
          <Select value={cond.op} onValueChange={(v) => onChange({ op: (v ?? "gt") as "gt" | "lt" | "eq" | "between" } as Partial<Condition>)}>
            <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="gt">{">"}</SelectItem>
              <SelectItem value="lt">{"<"}</SelectItem>
              <SelectItem value="eq">=</SelectItem>
              <SelectItem value="between">{t("ops.between")}</SelectItem>
            </SelectContent>
          </Select>
          <DecimalInput value={(cond as { value: number }).value} onValue={(n) => onChange({ value: n } as Partial<Condition>)} className="flex-1" />
        </>
      )}
      {cond.field === "quantity" && cond.op === "between" && (
        <>
          <Select value="between" onValueChange={(v) => onChange({ op: (v ?? "between") as "gt" | "lt" | "eq" | "between" } as Partial<Condition>)}>
            <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="gt">{">"}</SelectItem>
              <SelectItem value="lt">{"<"}</SelectItem>
              <SelectItem value="eq">=</SelectItem>
              <SelectItem value="between">{t("ops.between")}</SelectItem>
            </SelectContent>
          </Select>
          <DecimalInput value={(cond as { min: number }).min ?? 0} onValue={(n) => onChange({ min: n } as Partial<Condition>)} className="w-32" placeholder={t("minPlaceholder")} ariaLabel={t("minimum")} />
          <DecimalInput value={(cond as { max: number }).max ?? 0} onValue={(n) => onChange({ max: n } as Partial<Condition>)} className="w-32" placeholder={t("maxPlaceholder")} ariaLabel={t("maximum")} />
        </>
      )}

      {cond.field === "amount" && cond.op !== "between" && (
        <>
          <Select value={cond.op} onValueChange={(v) => onChange({ op: (v ?? "gt") as "gt" | "lt" | "eq" | "between" } as Partial<Condition>)}>
            <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="gt">{">"}</SelectItem>
              <SelectItem value="lt">{"<"}</SelectItem>
              <SelectItem value="eq">=</SelectItem>
              <SelectItem value="between">{t("ops.between")}</SelectItem>
            </SelectContent>
          </Select>
          <DecimalInput value={(cond as { value: number }).value} onValue={(n) => onChange({ value: n } as Partial<Condition>)} className="flex-1" />
        </>
      )}
      {cond.field === "amount" && cond.op === "between" && (
        <>
          <Select value="between" onValueChange={(v) => onChange({ op: (v ?? "between") as "gt" | "lt" | "eq" | "between" } as Partial<Condition>)}>
            <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="gt">{">"}</SelectItem>
              <SelectItem value="lt">{"<"}</SelectItem>
              <SelectItem value="eq">=</SelectItem>
              <SelectItem value="between">{t("ops.between")}</SelectItem>
            </SelectContent>
          </Select>
          <DecimalInput value={(cond as { min: number }).min ?? 0} onValue={(n) => onChange({ min: n } as Partial<Condition>)} className="w-32" placeholder={t("minPlaceholder")} ariaLabel={t("minimum")} />
          <DecimalInput value={(cond as { max: number }).max ?? 0} onValue={(n) => onChange({ max: n } as Partial<Condition>)} className="w-32" placeholder={t("maxPlaceholder")} ariaLabel={t("maximum")} />
        </>
      )}

      {cond.field === "account" && (
        <>
          <Select value={cond.op} onValueChange={(v) => onChange({ op: (v ?? "is") as "is" | "is_not" } as Partial<Condition>)}>
            <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="is">{t("ops.is")}</SelectItem>
              <SelectItem value="is_not">{t("ops.isNot")}</SelectItem>
            </SelectContent>
          </Select>
          <Combobox
            value={String((cond as { accountId: number }).accountId)}
            onValueChange={(v) => onChange({ accountId: parseInt(v ?? "0") } as Partial<Condition>)}
            items={accounts.map((a): ComboboxItemShape => ({ value: String(a.id), label: a.name }))}
            placeholder={t("selectAccount")}
            searchPlaceholder={t("searchAccounts")}
            emptyMessage={t("noMatches")}
            className="flex-1"
          />
        </>
      )}

      {cond.field === "currency" && (
        <>
          <Select value={cond.op} onValueChange={(v) => onChange({ op: (v ?? "is") as "is" | "is_not" } as Partial<Condition>)}>
            <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="is">{t("ops.is")}</SelectItem>
              <SelectItem value="is_not">{t("ops.isNot")}</SelectItem>
            </SelectContent>
          </Select>
          <Input value={(cond as { value: string }).value ?? ""} onChange={(e) => onChange({ value: e.target.value.toUpperCase() } as Partial<Condition>)} placeholder="USD" className="w-24" />
        </>
      )}

      {cond.field === "date" && cond.op === "weekday" && (
        <>
          <Select value="weekday" onValueChange={(v) => onChange({ op: (v ?? "weekday") as "weekday" | "day_of_month" | "between" } as Partial<Condition>)}>
            <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="weekday">{t("ops.weekdayIs")}</SelectItem>
              <SelectItem value="day_of_month">{t("ops.dayOfMonth")}</SelectItem>
              <SelectItem value="between">{t("ops.between")}</SelectItem>
            </SelectContent>
          </Select>
          <Input type="number" min={0} max={6} value={(cond as { weekday: number }).weekday} onChange={(e) => onChange({ weekday: parseInt(e.target.value) || 0 } as Partial<Condition>)} className="w-20" />
          <span className="text-xs text-muted-foreground">{t("weekdayHint")}</span>
        </>
      )}
      {cond.field === "date" && cond.op === "day_of_month" && (
        <>
          <Select value="day_of_month" onValueChange={(v) => onChange({ op: (v ?? "day_of_month") as "weekday" | "day_of_month" | "between" } as Partial<Condition>)}>
            <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="weekday">{t("ops.weekdayIs")}</SelectItem>
              <SelectItem value="day_of_month">{t("ops.dayOfMonth")}</SelectItem>
              <SelectItem value="between">{t("ops.between")}</SelectItem>
            </SelectContent>
          </Select>
          <Input type="number" min={1} max={31} value={(cond as { day: number }).day} onChange={(e) => onChange({ day: parseInt(e.target.value) || 1 } as Partial<Condition>)} className="w-20" />
        </>
      )}
      {cond.field === "date" && cond.op === "between" && (
        <>
          <Select value="between" onValueChange={(v) => onChange({ op: (v ?? "between") as "weekday" | "day_of_month" | "between" } as Partial<Condition>)}>
            <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="weekday">{t("ops.weekdayIs")}</SelectItem>
              <SelectItem value="day_of_month">{t("ops.dayOfMonth")}</SelectItem>
              <SelectItem value="between">{t("ops.between")}</SelectItem>
            </SelectContent>
          </Select>
          <Input type="date" value={(cond as { from: string }).from} onChange={(e) => onChange({ from: e.target.value } as Partial<Condition>)} className="w-36" />
          <Input type="date" value={(cond as { to: string }).to} onChange={(e) => onChange({ to: e.target.value } as Partial<Condition>)} className="w-36" />
        </>
      )}

      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={onRemove}>
        <Trash2 className="h-3 w-3" />
      </Button>
    </div>
  );
}

function ActionRow({
  action,
  categories,
  accounts,
  holdings,
  onChange,
  onRemove,
  onMoveUp,
  onMoveDown,
}: {
  action: Action;
  categories: Category[];
  accounts: Account[];
  holdings: Holding[];
  onChange: (patch: Partial<Action>) => void;
  onRemove: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}) {
  const t = useTranslations("settingsTools.ruleEditor");
  const sortCategory = useDropdownOrder("category");

  function setKind(kind: Action["kind"]) {
    // The id arg seeds the single FK each kind needs (category / account /
    // holding); FK-less kinds (set_tags, rename_payee, set_entered_currency)
    // ignore it. The factory map (rules/schema.ts) owns each kind's default.
    const seedId =
      kind === "set_category"
        ? categories[0]?.id ?? 0
        : kind === "set_portfolio_holding"
          ? holdings[0]?.id ?? 0
          : accounts[0]?.id ?? 0;
    onChange(defaultActionForKind(kind, seedId));
  }

  const isInvestmentOp = action.kind === "record_investment_op";
  const isSideEffect =
    action.kind === "set_account" || action.kind === "create_transfer" || isInvestmentOp;

  return (
    <div
      className={`${isSideEffect ? "border-s-2 border-amber-500/50 ps-2" : ""} ${
        isInvestmentOp ? "flex flex-col gap-2" : "flex items-center gap-2"
      }`}
    >
      <div className={isInvestmentOp ? "flex items-center gap-2" : "contents"}>
      <Select value={action.kind} onValueChange={(v) => setKind((v ?? "set_category") as Action["kind"])}>
        <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
        <SelectContent>
          {ACTION_KINDS.map((k) => <SelectItem key={k.value} value={k.value}>{t(`actionKinds.${k.value}`)}</SelectItem>)}
        </SelectContent>
      </Select>

      {action.kind === "set_category" && (
        <Combobox
          value={String(action.categoryId)}
          onValueChange={(v) => onChange({ categoryId: parseInt(v ?? "0") } as Partial<Action>)}
          items={sortCategory(
            categories.map((c): ComboboxItemShape => ({ value: String(c.id), label: `${c.group} — ${c.name}` })),
            (c) => Number(c.value),
            (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
          )}
          placeholder={t("selectCategory")}
          searchPlaceholder={t("searchCategories")}
          emptyMessage={t("noMatches")}
          className="flex-1"
        />
      )}
      {action.kind === "set_tags" && (
        <Input value={action.tags} onChange={(e) => onChange({ tags: e.target.value } as Partial<Action>)} placeholder={t("tagsPlaceholder")} className="flex-1" />
      )}
      {action.kind === "rename_payee" && (
        <Input value={action.to} onChange={(e) => onChange({ to: e.target.value } as Partial<Action>)} placeholder={t("cleanPayeePlaceholder")} className="flex-1" />
      )}
      {action.kind === "set_account" && (
        <Combobox
          value={String(action.accountId)}
          onValueChange={(v) => onChange({ accountId: parseInt(v ?? "0") } as Partial<Action>)}
          items={accounts.map((a): ComboboxItemShape => ({ value: String(a.id), label: a.name }))}
          placeholder={t("selectAccount")}
          searchPlaceholder={t("searchAccounts")}
          emptyMessage={t("noMatches")}
          className="flex-1"
        />
      )}
      {action.kind === "set_entered_currency" && (
        <Input value={action.currency} onChange={(e) => onChange({ currency: e.target.value.toUpperCase() } as Partial<Action>)} placeholder="USD" className="w-24" />
      )}
      {action.kind === "set_portfolio_holding" && (
        <Combobox
          value={String(action.holdingId)}
          onValueChange={(v) => onChange({ holdingId: parseInt(v ?? "0") } as Partial<Action>)}
          items={holdings.map((h): ComboboxItemShape => ({ value: String(h.id), label: h.name }))}
          placeholder={t("selectHolding")}
          searchPlaceholder={t("searchHoldings")}
          emptyMessage={t("noMatches")}
          className="flex-1"
        />
      )}
      {action.kind === "skip_row" && (
        <p className="flex-1 text-xs text-muted-foreground">
          {t("skipRowHelp")}
        </p>
      )}
      {action.kind === "create_transfer" && (
        <Combobox
          value={String(action.destAccountId)}
          onValueChange={(v) => onChange({ destAccountId: parseInt(v ?? "0") } as Partial<Action>)}
          items={accounts.map((a): ComboboxItemShape => ({ value: String(a.id), label: a.name }))}
          placeholder={t("selectDestAccount")}
          searchPlaceholder={t("searchAccounts")}
          emptyMessage={t("noMatches")}
          className="flex-1"
        />
      )}

      <div className="flex">
        {onMoveUp && (
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onMoveUp}>
            <ChevronUp className="h-3 w-3" />
          </Button>
        )}
        {onMoveDown && (
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onMoveDown}>
            <ChevronDown className="h-3 w-3" />
          </Button>
        )}
      </div>
      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={onRemove}>
        <Trash2 className="h-3 w-3" />
      </Button>
      </div>

      {isInvestmentOp && (
        <InvestmentOpFields
          action={action}
          accounts={accounts}
          holdings={holdings}
          categories={categories}
          onChange={onChange}
        />
      )}
    </div>
  );
}

/**
 * Config block for the `record_investment_op` action (FINLYNQ-208). Lets the
 * user pick the op type, the investment account, the position (resolved from the
 * row's captured ticker OR an explicit holding), the deposit/withdrawal
 * counterparty, and bind qty/total/price to row variables or fixed values. Lot
 * allocation is always automatic FIFO — never selectable here.
 */
function InvestmentOpFields({
  action,
  accounts,
  holdings,
  categories,
  onChange,
}: {
  action: Extract<Action, { kind: "record_investment_op" }>;
  accounts: Account[];
  holdings: Holding[];
  categories: Category[];
  onChange: (patch: Partial<Action>) => void;
}) {
  const t = useTranslations("settingsTools.ruleEditor");
  const op = action.op;
  const isTrade = op === "buy" || op === "sell";
  const isCashOnAccount = op === "deposit" || op === "withdrawal";
  // Income-as-shares (DRIP) is offered for dividend / interest only.
  const isIncomeOp = op === "dividend" || op === "interest";
  const isShares = isIncomeOp && action.settleAs === "shares";
  const usesPosition = isTrade || op === "dividend" || op === "interest" || op === "fee";
  // dividend / interest / fee record a categorized income/expense row — let the
  // user pick ANY category, defaulting to the canonical one for the op kind.
  const usesCategory = op === "dividend" || op === "interest" || op === "fee";
  const autoCategoryName =
    op === "dividend" ? "Dividends" : op === "interest" ? "Interest" : "Investment Fees";
  // Shares-settled income needs qty + value bindings, exactly like a trade.
  const usesTradeBindings = isTrade || isShares;

  const acctItems = accounts.map((a): ComboboxItemShape => ({ value: String(a.id), label: a.name }));

  return (
    <div className="ms-2 grid gap-2 rounded-md border bg-muted/20 p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Label className="w-28 text-xs text-muted-foreground">{t("inv.transaction")}</Label>
        <Select
          value={op}
          onValueChange={(v) =>
            // Switching op resets op-specific fields so a hidden picker's stale
            // value can't leak into the payload: settle mode (shares only
            // applies to dividend/interest), the deposit/withdrawal counterparty,
            // and the income category all clear here. The user re-fills whatever
            // the new op surfaces below.
            onChange({
              op: (v ?? "buy"),
              settleAs: undefined,
              counterpartyAccountId: undefined,
              categoryId: undefined,
            } as Partial<Action>)
          }
        >
          <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            {INVESTMENT_OPS.map((o) => <SelectItem key={o} value={o}>{t(`investmentOps.${o}`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {isIncomeOp && (
        <div className="flex flex-wrap items-center gap-2">
          <Label className="w-28 text-xs text-muted-foreground">{t("inv.settleAs")}</Label>
          <Select
            value={action.settleAs ?? "cash"}
            onValueChange={(v) =>
              onChange(
                (v === "shares"
                  ? {
                      settleAs: "shares",
                      // Shares need qty + value; seed row bindings if blank.
                      qty: action.qty ?? { from: "row_quantity" },
                      total: action.total ?? { from: "row_amount" },
                    }
                  : { settleAs: "cash" }) as Partial<Action>,
              )
            }
          >
            <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="cash">{t("inv.cashSleeve")}</SelectItem>
              <SelectItem value="shares">{t("inv.sharesDrip")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Label className="w-28 text-xs text-muted-foreground">{t("inv.investmentAccount")}</Label>
        <Combobox
          value={String(action.investmentAccountId || "")}
          onValueChange={(v) => onChange({ investmentAccountId: parseInt(v ?? "0") } as Partial<Action>)}
          items={acctItems}
          placeholder={t("inv.selectInvestmentAccount")}
          searchPlaceholder={t("searchAccounts")}
          emptyMessage={t("noMatches")}
          className="flex-1 min-w-48"
        />
      </div>

      {isCashOnAccount && (
        <div className="flex flex-wrap items-center gap-2">
          <Label className="w-28 text-xs text-muted-foreground">{t("inv.bankAccount")}</Label>
          <Combobox
            value={String(action.counterpartyAccountId ?? "")}
            onValueChange={(v) => onChange({ counterpartyAccountId: parseInt(v ?? "0") } as Partial<Action>)}
            items={acctItems}
            placeholder={t("inv.selectBankAccount")}
            searchPlaceholder={t("searchAccounts")}
            emptyMessage={t("noMatches")}
            className="flex-1 min-w-48"
          />
        </div>
      )}

      {usesPosition && (
        <div className="flex flex-wrap items-center gap-2">
          <Label className="w-28 text-xs text-muted-foreground">{t("inv.holding")}</Label>
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={action.useRowTicker ?? false}
              onChange={(e) =>
                onChange({
                  useRowTicker: e.target.checked,
                  ...(e.target.checked ? { holdingId: undefined } : {}),
                } as Partial<Action>)
              }
            />
            {t("inv.resolveFromTicker")}
          </label>
          {!action.useRowTicker && (
            <Combobox
              value={String(action.holdingId ?? "")}
              onValueChange={(v) => onChange({ holdingId: parseInt(v ?? "0") } as Partial<Action>)}
              items={holdings.map((h): ComboboxItemShape => ({ value: String(h.id), label: h.name }))}
              placeholder={t("selectHolding")}
              searchPlaceholder={t("searchHoldings")}
              emptyMessage={t("noMatches")}
              className="flex-1 min-w-48"
            />
          )}
          {!isTrade && !isShares && action.useRowTicker && (
            <span className="text-xs text-muted-foreground italic">
              {t("inv.optionalAttribution", { op })}
            </span>
          )}
          {isShares && (
            <span className="text-xs text-muted-foreground italic">
              {t("inv.requiredShares")}
            </span>
          )}
        </div>
      )}

      {usesTradeBindings ? (
        <>
          <VarBindingRow label={t("inv.quantity")} value={action.qty} onChange={(qty) => onChange({ qty } as Partial<Action>)} />
          <VarBindingRow label={isShares ? t("inv.dollarValue") : t("inv.totalAmount")} value={action.total} onChange={(total) => onChange({ total } as Partial<Action>)} />
          <VarBindingRow label={t("inv.priceUnit")} value={action.price} onChange={(price) => onChange({ price } as Partial<Action>)} optional />
          <p className="text-[11px] text-muted-foreground italic">
            {isShares ? t("inv.helpShares") : t("inv.helpTrade")}
          </p>
        </>
      ) : (
        <VarBindingRow label={t("inv.amount")} value={action.total} onChange={(total) => onChange({ total } as Partial<Action>)} />
      )}

      {usesCategory && (
        <div className="flex flex-wrap items-center gap-2">
          <Label className="w-28 text-xs text-muted-foreground">{t("inv.category")}</Label>
          <Combobox
            value={String(action.categoryId ?? 0)}
            onValueChange={(v) => {
              const n = parseInt(v ?? "0");
              onChange({ categoryId: n > 0 ? n : undefined } as Partial<Action>);
            }}
            items={[
              { value: "0", label: t("inv.autoCategory", { name: autoCategoryName }) },
              ...categories
                .map((c): ComboboxItemShape => ({
                  value: String(c.id),
                  label: `${c.group} — ${c.name}`,
                }))
                .sort((a, z) => (a.label ?? "").localeCompare(z.label ?? "")),
            ]}
            placeholder={t("selectCategory")}
            searchPlaceholder={t("searchCategories")}
            emptyMessage={t("noMatches")}
            className="flex-1 min-w-48"
          />
        </div>
      )}
    </div>
  );
}

/** A single qty/total/price binding: source selector + a fixed-value input when
 *  the source is "fixed". `undefined` value renders an empty (unset) binding. */
function VarBindingRow({
  label,
  value,
  onChange,
  optional,
}: {
  label: string;
  value: { from: string; value?: number } | undefined;
  onChange: (v: { from: string; value?: number } | undefined) => void;
  optional?: boolean;
}) {
  const t = useTranslations("settingsTools.ruleEditor");
  const from = value?.from ?? "";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label className="w-28 text-xs text-muted-foreground">{optional ? t("binding.optionalLabel", { label }) : label}</Label>
      <Select
        value={from || "__unset"}
        onValueChange={(v) => {
          const next = v ?? "__unset";
          if (next === "__unset") return onChange(undefined);
          if (next === "fixed") return onChange({ from: "fixed", value: value?.value ?? 0 });
          return onChange({ from: next });
        }}
      >
        <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
        <SelectContent>
          {optional && <SelectItem value="__unset">{t("binding.none")}</SelectItem>}
          {VAR_SOURCES.map((s) => <SelectItem key={s} value={s}>{t(`varSources.${s}`)}</SelectItem>)}
        </SelectContent>
      </Select>
      {from === "fixed" && (
        <DecimalInput
          value={value?.value ?? 0}
          onValue={(n) => onChange({ from: "fixed", value: n })}
          className="w-28"
          placeholder={t("binding.valuePlaceholder")}
        />
      )}
    </div>
  );
}
