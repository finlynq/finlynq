"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronRight, MoreHorizontal, Repeat2, CalendarClock, ListOrdered } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatCurrency } from "@/lib/currency";
import { buildTxDrillUrl } from "@/lib/transactions/drill-url";
import { loanHref } from "@/lib/hooks/useLinkedLoans";
import { isUnnamedGroupLine, type BudgetGroup, type BudgetLine, type BudgetMonth, type DebtLine, type LinePlan } from "@/lib/budgets/month";
import { lineDirection, treeNodeLine, type BudgetTreeNode } from "@/lib/budgets/attribute-month";
import { monthEndDate, monthStartDate } from "@/lib/budgets/lines";
import { spendingHasCarry } from "@/lib/budgets/month-view";
import { BudgetCell } from "./budget-cell";
import { RuleBudgetCell } from "./rule-budget-cell";

export type BudgetFilter = "all" | "unbudgeted" | "over" | "upcoming";

export interface RowActions {
  setLine: (key: string, amount: number | null) => Promise<void>;
  categorySettings: (categoryId: number, patch: { excluded?: boolean; rollover?: boolean; rolloverNegative?: "carry" | "reset" }) => void;
  groupSettings: (group: string, patch: { excluded?: boolean; rollover?: boolean; rolloverNegative?: "carry" | "reset"; byGroup?: boolean }) => void;
  /** Attribute values (GH #509): budget as one line, rollover. */
  valueSettings: (valueId: number, name: string, patch: { rollover?: boolean; rolloverNegative?: "carry" | "reset"; byGroup?: boolean }) => void;
  resetCarry: (key: string) => void;
  editCarry: (key: string, name: string, carriedIn: number) => void;
  openFill: (scope: { kind: "keys"; keys: string[]; label: string } | { kind: "group"; group: string; label: string }, section: "spending" | "income") => void;
  openSettings: () => void;
  /** The cell of an open month on a line with rules. */
  adjust: (key: string, change: { adjustment?: number | null; override?: number | null }) => Promise<void>;
  openRules: (key: string, name: string) => void;
}

/** The attribute value behind a `v:<id>` line or `n:<id>` heading, else null. */
const valueIdOf = (key: string): number | null => (/^[vn]:\d+$/.test(key) ? Number(key.slice(2)) : null);

/** Whether rules make the month's cell (an open month a rule covers, or one set to "only this amount"). */
const ruleMade = (plan: LinePlan | null | undefined): plan is LinePlan => !!plan?.open && (plan.fromRules != null || plan.override);

/** The budget cell: the rules' panel when rules make the month, else the plain typed cell. */
function LineBudgetCell({
  lineKey,
  name,
  value,
  plan,
  currency,
  hint,
  label,
  actions,
}: {
  lineKey: string;
  name: string;
  value: number | null;
  plan: LinePlan | null | undefined;
  currency: string;
  hint?: number | null;
  label: string;
  actions: RowActions;
}) {
  if (ruleMade(plan)) {
    return (
      <RuleBudgetCell
        value={value}
        plan={plan}
        currency={currency}
        label={label}
        onSave={(change) => actions.adjust(lineKey, change)}
        onOpenRules={() => actions.openRules(lineKey, name)}
      />
    );
  }
  return <BudgetCell value={value} currency={currency} hint={hint} label={label} onSave={(v) => actions.setLine(lineKey, v)} />;
}

/** A small button next to a name: the line has rules. */
function RulesMarker({ plan, lineKey, name, actions }: { plan: LinePlan | null | undefined; lineKey: string; name: string; actions: RowActions }) {
  const t = useTranslations("budgets.rows");
  if (!plan?.ruleCount) return null;
  const n = plan.ruleCount;
  return (
    <button
      type="button"
      onClick={() => actions.openRules(lineKey, name)}
      className="shrink-0 text-muted-foreground hover:text-primary"
      aria-label={t("rulesFor", { count: n, name })}
      title={t("rulesCount", { count: n })}
    >
      <ListOrdered className="h-3 w-3" />
    </button>
  );
}

// Below `sm` the name takes its own line and budget | left | menu sit under it.
// From `sm` up it is one row with a Spent/Received/Paid column, and from `xl`
// up the progress bars line up in a column of their own.
const GRID =
  "grid grid-cols-[minmax(0,1fr)_7.5rem_2rem] sm:grid-cols-[minmax(0,1fr)_7rem_6.5rem_8rem_2rem] xl:grid-cols-[minmax(0,1fr)_minmax(6rem,13rem)_7rem_6.5rem_8rem_2rem] items-center gap-x-3 gap-y-0.5";
// The Spending section with a "Carried in" column after Budgeted (from `sm` up;
// on phones the amount stays in the line under the name).
const GRID_CARRY =
  "grid grid-cols-[minmax(0,1fr)_7.5rem_2rem] sm:grid-cols-[minmax(0,1fr)_7rem_6.5rem_6.5rem_8rem_2rem] xl:grid-cols-[minmax(0,1fr)_minmax(6rem,13rem)_7rem_6.5rem_6.5rem_8rem_2rem] items-center gap-x-3 gap-y-0.5";
const NAME = "col-span-3 sm:col-span-1 min-w-0";
const ROW_EXTRA = "rounded-md px-2 py-1 hover:bg-muted/40";
const ROW = `${GRID} ${ROW_EXTRA}`;
const gridFor = (carry: boolean) => (carry ? GRID_CARRY : GRID);
const NUM = "font-mono text-xs tabular-nums";

function pillClass(status: BudgetLine["status"]): string {
  switch (status) {
    case "over":
      return "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300";
    case "warn":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300";
    case "received":
    case "ok":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300";
    default:
      return "bg-muted text-muted-foreground";
  }
}

type BarTone = "ok" | "warn" | "over" | "muted";
const BAR_TONE: Record<BarTone, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  over: "bg-rose-500",
  muted: "bg-muted-foreground/40",
};

interface BarSpec {
  value: number;
  target: number;
  tone: BarTone;
}

/** Spent out of what was available (budget + carried in); none when nothing is budgeted. */
function spendBar(x: Pick<BudgetLine, "budgeted" | "carriedIn" | "left" | "status">): BarSpec | null {
  if (x.left == null) return null;
  const target = (x.budgeted ?? 0) + (x.carriedIn ?? 0);
  if (target <= 0.005) return null;
  const value = target - x.left;
  const tone: BarTone = x.status === "over" ? "over" : x.status === "warn" || value / target >= 0.9 ? "warn" : "ok";
  return { value, target, tone };
}

function ProgressBar({ bar }: { bar: BarSpec }) {
  const pct = Math.max(0, Math.min(100, (bar.value / bar.target) * 100));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className={`h-full rounded-full ${BAR_TONE[bar.tone]}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** The bar under the name, below `xl`. */
function InlineBar({ bar }: { bar: BarSpec | null }) {
  return bar ? (
    <div className="mt-1 xl:hidden">
      <ProgressBar bar={bar} />
    </div>
  ) : null;
}

/** The bar's own column from `xl` up. Always rendered so the columns stay aligned. */
function BarColumn({ bar }: { bar: BarSpec | null }) {
  return <div className="hidden xl:block">{bar && <ProgressBar bar={bar} />}</div>;
}

function LeftCell({ line, currency }: { line: Pick<BudgetLine, "left" | "status" | "upcoming" | "actual">; currency: string }) {
  const t = useTranslations("budgets.rows");
  if (line.status === "unbudgeted" || line.left == null) {
    // Spending with no plan behind it is worth a second look.
    return (
      <span className={`text-xs ${line.actual > 0.005 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
        {t("notBudgeted")}
      </span>
    );
  }
  const after = line.left - line.upcoming;
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 ${NUM} ${pillClass(line.status)}`}
      title={line.upcoming > 0 ? t("dueTitle", { due: formatCurrency(line.upcoming, currency), after: formatCurrency(after, currency) }) : undefined}
    >
      {formatCurrency(line.left, currency)}
    </span>
  );
}

/** The "Carried in" column: the amount for a rollover line, empty otherwise. */
function CarryCell({ carriedIn, currency, strong }: { carriedIn: number | null; currency: string; strong?: boolean }) {
  const tone =
    carriedIn == null
      ? ""
      : carriedIn < -0.005
        ? "text-rose-600 dark:text-rose-400"
        : Math.abs(carriedIn) <= 0.005
          ? "text-muted-foreground"
          : "";
  return (
    <div className={`hidden sm:block text-end ${NUM} ${strong ? "font-medium" : ""} ${tone}`}>
      {carriedIn != null ? formatCurrency(carriedIn, currency) : null}
    </div>
  );
}

function RolloverMenuItems({
  rollover,
  negative,
  carriedIn,
  name,
  lineKey,
  actions,
  onToggle,
  onNegative,
}: {
  rollover: boolean;
  negative: "carry" | "reset";
  carriedIn: number | null;
  name: string;
  lineKey: string;
  actions: RowActions;
  onToggle: (on: boolean) => void;
  onNegative: (n: "carry" | "reset") => void;
}) {
  const t = useTranslations("budgets.rows");
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{t("carryover")}</DropdownMenuLabel>
      <DropdownMenuCheckboxItem checked={rollover} onCheckedChange={(v) => onToggle(!!v)}>
        {t("rollLeftover")}
      </DropdownMenuCheckboxItem>
      {rollover && (
        <>
          <DropdownMenuCheckboxItem checked={negative === "carry"} onCheckedChange={(v) => onNegative(v ? "carry" : "reset")}>
            {t("carryOverspending")}
          </DropdownMenuCheckboxItem>
          <DropdownMenuItem onClick={() => actions.resetCarry(lineKey)}>{t("resetCarry")}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => actions.editCarry(lineKey, name, carriedIn ?? 0)}>{t("setCarriedIn")}</DropdownMenuItem>
        </>
      )}
    </DropdownMenuGroup>
  );
}

/** A small muted word next to a name. */
function TagText({ text }: { text: string }) {
  return <span className="shrink-0 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{text}</span>;
}

function MenuButton({ label }: { label: string }) {
  return (
    <DropdownMenuTrigger
      render={
        <Button variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground" aria-label={label}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      }
    />
  );
}

/**
 * The small line under a name. On phones the Spent column is hidden, so the
 * amount spent rides here instead.
 */
function SubText({
  line,
  currency,
  showSpent,
  carryColumn,
}: {
  line: Pick<BudgetLine, "carriedIn" | "upcoming" | "rollover" | "actual">;
  currency: string;
  showSpent: boolean;
  /** The amount carried in has its own column from `sm` up. */
  carryColumn: boolean;
}) {
  const t = useTranslations("budgets.rows");
  const bits: React.ReactNode[] = [];
  if (showSpent && line.actual !== 0) {
    bits.push(
      <span key="s" className="sm:hidden">
        {t("subSpent", { amount: formatCurrency(line.actual, currency) })}
      </span>,
    );
  }
  if (line.rollover && line.carriedIn != null && line.carriedIn !== 0) {
    bits.push(
      <span key="c" className={carryColumn ? "sm:hidden" : undefined}>
        {t("subCarriedIn", { amount: formatCurrency(line.carriedIn, currency) })}
      </span>,
    );
  }
  if (line.upcoming > 0) bits.push(<span key="u">{t("subDueLater", { amount: formatCurrency(line.upcoming, currency) })}</span>);
  if (!bits.length) return null;
  return <div className="flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">{bits}</div>;
}

function SpendingLineRow({
  line,
  data,
  inGroupBudget,
  groupKeyOf,
  carry,
  actions,
  indent,
  tag,
}: {
  line: BudgetLine;
  data: BudgetMonth;
  inGroupBudget: boolean;
  /** The key of the group the line sits in (`v:` = an attribute value line). */
  groupKeyOf?: string;
  carry: boolean;
  actions: RowActions;
  /** Left padding in rem (nested attribute levels); default 1.5. */
  indent?: number;
  /** A small word after the name (a line counting the other way in its section). */
  tag?: string;
}) {
  const t = useTranslations("budgets.rows");
  const cur = data.currency;
  const drill = line.categoryId
    ? buildTxDrillUrl({ categoryId: String(line.categoryId), startDate: monthStartDate(data.month), endDate: monthEndDate(data.month) })
    : null;
  const bar = inGroupBudget ? null : spendBar(line);
  return (
    <div className={`${gridFor(carry)} ${ROW_EXTRA} ${indent == null ? "ps-6" : ""}`} style={indent == null ? undefined : { paddingInlineStart: `${indent}rem` }}>
      <div className={NAME}>
        <div className="flex items-center gap-1.5 min-w-0">
          {line.categoryId ? (
            <Link href={`/categories/${line.categoryId}`} className="truncate text-sm hover:underline">
              <bdi>{line.name}</bdi>
            </Link>
          ) : (
            <span className="truncate text-sm"><bdi>{line.name}</bdi></span>
          )}
          {tag && <TagText text={tag} />}
          {line.rollover && <Repeat2 className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={t("rollsOver")} />}
          {!inGroupBudget && <RulesMarker plan={line.plan} lineKey={line.key} name={line.name} actions={actions} />}
          {line.upcoming > 0 && <CalendarClock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={t("paymentsDueLater")} />}
        </div>
        <SubText line={line} currency={cur} showSpent={!inGroupBudget} carryColumn={carry} />
        <InlineBar bar={bar} />
      </div>
      <BarColumn bar={bar} />
      <div>
        {inGroupBudget ? (
          <span className="block text-end text-xs text-muted-foreground">{line.key.startsWith("c:") && valueIdOf(groupKeyOf ?? "") != null ? t("inLine") : t("inGroup")}</span>
        ) : (
          <LineBudgetCell
            lineKey={line.key}
            name={line.name}
            value={line.budgeted}
            plan={line.plan}
            currency={cur}
            hint={line.average3}
            label={t("budgetFor", { name: line.name })}
            actions={actions}
          />
        )}
      </div>
      {carry && <CarryCell carriedIn={inGroupBudget ? null : line.carriedIn} currency={cur} />}
      <div className={`hidden sm:block text-end ${NUM}`}>
        {drill ? (
          <Link href={drill} className="hover:underline">
            {formatCurrency(line.actual, cur)}
          </Link>
        ) : (
          formatCurrency(line.actual, cur)
        )}
      </div>
      <div className="text-end">
        {inGroupBudget ? (
          <span className={`${NUM} text-muted-foreground sm:hidden`}>{formatCurrency(line.actual, cur)}</span>
        ) : (
          <LeftCell line={line} currency={cur} />
        )}
      </div>
      <DropdownMenu>
        <MenuButton label={t("optionsFor", { name: line.name })} />
        <DropdownMenuContent align="end" className="min-w-64">
          {!inGroupBudget && (
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("menuBudget")}</DropdownMenuLabel>
              {line.average3 > 0 && (
                <DropdownMenuItem onClick={() => void actions.setLine(line.key, Math.round(line.average3))}>
                  {t("useAverage", { amount: formatCurrency(Math.round(line.average3), cur, { decimals: 0 }) })}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => actions.openFill({ kind: "keys", keys: [line.key], label: line.name }, "spending")}>
                {t("fillLater")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => actions.openRules(line.key, line.name)}>
                {line.plan?.ruleCount ? t("rulesMenuCount", { count: line.plan.ruleCount }) : t("rulesMenu")}
              </DropdownMenuItem>
              {line.budgeted != null && (
                <DropdownMenuItem onClick={() => void actions.setLine(line.key, null)}>
                  {ruleMade(line.plan) ? t("clearTyped") : t("clearBudget")}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          )}
          {!inGroupBudget && !line.categoryId && valueIdOf(line.key) != null && (
            <>
              <DropdownMenuSeparator />
              <RolloverMenuItems
                rollover={line.rollover}
                negative={line.rolloverNegative}
                carriedIn={line.carriedIn}
                name={line.name}
                lineKey={line.key}
                actions={actions}
                onToggle={(on) => actions.valueSettings(valueIdOf(line.key)!, line.name, { rollover: on })}
                onNegative={(n) => actions.valueSettings(valueIdOf(line.key)!, line.name, { rolloverNegative: n })}
              />
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => actions.valueSettings(valueIdOf(line.key)!, line.name, { byGroup: false })}>
                  {t("budgetCategoriesInstead")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </>
          )}
          {!inGroupBudget && line.categoryId && (
            <>
              <DropdownMenuSeparator />
              <RolloverMenuItems
                rollover={line.rollover}
                negative={line.rolloverNegative}
                carriedIn={line.carriedIn}
                name={line.name}
                lineKey={line.key}
                actions={actions}
                onToggle={(on) => actions.categorySettings(line.categoryId!, { rollover: on })}
                onNegative={(n) => actions.categorySettings(line.categoryId!, { rolloverNegative: n })}
              />
            </>
          )}
          {line.categoryId && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => actions.categorySettings(line.categoryId!, { excluded: true })}>
                  {t("leaveOut")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * The lines a filter shows from one group, or null when it hides the group.
 * A group budgeted as one line is matched as a whole.
 */
function visibleLinesFor(group: BudgetGroup, filter: BudgetFilter): BudgetLine[] | null {
  if (filter === "all") return group.lines;
  const match = (x: Pick<BudgetLine, "status" | "upcoming">) =>
    filter === "unbudgeted" ? x.status === "unbudgeted" : filter === "over" ? x.status === "over" : x.upcoming > 0;
  if (group.byGroup) return match(group) ? group.lines : null;
  const lines = group.lines.filter(match);
  return lines.length ? lines : null;
}

function SpendingGroupBlock({
  group,
  data,
  collapsed,
  onToggle,
  filter,
  carry,
  actions,
}: {
  group: BudgetGroup;
  data: BudgetMonth;
  collapsed: boolean;
  onToggle: () => void;
  filter: BudgetFilter;
  carry: boolean;
  actions: RowActions;
}) {
  const t = useTranslations("budgets.rows");
  const tst = useTranslations("serverText.budgets");
  const cur = data.currency;
  const rawName = group.key.slice(2);
  // The unnamed group comes from the server as "Other" (data); show it translated.
  const shownName = isUnnamedGroupLine(group) ? tst("otherGroup") : group.name;
  // Attribute budgets (GH #509): `v:` is a value budgeted as one line, `n:` a
  // top-level value heading over its lines. Neither is a category group.
  const valueId = valueIdOf(group.key);
  const isValue = valueId != null;
  const canMerge = group.key.startsWith("n:") && !!data.tree?.spending.concat(data.tree.income).find((n) => n.key === `v:${valueId}`)?.canBeLine;
  const kindLabel = isValue ? group.name : t("theGroup", { name: shownName });
  const lineSettings = (patch: { rollover?: boolean; rolloverNegative?: "carry" | "reset"; byGroup?: boolean }) =>
    isValue ? actions.valueSettings(valueId!, group.name, patch) : actions.groupSettings(rawName, patch);
  const visibleLines = visibleLinesFor(group, filter);
  if (!visibleLines) return null;
  const bar = spendBar(group);
  const count = group.lines.length;
  return (
    <div className="border-t first:border-t-0">
      <div className={`${gridFor(carry)} px-2 py-1.5`}>
        <div className={NAME}>
          <button type="button" onClick={onToggle} aria-expanded={!collapsed} className="flex w-full min-w-0 items-center gap-1.5 text-start">
            {collapsed ? <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
            <span className="truncate text-sm font-semibold"><bdi>{shownName}</bdi></span>
            {group.byGroup && <span className="shrink-0 rounded bg-primary/10 px-1.5 text-[10px] font-medium text-primary">{t("oneBudget")}</span>}
            {group.byGroup && group.plan?.ruleCount ? <ListOrdered className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={t("hasRules")} /> : null}
            {group.rollover && <Repeat2 className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={t("rollsOver")} />}
            {collapsed && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {t("categoryCount", { count })}
              </span>
            )}
          </button>
          {group.byGroup && <SubText line={group} currency={cur} showSpent carryColumn={carry} />}
          <InlineBar bar={bar} />
        </div>
        <BarColumn bar={bar} />
        <div>
          {group.byGroup ? (
            <LineBudgetCell
              lineKey={group.key}
              name={shownName}
              value={group.budgeted}
              plan={group.plan}
              currency={cur}
              hint={group.average3}
              label={t("budgetFor", { name: kindLabel })}
              actions={actions}
            />
          ) : (
            <span className={`block pe-2 text-end font-medium ${NUM}`}>
              {group.budgeted != null ? formatCurrency(group.budgeted, cur) : <span className="text-muted-foreground">—</span>}
            </span>
          )}
        </div>
        {carry && <CarryCell carriedIn={group.carriedIn} currency={cur} strong />}
        <div className={`hidden sm:block text-end font-medium ${NUM}`}>{formatCurrency(group.actual, cur)}</div>
        <div className="text-end">
          {group.byGroup ? (
            <LeftCell line={group} currency={cur} />
          ) : group.left != null ? (
            <span className={`pe-2 font-medium ${NUM} ${group.left < -0.005 ? "text-rose-600 dark:text-rose-400" : ""}`}>
              {formatCurrency(group.left, cur)}
            </span>
          ) : null}
        </div>
        <DropdownMenu>
          <MenuButton label={t("optionsFor", { name: kindLabel })} />
          <DropdownMenuContent align="end" className="min-w-64">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{isValue ? t("menuBudget") : t("menuGroupBudget")}</DropdownMenuLabel>
              {(!isValue || group.byGroup || canMerge) && (
                <DropdownMenuCheckboxItem checked={group.byGroup} onCheckedChange={(v) => lineSettings({ byGroup: !!v })}>
                  {t("asOneLine")}
                </DropdownMenuCheckboxItem>
              )}
              {group.byGroup && group.average3 > 0 && (
                <DropdownMenuItem onClick={() => void actions.setLine(group.key, Math.round(group.average3))}>
                  {t("useAverage", { amount: formatCurrency(Math.round(group.average3), cur, { decimals: 0 }) })}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() =>
                  actions.openFill(
                    group.byGroup && isValue
                      ? { kind: "keys", keys: [group.key], label: shownName }
                      : { kind: "group", group: isValue ? group.name : rawName, label: shownName },
                    "spending",
                  )
                }
              >
                {isValue ? t("fillLines") : t("fillGroup")}
              </DropdownMenuItem>
              {group.byGroup && (
                <DropdownMenuItem onClick={() => actions.openRules(group.key, shownName)}>
                  {group.plan?.ruleCount ? t("rulesMenuCount", { count: group.plan.ruleCount }) : t("rulesMenu")}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            {group.byGroup && (
              <>
                <DropdownMenuSeparator />
                <RolloverMenuItems
                  rollover={group.rollover}
                  negative={group.rolloverNegative}
                  carriedIn={group.carriedIn}
                  name={shownName}
                  lineKey={group.key}
                  actions={actions}
                  onToggle={(on) => lineSettings({ rollover: on })}
                  onNegative={(n) => lineSettings({ rolloverNegative: n })}
                />
              </>
            )}
            {!isValue && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => actions.groupSettings(rawName, { excluded: true })}>
                    {t("leaveGroupOut")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!collapsed && (
        <div>
          {visibleLines.map((l) => (
            <SpendingLineRow key={l.key} line={l} data={data} inGroupBudget={group.byGroup} groupKeyOf={group.key} carry={carry} actions={actions} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The section's title and column labels in one row. With a toolbar the title
 * shares its own row with the toolbar and the labels sit underneath.
 */
function SectionHeader({
  title,
  budgetLabel,
  actualLabel,
  leftLabel,
  carryLabel,
  toolbar,
}: {
  title: string;
  budgetLabel: string;
  actualLabel: string;
  leftLabel: string;
  /** Adds the "Carried in" column after the budget one. */
  carryLabel?: string;
  toolbar?: React.ReactNode;
}) {
  const label = "text-end text-[11px] uppercase tracking-wide text-muted-foreground";
  const heading = <h3 className="text-sm font-semibold">{title}</h3>;
  return (
    <>
      {toolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-1.5 pt-0.5">
          {heading}
          {toolbar}
        </div>
      )}
      <div className={`${gridFor(!!carryLabel)} border-b px-2 pb-1.5 ${toolbar ? "" : "pt-0.5"}`}>
        {toolbar ? <span className="hidden sm:block" /> : <div className={NAME}>{heading}</div>}
        <span className="hidden xl:block" />
        <span className={`pe-2 ${label}`}>{budgetLabel}</span>
        {carryLabel && <span className={`hidden sm:block ${label}`}>{carryLabel}</span>}
        <span className={`hidden sm:block ${label}`}>{actualLabel}</span>
        <span className={`pe-2 ${label}`}>{leftLabel}</span>
        <span />
      </div>
    </>
  );
}

/** A line expected to bring money in (an income category, or an income value line). */
function IncomeLineRow({
  line: l,
  data,
  actions,
  carry,
  indent,
  tag,
}: {
  line: BudgetLine;
  data: BudgetMonth;
  actions: RowActions;
  /** The row sits in a section with a "Carried in" column (left empty). */
  carry?: boolean;
  indent?: number;
  tag?: string;
}) {
  const t = useTranslations("budgets.rows");
  const cur = data.currency;
  const bar: BarSpec | null = l.budgeted != null && l.budgeted > 0 ? { value: l.actual, target: l.budgeted, tone: "ok" } : null;
  const valueId = !l.categoryId ? valueIdOf(l.key) : null;
  return (
    <div className={`${gridFor(!!carry)} ${ROW_EXTRA}`} style={indent == null ? undefined : { paddingInlineStart: `${indent}rem` }}>
      <div className={NAME}>
        <div className="flex min-w-0 items-center gap-1.5">
          {l.categoryId ? (
            <Link href={`/categories/${l.categoryId}`} className="truncate text-sm hover:underline">
              <bdi>{l.name}</bdi>
            </Link>
          ) : (
            <span className="truncate text-sm"><bdi>{l.name}</bdi></span>
          )}
          {tag && <TagText text={tag} />}
          <RulesMarker plan={l.plan} lineKey={l.key} name={l.name} actions={actions} />
        </div>
        <InlineBar bar={bar} />
      </div>
      <BarColumn bar={bar} />
      <LineBudgetCell
        lineKey={l.key}
        name={l.name}
        value={l.budgeted}
        plan={l.plan}
        currency={cur}
        label={t("expectedFrom", { name: l.name })}
        actions={actions}
      />
      {carry && <CarryCell carriedIn={null} currency={cur} />}
      <span className={`hidden sm:block text-end ${NUM}`}>{formatCurrency(l.actual, cur)}</span>
      <span className="text-end">
        {l.budgeted == null ? (
          <span className={`${NUM} text-muted-foreground sm:hidden`}>{formatCurrency(l.actual, cur)}</span>
        ) : (
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs ${pillClass(l.status)}`}>
            {l.status === "received" ? t("received") : t("toCome", { amount: formatCurrency(Math.max(0, l.left ?? 0), cur) })}
          </span>
        )}
      </span>
      <DropdownMenu>
        <MenuButton label={t("optionsFor", { name: l.name })} />
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => actions.openFill({ kind: "keys", keys: [l.key], label: l.name }, "income")}>
              {t("fillLater")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => actions.openRules(l.key, l.name)}>
              {l.plan?.ruleCount ? t("rulesMenuCount", { count: l.plan.ruleCount }) : t("rulesMenu")}
            </DropdownMenuItem>
            {valueId != null && (
              <DropdownMenuItem onClick={() => actions.valueSettings(valueId, l.name, { byGroup: false })}>
                {t("budgetCategoriesInstead")}
              </DropdownMenuItem>
            )}
            {l.categoryId && (
              <DropdownMenuItem onClick={() => actions.categorySettings(l.categoryId!, { excluded: true })}>
                {t("leaveOut")}
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function IncomeSection({ data, actions }: { data: BudgetMonth; actions: RowActions }) {
  const t = useTranslations("budgets.rows");
  const tst = useTranslations("serverText.budgets");
  if (!data.income.length) return null;
  return (
    <section className="rounded-xl border bg-card p-2">
      <SectionHeader title={t("income")} budgetLabel={t("colExpected")} actualLabel={t("colReceived")} leftLabel={t("colStatus")} />
      {data.income.map((g) => (
        <div key={g.key} className="border-t first:border-t-0">
          {data.income.length > 1 && <div className="px-2 pt-1.5 text-xs font-medium text-muted-foreground"><bdi>{isUnnamedGroupLine(g) ? tst("otherGroup") : g.name}</bdi></div>}
          {(g.byGroup ? [{ ...g, categoryId: null } as unknown as BudgetLine] : g.lines).map((l) => (
            <IncomeLineRow key={l.key} line={l} data={data} actions={actions} />
          ))}
        </div>
      ))}
    </section>
  );
}

const DEBT_TONE: Record<DebtLine["status"], { pill: BudgetLine["status"]; bar: BarTone }> = {
  paid: { pill: "ok", bar: "ok" },
  late: { pill: "over", bar: "over" },
  due: { pill: "warn", bar: "warn" },
  none: { pill: "unbudgeted", bar: "muted" },
};

export function DebtSection({ data, actions }: { data: BudgetMonth; actions: RowActions }) {
  const t = useTranslations("budgets.rows");
  if (!data.debt.length) return null;
  const cur = data.currency;
  return (
    <section className="rounded-xl border bg-card p-2">
      <SectionHeader title={t("debtPayments")} budgetLabel={t("colPlanned")} actualLabel={t("colPaid")} leftLabel={t("colStatus")} />
      {data.debt.map((d) => {
        const due = d.dueDates.find((x) => x >= data.today) ?? d.dueDates[d.dueDates.length - 1];
        const statusText = d.status === "due" && due ? t("dueOn", { date: due.slice(5) }) : t(`debtStatus.${d.status}`);
        const tone = DEBT_TONE[d.status];
        const bar: BarSpec | null = d.planned > 0 ? { value: d.paid, target: d.planned, tone: tone.bar } : null;
        return (
          <div key={d.accountId} className={ROW}>
            <div className={NAME}>
              <Link
                href={d.loanIds.length === 1 ? loanHref(d.loanIds[0]) : `/accounts/${d.accountId}`}
                className="block truncate text-sm hover:underline"
              >
                <bdi>{d.name}</bdi>
              </Link>
              {d.source === "schedule" && d.planned > 0 && (
                <div className="text-[11px] text-muted-foreground">
                  {t("principalInterest", { principal: formatCurrency(d.principal, cur), interest: formatCurrency(d.interest, cur) })}
                  <span className="sm:hidden"> · {t("paidAmount", { amount: formatCurrency(d.paid, cur) })}</span>
                </div>
              )}
              {d.source === "none" && d.planned === 0 && (
                <div className="text-[11px] text-muted-foreground">{t("noPaymentScheduled")}</div>
              )}
              <InlineBar bar={bar} />
            </div>
            <BarColumn bar={bar} />
            <span className={`pe-2 text-end ${NUM}`}>{formatCurrency(d.planned, cur)}</span>
            <span className={`hidden sm:block text-end ${NUM}`}>{formatCurrency(d.paid, cur)}</span>
            <span className="text-end">
              <span className={`inline-block rounded-full px-2 py-0.5 text-xs ${pillClass(tone.pill)}`}>{statusText}</span>
            </span>
            <DropdownMenu>
              <MenuButton label={t("optionsFor", { name: d.name })} />
              <DropdownMenuContent align="end" className="min-w-56">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={actions.openSettings}>{t("changeAccountCounts")}</DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
      <p className="px-2 pb-0.5 pt-1 text-[11px] text-muted-foreground">
        {t("interestNote")}
      </p>
    </section>
  );
}

export function SpendingSection({
  data,
  filter,
  collapsed,
  onToggleGroup,
  actions,
  toolbar,
}: {
  data: BudgetMonth;
  filter: BudgetFilter;
  collapsed: ReadonlySet<string>;
  onToggleGroup: (key: string) => void;
  actions: RowActions;
  toolbar?: React.ReactNode;
}) {
  const t = useTranslations("budgets.rows");
  // Decided on the whole month, not the filter, so the columns don't move as the filter changes.
  const carry = spendingHasCarry(data.spending);
  return (
    <section className="rounded-xl border bg-card p-2">
      <SectionHeader
        title={t("spending")}
        budgetLabel={t("colBudgeted")}
        actualLabel={t("colSpent")}
        leftLabel={t("colLeft")}
        carryLabel={carry ? t("colCarriedIn") : undefined}
        toolbar={toolbar}
      />
      {data.spending.map((g) => (
        <SpendingGroupBlock
          key={g.key}
          group={g}
          data={data}
          collapsed={collapsed.has(g.key)}
          onToggle={() => onToggleGroup(g.key)}
          filter={filter}
          carry={carry}
          actions={actions}
        />
      ))}
      {data.spending.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t("noExpenseCategories")}</p>
      ) : (
        !data.spending.some((g) => visibleLinesFor(g, filter)) && (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t("nothingForFilter")}</p>
        )
      )}
    </section>
  );
}

// ── Budget built on a category attribute (GH #509) ──────────────────────────
// Drawn from the month's tree: each top-level value sits in the section of its
// side (Income or Spending), with its levels nested. A line counting the other
// way (an expense category under an income value) keeps its own figures and is
// tagged; the headings net it in.

const categoriesIn = (n: BudgetTreeNode): number =>
  n.kind === "category" ? 1 : n.children.reduce((s, c) => s + categoriesIn(c), 0);

const lineKeysIn = (n: BudgetTreeNode, dir: "income" | "expense"): string[] =>
  n.isLine ? (lineDirection(n) === dir ? [n.key] : []) : n.children.flatMap((c) => lineKeysIn(c, dir));

/** The branch a filter shows, or null. A line is matched as a whole; only spending lines match a filter. */
function pruneTree(n: BudgetTreeNode, filter: BudgetFilter): BudgetTreeNode | null {
  if (filter === "all") return categoriesIn(n) ? n : null;
  if (n.isLine || n.kind === "category") {
    if (!n.isLine || lineDirection(n) !== "expense") return null;
    const hit = filter === "unbudgeted" ? n.status === "unbudgeted" : filter === "over" ? n.status === "over" : n.upcoming > 0;
    return hit ? n : null;
  }
  const kids = n.children.map((c) => pruneTree(c, filter)).filter((c): c is BudgetTreeNode => !!c);
  return kids.length ? { ...n, children: kids } : null;
}

function ValueHeadingRow({
  node,
  depth,
  data,
  collapsed,
  onToggle,
  carry,
  actions,
}: {
  node: BudgetTreeNode;
  depth: number;
  data: BudgetMonth;
  collapsed: boolean;
  onToggle: () => void;
  carry: boolean;
  actions: RowActions;
}) {
  const t = useTranslations("budgets.rows");
  const cur = data.currency;
  const expense = node.side === "expense";
  const line = treeNodeLine(node);
  const bar = expense ? spendBar(line) : node.isLine && node.budgeted != null && node.budgeted > 0 ? { value: node.actual, target: node.budgeted, tone: "ok" as const } : null;
  const count = categoriesIn(node);
  const settings = (patch: { rollover?: boolean; rolloverNegative?: "carry" | "reset"; byGroup?: boolean }) => actions.valueSettings(node.id, node.name, patch);
  const fillKeys = lineKeysIn(node, node.side);
  return (
    <div className={`${gridFor(carry)} py-1.5 pe-2`} style={{ paddingInlineStart: `${0.5 + depth}rem` }}>
      <div className={NAME}>
        <button type="button" onClick={onToggle} aria-expanded={!collapsed} className="flex w-full min-w-0 items-center gap-1.5 text-start">
          {collapsed ? <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
          <span className={`truncate text-sm ${depth === 0 ? "font-semibold" : "font-medium"}`}><bdi>{node.name}</bdi></span>
          {node.isLine && <span className="shrink-0 rounded bg-primary/10 px-1.5 text-[10px] font-medium text-primary">{t("oneBudget")}</span>}
          {node.isLine && node.plan?.ruleCount ? <ListOrdered className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={t("hasRules")} /> : null}
          {node.rollover && <Repeat2 className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={t("rollsOver")} />}
          {collapsed && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("categoryCount", { count })}
            </span>
          )}
        </button>
        {node.isLine && <SubText line={line} currency={cur} showSpent carryColumn={carry} />}
        <InlineBar bar={bar} />
      </div>
      <BarColumn bar={bar} />
      <div>
        {node.isLine ? (
          <LineBudgetCell
            lineKey={node.key}
            name={node.name}
            value={node.budgeted}
            plan={node.plan}
            currency={cur}
            hint={node.average3}
            label={expense ? t("budgetFor", { name: node.name }) : t("expectedFor", { name: node.name })}
            actions={actions}
          />
        ) : node.inLine ? (
          <span className="block text-end text-xs text-muted-foreground">{t("inLine")}</span>
        ) : (
          <span className={`block pe-2 text-end ${depth === 0 ? "font-medium" : ""} ${NUM}`}>
            {node.budgeted != null ? formatCurrency(node.budgeted, cur) : <span className="text-muted-foreground">—</span>}
          </span>
        )}
      </div>
      {carry && <CarryCell carriedIn={node.carriedIn} currency={cur} strong={depth === 0} />}
      <div className={`hidden sm:block text-end ${depth === 0 ? "font-medium" : ""} ${NUM}`}>{formatCurrency(node.actual, cur)}</div>
      <div className="text-end">
        {node.isLine && expense ? (
          <LeftCell line={line} currency={cur} />
        ) : node.isLine ? (
          node.budgeted != null && (
            <span className={`inline-block rounded-full px-2 py-0.5 text-xs ${pillClass(node.status)}`}>
              {node.status === "received" ? t("received") : t("toCome", { amount: formatCurrency(Math.max(0, node.left ?? 0), cur) })}
            </span>
          )
        ) : !expense ? (
          // An income heading: what is still to come (expected less received, net of the lines inside).
          node.budgeted != null &&
          node.budgeted - node.actual > 0.005 && (
            <span className={`whitespace-nowrap pe-2 text-xs text-muted-foreground ${NUM}`}>{t("toCome", { amount: formatCurrency(node.budgeted - node.actual, cur) })}</span>
          )
        ) : node.left != null ? (
          <span className={`pe-2 ${depth === 0 ? "font-medium" : ""} ${NUM} ${node.left < -0.005 ? "text-rose-600 dark:text-rose-400" : ""}`}>
            {formatCurrency(node.left, cur)}
          </span>
        ) : null}
      </div>
      <DropdownMenu>
        <MenuButton label={t("optionsFor", { name: node.name })} />
        <DropdownMenuContent align="end" className="min-w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("menuBudget")}</DropdownMenuLabel>
            {(node.isLine || node.canBeLine) && (
              <DropdownMenuCheckboxItem checked={node.isLine} onCheckedChange={(v) => settings({ byGroup: !!v })}>
                {t("asOneLine")}
              </DropdownMenuCheckboxItem>
            )}
            {node.isLine && node.average3 > 0 && (
              <DropdownMenuItem onClick={() => void actions.setLine(node.key, Math.round(node.average3))}>
                {t("useAverage", { amount: formatCurrency(Math.round(node.average3), cur, { decimals: 0 }) })}
              </DropdownMenuItem>
            )}
            {fillKeys.length > 0 && (
              <DropdownMenuItem onClick={() => actions.openFill({ kind: "keys", keys: fillKeys, label: node.name }, expense ? "spending" : "income")}>
                {node.isLine ? t("fillLater") : t("fillLines")}
              </DropdownMenuItem>
            )}
            {node.isLine && (
              <DropdownMenuItem onClick={() => actions.openRules(node.key, node.name)}>
                {node.plan?.ruleCount ? t("rulesMenuCount", { count: node.plan.ruleCount }) : t("rulesMenu")}
              </DropdownMenuItem>
            )}
            {node.isLine && node.budgeted != null && (
              <DropdownMenuItem onClick={() => void actions.setLine(node.key, null)}>
                {ruleMade(node.plan) ? t("clearTyped") : t("clearBudget")}
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          {node.isLine && expense && (
            <>
              <DropdownMenuSeparator />
              <RolloverMenuItems
                rollover={node.rollover}
                negative={node.rolloverNegative}
                carriedIn={node.carriedIn}
                name={node.name}
                lineKey={node.key}
                actions={actions}
                onToggle={(on) => settings({ rollover: on })}
                onNegative={(n) => settings({ rolloverNegative: n })}
              />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function TreeBranch({
  node,
  depth,
  section,
  data,
  collapsed,
  onToggle,
  carry,
  actions,
  lineAbove,
}: {
  node: BudgetTreeNode;
  depth: number;
  section: "income" | "expense";
  data: BudgetMonth;
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
  carry: boolean;
  actions: RowActions;
  /** The key of the value line this sits inside, if any. */
  lineAbove?: string;
}) {
  const t = useTranslations("budgets.rows");
  if (node.kind === "category") {
    const line = treeNodeLine(node);
    const dir = lineDirection(node);
    const indent = 0.5 + depth + 0.75;
    const tag = dir !== section ? (dir === "income" ? t("tagIncome") : t("tagSpending")) : undefined;
    if (node.inLine || dir === "expense") {
      return (
        <SpendingLineRow line={line} data={data} inGroupBudget={node.inLine} groupKeyOf={lineAbove} carry={carry} actions={actions} indent={indent} tag={tag} />
      );
    }
    return <IncomeLineRow line={line} data={data} actions={actions} carry={carry} indent={indent} tag={tag} />;
  }
  const isCollapsed = collapsed.has(node.key);
  return (
    <div className={depth === 0 ? "border-t first:border-t-0" : undefined}>
      <ValueHeadingRow node={node} depth={depth} data={data} collapsed={isCollapsed} onToggle={() => onToggle(node.key)} carry={carry} actions={actions} />
      {!isCollapsed &&
        node.children.map((c) => (
          <TreeBranch
            key={c.key}
            node={c}
            depth={depth + 1}
            section={section}
            data={data}
            collapsed={collapsed}
            onToggle={onToggle}
            carry={carry}
            actions={actions}
            lineAbove={node.isLine ? node.key : lineAbove}
          />
        ))}
    </div>
  );
}

/** The Income or Spending section of a budget built on a category attribute. */
export function AttributeSection({
  data,
  side,
  filter = "all",
  collapsed,
  onToggleGroup,
  actions,
  toolbar,
}: {
  data: BudgetMonth;
  side: "income" | "expense";
  filter?: BudgetFilter;
  collapsed: ReadonlySet<string>;
  onToggleGroup: (key: string) => void;
  actions: RowActions;
  toolbar?: React.ReactNode;
}) {
  const t = useTranslations("budgets.rows");
  const tree = data.tree;
  if (!tree) return null;
  const all = (side === "income" ? tree.income : tree.spending).filter((n) => categoriesIn(n) > 0);
  if (side === "income" && !all.length) return null;
  const shown = all.map((n) => pruneTree(n, filter)).filter((n): n is BudgetTreeNode => !!n);
  const carry = side === "expense" && spendingHasCarry(data.spending);
  const income = side === "income";
  return (
    <section className="rounded-xl border bg-card p-2">
      <SectionHeader
        title={income ? t("income") : t("spending")}
        budgetLabel={income ? t("colExpected") : t("colBudgeted")}
        actualLabel={income ? t("colReceived") : t("colSpent")}
        leftLabel={income ? t("colStatus") : t("colLeft")}
        carryLabel={carry ? t("colCarriedIn") : undefined}
        toolbar={toolbar}
      />
      {shown.map((n) => (
        <TreeBranch key={n.key} node={n} depth={0} section={side} data={data} collapsed={collapsed} onToggle={onToggleGroup} carry={carry} actions={actions} />
      ))}
      {all.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t.rich("noValuesThisSide", { name: tree.attributeName, bdi: (c) => <bdi>{c}</bdi> })}</p>
      ) : (
        shown.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t("nothingForFilter")}</p>
      )}
    </section>
  );
}
