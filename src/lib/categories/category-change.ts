/**
 * Changing an existing category's type or group (GH #544). Shared by the web
 * route, the HTTP MCP tool and stdio, so all three refuse and warn alike.
 *
 * A type change applies to every existing transaction in the category: reports
 * and budgets read `categories.type` at read time, nothing is stored per row.
 * Budget amounts and rules stay stored while a category is a transfer (the
 * month model just leaves it out), so changing the type back restores them.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { normalizeDbRows } from "@/lib/db-utils";
import { nameLookup } from "@/lib/crypto/encrypted-columns";
import { convertReportingSlice } from "@/lib/fx/reporting-amount";
import { getDisplayCurrency, getRateMap } from "@/lib/fx-service";
import { getBudgetStructure } from "@/lib/budgets/structure-server";
import { formatCurrency } from "@/lib/currency";
import { round2 } from "@/lib/utils/number";
import type { CategoryType } from "@/lib/categories/category-type";

/**
 * Categories the app finds again by name AND type R (`transfer.ts`,
 * `accounts/opening-balance.ts`), creating one when there is none. Under any
 * other type the lookup misses and the create then hits the unique name, so
 * every new transfer or opening balance would fail.
 */
const BUILT_IN_TRANSFER_NAMES = ["Transfer", "Opening Balance"] as const;

/**
 * Why this type change can't be made, or null. Without the DEK (stdio) a name
 * can't be matched, so any change away from R is refused rather than guessed.
 */
export function categoryTypeChangeRefusal(
  current: { type: string; nameLookup: string | null },
  nextType: CategoryType,
  dek: Buffer | null,
): string | null {
  if (current.type !== "R" || nextType === "R") return null;
  if (!dek) {
    return "A transfer category can't be changed to income or expense without your data unlocked: Finlynq can't tell here whether it is the built-in Transfer category. Change it in Settings > Categorization.";
  }
  const builtIn = BUILT_IN_TRANSFER_NAMES.find((name) => nameLookup(dek, name) === current.nameLookup);
  return builtIn
    ? `"${builtIn}" has to stay a transfer category: Finlynq books ${builtIn === "Transfer" ? "every transfer" : "opening balances"} in it.`
    : null;
}

export type CategoryTypeImpact = {
  /** Transactions counted in the category, split parts included. */
  transactions: number;
  /** Their net total in the display currency, without a sign. */
  amount: number;
  currency: string;
  /** The category has a budget amount or a budget rule. */
  budgeted: boolean;
};

/** What a type change of this category touches. */
export async function loadCategoryTypeImpact(userId: string, categoryId: number): Promise<CategoryTypeImpact> {
  const currency = await getDisplayCurrency(userId);
  const [rateMap, flows, counts] = await Promise.all([
    getRateMap(currency, userId),
    db.execute(sql`
      SELECT currency, reporting_currency, SUM(amount) AS total_amount, SUM(reporting_amount) AS total_reporting
        FROM transaction_category_flows
       WHERE user_id = ${userId} AND category_id = ${categoryId}
       GROUP BY currency, reporting_currency
    `),
    db.execute(sql`
      SELECT (SELECT COUNT(DISTINCT id) FROM transaction_category_flows
               WHERE user_id = ${userId} AND category_id = ${categoryId}) AS transactions,
             (EXISTS (SELECT 1 FROM budgets WHERE user_id = ${userId} AND category_id = ${categoryId})
              OR EXISTS (SELECT 1 FROM budget_rules WHERE user_id = ${userId} AND category_id = ${categoryId})) AS budgeted
    `),
  ]);
  type Slice = { currency: string | null; reporting_currency: string | null; total_amount: number | null; total_reporting: number | null };
  const total = normalizeDbRows<Slice>(flows).reduce(
    (sum, r) =>
      sum +
      convertReportingSlice(
        {
          currency: r.currency,
          reportingCurrency: r.reporting_currency,
          totalAmount: r.total_amount == null ? null : Number(r.total_amount),
          totalReporting: r.total_reporting == null ? null : Number(r.total_reporting),
        },
        currency,
        rateMap,
      ),
    0,
  );
  const row = normalizeDbRows<{ transactions: string | number; budgeted: boolean }>(counts)[0];
  return {
    transactions: Number(row?.transactions ?? 0),
    amount: Math.abs(round2(total)),
    currency,
    budgeted: row?.budgeted === true,
  };
}

const COUNTS_AS: Record<CategoryType, string> = {
  E: "will count them as expenses",
  I: "will count them as income",
  R: "will no longer count them as income or expenses",
};

/** The same note the web shows, for an assistant; null when nothing exists to change. */
export function describeCategoryTypeImpact(impact: CategoryTypeImpact, nextType: CategoryType): string | null {
  if (impact.transactions === 0 && !impact.budgeted) return null;
  const parts: string[] = [];
  if (impact.transactions > 0) {
    parts.push(
      `This applies to ${impact.transactions} existing transaction${impact.transactions === 1 ? "" : "s"} (${formatCurrency(impact.amount, impact.currency)}): reports and budgets ${COUNTS_AS[nextType]}, in past months too.`,
    );
  }
  if (impact.budgeted) {
    parts.push(
      nextType === "R"
        ? "The category's budget is no longer used (it comes back if the type is changed back)."
        : "The category's budget amounts are kept and read under the new type.",
    );
  }
  return parts.join(" ");
}

/** The groups the budget has as ONE line; none unless it is built on groups. */
export async function loadGroupBudgetLines(userId: string): Promise<string[]> {
  if ((await getBudgetStructure(userId)).kind !== "groups") return [];
  return normalizeDbRows<{ group_name: string }>(
    await db.execute(sql`
      SELECT group_name FROM budget_line_settings
       WHERE user_id = ${userId} AND by_group
       ORDER BY group_name
    `),
  ).map((r) => r.group_name);
}

/**
 * The warning for moving a category between groups when the budget has either
 * group as ONE line: past months of that line change. Null otherwise.
 */
export async function categoryGroupBudgetImpact(
  userId: string,
  from: string,
  to: string,
): Promise<string | null> {
  if (from === to) return null;
  const lines = (await loadGroupBudgetLines(userId)).filter((g) => g === from || g === to);
  if (!lines.length) return null;
  const names = lines.map((g) => `"${g}"`).join(" and ");
  return `The budget has ${names} as one line, so this category's money moves in or out of that line, in past months too.`;
}
