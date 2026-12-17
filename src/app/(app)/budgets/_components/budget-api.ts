/** Client calls for the budgets page (Budget v2). Every call throws a readable message on failure. */
import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { parseSaveError } from "@/lib/save-error";
import type { BudgetMonth } from "@/lib/budgets/month";
import type { FillAdjust, FillSource } from "@/lib/budgets/fill";
import type { BudgetRole } from "@/lib/budgets/lines";
import type { RuleIncrease } from "@/lib/budgets/rules";
// Type-only imports from server modules: erased at build, nothing server-side reaches the bundle.
import type { LineRulesView } from "@/lib/budgets/rule-store";
import type { FillRulePreview } from "@/lib/budgets/write";

export type { LineRulesView, FillRulePreview };

type ApiKey =
  | "network"
  | "loadBudget"
  | "loadStructure"
  | "changeStructure"
  | "saveBudget"
  | "saveSetting"
  | "saveCarryover"
  | "fill"
  | "loadRules"
  | "saveRule"
  | "deleteRule";
type ApiT = (key: ApiKey) => string;

async function call<T>(t: ApiT, url: string, init: RequestInit | undefined, fallback: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error(t("network"));
  }
  if (!res.ok) throw new Error(await parseSaveError(res, fallback));
  const json = await res.json();
  return (json?.data ?? json) as T;
}

const put = (body: unknown): RequestInit => ({
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** The budget page's API calls, with failure messages in the active language. */
export function useBudgetApi() {
  const t = useTranslations("budgets.api");
  return useMemo(() => createBudgetApi(t), [t]);
}

function createBudgetApi(t: ApiT) {
  return {
  month: (month: string, view?: number | null) =>
    call<BudgetMonth>(
      t,
      `/api/budgets/month?month=${encodeURIComponent(month)}${view ? `&view=${view}` : ""}`,
      undefined,
      t("loadBudget"),
    ),

  /** What the budget is built on (GH #509): "groups" | "leaf" | "attr:<id>". */
  structure: () => call<BudgetStructureView>(t, "/api/budgets/structure", undefined, t("loadStructure")),
  setStructure: (structure: string) =>
    call<BudgetStructureView>(t, "/api/budgets/structure", put({ structure }), t("changeStructure")),

  setLine: (key: string, month: string, amount: number | null) =>
    call<unknown>(t, "/api/budgets/line", put({ key, month, amount }), t("saveBudget")),

  settings: (body: {
    target: { categoryId: number } | { group: string } | { valueId: number } | { accountId: number };
    month?: string;
    excluded?: boolean;
    rollover?: boolean;
    rolloverNegative?: "carry" | "reset";
    byGroup?: boolean;
    side?: "income" | "expense";
    role?: BudgetRole | null;
    paymentAmount?: number | null;
  }) => call<{ movedBudgets?: number }>(t, "/api/budgets/settings", put(body), t("saveSetting")),

  carryover: (key: string, month: string, amount: number | null) =>
    call<unknown>(t, "/api/budgets/carryover", put({ key, month, amount }), t("saveCarryover")),

  fill: (body: {
    months: string[];
    source: FillSource;
    adjust?: FillAdjust | null;
    overwrite: boolean;
    scope: { kind: "all" } | { kind: "keys"; keys: string[] } | { kind: "group"; group: string };
    section: "spending" | "income";
    preview: boolean;
    mode?: "values" | "this_month" | "rules";
    noEnd?: boolean;
  }) =>
    call<{
      rows: Array<{ key: string; name: string; month: string; amount: number; previous: number | null }>;
      rules: FillRulePreview[];
      applied: boolean;
      total: number;
      currency: string;
    }>(
      t,
      "/api/budgets/fill",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      t("fill"),
    ),

  /** The cell of an open month on a line with rules. */
  adjust: (key: string, month: string, change: { adjustment?: number | null; override?: number | null }) =>
    call<unknown>(t, "/api/budgets/adjust", put({ key, month, ...change }), t("saveBudget")),

  rules: (key: string, month: string) =>
    call<LineRulesView>(t, `/api/budgets/rules?key=${encodeURIComponent(key)}&month=${encodeURIComponent(month)}`, undefined, t("loadRules")),

  createRule: (key: string, rule: RuleInput) =>
    call<{ id: number }>(
      t,
      "/api/budgets/rules",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, ...rule }) },
      t("saveRule"),
    ),

  updateRule: (id: number, rule: RuleInput) => call<unknown>(t, "/api/budgets/rules", put({ id, ...rule }), t("saveRule")),

  deleteRule: (id: number) => call<unknown>(t, `/api/budgets/rules?id=${id}`, { method: "DELETE" }, t("deleteRule")),
  };
}

export type BudgetApi = ReturnType<typeof createBudgetApi>;

export interface BudgetStructureView {
  structure: string;
  attributes: Array<{ id: number; name: string; values: number }>;
}

export interface RuleInput {
  amount: number;
  startMonth: string;
  endMonth: string | null;
  increase: RuleIncrease | null;
}
