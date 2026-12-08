/**
 * MCP HTTP tool group: transactions (FINLYNQ-109 extraction).
 *
 * Handler bodies moved VERBATIM out of register-tools-pg.ts. The only edits
 * are the enclosing function wrapper + the shared-state destructure from ctx.
 * Do not reformat or re-logic the handlers.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  BudgetWriteError,
  runBudgetFill,
  setAccountBudgetRole,
  setBudgetAdjustment,
  setBudgetCell,
  setCarryover,
  updateLineSettings,
} from "../../src/lib/budgets/write";
import { fillBodySchema } from "../../src/lib/budgets/schemas";
import { formatBudgetStructure, parseBudgetStructure } from "../../src/lib/budgets/structure";
import { getBudgetStructure, setBudgetStructure } from "../../src/lib/budgets/structure-server";
import {
  createBudgetRule,
  deleteBudgetRule,
  loadLineRulesView,
  loadMoneyCtx,
  loadRules,
  recomputeRuleLines,
  updateBudgetRule,
} from "../../src/lib/budgets/rule-store";
import type { BudgetRuleView, RuleIncrease } from "../../src/lib/budgets/rules";
import type { BudgetRole } from "../../src/lib/budgets/lines";
import { getDisplayCurrency } from "../../src/lib/fx-service";
import { splitMismatch, splitMismatchMessage } from "../../src/lib/transactions/split-balance";
import { normalizeExternalId } from "../../src/lib/transactions/external-id";
import { rememberPayee, rememberPayeeIfChanged } from "../../src/lib/payees/store";
import {
  q,
  text,
  err,
  dataResponse,
  suggestionList,
  resolveAccountStrict,
  resolveCategoryStrict,
  resolveEntity,
  resolveOrReport,
  decryptNameish,
  autoCategory,
  resolvePortfolioHoldingByName,
  withIdempotencyMutex,
  decryptTxRowFields,
  type Row,
  type PgToolContext,
} from "./_shared";
import {
  sql,
} from "drizzle-orm";
import {
  z,
} from "zod";
import {
  decryptField,
  encryptField,
  tryDecryptField,
} from "../../src/lib/crypto/envelope";
import {
  nameLookup,
} from "../../src/lib/crypto/encrypted-columns";
import {
  resolveTxAmountsCore,
} from "../../src/lib/currency-conversion";
import {
  roundMoney,
} from "../../src/lib/money";
import {
  deriveTxWriteWarnings,
  createTransaction,
} from "../../src/lib/queries";
import { computeReportingFields } from "../../src/lib/fx/reporting-amount";
import { resolveReportingCurrency } from "../reporting-currency";
import {
  createTransferPair,
  updateTransferPair,
  deleteTransferPair,
} from "../../src/lib/transfer";
import {
  invalidateUser as invalidateUserTxCache,
} from "../../src/lib/mcp/user-tx-cache";
import {
  markSnapshotsDirty,
} from "../../src/lib/portfolio/snapshots/dirty";
import {
  markCashSnapshotsDirty,
} from "../../src/lib/portfolio/snapshots/cash-dirty";
import {
  applyLotEffectsForTx,
  buildLotContext,
  reverseLotsForDeleteHook,
} from "../../src/lib/portfolio/lots/write-hooks";
import {
  deleteTransactionsCascade,
  planTransactionDelete,
  portfolioEditBlockedMessage,
} from "../../src/lib/transactions/delete-cascade";
import { stampSnapshotDirtyForTxIds } from "../../src/lib/transactions/snapshot-dirty-for-tx";
import {
  scanForPossibleDuplicates,
  dateBoundsForScan,
  type CommittedInsert,
  type CandidateRow,
} from "../../src/lib/mcp/duplicate-hints";
import {
  isInvestmentAccount as isInvestmentAccountFn,
  getInvestmentAccountIds,
  InvestmentHoldingRequiredError,
} from "../../src/lib/investment-account";
import {
  signPreviewToken,
  verifyPreviewToken,
  renderTokenError,
  withConfirmation,
  PreviewAbortError,
  checkExpectedEcho,
} from "./_confirm";
import {
  randomUUID,
} from "crypto";
import {
  validateSignVsCategory,
} from "../../src/lib/transactions/sign-category-invariant";
import {
  ymdDate,
  ymPeriod,
  parseYmdSafe,
} from "../lib/date-validators";
import {
  type TxRowForLots,
} from "../../src/lib/portfolio/lots/types";
import { registerManageTool } from "./_consolidate";

/** A budget rule's increase (plan/budget-rules.md): counted from the rule's start, never in the start month. */
const budgetRuleIncrease = z
  .object({
    mode: z.enum(["percent", "amount"]),
    value: z.number().describe("Percent (3 = +3%) or an amount; negative lowers."),
    every: z.enum(["month", "year"]).describe("month compounds monthly; year steps once a year in step_month."),
    step_month: z.number().int().min(1).max(12).optional().describe("every year: the month the step lands in (1-12, default 1 = January)."),
  })
  .nullable()
  .optional()
  .describe("Optional increase; null removes it (update_rule).");

export function registerTransactionsTools(server: McpServer, ctx: PgToolContext) {
  const { db, userId, dek } = ctx;

  type ToolResult = { content: Array<{ type: "text"; text: string }> };

  // ── manage_budgets op handlers ─────────────────────────────────────────────
  // Budget v2 (2026-10-30): writes go through src/lib/budgets/write.ts, shared
  // with the REST routes, so a budget is always stored in the display currency
  // (the old INSERT named no currency and the column default stamped CAD).

  /** Resolve `category_id` / `category` to an id, or a ready error result. */
  async function resolveBudgetCategory(args: { category?: string; category_id?: number }): Promise<{ id: number } | { report: ToolResult }> {
    // FINLYNQ-267: `category_id` FK fast-path wins; a name resolves via the
    // shared envelope (mistyped → refuse, 2+ → ambiguous). Requires a DEK for
    // the name path (categories are encrypted post Stream D Phase 4).
    if (args.category_id == null && !dek) {
      return { report: err("Cannot resolve category name without an unlocked DEK (Stream D Phase 4). Pass `category_id`.") };
    }
    const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
    const allCats = decryptNameish(rawCats, dek);
    const out = resolveOrReport("category", resolveEntity({ entity: "category", id: args.category_id, name: args.category, options: allCats }));
    if ("report" in out) return { report: out.report };
    return { id: out.id };
  }

  /** An expense category group the user has, or an error result. */
  async function checkExpenseGroup(group: string): Promise<ToolResult | null> {
    const rows = await q(db, sql`SELECT 1 FROM categories WHERE user_id = ${userId} AND type = 'E' AND "group" = ${group} LIMIT 1`);
    return rows.length ? null : err(`No expense category group named "${group}".`);
  }

  /** The line key for `group` or a category argument. */
  async function budgetLineKey(args: { category?: string; category_id?: number; group?: string; attribute_value_id?: number }): Promise<{ key: string; label: string } | { report: ToolResult }> {
    // GH #509: a value of the attribute the budget is built on (write.ts checks it).
    if (args.attribute_value_id != null) return { key: `v:${args.attribute_value_id}`, label: `attribute value #${args.attribute_value_id}` };
    if (args.group != null) {
      const bad = await checkExpenseGroup(args.group);
      if (bad) return { report: bad };
      return { key: `g:${args.group}`, label: `group "${args.group}"` };
    }
    const cat = await resolveBudgetCategory(args);
    if ("report" in cat) return cat;
    return { key: `c:${cat.id}`, label: args.category ?? `category #${cat.id}` };
  }

  function budgetWriteFailure(e: unknown): ToolResult {
    if (e instanceof BudgetWriteError) return err(e.message);
    throw e;
  }

  async function opBudgetSet(args: { category?: string; category_id?: number; group?: string; attribute_value_id?: number; month: string; amount: number }): Promise<ToolResult> {
    const line = await budgetLineKey(args);
    if ("report" in line) return line.report;
    const currency = await getDisplayCurrency(userId);
    try {
      await setBudgetCell(userId, currency, line.key, args.month, args.amount);
    } catch (e) {
      return budgetWriteFailure(e);
    }
    return text({ success: true, data: { message: `Budget set: ${line.label} = ${args.amount} ${currency} for ${args.month}`, key: line.key, currency } });
  }

  async function opBudgetFill(args: z.infer<typeof fillBodySchema>): Promise<ToolResult> {
    try {
      const res = await runBudgetFill(userId, dek, args);
      if (args.mode === "rules") {
        return dataResponse({
          preview: !res.applied,
          rules_added: res.applied ? res.rules.length : 0,
          first_month_total: res.total,
          currency: res.currency,
          rules: res.rules.slice(0, 200).map((r) => ({
            key: r.key,
            line: r.name,
            amount: r.amount,
            start_month: r.startMonth,
            end_month: r.endMonth,
            increase: r.increase,
            months: r.months,
            replaces: r.replaces,
          })),
          truncated: res.rules.length > 200,
          next: res.applied
            ? undefined
            : res.rules.length
              ? "Call again with preview: false to add these rules. `replaces` lists the line's existing rules that will be ended or removed; months that have ended keep their budgets."
              : "Nothing to fill.",
        });
      }
      return dataResponse({
        preview: !res.applied,
        saved: res.applied ? res.rows.length : 0,
        total: res.total,
        currency: res.currency,
        rows: res.rows.slice(0, 200),
        truncated: res.rows.length > 200,
        next: res.applied ? undefined : res.rows.length ? "Call again with preview: false to save these budgets." : "Nothing to fill.",
      });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetSettings(args: {
    category?: string; category_id?: number; group?: string; attribute_value_id?: number; account_id?: number; month?: string;
    excluded?: boolean; rollover?: boolean; rollover_negative?: "carry" | "reset"; by_group?: boolean; side?: "income" | "expense";
    account_role?: "categories" | "debt_payment" | "excluded" | "automatic"; payment_amount?: number | null;
  }): Promise<ToolResult> {
    try {
      if (args.account_id != null) {
        if (args.account_role === undefined && args.payment_amount === undefined) return err("Pass `account_role` and/or `payment_amount`.");
        const role = args.account_role === undefined ? undefined : args.account_role === "automatic" ? null : args.account_role;
        if (role === undefined) {
          const cur = await q(db, sql`SELECT budget_role FROM accounts WHERE id = ${args.account_id} AND user_id = ${userId}`);
          if (!cur.length) return err("Account not found.");
          await setAccountBudgetRole(userId, args.account_id, (cur[0].budget_role ?? null) as BudgetRole | null, args.payment_amount);
        } else {
          await setAccountBudgetRole(userId, args.account_id, role, args.payment_amount);
        }
        return dataResponse({ account_id: args.account_id, account_role: args.account_role ?? "unchanged" });
      }
      const month = args.month ?? new Date().toISOString().slice(0, 7);
      const currency = await getDisplayCurrency(userId);
      let target: { categoryId: number } | { group: string } | { valueId: number };
      if (args.attribute_value_id != null) {
        target = { valueId: args.attribute_value_id };
      } else if (args.group != null) {
        const bad = await checkExpenseGroup(args.group);
        if (bad) return bad;
        target = { group: args.group };
      } else {
        const cat = await resolveBudgetCategory(args);
        if ("report" in cat) return cat.report;
        target = { categoryId: cat.id };
      }
      const res = await updateLineSettings(
        userId,
        currency,
        target,
        { excluded: args.excluded, rollover: args.rollover, rolloverNegative: args.rollover_negative, byGroup: args.by_group, side: args.side },
        month,
      );
      return dataResponse({ ...res, month });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetStructure(args: { structure?: string }): Promise<ToolResult> {
    try {
      if (args.structure) await setBudgetStructure(userId, parseBudgetStructure(args.structure));
      const s = await getBudgetStructure(userId);
      return dataResponse({
        structure: formatBudgetStructure(s),
        changed: !!args.structure,
        note: args.structure
          ? "Past months now show under this structure too. Lines start empty: fill them (op:'fill', e.g. source average) if needed."
          : undefined,
      });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetCarryover(args: { category?: string; category_id?: number; group?: string; attribute_value_id?: number; month: string; amount: number | null }): Promise<ToolResult> {
    const line = await budgetLineKey(args);
    if ("report" in line) return line.report;
    try {
      const currency = await getDisplayCurrency(userId);
      await setCarryover(userId, currency, line.key, args.month, args.amount);
      return dataResponse({ key: line.key, month: args.month, carriedIn: args.amount, currency });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  // ── Budget rules (plan/budget-rules.md) ────────────────────────────────────
  // Thin wrappers over rule-store.ts / write.ts, the same functions the REST
  // routes call. Rules fill the current month and later only; months that
  // have ended keep their budgets.

  type RuleIncreaseArg = { mode: "percent" | "amount"; value: number; every: "month" | "year"; step_month?: number } | null | undefined;
  const toIncrease = (inc: RuleIncreaseArg): RuleIncrease | null | undefined =>
    inc === undefined ? undefined : inc === null ? null : { mode: inc.mode, value: inc.value, every: inc.every, ...(inc.every === "year" ? { stepMonth: inc.step_month ?? 1 } : {}) };

  const ruleOut = (r: BudgetRuleView & { fromMonthAmount?: number | null }) => ({
    rule_id: r.id,
    amount: r.amount,
    currency: r.currency,
    start_month: r.startMonth,
    end_month: r.endMonth,
    increase: r.increase
      ? { mode: r.increase.mode, value: r.increase.value, every: r.increase.every, ...(r.increase.every === "year" ? { step_month: r.increase.stepMonth ?? 1 } : {}) }
      : null,
    ...(r.fromMonthAmount !== undefined ? { amount_first_open_month: r.fromMonthAmount } : {}),
  });

  async function opBudgetRules(args: { category?: string; category_id?: number; group?: string; attribute_value_id?: number; month?: string }): Promise<ToolResult> {
    const line = await budgetLineKey(args);
    if ("report" in line) return line.report;
    try {
      const view = await loadLineRulesView(userId, line.key, args.month ?? new Date().toISOString().slice(0, 7));
      return dataResponse({
        key: line.key,
        currency: view.currency,
        rules: view.rules.map(ruleOut),
        first_open_month: view.from,
        next_12_months: view.months.map((m) => ({
          month: m.month,
          from_rules: m.fromRules,
          adjustment: m.adjustment,
          only_this_amount: m.override,
          budget: m.total,
        })),
        note: "Rules fill the current month and later; months that have ended keep their budgets.",
      });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetAddRule(args: {
    category?: string; category_id?: number; group?: string; attribute_value_id?: number;
    amount: number; start_month: string; end_month?: string | null; increase?: RuleIncreaseArg;
  }): Promise<ToolResult> {
    const line = await budgetLineKey(args);
    if ("report" in line) return line.report;
    try {
      const { id } = await createBudgetRule(userId, line.key, {
        amount: args.amount,
        startMonth: args.start_month,
        endMonth: args.end_month ?? null,
        increase: toIncrease(args.increase) ?? null,
      });
      const [rule] = (await loadRules(userId, line.key)).filter((r) => r.id === id);
      return dataResponse({ key: line.key, rule: rule ? ruleOut(rule) : { rule_id: id }, next: "Read the months with op:'rules'." });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetUpdateRule(args: {
    rule_id: number; amount?: number; start_month?: string; end_month?: string | null; increase?: RuleIncreaseArg;
  }): Promise<ToolResult> {
    try {
      const existing = (await loadRules(userId)).find((r) => r.id === args.rule_id);
      if (!existing) return err("Rule not found.");
      // Fields left out keep their value; end_month / increase null clears them.
      const increase = toIncrease(args.increase);
      await updateBudgetRule(userId, args.rule_id, {
        amount: args.amount ?? existing.amount,
        startMonth: args.start_month ?? existing.startMonth,
        endMonth: args.end_month === undefined ? existing.endMonth : args.end_month,
        increase: increase === undefined ? existing.increase : increase,
      });
      const [rule] = (await loadRules(userId)).filter((r) => r.id === args.rule_id);
      return dataResponse({ rule: rule ? ruleOut(rule) : { rule_id: args.rule_id } });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetDeleteRule(args: { rule_id: number }): Promise<ToolResult> {
    try {
      await deleteBudgetRule(userId, args.rule_id);
      return dataResponse({ rule_id: args.rule_id, deleted: true, note: "Months that have ended keep their budgets." });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetAdjust(args: {
    category?: string; category_id?: number; group?: string; attribute_value_id?: number; month: string;
    adjustment?: number | null; only_this_amount?: number | null;
  }): Promise<ToolResult> {
    if (args.adjustment === undefined && args.only_this_amount === undefined) {
      return err("Pass `adjustment` and/or `only_this_amount`.");
    }
    const line = await budgetLineKey(args);
    if ("report" in line) return line.report;
    try {
      await setBudgetAdjustment(userId, line.key, args.month, { adjustment: args.adjustment, override: args.only_this_amount });
      const view = await loadLineRulesView(userId, line.key, args.month);
      const m = view.months.find((x) => x.month === args.month);
      return dataResponse({
        key: line.key,
        month: args.month,
        from_rules: m?.fromRules ?? null,
        adjustment: m?.adjustment ?? null,
        only_this_amount: m?.override ?? false,
        budget: m?.total ?? null,
        currency: view.currency,
      });
    } catch (e) {
      return budgetWriteFailure(e);
    }
  }

  async function opBudgetDelete(args: { category?: string; category_id?: number; month: string }): Promise<ToolResult> {
    const { category, category_id, month } = args;
    // FINLYNQ-267: `category_id` FK fast-path wins; a name resolves via the
    // shared envelope (mistyped → refuse, 2+ → ambiguous — was `fuzzyFind`
    // silent-first). Requires a DEK for the name path (encrypted post Stream D
    // Phase 4).
    if (category_id == null && !dek) return err("Cannot resolve category by name without an unlocked DEK (Stream D Phase 4). Pass `category_id`.");
    const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
    const allCats = decryptNameish(rawCats, dek);
    const out = resolveOrReport("category", resolveEntity({ entity: "category", id: category_id, name: category, options: allCats }));
    if ("report" in out) return out.report;
    const cat = allCats.find((c) => Number(c.id) === out.id) ?? { id: out.id, name: null };

    const existing = await q(db, sql`SELECT id FROM budgets WHERE user_id = ${userId} AND category_id = ${cat.id} AND month = ${month}`);
    if (!existing.length) return err(`No budget found for "${cat.name ?? `category #${cat.id}`}" in ${month}`);

    await db.execute(sql`DELETE FROM budgets WHERE id = ${existing[0].id} AND user_id = ${userId}`);
    // A current-or-later month a budget rule covers keeps the rules' amount:
    // only what was typed goes (plan/budget-rules.md).
    const hasRules = await q(db, sql`SELECT id FROM budget_rules WHERE user_id = ${userId} AND category_id = ${cat.id} LIMIT 1`);
    if (hasRules.length) {
      await recomputeRuleLines(userId, await loadMoneyCtx(userId), { keys: [`c:${cat.id}`], from: month, to: month });
    }
    // Issue #211: budgets are per-tx-cache-irrelevant but invalidate for
    // any future budget-aware tx surface.
    invalidateUserTxCache(userId);
    return text({ success: true, data: { message: `Budget deleted: ${cat.name ?? `category #${cat.id}`} for ${month}` } });
  }

  registerManageTool(
    server,
    "manage_budgets",
    "Manage the monthly cash-flow budget and its budget rules; `op` picks the action. set/delete: one month's budget for a category (income = expected income) or a one-line expense `group`. fill: fill months from a source with an optional increase; mode:'rules' adds a rule per line; previews unless preview:false. Rules: an amount from start_month to an optional end_month, optionally rising every month or year. A month's budget = its rules + an adjustment; rules fill the current month and later, never months that have ended. rules: a line's rules + next 12 months. add_rule / update_rule / delete_rule. adjust: a month's adjustment or only_this_amount (set on a rule month means only this amount). settings: leave out, by_group, side, rollover, account_role. structure: read or switch what the budget is built on (groups, leaf, or a category attribute; then lines use attribute_value_id). carryover: pin what a rollover line carries in (0 resets). Display currency. Read with get_budget_summary.",
    z.discriminatedUnion("op", [
      z.object({
        op: z.literal("set"),
        category: z.string().optional().describe("Category name (mistyped/unmatched is REFUSED; 2+ match → ambiguous). Pass this, `category_id` or `group`."),
        category_id: z.number().int().positive().optional().describe("Category FK fast-path — wins over the fuzzy `category` name."),
        group: z.string().optional().describe("An expense category group budgeted as one line (see settings by_group)."),
        attribute_value_id: z.number().int().positive().optional().describe("A value of the attribute the budget is built on (op:'structure'), budgeted as one line; with settings also its side or one-line flag."),
        month: ymPeriod.describe("Month (YYYY-MM)"),
        amount: z.number().nonnegative().describe("Budget amount in the display currency"),
      }),
      fillBodySchema.extend({
        op: z.literal("fill"),
        preview: z.boolean().default(true).describe("true (default) returns the rows without saving."),
        mode: z
          .enum(["values", "this_month", "rules"])
          .optional()
          .describe(
            "values (default): one value per month. this_month: the first month only, ignoring the line's rules there. rules: one budget rule per line from the first month (to the last month, or for good with noEnd), carrying `adjust` as the rule's increase; the line's overlapping rules are ended.",
          ),
        noEnd: z.boolean().optional().describe("mode rules: the rule never ends."),
      }),
      z.object({
        op: z.literal("rules"),
        category: z.string().optional().describe("Category name. Pass this, `category_id` or `group`."),
        category_id: z.number().int().positive().optional(),
        group: z.string().optional().describe("Expense category group budgeted as one line."),
        attribute_value_id: z.number().int().positive().optional().describe("A value of the attribute the budget is built on (op:'structure'), budgeted as one line; with settings also its side or one-line flag."),
        month: ymPeriod.optional().describe("First month to show (default: this month; a month that has ended shows from this month)."),
      }),
      z.object({
        op: z.literal("add_rule"),
        category: z.string().optional().describe("Category name. Pass this, `category_id` or `group`."),
        category_id: z.number().int().positive().optional(),
        group: z.string().optional().describe("Expense category group budgeted as one line."),
        attribute_value_id: z.number().int().positive().optional().describe("A value of the attribute the budget is built on (op:'structure'), budgeted as one line; with settings also its side or one-line flag."),
        amount: z.number().nonnegative().describe("Amount a month in the display currency."),
        start_month: ymPeriod.describe("First month the rule counts (YYYY-MM). A past start never changes months that have ended."),
        end_month: ymPeriod.nullable().optional().describe("Last month (YYYY-MM); omit or null for no end."),
        increase: budgetRuleIncrease,
      }),
      z.object({
        op: z.literal("update_rule"),
        rule_id: z.number().int().positive().describe("From op:'rules'."),
        amount: z.number().nonnegative().optional(),
        start_month: ymPeriod.optional().describe("Moving it restarts the increase count from the new start."),
        end_month: ymPeriod.nullable().optional().describe("null = no end."),
        increase: budgetRuleIncrease,
      }),
      z.object({
        op: z.literal("delete_rule"),
        rule_id: z.number().int().positive().describe("From op:'rules'."),
      }),
      z.object({
        op: z.literal("adjust"),
        category: z.string().optional().describe("Category name. Pass this, `category_id` or `group`."),
        category_id: z.number().int().positive().optional(),
        group: z.string().optional(),
        attribute_value_id: z.number().int().positive().optional().describe("A value of the attribute the budget is built on (op:'structure'), budgeted as one line; with settings also its side or one-line flag."),
        month: ymPeriod.describe("The current month or later (YYYY-MM)."),
        adjustment: z.number().nullable().optional().describe("Added to the rules' amount (negative takes off; the month may go below 0). null = none."),
        only_this_amount: z.number().nullable().optional().describe("Use only this amount this month, ignoring the rules; null stops it."),
      }),
      z.object({
        op: z.literal("settings"),
        category: z.string().optional().describe("Category name. Pass this, `category_id`, `group` or `account_id`."),
        category_id: z.number().int().positive().optional(),
        group: z.string().optional().describe("Expense category group name."),
        attribute_value_id: z.number().int().positive().optional().describe("A value of the attribute the budget is built on (op:'structure'), budgeted as one line; with settings also its side or one-line flag."),
        account_id: z.number().int().positive().optional().describe("Set how this account counts in the budget."),
        month: ymPeriod.optional().describe("Month the change starts (rollover turns on or off from here, earlier months keep theirs; budgets moved into a group). Default: this month."),
        excluded: z.boolean().optional().describe("Leave the category/group out of the budget."),
        rollover: z.boolean().optional().describe("Roll leftover into the next month (spending only)."),
        rollover_negative: z.enum(["carry", "reset"]).optional().describe("Whether overspending carries as a negative or resets to 0."),
        by_group: z.boolean().optional().describe("Budget the group (or attribute value) as one line; its categories' budgets from `month` on are added into it."),
        side: z.enum(["income", "expense"]).optional().describe("Top-level attribute values only: whether the branch counts as income or spending (default spending)."),
        account_role: z.enum(["categories", "debt_payment", "excluded", "automatic"]).optional().describe("categories: count purchases by category. debt_payment: payments into it are one debt line (interest included). excluded: not counted. automatic: debt_payment for accounts linked to a mortgage/lease/loan/student loan, else categories."),
        payment_amount: z.number().nonnegative().nullable().optional().describe("Planned monthly payment for a debt_payment account with no loan schedule."),
      }),
      z.object({
        op: z.literal("carryover"),
        category: z.string().optional(),
        category_id: z.number().int().positive().optional(),
        group: z.string().optional(),
        attribute_value_id: z.number().int().positive().optional().describe("A value of the attribute the budget is built on (op:'structure'), budgeted as one line; with settings also its side or one-line flag."),
        month: ymPeriod.describe("Month whose carried-in amount to pin"),
        amount: z.number().nullable().describe("Amount carried in; 0 resets; null removes the pin."),
      }),
      z.object({
        op: z.literal("structure"),
        structure: z
          .string()
          .regex(/^(groups|leaf|attr:[1-9]\d*)$/)
          .optional()
          .describe(
            "Omit to read. groups: categories, or category groups as one line (default). leaf: categories only, viewable by any attribute. attr:<attribute_id>: budget on that category attribute's values. Switching changes how PAST months show too; nothing is deleted and switching back restores the old lines.",
          ),
      }),
      z.object({
        op: z.literal("delete"),
        category: z.string().optional().describe("Category name (mistyped/unmatched is REFUSED; 2+ match → ambiguous). Pass this OR `category_id`."),
        category_id: z.number().int().positive().optional().describe("Category FK fast-path — wins over the fuzzy `category` name."),
        month: ymPeriod.describe("Month (YYYY-MM)"),
      }),
    ]),
    async (input) => {
      switch (input.op) {
        case "set":
          return opBudgetSet(input);
        case "delete":
          return opBudgetDelete(input);
        case "fill": {
          const { op: _op, ...fill } = input;
          return opBudgetFill(fill);
        }
        case "settings":
          return opBudgetSettings(input);
        case "structure":
          return opBudgetStructure(input);
        case "carryover":
          return opBudgetCarryover(input);
        case "rules":
          return opBudgetRules(input);
        case "add_rule":
          return opBudgetAddRule(input);
        case "update_rule":
          return opBudgetUpdateRule(input);
        case "delete_rule":
          return opBudgetDeleteRule(input);
        case "adjust":
          return opBudgetAdjust(input);
      }
    },
  );



  // ── manage_transactions op handlers (lifted VERBATIM) ──────────────────────
  // FINLYNQ-263 phase 3 — record_transaction + bulk_record_transactions +
  // update_transaction + delete_transaction folded into manage_transactions.
  // Every load-bearing invariant preserved VERBATIM: link_id/trade_link_id
  // distinctness, expandLinkSiblings cascade, invalidateUser, audit trio
  // (created_at/updated_at/source), sign-vs-category advisory, lot hooks.

  // ── record (single) — lifted VERBATIM from record_transaction ──────────────
  type RecordTxArgs = {
    amount: number;
    payee: string;
    date?: string;
    account?: string;
    account_id?: number;
    category?: string;
    category_id?: number;
    note?: string;
    tags?: string;
    portfolioHoldingId?: number;
    portfolioHolding?: string;
    quantity?: number;
    enteredAmount?: number;
    enteredCurrency?: string;
    tradeLinkId?: string;
    dryRun?: boolean;
    external_id?: string;
  };
  /** GH #450 — the transaction in this account carrying this external id, if any. */
  async function findByExternalId(accountId: number, externalId: string): Promise<{ id: number; date: string; amount: number } | null> {
    const rows = await q(db, sql`
      SELECT id, date, amount FROM transactions
       WHERE user_id = ${userId} AND account_id = ${accountId} AND external_id = ${externalId}
       LIMIT 1
    `);
    if (!rows.length) return null;
    return { id: Number(rows[0].id), date: String(rows[0].date), amount: Number(rows[0].amount) };
  }
  async function opTxRecord(argsObj: RecordTxArgs): Promise<ToolResult> {
      const { amount, payee, date, account, account_id, category, category_id, note, tags, portfolioHoldingId, portfolioHolding, quantity, enteredAmount, enteredCurrency, tradeLinkId, dryRun } = argsObj;
      const today = new Date().toISOString().split("T")[0];
      const txDate = date ?? today;
      // GH #450 — check the caller's external id before anything is resolved.
      const extId = normalizeExternalId(argsObj.external_id);
      if (!extId.ok) return err(extId.message);

      const rawAccounts = await q(db, sql`
        SELECT id, currency, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
      `);
      if (!rawAccounts.length) return err("No accounts found — create an account first.");
      const allAccounts = decryptNameish(rawAccounts, dek);
      let acct: Row | null = null;
      // Issue #234 (Phase 2) — when BOTH `account` (name) and `account_id`
      // are supplied, run the name resolver and verify it agrees with the id.
      // Mirrors the precedent at L2660-2662 (portfolioHolding/Id mismatch).
      // Without this check, the existing "account_id wins" precedence would
      // silently accept a name + id pair that disagree — re-introducing the
      // class of bug the strict resolver exists to prevent.
      if (account != null && account_id != null) {
        const resolved = resolveAccountStrict(account, allAccounts);
        if (!resolved.ok) {
          const suggestions = suggestionList(account, allAccounts);
          if (resolved.reason === "ambiguous") {
            return err(`Ambiguous: "${account}" matches ${resolved.candidates.length} accounts. Did you mean: ${suggestions}? (Pass only account_id to disambiguate.)`);
          }
          if (resolved.reason === "low_confidence") {
            return err(`Account "${account}" did not match strongly — closest is "${resolved.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass only account_id to disambiguate.)`);
          }
          return err(`Account "${account}" not found. Did you mean: ${suggestions}?`);
        }
        if (Number(resolved.account.id) !== account_id) {
          return err(`Account mismatch: "${account}" resolved to id #${Number(resolved.account.id)}, but account_id=${account_id} was passed. Pass only one, or make them agree.`);
        }
      }
      if (account_id != null) {
        acct = allAccounts.find(a => Number(a.id) === account_id) ?? null;
        if (!acct) return err(`Account #${account_id} not found or not owned by you.`);
      } else {
        if (!account) return err("Pass either `account_id` or `account` (name/alias).");
        const resolved = resolveAccountStrict(account, allAccounts);
        if (!resolved.ok) {
          // Issue #211 Bug e: top-N suggestions only (was full inventory).
          const suggestions = suggestionList(account, allAccounts);
          if (resolved.reason === "ambiguous") {
            return err(`Ambiguous: "${account}" matches ${resolved.candidates.length} accounts. Did you mean: ${suggestions}? (Pass account_id to disambiguate.)`);
          }
          if (resolved.reason === "low_confidence") {
            return err(`Account "${account}" did not match strongly — closest is "${resolved.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass account_id to disambiguate.)`);
          }
          return err(`Account "${account}" not found. Did you mean: ${suggestions}?`);
        }
        acct = resolved.account;
      }

      // Investment accounts are off-limits to record_transaction: all
      // investment activity must flow through the dedicated portfolio_* tools
      // so the canonical lot-aware, sign-correct row shapes are written.
      // Refuse up front — before any category/holding resolution — so the
      // error is the first thing the caller sees. Mirrors the web UI hiding
      // investment accounts from the generic Add Transaction dialog in
      // new-entry mode. `isInvestment` stays `false` past this guard, so the
      // autoCategory call below always takes the non-investment path.
      const isInvestment = await isInvestmentAccountFn(userId, Number(acct.id));
      if (isInvestment) {
        return err(`Account "${acct.name}" is an investment account — record_transaction can't write to it. Use portfolio_record_entry (entry_type: buy | sell | swap | transfer | deposit | withdrawal | income_expense | fx_conversion) instead.`);
      }
      // FINLYNQ-267: `category_id` FK fast-path wins; a name resolves via the
      // shared envelope (mistyped → refuse, 2+ → ambiguous — was `fuzzyFind`
      // silent-first). Neither given ⇒ auto-categorize from the payee.
      let catId: number | null = null;
      if (category_id != null || category) {
        const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
        const allCats = decryptNameish(rawCats, dek);
        const out = resolveOrReport("category", resolveEntity({ entity: "category", id: category_id, name: category, options: allCats }));
        if ("report" in out) return out.report;
        catId = out.id;
      } else {
        catId = await autoCategory(db, userId, payee, dek, isInvestment, !dryRun);
      }

      // Resolve the holding FK from either input form. Auto-create is
      // intentionally NOT done here (only the import pipeline auto-creates);
      // MCP callers must pass an id, a name that resolves, or use
      // add_portfolio_holding first.
      //   - portfolioHolding (name) → fuzzy lookup scoped to this account
      //   - portfolioHoldingId       → ownership pre-check
      //   - both                     → must agree (else error — silent
      //                                "I named X but you bound Y" is worse)
      let resolvedHoldingId: number | null = null;
      if (portfolioHolding != null) {
        const r = await resolvePortfolioHoldingByName(db, userId, portfolioHolding, dek, Number(acct.id));
        if (!r.ok) return err(r.error);
        if (portfolioHoldingId != null && portfolioHoldingId !== r.id) {
          return err(`portfolioHolding "${portfolioHolding}" resolves to id #${r.id}, but portfolioHoldingId=${portfolioHoldingId} disagrees. Pass only one, or make them match.`);
        }
        resolvedHoldingId = r.id;
      } else if (portfolioHoldingId != null) {
        const ownsHolding = await q(db, sql`
          SELECT 1 AS ok FROM portfolio_holdings WHERE id = ${portfolioHoldingId} AND user_id = ${userId}
        `);
        if (!ownsHolding.length) return err(`Portfolio holding #${portfolioHoldingId} not found or not owned by you.`);
        resolvedHoldingId = portfolioHoldingId;
      }

      // Resolve the entered/account trilogy. Refuses on fallback rate.
      const resolved = await resolveTxAmountsCore({
        accountCurrency: String(acct.currency),
        date: txDate,
        userId,
        amount: enteredAmount != null ? undefined : amount,
        enteredAmount,
        enteredCurrency,
      });
      if (!resolved.ok) return err(resolved.message);

      // Issue #96: validate `tradeLinkId` if present. The caller is binding
      // this row to a previously-recorded leg of a multi-currency trade
      // pair. Server enforces (a) the UUID belongs to this user, (b) at
      // most one existing row references it (a trade has exactly two
      // legs). Lightweight UUID-shape check upfront so a malformed string
      // doesn't reach the DB. We do NOT mint a UUID here — single-row
      // record_transaction either binds to an existing trade_link_id or
      // doesn't set one. To create a new pair, use bulk_record_transactions
      // with `tradeGroupKey`.
      if (tradeLinkId !== undefined) {
        if (typeof tradeLinkId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tradeLinkId)) {
          return err(`tradeLinkId must be a UUID (e.g. "12345678-1234-1234-1234-123456789012"). Server-minted only — get it from a prior bulk_record_transactions response or pass it from the first leg's record_transaction response.`);
        }
        const existingLegs = await q(db, sql`
          SELECT id FROM transactions
           WHERE user_id = ${userId} AND trade_link_id = ${tradeLinkId}
           LIMIT 2
        `);
        if (existingLegs.length === 0) {
          return err(`tradeLinkId "${tradeLinkId}" not found. The pair's first leg must be inserted first; record_transaction binds the second leg only.`);
        }
        if (existingLegs.length >= 2) {
          return err(`tradeLinkId "${tradeLinkId}" already has 2 legs. A multi-currency trade pair has exactly two legs (cash + stock).`);
        }
      }

      // Look up the resolved category name + type once — used by both the
      // dry-run preview, the success message, and the issue #212 sign-vs-
      // category validator. Stream D Phase 4: decrypt name_ct. `type` is
      // plaintext and DEK-free.
      let catName: string = "uncategorized";
      let catType: string | null = null;
      if (catId) {
        const row = (await q(db, sql`SELECT name_ct, type FROM categories WHERE id = ${catId}`))[0];
        const ct = row?.name_ct as string | null | undefined;
        catName = (ct && dek ? decryptField(dek, String(ct)) : ct ?? "") || "uncategorized";
        catType = row?.type != null ? String(row.type) : null;
      }
      // FINLYNQ-97 — sign-vs-category check is advisory. 'E' must be
      // ≤ 0; 'I' must be ≥ 0; 'R'/'T' exempt. Runs on resolved.amount AFTER
      // FX so the rule is evaluated on the value that lands in the DB.
      // Non-null result lands in the `warnings` array below; row inserts.
      const sErr = validateSignVsCategory({
        amount: resolved.amount,
        categoryType: catType,
        categoryName: catName,
      });
      // Issue #211 Bug h: when both `amount` and `enteredAmount` are
      // passed, surface a structured warning so the caller knows the
      // resolved value diverged from their literal `amount` arg.
      const warnings = deriveTxWriteWarnings({
        portfolioHoldingId: resolvedHoldingId,
        amount: resolved.amount,
        quantity,
        originalAmount: enteredAmount != null && amount != null ? amount : null,
        enteredAmount: enteredAmount != null && amount != null ? enteredAmount : null,
        resolvedAmount: enteredAmount != null && amount != null ? resolved.amount : null,
        enteredCurrency: enteredCurrency ?? null,
      });
      // FINLYNQ-97 — append the sign-vs-category advisory message (if any).
      if (sErr) warnings.push(sErr.message);
      const resolvedAccountInfo = { id: Number(acct.id), name: String(acct.name ?? "") };
      const resolvedCategory = catId ? { id: catId, name: String(catName ?? "") } : null;
      const resolvedHolding = resolvedHoldingId != null ? { id: resolvedHoldingId } : null;

      // GH #450 — this account already has a transaction with this external
      // id: report it instead of recording the charge a second time.
      if (extId.value) {
        const already = await findByExternalId(Number(acct.id), extId.value);
        if (already) {
          return text({
            success: true,
            data: {
              alreadyRecorded: true,
              ...(dryRun ? { dryRun: true } : {}),
              transactionId: already.id,
              externalId: extId.value,
              date: already.date,
              amount: already.amount,
              resolvedAccount: resolvedAccountInfo,
              message: `Nothing recorded: transaction #${already.id} in ${acct.name} already has external_id "${extId.value}".`,
            },
          });
        }
      }

      if (dryRun) {
        // Validation + resolution complete; no DB write, no cache invalidation.
        // Shape mirrors the success path so callers can swap `dryRun: true`
        // out and get the same fields back.
        return text({
          success: true,
          data: {
            dryRun: true,
            wouldBeId: null,
            resolvedAccount: resolvedAccountInfo,
            resolvedCategory,
            resolvedHolding,
            amount: resolved.amount,
            currency: resolved.currency,
            enteredAmount: resolved.enteredAmount,
            enteredCurrency: resolved.enteredCurrency,
            enteredFxRate: resolved.enteredFxRate,
            tradeLinkId: tradeLinkId ?? null,
            date: txDate,
            message: `Dry run OK — would record: ${resolved.amount > 0 ? "+" : ""}${resolved.amount} ${resolved.currency} on ${txDate} — "${payee}" → ${acct.name} (${catName})${resolved.enteredCurrency !== resolved.currency ? ` [entered: ${resolved.enteredAmount} ${resolved.enteredCurrency} @ rate ${resolved.enteredFxRate}]` : ""}`,
            warnings,
          },
        });
      }

      // Encrypt text fields when a DEK is available. Without one (legacy API
      // keys) we fall back to plaintext; the row will still be readable via
      // the legacy passthrough in decryptField.
      const encPayee = dek ? encryptField(dek, payee) : payee;
      const encNote = dek ? encryptField(dek, note ?? "") : (note ?? "");
      const encTags = dek ? encryptField(dek, tags ?? "") : (tags ?? "");

      // Issue #208 — round `entered_amount` to currency precision before INSERT.
      // `convertToAccountCurrency` already round2's `resolved.amount`, but
      // `enteredAmount` flows through unrounded — Claude can pass
      // `enteredAmount: 1.96511214` and it lands raw in the DB, then compounds
      // forever in every aggregator's SUM(t.amount). Persist precision with
      // intent. `entered_fx_rate` is NOT a money field — it's a divisor, full
      // FP precision preserved.
      const persistedEnteredAmount = roundMoney(resolved.enteredAmount, resolved.enteredCurrency);
      const persistedAmount = roundMoney(resolved.amount, resolved.currency);

      // FINLYNQ-108 — route the write through the shared domain helper
      // `createTransaction` (the same path REST `POST /api/transactions`
      // uses) instead of a raw `INSERT INTO transactions`. In the HTTP MCP
      // context the `db` handle passed to registerPgTools IS `@/db` (see
      // src/app/api/mcp/route.ts), the same module-level Drizzle proxy
      // `createTransaction` writes through, so this produces a byte-identical
      // row to the previous raw INSERT — same columns, same encrypted payee/
      // note/tags, same rounded amounts, same `source='mcp_http'`, same
      // `trade_link_id`. The audit trio (`source`/`created_at`/`updated_at`)
      // and the investment-account FK guard now live in ONE place rather than
      // being re-asserted here. Issue #28 / #96 semantics preserved.
      const created = await createTransaction(
        userId,
        {
          date: txDate,
          accountId: Number(acct.id),
          categoryId: catId,
          currency: resolved.currency,
          amount: persistedAmount,
          enteredCurrency: resolved.enteredCurrency,
          enteredAmount: persistedEnteredAmount,
          enteredFxRate: resolved.enteredFxRate,
          payee: encPayee,
          note: encNote,
          tags: encTags,
          portfolioHoldingId: resolvedHoldingId,
          quantity: quantity ?? null,
          tradeLinkId: tradeLinkId ?? null,
          externalId: extId.value,
          source: "mcp_http",
        },
        dek,
      );

      invalidateUserTxCache(userId);
      // Keep the Payee field's suggestion list current (never fails the write).
      await rememberPayee(userId, dek, payee, catId ?? null);

      // Portfolio lot tracking — open/close a lot for any row touching a
      // holding with non-zero quantity. Soft-fails internally; never
      // blocks the MCP response on lot-side errors.
      if (resolvedHoldingId != null && quantity != null && quantity !== 0) {
        const lotCtx = await buildLotContext(userId, dek);
        const lotTx: TxRowForLots = {
          id: created?.id,
          userId,
          date: txDate,
          amount: persistedAmount,
          currency: resolved.currency,
          enteredAmount: persistedEnteredAmount,
          enteredCurrency: resolved.enteredCurrency,
          quantity,
          accountId: acct.id,
          categoryId: catId ?? null,
          portfolioHoldingId: resolvedHoldingId,
          tradeLinkId: tradeLinkId ?? null,
          source: "mcp_http",
        };
        await applyLotEffectsForTx(lotTx, lotCtx);
      }
      // Snapshot history is stale from this date forward. Investment rows stamp
      // the per-user marker; a cash row stamps the per-account cash marker so the
      // chart-load cash self-heal rebuilds only this account from this date.
      if (resolvedHoldingId != null) {
        await markSnapshotsDirty(userId, txDate);
      } else {
        await markCashSnapshotsDirty(userId, Number(acct.id), txDate);
      }
      return text({
        success: true,
        data: {
          transactionId: created?.id,
          createdAt: created?.createdAt,
          updatedAt: created?.updatedAt,
          source: created?.source,
          tradeLinkId: created?.tradeLinkId ?? null,
          ...(extId.value ? { externalId: extId.value } : {}),
          resolvedAccount: resolvedAccountInfo,
          resolvedCategory,
          resolvedHolding,
          message: `Recorded: ${resolved.amount > 0 ? "+" : ""}${resolved.amount} ${resolved.currency} on ${txDate} — "${payee}" → ${acct.name} (${catName})${resolved.enteredCurrency !== resolved.currency ? ` [entered: ${resolved.enteredAmount} ${resolved.enteredCurrency} @ rate ${resolved.enteredFxRate}]` : ""}`,
          warnings,
        },
      });
  }


  // ── record (bulk) — lifted VERBATIM from bulk_record_transactions ──────────
  type BulkRecordArgs = {
    transactions: Array<{
      amount: number;
      payee: string;
      account?: string;
      account_id?: number;
      date?: string;
      category?: string;
      category_id?: number;
      note?: string;
      tags?: string;
      portfolioHoldingId?: number;
      portfolioHolding?: string;
      quantity?: number;
      enteredAmount?: number;
      enteredCurrency?: string;
      tradeGroupKey?: string;
      external_id?: string;
    }>;
    account_id?: number;
    dryRun?: boolean;
    idempotencyKey?: string;
  };
  async function opTxBulkRecord(argsObj: BulkRecordArgs): Promise<ToolResult> {
      const { transactions, account_id: defaultAccountId, dryRun, idempotencyKey } = argsObj;
      // Idempotency replay (issue #98). Look up first — before any
      // account/category/holdings prefetch — so a hit returns immediately.
      // Scoped on `(user_id, key, tool_name)` with a 72h freshness window;
      // older rows are GC'd by `sweepMcpIdempotencyKeys` but treat them as
      // misses here defensively. dryRun=true skips replay AND skips storage:
      // a preview must never block a future real submit with the same key.
      const lookupReplay = async (): Promise<ReturnType<typeof text> | null> => {
        try {
          const hit = await q(db, sql`
            SELECT response_json
              FROM mcp_idempotency_keys
             WHERE user_id = ${userId}
               AND key = ${idempotencyKey}::uuid
               AND tool_name = 'bulk_record_transactions'
               AND created_at > NOW() - INTERVAL '72 hours'
             LIMIT 1
          `);
          if (hit.length && hit[0].response_json) {
            const stored = hit[0].response_json;
            // Drizzle/pg returns jsonb as a parsed object; if a future
            // driver returns a string, parse defensively.
            const replay = typeof stored === "string" ? JSON.parse(stored) : stored;
            // Issue #237 — wrap in the unified `{success, data}` envelope.
            // Pre-3.1.0 caches stored the bare body and surface 3.1.0-shape
            // on replay so callers always see the same outer envelope.
            const replayHasNewEnvelope =
              replay && typeof replay === "object" && "success" in replay && "data" in replay;
            if (replayHasNewEnvelope) {
              const data = (replay as { data?: Record<string, unknown> }).data ?? {};
              return text({ success: true, data: { ...data, replayed: true } });
            }
            return text({ success: true, data: { ...(replay as Record<string, unknown>), replayed: true } });
          }
        } catch (e) {
          // Lookup failure must not block the live write path — log and fall
          // through. Worst case: the caller's retry double-inserts on the
          // racing pair, strictly no worse than no idempotency.

          console.warn("[bulk_record_transactions] idempotency lookup failed:", e);
        }
        return null;
      };
      if (idempotencyKey && !dryRun) {
        const replay = await lookupReplay();
        if (replay) return replay;
      }

      // M-1 (SECURITY_REVIEW 2026-05-06): serialize the per-key write window
      // through a process-local mutex. Two concurrent calls with the same key
      // both miss the lookup above; without serialization both would run the
      // per-row INSERTs (double-inserting). With the mutex, the second waits
      // for the first to finish and then re-checks the cache below, returning
      // a replay instead of a fresh batch of rows.
      if (idempotencyKey && !dryRun) {
        return withIdempotencyMutex(userId, idempotencyKey, async () => {
          // Re-check the cache after entering the critical section — a
          // sibling call may have just finished and persisted its response
          // while we were queued.
          const replay = await lookupReplay();
          if (replay) return replay;
          return runBulkRecord();
        });
      }
      return runBulkRecord();

      async function runBulkRecord() {
      const today = new Date().toISOString().split("T")[0];

      const rawAccounts = await q(db, sql`SELECT id, currency, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}`);
      const allAccounts = decryptNameish(rawAccounts, dek);
      // Stream D Phase 4: c.name dropped — must decrypt c.name_ct via decryptNameish
      // before reading c.name. Pre-Phase-4 the SELECT-only-name_ct + reading-c.name
      // accidentally worked because Postgres still had the column; now `c.name` is
      // undefined and the map produced empty strings (resolvedCategory.name was ""
      // in every per-row response — issue #93 follow-up).
      const rawCats = await q(db, sql`SELECT id, name_ct, type FROM categories WHERE user_id = ${userId}`);
      const allCats = decryptNameish(rawCats, dek);
      const catNameById = new Map<number, string>(allCats.map(c => [Number(c.id), String(c.name ?? "")]));
      // Issue #212 — sign-vs-category invariant. Build (id → type) once for
      // the per-row validator. `type` is plaintext on `categories` so it
      // round-trips through `decryptNameish` unchanged.
      const catTypeById = new Map<number, string>(rawCats.map((c: Row) => [Number(c.id), String(c.type ?? "")]));
      // Cache user-owned holding ids in one SELECT instead of one ownership
      // check per row.
      const ownedHoldings = await q(db, sql`SELECT id FROM portfolio_holdings WHERE user_id = ${userId}`);
      const ownedHoldingIds = new Set(ownedHoldings.map((r) => Number(r.id)));
      // Pre-fetch investment-account ids so the per-row constraint check is
      // a Set lookup, not a SELECT.
      const investmentAccountIds = await getInvestmentAccountIds(userId);

      const accountById = new Map<number, Row>();
      for (const a of allAccounts) accountById.set(Number(a.id), a);
      // Validate the optional top-level fallback once. If the caller passed
      // a bad id, fail every row that would have inherited it (rather than
      // silently routing to fuzzy `account` per row).
      let defaultAcct: Row | null = null;
      let defaultAcctError: string | null = null;
      if (defaultAccountId != null) {
        defaultAcct = accountById.get(defaultAccountId) ?? null;
        if (!defaultAcct) defaultAcctError = `Top-level account_id #${defaultAccountId} not found or not owned by you.`;
      }

      // Issue #96: pre-pass on tradeGroupKey. Validate that each group has
      // exactly two rows — one stock leg (qty>0) and one cash leg (qty=0
      // or omitted). Mint one UUID per group; map keys → UUIDs so the
      // per-row INSERT can stamp `trade_link_id`. Errors here fail the
      // affected rows in the per-row loop (not the whole batch).
      const tradeGroupBuckets = new Map<string, number[]>();
      transactions.forEach((t, i) => {
        const k = (t as { tradeGroupKey?: unknown }).tradeGroupKey;
        if (typeof k === "string" && k.length > 0) {
          const arr = tradeGroupBuckets.get(k) ?? [];
          arr.push(i);
          tradeGroupBuckets.set(k, arr);
        }
      });
      const tradeGroupErrors = new Map<number, string>();
      const tradeGroupUuid = new Map<string, string>();
      for (const [key, indices] of tradeGroupBuckets.entries()) {
        if (indices.length !== 2) {
          const msg = `tradeGroupKey "${key}" must group exactly 2 rows (cash leg + stock leg). Found ${indices.length}.`;
          for (const i of indices) tradeGroupErrors.set(i, msg);
          continue;
        }
        const [a, b] = indices;
        const qa = Number(transactions[a].quantity ?? 0);
        const qb = Number(transactions[b].quantity ?? 0);
        const stockCount = (qa > 0 ? 1 : 0) + (qb > 0 ? 1 : 0);
        const cashCount = (qa === 0 ? 1 : 0) + (qb === 0 ? 1 : 0);
        if (stockCount !== 1 || cashCount !== 1) {
          const msg = `tradeGroupKey "${key}" requires exactly one stock leg (quantity > 0) and one cash leg (quantity omitted or 0). Got quantities ${qa}, ${qb}.`;
          tradeGroupErrors.set(a, msg);
          tradeGroupErrors.set(b, msg);
          continue;
        }
        tradeGroupUuid.set(key, randomUUID());
      }

      const results: {
        index: number;
        success: boolean;
        // FINLYNQ-283: the inserted transactions.id on a success row (null on a
        // failed row). Lets a caller reference just-created rows without a
        // `search_transactions` round-trip; also survives the replay redaction.
        transactionId?: number | null;
        message: string;
        // Issue #212: per-row failure code so callers can distinguish
        // sign-vs-category violations from generic resolution errors.
        // Aligns with the #203 envelope shape (code is set only on
        // success: false rows; success rows omit it).
        code?: string;
        resolvedAccount?: { id: number; name: string };
        resolvedCategory?: { id: number; name: string } | null;
        resolvedHolding?: { id: number } | null;
        tradeLinkId?: string | null;
        warnings?: string[];
        dryRun?: boolean;
        wouldBeId?: null;
        alreadyRecorded?: boolean;
        externalId?: string;
      }[] = [];
      // GH #450 — external ids seen earlier in THIS batch, per account, so a
      // dry run (which writes nothing) also reports a repeat inside the batch.
      const batchExternalIds = new Set<string>();
      // Issue #90 — capture every committed row so the post-loop scan can
      // surface possible-duplicate hints. Plaintext payee here; the scan
      // helper compares decoded values, not ciphertexts.
      const committed: CommittedInsert[] = [];
      for (let i = 0; i < transactions.length; i++) {
        const t = transactions[i];
        try {
          // Issue #96: short-circuit rows whose tradeGroupKey failed the
          // pre-pass validation. Surface the per-group error message; the
          // valid sibling (if there's one) carries the same error so the
          // caller sees both rows fail symmetrically.
          const tgErr = tradeGroupErrors.get(i);
          if (tgErr) {
            results.push({ index: i, success: false, message: tgErr });
            continue;
          }
          // Resolve account: per-row id > top-level id > strict fuzzy on name.
          let acct: Row | null = null;
          // Issue #234 (Phase 2) — same per-row mismatch check as
          // record_transaction. When the row supplies BOTH account (name)
          // AND account_id, verify they agree before short-circuiting.
          if (t.account != null && t.account_id != null) {
            const r = resolveAccountStrict(t.account, allAccounts);
            if (!r.ok) {
              const suggestions = suggestionList(t.account, allAccounts);
              if (r.reason === "ambiguous") {
                results.push({ index: i, success: false, message: `Ambiguous: "${t.account}" matches ${r.candidates.length} accounts. Did you mean: ${suggestions}? (Pass only account_id to disambiguate.)` });
              } else if (r.reason === "low_confidence") {
                results.push({ index: i, success: false, message: `Account "${t.account}" did not match strongly — closest is "${r.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass only account_id to disambiguate.)` });
              } else {
                results.push({ index: i, success: false, message: `Account not found: "${t.account}". Did you mean: ${suggestions}?` });
              }
              continue;
            }
            if (Number(r.account.id) !== t.account_id) {
              results.push({ index: i, success: false, message: `Account mismatch: "${t.account}" resolved to id #${Number(r.account.id)}, but account_id=${t.account_id} was passed. Pass only one, or make them agree.` });
              continue;
            }
          }
          if (t.account_id != null) {
            acct = accountById.get(t.account_id) ?? null;
            if (!acct) {
              results.push({ index: i, success: false, message: `Account #${t.account_id} not found or not owned by you.` });
              continue;
            }
          } else if (t.account) {
            const r = resolveAccountStrict(t.account, allAccounts);
            if (!r.ok) {
              // Issue #211 Bug e: top-N suggestions only (was full inventory).
              const suggestions = suggestionList(t.account, allAccounts);
              if (r.reason === "ambiguous") {
                results.push({ index: i, success: false, message: `Ambiguous: "${t.account}" matches ${r.candidates.length} accounts. Did you mean: ${suggestions}? (Pass account_id to disambiguate.)` });
              } else if (r.reason === "low_confidence") {
                results.push({ index: i, success: false, message: `Account "${t.account}" did not match strongly — closest is "${r.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass account_id to disambiguate.)` });
              } else {
                results.push({ index: i, success: false, message: `Account not found: "${t.account}". Did you mean: ${suggestions}?` });
              }
              continue;
            }
            acct = r.account;
          } else if (defaultAcct) {
            acct = defaultAcct;
          } else if (defaultAcctError) {
            results.push({ index: i, success: false, message: defaultAcctError });
            continue;
          } else {
            results.push({ index: i, success: false, message: "Pass either a per-row `account_id`/`account`, or a top-level `account_id`." });
            continue;
          }
          const resolvedAccountInfo = { id: Number(acct.id), name: String(acct.name ?? "") };

          // GH #450 — a row whose external id this account already has is
          // reported (with the existing transaction's id), not recorded again.
          const rowExt = normalizeExternalId(t.external_id);
          if (!rowExt.ok) {
            results.push({ index: i, success: false, message: rowExt.message, resolvedAccount: resolvedAccountInfo });
            continue;
          }
          if (rowExt.value) {
            const batchKey = `${Number(acct.id)}|${rowExt.value}`;
            const already = await findByExternalId(Number(acct.id), rowExt.value);
            if (already || batchExternalIds.has(batchKey)) {
              results.push({
                index: i,
                success: true,
                alreadyRecorded: true,
                transactionId: already ? already.id : null,
                externalId: rowExt.value,
                message: already
                  ? `Nothing recorded: transaction #${already.id} already has external_id "${rowExt.value}".`
                  : `Nothing recorded: an earlier row in this batch has external_id "${rowExt.value}".`,
                resolvedAccount: resolvedAccountInfo,
              });
              continue;
            }
            batchExternalIds.add(batchKey);
          }

          // Investment accounts are off-limits to bulk_record_transactions
          // (mirror of record_transaction): all investment activity must flow
          // through the dedicated portfolio_* tools. Fail THIS row only —
          // the rest of the batch still commits — before any holding work.
          if (investmentAccountIds.has(Number(acct.id))) {
            results.push({
              index: i,
              success: false,
              message: `Account "${acct.name}" is an investment account — bulk_record_transactions can't write to it. Use portfolio_record_entry (entry_type: buy | sell | swap | transfer | deposit | withdrawal | income_expense | fx_conversion) instead.`,
              resolvedAccount: resolvedAccountInfo,
            });
            continue;
          }

          // Resolve holding FK from either input form. Lookup-only — see
          // record_transaction comment above for the policy.
          let rowHoldingId: number | null = null;
          if (t.portfolioHolding != null) {
            const r = await resolvePortfolioHoldingByName(db, userId, t.portfolioHolding, dek, Number(acct.id));
            if (!r.ok) {
              results.push({ index: i, success: false, message: r.error, resolvedAccount: resolvedAccountInfo });
              continue;
            }
            if (t.portfolioHoldingId != null && t.portfolioHoldingId !== r.id) {
              results.push({ index: i, success: false, message: `portfolioHolding "${t.portfolioHolding}" resolves to id #${r.id}, but portfolioHoldingId=${t.portfolioHoldingId} disagrees.`, resolvedAccount: resolvedAccountInfo });
              continue;
            }
            rowHoldingId = r.id;
          } else if (t.portfolioHoldingId != null) {
            if (!ownedHoldingIds.has(t.portfolioHoldingId)) {
              results.push({ index: i, success: false, message: `Portfolio holding #${t.portfolioHoldingId} not found or not owned by you.`, resolvedAccount: resolvedAccountInfo });
              continue;
            }
            rowHoldingId = t.portfolioHoldingId;
          }

          let catId: number | null = null;
          // GH #335 — `category_id` FK fast-path, mirroring the single-row path
          // and `account_id`'s per-row/top-level treatment two fields up. The
          // per-row field did not exist, so zod stripped it and control fell
          // through to `autoCategory`, writing NULL while reporting success.
          // FINLYNQ-267: the FK always wins over the fuzzy name.
          if (t.category_id != null) {
            const known = allCats.find((c) => Number(c.id) === Number(t.category_id));
            if (!known) {
              results.push({
                index: i,
                success: false,
                message: `Category #${t.category_id} not found or not owned by you.`,
                resolvedAccount: resolvedAccountInfo,
              });
              continue;
            }
            catId = Number(known.id);
          } else if (t.category) {
            // Issue #203: explicit category names must fail loud when they
            // don't resolve. The previous `fuzzyFind` + silent-null branch
            // coerced unknown categories to `category_id = NULL` and
            // reported the row as `success: true` — symmetric gap to the
            // `unapplied[]` contract on `execute_bulk_update` (issue #61)
            // and the strict-resolve pattern on `record_transaction`/
            // `update_transaction`. Mirror `update_transaction`'s use of
            // `resolveCategoryStrict` so low-confidence substring hits
            // also surface a "did you mean..." hint instead of misrouting.
            // The truthy `if (t.category)` check preserves the intentional
            // "auto-categorize on no input" branch via `autoCategory`.
            const resolved = resolveCategoryStrict(t.category, allCats);
            if (!resolved.ok) {
              // Issue #211 Bug e: top-N suggestions only.
              const suggestions = suggestionList(t.category, allCats);
              const message =
                resolved.reason === "ambiguous"
                  ? `Ambiguous: "${t.category}" matches ${resolved.candidates.length} categories. Did you mean: ${suggestions}?`
                  : resolved.reason === "low_confidence"
                    ? `Category "${t.category}" did not match strongly — did you mean "${resolved.suggestion.name}"? Re-submit with the exact name to confirm.`
                    : `Category "${t.category}" not found. Did you mean: ${suggestions}?`;
              results.push({ index: i, success: false, message, resolvedAccount: resolvedAccountInfo });
              continue;
            }
            catId = Number(resolved.category.id);
          } else {
            catId = await autoCategory(
              db,
              userId,
              t.payee,
              dek,
              investmentAccountIds.has(Number(acct.id)),
              !dryRun,
            );
          }

          const txDate = t.date ?? today;
          // Issue #213 — per-row date validation. Schema keeps
          // `date: z.string().optional()` so a single bad row doesn't
          // collapse the whole zod parse; we validate here so per-row
          // failures show up in `results[]` like other resolution errors.
          if (t.date !== undefined && parseYmdSafe(t.date) === null) {
            results.push({
              index: i,
              success: false,
              message: `Invalid date "${t.date}" — expected YYYY-MM-DD calendar date.`,
              resolvedAccount: resolvedAccountInfo,
            });
            continue;
          }
          const resolved = await resolveTxAmountsCore({
            accountCurrency: String(acct.currency),
            date: txDate,
            userId,
            amount: t.enteredAmount != null ? undefined : t.amount,
            enteredAmount: t.enteredAmount,
            enteredCurrency: t.enteredCurrency,
          });
          if (!resolved.ok) {
            results.push({ index: i, success: false, message: resolved.message, resolvedAccount: resolvedAccountInfo });
            continue;
          }

          // FINLYNQ-97 — sign-vs-category check is advisory. The check
          // runs on `resolved.amount` (after FX) so the rule is evaluated
          // against the value the DB will see; a non-null result is
          // appended to the per-row `warnings[]` below and the row still
          // inserts.
          const signWarn =
            catId != null
              ? validateSignVsCategory({
                  amount: resolved.amount,
                  categoryType: catTypeById.get(catId) ?? null,
                  categoryName: catNameById.get(catId) ?? `category #${catId}`,
                })
              : null;

          // Issue #211 Bug h: amount-vs-enteredAmount override warning.
          const rowWarnings = deriveTxWriteWarnings({
            portfolioHoldingId: rowHoldingId,
            amount: resolved.amount,
            quantity: t.quantity,
            originalAmount: t.enteredAmount != null && t.amount != null ? t.amount : null,
            enteredAmount: t.enteredAmount != null && t.amount != null ? t.enteredAmount : null,
            resolvedAmount: t.enteredAmount != null && t.amount != null ? resolved.amount : null,
            enteredCurrency: t.enteredCurrency ?? null,
          });
          // FINLYNQ-97 — append the sign-vs-category advisory (if any).
          if (signWarn) rowWarnings.push(signWarn.message);
          const rowCategory = catId != null ? { id: catId, name: catNameById.get(catId) ?? "" } : null;
          const rowHolding = rowHoldingId != null ? { id: rowHoldingId } : null;

          // Issue #96: surface the minted trade_link_id (when this row
          // belongs to a tradeGroupKey-validated pair) on dry-run AND
          // success responses so callers can verify the linkage end-to-end.
          const tgKeyForPreview = (t as { tradeGroupKey?: unknown }).tradeGroupKey;
          const previewTradeLinkId = typeof tgKeyForPreview === "string" ? (tradeGroupUuid.get(tgKeyForPreview) ?? null) : null;

          if (dryRun) {
            // Skip the INSERT but report the resolved triple so the caller
            // can verify routing for every row before re-submitting without
            // dryRun. wouldBeId is null because we don't reserve ids.
            results.push({
              index: i,
              success: true,
              dryRun: true,
              wouldBeId: null,
              message: `Dry run OK — would record ${t.payee}: ${resolved.amount} ${resolved.currency}`,
              resolvedAccount: resolvedAccountInfo,
              resolvedCategory: rowCategory,
              resolvedHolding: rowHolding,
              ...(previewTradeLinkId ? { tradeLinkId: previewTradeLinkId } : {}),
              ...(rowWarnings.length ? { warnings: rowWarnings } : {}),
            });
            continue;
          }

          const encPayee = dek ? encryptField(dek, t.payee) : t.payee;
          const encNote = dek ? encryptField(dek, t.note ?? "") : (t.note ?? "");
          const encTags = dek ? encryptField(dek, t.tags ?? "") : (t.tags ?? "");

          // Issue #28: stamp source explicitly. Per-row response payloads
          // stay terse — the AI can re-fetch via search_transactions if it
          // needs the per-row timestamps.
          // Issue #90: RETURNING id so we can collect inserted rows for
          // the post-loop duplicate-hint scan.
          // Issue #96: when tradeGroupKey is present and the pre-pass
          // validated the group, stamp the minted UUID into trade_link_id.
          const tgKey = (t as { tradeGroupKey?: unknown }).tradeGroupKey;
          const rowTradeLinkId = typeof tgKey === "string" ? (tradeGroupUuid.get(tgKey) ?? null) : null;
          // Issue #208 — round persisted money fields to currency precision.
          // `entered_fx_rate` (divisor) keeps full FP; only the amount columns
          // are rounded so SUM(t.amount) stops drifting.
          const persistedEnteredAmount = roundMoney(resolved.enteredAmount, resolved.enteredCurrency);
          const persistedAmount = roundMoney(resolved.amount, resolved.currency);
          // FINLYNQ-108 — route through the shared `createTransaction` helper
          // (same path REST uses) instead of a raw `INSERT INTO transactions`.
          // The HTTP MCP `db` IS `@/db`, so this writes the identical row:
          // same columns, encrypted payee/note/tags, rounded amounts,
          // `source='mcp_http'`, `trade_link_id`. NOTE: per-row lot wiring +
          // markSnapshotsDirty are intentionally NOT added here — the bulk
          // path never had them (audit-invariants lots-write-hook baseline
          // exception), so omitting them preserves behavior exactly. Wiring
          // them is the separate Phase-1 follow-up.
          const insRow = await createTransaction(
            userId,
            {
              date: txDate,
              accountId: Number(acct.id),
              categoryId: catId,
              currency: resolved.currency,
              amount: persistedAmount,
              enteredCurrency: resolved.enteredCurrency,
              enteredAmount: persistedEnteredAmount,
              enteredFxRate: resolved.enteredFxRate,
              payee: encPayee,
              note: encNote,
              tags: encTags,
              portfolioHoldingId: rowHoldingId,
              quantity: t.quantity ?? null,
              tradeLinkId: rowTradeLinkId,
              externalId: rowExt.value,
              source: "mcp_http",
            },
            dek,
          );
          const newTxId = insRow?.id != null ? Number(insRow.id) : null;
          await rememberPayee(userId, dek, t.payee, catId ?? null);
          if (newTxId != null) {
            committed.push({
              newTransactionId: newTxId,
              accountId: Number(acct.id),
              date: txDate,
              amount: resolved.amount,
              payee: t.payee,
            });
          }
          results.push({
            index: i,
            success: true,
            // FINLYNQ-283 — surface the inserted row id so a caller that just
            // bulk-recorded can update/split/delete/link it without a
            // `search_transactions` round-trip + fuzzy re-match (matches the
            // single-record form at :513). Non-sensitive, so it also survives
            // the idempotency-replay redaction below (the `{ ...r }` spread).
            transactionId: newTxId,
            message: `${t.payee}: ${resolved.amount} ${resolved.currency}`,
            resolvedAccount: resolvedAccountInfo,
            resolvedCategory: rowCategory,
            resolvedHolding: rowHolding,
            ...(rowTradeLinkId ? { tradeLinkId: rowTradeLinkId } : {}),
            ...(rowExt.value ? { externalId: rowExt.value } : {}),
            ...(rowWarnings.length ? { warnings: rowWarnings } : {}),
          });
        } catch (e) {
          results.push({ index: i, success: false, message: String(e) });
        }
      }

      // GH #450 — rows skipped for an external id already recorded are
      // successes (nothing went wrong) but not new rows.
      const alreadyRecorded = results.filter(r => r.success && r.alreadyRecorded).length;
      const ok = results.filter(r => r.success).length - alreadyRecorded;
      // Skip cache invalidation on dry-run — no rows touched.
      if (!dryRun && ok > 0) invalidateUserTxCache(userId);

      // Issue #90 — post-insert duplicate-hint scan. HINTS ONLY: never
      // blocks any row. Skipped for dry-run (nothing inserted, nothing to
      // scan against). One indexed query bounded by [globalMinDate-7d,
      // globalMaxDate+7d] across every account that received a row, then
      // per-row ±7d/±5%/same-direction filter in JS. Encryption-aware
      // payee decode via tryDecryptField (`?? plaintext` fallback).
      let possibleDuplicates: ReturnType<typeof scanForPossibleDuplicates> = [];
      if (!dryRun && committed.length > 0) {
        try {
          const bounds = dateBoundsForScan(committed);
          if (bounds) {
            const accountIdSet = new Set<number>(committed.map(c => c.accountId));
            const accountIds = Array.from(accountIdSet);
            const newTxIds = committed.map(c => c.newTransactionId);
            // Single SELECT bounded by the union window across affected
            // accounts; per-row band check happens in JS. `ARRAY[...]::int[]`
            // (not `(...)::int[]` — that's a row-cast) because Drizzle expands
            // each JS array element as a separate scalar param.
            const accountIdsExpr = sql.join(accountIds.map((id) => sql`${id}`), sql`, `);
            const newTxIdsExpr = sql.join(newTxIds.map((id) => sql`${id}`), sql`, `);
            const poolRows = await q(db, sql`
              SELECT id, account_id, date, amount, payee
                FROM transactions
               WHERE user_id = ${userId}
                 AND account_id = ANY(ARRAY[${accountIdsExpr}]::int[])
                 AND date BETWEEN ${bounds.minDate} AND ${bounds.maxDate}
                 AND id <> ALL(ARRAY[${newTxIdsExpr}]::int[])
            `);
            const candidates: CandidateRow[] = poolRows.map((r) => {
              const rawPayee = r.payee == null ? null : String(r.payee);
              const plain =
                rawPayee && rawPayee.startsWith("v1:")
                  ? dek
                    ? tryDecryptField(dek, rawPayee, "transactions.payee") ?? ""
                    : ""
                  : rawPayee ?? "";
              return {
                id: Number(r.id),
                accountId: Number(r.account_id),
                date: String(r.date ?? ""),
                amount: Number(r.amount),
                payee: plain,
              };
            });
            possibleDuplicates = scanForPossibleDuplicates(committed, candidates);
          }
        } catch (e) {
          // Scan must never fail the response. Log and surface an empty
          // hints array so the caller still sees the imported counts.

          console.warn("[bulk_record_transactions] duplicate-hint scan failed:", e);
          possibleDuplicates = [];
        }
      }

      // Issue #237 — wrap the per-batch metadata in the unified
      // `{success: true, data: {...}}` envelope. Persistence and replay
      // walk through the same shape so caches stay symmetric.
      const responseBody = {
        success: true as const,
        data: {
          ...(dryRun ? { dryRun: true } : {}),
          imported: dryRun ? 0 : ok,
          failed: results.length - ok - alreadyRecorded,
          ...(alreadyRecorded ? { alreadyRecorded } : {}),
          ...(dryRun ? { previewed: ok } : {}),
          results,
          possibleDuplicates,
        },
      };

      // Issue #98 — persist the redacted response under the caller-supplied
      // idempotency key. Skip on dryRun=true (preview) and on ok===0 (entire
      // batch failed — caller should retry, not replay). The redaction
      // strips plaintext payee from per-row `message` and account name from
      // `resolvedAccount` so the at-rest blob doesn't regress Stream D's
      // display-name encryption contract — `transactionId` and
      // `resolvedAccount.id` are preserved (the load-bearing identifiers).
      // ON CONFLICT DO NOTHING handles the concurrent-retry race: two
      // parallel calls might both miss the lookup, but only one INSERT lands
      // — the second's INSERT is silently dropped. The runner's row-INSERTs
      // already happened; that's the residual race, strictly no worse than
      // calling without an idempotency key.
      if (idempotencyKey && !dryRun && ok > 0) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const redactedResults = (responseBody.data.results as any[]).map((r) => {
            const out = { ...r };
            if (typeof out.message === "string") {
              out.message = `row #${out.index}: redacted on replay`;
            }
            if (out.resolvedAccount && typeof out.resolvedAccount === "object") {
              out.resolvedAccount = { id: out.resolvedAccount.id, name: "[redacted]" };
            }
            if (out.resolvedCategory && typeof out.resolvedCategory === "object") {
              out.resolvedCategory = { id: out.resolvedCategory.id, name: "[redacted]" };
            }
            return out;
          });
          const redactedBody = {
            success: true as const,
            data: { ...responseBody.data, results: redactedResults },
          };
          await q(db, sql`
            INSERT INTO mcp_idempotency_keys (user_id, key, tool_name, response_json)
            VALUES (${userId}, ${idempotencyKey}::uuid, 'bulk_record_transactions', ${JSON.stringify(redactedBody)}::jsonb)
            ON CONFLICT (user_id, key) DO NOTHING
          `);
        } catch (e) {
          // Persist failure must not break the response — log and continue.

          console.warn("[bulk_record_transactions] idempotency persist failed:", e);
        }
      }

      return text(responseBody);
      } // end runBulkRecord
  }


  // ── update — lifted VERBATIM from update_transaction ───────────────────────
  type UpdateTxArgs = {
    id: number;
    date?: string;
    amount?: number;
    payee?: string;
    category?: string;
    category_id?: number;
    note?: string;
    tags?: string;
    portfolioHoldingId?: number | null;
    portfolioHolding?: string;
    quantity?: number | null;
    enteredAmount?: number;
    enteredCurrency?: string;
    external_id?: string | null;
  };
  async function opTxUpdate(argsObj: UpdateTxArgs): Promise<ToolResult> {
      const { id, date, amount, payee, category, category_id, note, tags, portfolioHoldingId, portfolioHolding, quantity, enteredAmount, enteredCurrency } = argsObj;
      const existing = await q(db, sql`
        SELECT t.id, t.account_id, t.category_id, t.date, t.amount, t.entered_amount, t.entered_currency, a.currency AS account_currency
          FROM transactions t
          LEFT JOIN accounts a ON a.id = t.account_id
         WHERE t.user_id = ${userId} AND t.id = ${id}
      `);
      if (!existing.length) return err(`Transaction #${id} not found`);
      // GH #450 — refuse an external id another transaction in this account
      // already has, before anything is written. null or "" clears it.
      const extPatch = argsObj.external_id === undefined ? undefined : normalizeExternalId(argsObj.external_id);
      if (extPatch && !extPatch.ok) return err(extPatch.message);
      if (extPatch?.ok && extPatch.value && existing[0].account_id != null) {
        const other = await findByExternalId(Number(existing[0].account_id), extPatch.value);
        if (other && other.id !== id) {
          return err(`external_id "${extPatch.value}" is already on transaction #${other.id} in the same account. Nothing was changed.`);
        }
      }
      // MCP-M1 — stamp the PRE-edit position now, before any UPDATE moves the
      // row's date or account. The post-edit stamp happens after the writes;
      // `LEAST` coalescing in both marker tables makes the pair idempotent.
      await stampSnapshotDirtyForTxIds(userId, [id]);
      const accountCurrency = String(existing[0].account_currency ?? "CAD");
      const txAccountId = existing[0].account_id != null ? Number(existing[0].account_id) : undefined;
      const existingAmount = existing[0].amount != null ? Number(existing[0].amount) : null;
      // Capture existing entered_* fields for amount-only update path.
      const existingEnteredAmount = existing[0].entered_amount != null ? Number(existing[0].entered_amount) : null;
      const existingEnteredCurrency = existing[0].entered_currency != null ? String(existing[0].entered_currency) : accountCurrency;
      // Issue #212 — capture existing category_id for the post-merge
      // sign-vs-category check below (when the patch only touches amount,
      // we still need the existing category to evaluate the invariant).
      const existingCategoryId = existing[0].category_id != null ? Number(existing[0].category_id) : null;

      // Stream D: pull `name_ct` and decrypt before resolving. Without this,
      // Phase-3 NULL-plaintext rows end up with `name === null` and
      // `fuzzyFind`'s reverse-includes branch (`lo.includes(""))`) silently
      // matches the FIRST row regardless of input — the silent-failure mode
      // captured in issue #60. Strict resolver also gates substring matches
      // on token overlap so "Cr" never resolves to "Credit Interest".
      // FINLYNQ-267: `category_id` FK fast-path wins; a name resolves via the
      // shared envelope (mistyped → refuse, 2+ → ambiguous; the #60 token gate
      // is preserved by DEFAULT_STRICT.category).
      let catId: number | undefined;
      let resolvedCategory: { id: number; name: string } | null = null;
      if (category_id != null || category !== undefined) {
        const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
        const allCats = decryptNameish(rawCats, dek);
        const out = resolveOrReport("category", resolveEntity({ entity: "category", id: category_id, name: category, options: allCats }));
        if ("report" in out) return out.report;
        catId = out.id;
        const row = allCats.find((c) => Number(c.id) === out.id);
        resolvedCategory = { id: out.id, name: String(row?.name ?? "") };
      }

      // Resolve the holding FK from either input form, then run the existing
      // UPDATE path (which already accepts a numeric id or null-to-clear).
      // `portfolioHoldingId === null` is an explicit clear; `portfolioHolding`
      // requires a non-empty string. When both are passed and disagree, error
      // — silent "I named X but you bound Y" is worse than rejecting.
      let resolvedHoldingId: number | null | undefined = portfolioHoldingId;
      if (portfolioHolding !== undefined) {
        if (portfolioHolding === "" || portfolioHolding == null) {
          return err("portfolioHolding cannot be empty — pass portfolioHoldingId=null to clear the binding instead.");
        }
        const r = await resolvePortfolioHoldingByName(db, userId, portfolioHolding, dek, txAccountId);
        if (!r.ok) return err(r.error);
        if (portfolioHoldingId != null && portfolioHoldingId !== r.id) {
          return err(`portfolioHolding "${portfolioHolding}" resolves to id #${r.id}, but portfolioHoldingId=${portfolioHoldingId} disagrees. Pass only one, or make them match.`);
        }
        resolvedHoldingId = r.id;
      } else if (portfolioHoldingId != null) {
        const ownsHolding = await q(db, sql`
          SELECT 1 AS ok FROM portfolio_holdings WHERE id = ${portfolioHoldingId} AND user_id = ${userId}
        `);
        if (!ownsHolding.length) return err(`Portfolio holding #${portfolioHoldingId} not found or not owned by you.`);
      }

      // Investment-account constraint check on the post-merge state. Only
      // matters when the caller is touching the holding (resolvedHoldingId
      // !== undefined) and the row's account is flagged investment.
      // Explicit clear (resolvedHoldingId === null) on an investment-account
      // row is rejected; passing the field as undefined leaves the existing
      // FK alone.
      if (resolvedHoldingId === null && txAccountId != null) {
        if (await isInvestmentAccountFn(userId, txAccountId)) {
          return err(`Cannot clear portfolioHoldingId — transaction belongs to an investment account; pass a holding instead (e.g. the account's "Cash" holding for cash legs).`);
        }
      }

      // Apply each field as its own parameterized UPDATE. Simpler and safer
      // than a dynamic SET clause, and the per-call latency is negligible
      // (tool is called once at a time).
      // Issue #28: every UPDATE site appends `, updated_at = NOW()`. `source`
      // stays untouched (INSERT-only).
      // Issue #60: track explicit column names instead of a count so the AI
      // assistant can verify the exact write. Eliminates the "(1 field(s))"
      // success-message ambiguity that masked silent category drops.
      const fieldsUpdated: string[] = [];
      let postMergeAmount: number | null = existingAmount;
      // Pre-compute the post-merge amount when an FX-aware enteredAmount
      // patch is in flight. This lets us validate the invariant BEFORE any
      // UPDATE runs (issue #212) — otherwise a sign-vs-category violation
      // would land on the row partially before being caught.
      let preResolvedEntered:
        | {
            amount: number;
            currency: string;
            enteredAmount: number;
            enteredCurrency: string;
            enteredFxRate: number;
          }
        | null = null;
      if (enteredAmount !== undefined) {
        const txDate = date ?? String(existing[0].date);
        const resolved = await resolveTxAmountsCore({
          accountCurrency,
          date: txDate,
          userId,
          enteredAmount,
          enteredCurrency,
        });
        if (!resolved.ok) return err(resolved.message);
        preResolvedEntered = {
          amount: resolved.amount,
          currency: resolved.currency,
          enteredAmount: resolved.enteredAmount,
          enteredCurrency: resolved.enteredCurrency,
          enteredFxRate: resolved.enteredFxRate,
        };
        postMergeAmount = resolved.amount;
      } else if (amount !== undefined) {
        postMergeAmount = amount;
      }
      // FINLYNQ-97 — sign-vs-category check on the post-merge state is
      // advisory. Resolve type + name from the post-merge category; when
      // the patch doesn't touch category, fall back to the existing row's
      // category. A non-null result lands in the `warnings[]` array on
      // the success response below; the UPDATE still applies.
      let signWarnUpdate: string | null = null;
      if (postMergeAmount != null) {
        const postMergeCategoryId = catId !== undefined ? catId : existingCategoryId;
        if (postMergeCategoryId != null) {
          const cat = (await q(db, sql`SELECT id, type, name_ct FROM categories WHERE id = ${postMergeCategoryId} AND user_id = ${userId}`))[0] as Row | undefined;
          if (cat) {
            const ct = cat.name_ct as string | null | undefined;
            const catName =
              (ct && dek ? decryptField(dek, String(ct)) : ct ?? "") ||
              `category #${postMergeCategoryId}`;
            const sErr = validateSignVsCategory({
              amount: postMergeAmount,
              categoryType: cat.type as string | null | undefined,
              categoryName: catName,
            });
            if (sErr) signWarnUpdate = sErr.message;
          }
        }
      }
      if (date !== undefined) {
        await db.execute(sql`UPDATE transactions SET date = ${date}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("date");
      }
      // Entered-side update — uses the pre-resolved values from the
      // pre-flight pass above. No second resolveTxAmountsCore call.
      if (preResolvedEntered) {
        const r = preResolvedEntered;
        await db.execute(sql`
          UPDATE transactions
             SET amount = ${r.amount},
                 currency = ${r.currency},
                 entered_amount = ${r.enteredAmount},
                 entered_currency = ${r.enteredCurrency},
                 entered_fx_rate = ${r.enteredFxRate},
                 updated_at = NOW()
           WHERE id = ${id} AND user_id = ${userId}
        `);
        fieldsUpdated.push("amount", "currency", "entered_amount", "entered_currency", "entered_fx_rate");
      } else if (amount !== undefined) {
        // Account-side-only update: sync entered_* to keep the triple consistent.
        // When amount changes without enteredAmount:
        // - If entered_currency == account currency: set entered_amount = amount, entered_fx_rate = 1
        // - If entered_currency differs: keep entered_amount, recompute entered_fx_rate = amount / entered_amount
        let syncedEnteredAmount = existingEnteredAmount;
        let syncedEnteredCurrency = existingEnteredCurrency;
        let syncedEnteredFxRate = 1;

        if (existingEnteredCurrency === accountCurrency) {
          // Same-currency case: the entered side should mirror the account side
          syncedEnteredAmount = amount;
          syncedEnteredCurrency = accountCurrency;
          syncedEnteredFxRate = 1;
        } else if (existingEnteredAmount != null && existingEnteredAmount !== 0) {
          // Cross-currency case: keep entered_amount, recompute the rate
          syncedEnteredAmount = existingEnteredAmount;
          syncedEnteredCurrency = existingEnteredCurrency;
          // Guard divide-by-zero: if entered_amount is 0 or null, keep rate at 1
          syncedEnteredFxRate = existingEnteredAmount !== 0 ? amount / existingEnteredAmount : 1;
        } else {
          // Fallback: no valid entered_amount to work with, mirror the account side
          syncedEnteredAmount = amount;
          syncedEnteredCurrency = accountCurrency;
          syncedEnteredFxRate = 1;
        }

        await db.execute(sql`
          UPDATE transactions
             SET amount = ${amount},
                 entered_amount = ${syncedEnteredAmount},
                 entered_currency = ${syncedEnteredCurrency},
                 entered_fx_rate = ${syncedEnteredFxRate},
                 updated_at = NOW()
           WHERE id = ${id} AND user_id = ${userId}
        `);
        fieldsUpdated.push("amount", "entered_amount", "entered_currency", "entered_fx_rate");
      }

      // GH #334 — a changed amount (or date, or account currency) invalidates
      // the STORED reporting amount, and flow reports SUM that column rather
      // than `amount`. Neither branch above touched it, so an MCP amount edit
      // left the row internally inconsistent: `amount` correct, dashboard total
      // wrong. Reported as Monthly Income reading $5,000 high after splitting a
      // deposit.
      //
      // Self-heal CANNOT repair this. Its staleness probe is
      // `(reporting_currency IS DISTINCT FROM target OR reporting_amount IS
      // NULL)` — a non-null value in the RIGHT currency that is merely
      // numerically stale looks healthy to it, so the row stays wrong forever.
      // That is why this recomputes at the write, exactly as the REST path does
      // via `updateTransaction` → `computeReportingFields`.
      //
      // Best-effort: a failed FX lookup must not fail an otherwise-good edit.
      // Leaving the stored value untouched is no worse than the pre-fix state,
      // and the read-side fallback still converts on the fly.
      if (preResolvedEntered || amount !== undefined || date !== undefined) {
        try {
          const postRow = (await q(db, sql`
            SELECT t.date, t.amount, t.currency
              FROM transactions t
             WHERE t.id = ${id} AND t.user_id = ${userId}
          `))[0] as Row | undefined;
          if (postRow) {
            const reportingCurrency = await resolveReportingCurrency(db, userId, null);
            const fields = await computeReportingFields({
              userId,
              accountCurrency: String(postRow.currency),
              amount: Number(postRow.amount),
              date: String(postRow.date),
              reportingCurrency,
            });
            if (fields) {
              await db.execute(sql`
                UPDATE transactions
                   SET reporting_currency = ${fields.reportingCurrency},
                       reporting_amount = ${fields.reportingAmount},
                       reporting_rate = ${fields.reportingRate},
                       updated_at = NOW()
                 WHERE id = ${id} AND user_id = ${userId}
              `);
              fieldsUpdated.push("reporting_amount");
            }
          }
        } catch {
          // Swallow — see the best-effort note above.
        }
      }
      if (catId !== undefined) {
        await db.execute(sql`UPDATE transactions SET category_id = ${catId}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("category_id");
      }
      if (payee !== undefined) {
        const v = dek ? encryptField(dek, payee) : payee;
        await rememberPayeeIfChanged(userId, dek, id, payee, catId ?? existingCategoryId);
        await db.execute(sql`UPDATE transactions SET payee = ${v}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("payee");
      }
      if (note !== undefined) {
        const v = dek ? encryptField(dek, note) : note;
        await db.execute(sql`UPDATE transactions SET note = ${v}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("note");
      }
      if (tags !== undefined) {
        const v = dek ? encryptField(dek, tags) : tags;
        await db.execute(sql`UPDATE transactions SET tags = ${v}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("tags");
      }
      if (resolvedHoldingId !== undefined) {
        await db.execute(sql`UPDATE transactions SET portfolio_holding_id = ${resolvedHoldingId}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("portfolio_holding_id");
      }
      if (quantity !== undefined) {
        await db.execute(sql`UPDATE transactions SET quantity = ${quantity}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("quantity");
      }
      if (extPatch?.ok) {
        await db.execute(sql`UPDATE transactions SET external_id = ${extPatch.value}, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId}`);
        fieldsUpdated.push("external_id");
      }

      if (!fieldsUpdated.length) return err("No fields to update");

      invalidateUserTxCache(userId);
      // MCP-M1 (2026-07-30) — the web PUT stamps the snapshot-dirty markers
      // for the PRE-edit position (captured above, before the UPDATEs) and the
      // POST-edit one, so a date/account move dirties BOTH ends. The MCP
      // update path stamped neither, leaving the Net Worth chart showing
      // pre-edit history. `LEAST` coalescing makes the double stamp free.
      await stampSnapshotDirtyForTxIds(userId, [id]);
      // Issue #28: re-read the audit timestamp so the AI assistant can
      // verify the write landed and pin the freshness.
      const after = await q(db, sql`SELECT updated_at FROM transactions WHERE id = ${id} AND user_id = ${userId} LIMIT 1`);
      // Warn only when the user explicitly bound a holding on this update
      // without also passing quantity. We don't nag about every cosmetic edit
      // (e.g. date) on a previously-bound row — that would be noise.
      const warnings = (resolvedHoldingId != null && quantity === undefined)
        ? deriveTxWriteWarnings({
            portfolioHoldingId: resolvedHoldingId,
            amount: postMergeAmount,
            quantity: null,
          })
        : [];
      // FINLYNQ-97 — surface the post-merge sign-vs-category advisory.
      if (signWarnUpdate) warnings.push(signWarnUpdate);
      // Issue #60: response shape — explicit `fieldsUpdated[]` replaces the
      // ambiguous "(N field(s))" count, and `resolvedCategory` mirrors the
      // per-row shape `bulk_record_transactions` already returns.
      return text({
        success: true,
        data: {
          message: `Transaction #${id} updated`,
          fieldsUpdated,
          ...(resolvedCategory ? { resolvedCategory } : {}),
          updatedAt: after[0]?.updated_at,
          warnings,
        },
      });
  }


  // ── delete — lifted VERBATIM from delete_transaction ───────────────────────
  // FINLYNQ-264 Phase 2 (tier-2): single-row delete guarded by an OPTIONAL
  // `expected` echo (payee/amount) — the high-frequency, round-trip-free
  // hallucinated-id guard. When `expected` is passed and mismatches the loaded
  // row the delete is REFUSED; when omitted the delete proceeds (back-compat)
  // but the tool is annotated destructive so hosts can prompt.
  async function opTxDelete(argsObj: {
    id: number;
    expected?: { payee?: string; amount?: number };
    confirm_cascade?: boolean;
  }): Promise<ToolResult> {
      const { id, expected, confirm_cascade } = argsObj;
      const existing = await q(db, sql`SELECT id, payee, amount, date FROM transactions WHERE user_id = ${userId} AND id = ${id}`);
      if (!existing.length) return err(`Transaction #${id} not found`);
      const t = existing[0];
      const plainPayee = dek ? (decryptField(dek, String(t.payee ?? "")) ?? "") : t.payee;
      // Echo gate — refuse on a payee/amount mismatch (hallucinated-id guard).
      const mismatch = checkExpectedEcho(expected, { payee: plainPayee as string, amount: Number(t.amount) }, `transaction #${id}`);
      if (mismatch) return err(mismatch);

      // Shared chokepoint (2026-07-30). This used to be a bare single-row
      // DELETE, which orphaned the other leg of every transfer / trade pair.
      // Plan first so the two-step confirmation covers what will ACTUALLY be
      // deleted: when the cascade pulls in siblings the caller never named, we
      // refuse and disclose them unless `confirm_cascade` was passed.
      const plan = await planTransactionDelete(userId, [id], db);
      if (plan.siblingIds.length > 0 && !confirm_cascade) {
        return err(
          `Transaction #${id} is one leg of a linked pair. Deleting it also deletes ` +
          `${plan.siblingIds.length} sibling row(s): #${plan.siblingIds.join(", #")} ` +
          `(total ${plan.ids.length} rows). Re-run with confirm_cascade: true to proceed.`,
        );
      }
      const outcome = await deleteTransactionsCascade(userId, [id], { plan, executor: db, setAsideAutoBankRows: true });
      if (!outcome.ok) return err(outcome.message);
      const extra = outcome.deletedIds.length > 1
        ? ` (cascaded to ${outcome.deletedIds.length} linked rows: #${outcome.deletedIds.join(", #")})`
        : "";
      return text({ success: true, data: { message: `Deleted transaction #${id}: "${plainPayee}" ${t.amount} on ${t.date}${extra}`, deletedIds: outcome.deletedIds, cascaded: outcome.cascaded } });
  }

  // ── consolidated tool: manage_transactions ────
  // record op: single row (record fields) OR many (`transactions[]` + bulk
  // options). update/delete by id. INVESTMENT ACCOUNTS ARE REJECTED for record
  // — route investment activity through the portfolio_* tools.
  registerManageTool(
    server,
    "manage_transactions",
    "Manage cash-account transactions: `op` selects record / update / delete. record: one row (amount/payee/account…) OR many (pass `transactions[]` + optional idempotencyKey). update: change a transaction's fields by id. delete: remove by id (optional `expected` payee/amount echo guards a mis-copied id). INVESTMENT ACCOUNTS ARE REJECTED — use the portfolio_* tools. `dryRun:true` validates without writing.",
    z.discriminatedUnion("op", [
      z.object({
        op: z.literal("record"),
        // Single-row fields (used when `transactions[]` is omitted):
        amount: z.number().optional().describe("Amount in account currency (negative=expense, positive=income/transfer-in). Single record."),
        payee: z.string().optional().describe("Payee or merchant name. Single record."),
        account: z.string().optional().describe("Account name or alias — fuzzy matched against name, exact on alias. PREFER `account_id`."),
        account_id: z.number().int().optional().describe("Account FK (accounts.id). Exact routing. As a SINGLE-record field OR the top-level bulk fallback applied to every row that omits its own account."),
        date: ymdDate.optional().describe("YYYY-MM-DD (default: today)"),
        category: z.string().optional().describe("Category name (auto-detected from payee if omitted; mistyped/unmatched is REFUSED, 2+ → ambiguous). PREFER `category_id`."),
        category_id: z.number().int().positive().optional().describe("Category FK fast-path — wins over the fuzzy `category` name. Single record."),
        note: z.string().optional().describe("Optional note"),
        tags: z.string().optional().describe("Comma-separated tags"),
        portfolioHoldingId: z.number().int().optional().describe("Optional FK to portfolio_holdings.id — bind this transaction to a position."),
        portfolioHolding: z.string().optional().describe("Alternative to portfolioHoldingId: the holding's NAME or TICKER SYMBOL. Exact case-insensitive match scoped to the resolved account."),
        quantity: z.number().optional().describe("Share count for stock/ETF/crypto rows. Positive=buy/long, negative=sell; omit for cash-only. ALWAYS pair with a holding."),
        enteredAmount: z.number().optional().describe("User-typed amount in enteredCurrency (the trade side). Server converts to account currency at the date's FX rate."),
        enteredCurrency: z.string().optional().describe("ISO code of enteredAmount. Defaults to account currency."),
        tradeLinkId: z.string().optional().describe("Multi-currency trade-pair linker (issue #96). UUID from a previous record call. Single-record incremental binding only."),
        dryRun: z.boolean().optional().describe("Validate + resolve (account/holding/FX/category) WITHOUT writing. Response carries dryRun:true, wouldBeId:null, resolved* fields."),
        external_id: z.string().max(200).optional().describe("The id another system gave this charge (e.g. a data provider's transaction id). If the account already has a transaction with it, nothing is recorded and that transaction's id comes back with alreadyRecorded:true. Single record."),
        // Bulk fields (used when `transactions[]` is present):
        transactions: z.array(z.object({
          amount: z.number(),
          payee: z.string(),
          account: z.string().optional().describe("Account name or alias (fuzzy). PREFER `account_id`."),
          account_id: z.number().int().optional().describe("Per-row account FK. Wins over `account` + the top-level `account_id`."),
          date: z.string().optional(),
          category: z.string().optional().describe("Category NAME (fuzzy). PREFER `category_id`."),
          category_id: z.number().int().positive().optional().describe("Per-row category FK — wins over the fuzzy `category` name. GH #335: this used to exist only as a top-level SINGLE-record field, so a batch caller's per-row `category_id` was silently stripped by zod and the row landed uncategorized."),
          note: z.string().optional(),
          tags: z.string().optional(),
          portfolioHoldingId: z.number().int().optional().describe("Bind this row to a position FK."),
          portfolioHolding: z.string().optional().describe("Holding NAME or TICKER SYMBOL (exact, scoped to the row's account; no auto-create)."),
          quantity: z.number().optional().describe("Share count. Positive=buy/long, negative=sell; omit for cash-only. Pair with a holding."),
          enteredAmount: z.number().optional().describe("User-typed amount in enteredCurrency."),
          enteredCurrency: z.string().optional().describe("ISO code of enteredAmount; defaults to account currency."),
          tradeGroupKey: z.string().optional().describe("Multi-currency trade-pair grouping hint (issue #96). Two rows sharing a key get one minted trade_link_id."),
          external_id: z.string().max(200).optional().describe("The id another system gave this charge. A row whose account already has it is skipped and reported with alreadyRecorded:true."),
        })).optional().describe("Bulk record — an array of rows (partial-commit; a bad row fails without unwinding the rest)."),
        idempotencyKey: z.string().uuid().optional().describe("Bulk only — UUID v4 minted once per batch; a retry within 72h replays the stored response verbatim."),
      }),
      z.object({
        op: z.literal("update"),
        id: z.number().describe("Transaction ID"),
        date: ymdDate.optional(),
        amount: z.number().optional().describe("New amount in account currency. Doesn't touch the entered_* side."),
        payee: z.string().optional(),
        category: z.string().optional().describe("Category name (fuzzy matched — mistyped/unmatched is REFUSED, 2+ → ambiguous). PREFER `category_id`."),
        category_id: z.number().int().positive().optional().describe("Category FK fast-path — wins over the fuzzy `category` name."),
        note: z.string().optional(),
        tags: z.string().optional(),
        portfolioHoldingId: z.number().int().nullable().optional().describe("FK to portfolio_holdings.id (or null to clear)."),
        portfolioHolding: z.string().optional().describe("Alternative to portfolioHoldingId: the holding's NAME or TICKER SYMBOL. Exact match scoped to the tx's account."),
        quantity: z.number().nullable().optional().describe("Share count. Positive=acquired, negative=sold, null=clear."),
        enteredAmount: z.number().optional().describe("Update the user-typed amount; server re-derives account-side amount via FX at the row's date."),
        enteredCurrency: z.string().optional().describe("Update the entered currency. Requires enteredAmount."),
        external_id: z.string().max(200).nullable().optional().describe("Set the id another system gave this charge, or null to clear it. Refused when another transaction in the same account has it."),
      }),
      z.object({
        op: z.literal("delete"),
        id: z.number().describe("Transaction ID to delete. (manage_transfers op=delete uses `transactionId`, and also accepts `id` as an alias.)"),
        expected: z.object({
          payee: z.string().optional().describe("The payee you believe this transaction has (case-insensitive)."),
          amount: z.number().optional().describe("The amount you believe this transaction has (±0.01)."),
        }).optional().describe("Optional row-content echo. If present and it doesn't match the stored row, the delete is refused."),
        confirm_cascade: z.boolean().optional().describe("Acknowledge that this row is one leg of a linked pair (transfer / trade / swap) and that ALL its siblings will be deleted with it. Without it a linked row is refused, and the refusal names every sibling id."),
      }),
    ]),
    async (input) => {
      switch (input.op) {
        case "record":
          if (input.transactions !== undefined) {
            return opTxBulkRecord({
              transactions: input.transactions,
              account_id: input.account_id,
              dryRun: input.dryRun,
              idempotencyKey: input.idempotencyKey,
            });
          }
          return opTxRecord({
            amount: input.amount ?? 0,
            payee: input.payee ?? "",
            date: input.date,
            account: input.account,
            account_id: input.account_id,
            category: input.category,
            category_id: input.category_id,
            external_id: input.external_id,
            note: input.note,
            tags: input.tags,
            portfolioHoldingId: input.portfolioHoldingId,
            portfolioHolding: input.portfolioHolding,
            quantity: input.quantity,
            enteredAmount: input.enteredAmount,
            enteredCurrency: input.enteredCurrency,
            tradeLinkId: input.tradeLinkId,
            dryRun: input.dryRun,
          });
        case "update":
          return opTxUpdate(input);
        case "delete":
          return opTxDelete(input);
      }
    },
  );



  // ── manage_transfers op handlers (lifted VERBATIM) ─────────────────────────
  // FINLYNQ-263 phase 3 — record/update/delete_transfer folded into
  // manage_transfers. Transfer-pair atomicity (createTransferPair, shared
  // link_id — DISTINCT from trade_link_id), expandLinkSiblings cascade on
  // delete, and the withConfirmation two-step on delete preserved VERBATIM.

  // ── record — lifted VERBATIM from record_transfer ──────────────────────────
  // First-class "move money between two of my accounts" primitive. Creates
  // BOTH legs atomically with a server-generated UUID `link_id` so the unified
  // edit view in the UI can pick them up via the four-check rule. Mirrors the
  // /api/transactions/transfer POST handler — both call into createTransferPair().
  async function opTransferRecord(argsObj: {
    fromAccount?: string;
    toAccount?: string;
    from_account_id?: number;
    to_account_id?: number;
    amount: number;
    date?: string;
    receivedAmount?: number;
    holding?: string;
    destHolding?: string;
    quantity?: number;
    destQuantity?: number;
    note?: string;
    tags?: string;
  }): Promise<ToolResult> {
      const { fromAccount, toAccount, from_account_id, to_account_id, amount, date, receivedAmount, holding, destHolding, quantity, destQuantity, note, tags } = argsObj;
      if (!dek) return err("Transfers require an active session DEK — log in again to encrypt the rows.");

      const rawAccounts = await q(db, sql`
        SELECT id, currency, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
      `);
      if (!rawAccounts.length) return err("No accounts found — create accounts first.");
      const allAccounts = decryptNameish(rawAccounts, dek);
      // Issue #234 (Phase 2) — when BOTH name + id are passed for either
      // leg, run the resolver and fail loud if they disagree. Mirrors the
      // record_transaction precedent.
      if (fromAccount != null && from_account_id != null) {
        const resolved = resolveAccountStrict(fromAccount, allAccounts);
        if (!resolved.ok) {
          const suggestions = suggestionList(fromAccount, allAccounts);
          if (resolved.reason === "ambiguous") {
            return err(`Ambiguous: "${fromAccount}" matches ${resolved.candidates.length} accounts. Did you mean: ${suggestions}? (Pass only from_account_id to disambiguate.)`);
          }
          if (resolved.reason === "low_confidence") {
            return err(`Source account "${fromAccount}" did not match strongly — closest is "${resolved.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass only from_account_id to disambiguate.)`);
          }
          return err(`Source account "${fromAccount}" not found. Did you mean: ${suggestions}?`);
        }
        if (Number(resolved.account.id) !== from_account_id) {
          return err(`Source account mismatch: "${fromAccount}" resolved to id #${Number(resolved.account.id)}, but from_account_id=${from_account_id} was passed. Pass only one, or make them agree.`);
        }
      }
      if (toAccount != null && to_account_id != null) {
        const resolved = resolveAccountStrict(toAccount, allAccounts);
        if (!resolved.ok) {
          const suggestions = suggestionList(toAccount, allAccounts);
          if (resolved.reason === "ambiguous") {
            return err(`Ambiguous: "${toAccount}" matches ${resolved.candidates.length} accounts. Did you mean: ${suggestions}? (Pass only to_account_id to disambiguate.)`);
          }
          if (resolved.reason === "low_confidence") {
            return err(`Destination account "${toAccount}" did not match strongly — closest is "${resolved.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass only to_account_id to disambiguate.)`);
          }
          return err(`Destination account "${toAccount}" not found. Did you mean: ${suggestions}?`);
        }
        if (Number(resolved.account.id) !== to_account_id) {
          return err(`Destination account mismatch: "${toAccount}" resolved to id #${Number(resolved.account.id)}, but to_account_id=${to_account_id} was passed. Pass only one, or make them agree.`);
        }
      }
      let fromAcct: Row | null = null;
      if (from_account_id != null) {
        fromAcct = allAccounts.find(a => Number(a.id) === from_account_id) ?? null;
        if (!fromAcct) return err(`Source account #${from_account_id} not found or not owned by you.`);
      } else {
        if (!fromAccount) return err("Pass either `from_account_id` or `fromAccount` (name/alias).");
        const resolved = resolveAccountStrict(fromAccount, allAccounts);
        if (!resolved.ok) {
          // Issue #211 Bug e: top-N suggestions only (was full inventory).
          const suggestions = suggestionList(fromAccount, allAccounts);
          if (resolved.reason === "ambiguous") {
            return err(`Ambiguous: "${fromAccount}" matches ${resolved.candidates.length} accounts. Did you mean: ${suggestions}? (Pass from_account_id to disambiguate.)`);
          }
          if (resolved.reason === "low_confidence") {
            return err(`Source account "${fromAccount}" did not match strongly — closest is "${resolved.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass from_account_id to disambiguate.)`);
          }
          return err(`Source account "${fromAccount}" not found. Did you mean: ${suggestions}?`);
        }
        fromAcct = resolved.account;
      }
      let toAcct: Row | null = null;
      if (to_account_id != null) {
        toAcct = allAccounts.find(a => Number(a.id) === to_account_id) ?? null;
        if (!toAcct) return err(`Destination account #${to_account_id} not found or not owned by you.`);
      } else {
        if (!toAccount) return err("Pass either `to_account_id` or `toAccount` (name/alias).");
        const resolved = resolveAccountStrict(toAccount, allAccounts);
        if (!resolved.ok) {
          // Issue #211 Bug e: top-N suggestions only.
          const suggestions = suggestionList(toAccount, allAccounts);
          if (resolved.reason === "ambiguous") {
            return err(`Ambiguous: "${toAccount}" matches ${resolved.candidates.length} accounts. Did you mean: ${suggestions}? (Pass to_account_id to disambiguate.)`);
          }
          if (resolved.reason === "low_confidence") {
            return err(`Destination account "${toAccount}" did not match strongly — closest is "${resolved.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass to_account_id to disambiguate.)`);
          }
          return err(`Destination account "${toAccount}" not found. Did you mean: ${suggestions}?`);
        }
        toAcct = resolved.account;
      }

      let result: Awaited<ReturnType<typeof createTransferPair>>;
      try {
        result = await createTransferPair({
          userId,
          dek,
          fromAccountId: Number(fromAcct.id),
          toAccountId: Number(toAcct.id),
          enteredAmount: amount,
          date,
          receivedAmount,
          holdingName: holding,
          destHoldingName: destHolding,
          quantity,
          destQuantity,
          note,
          tags,
          // Issue #28: MCP HTTP transport.
          txSource: "mcp_http",
        });
      } catch (e) {
        // Strict-mode investment-account guard escapes via throw rather than
        // the helper's Result shape (issue #22). Map it to a friendly tool
        // error pointing the user at the holding parameter so they can
        // re-call with `holding: "Cash"` (or the symbol they meant).
        if (e instanceof InvestmentHoldingRequiredError) return err(e.message);
        throw e;
      }

      if (!result.ok) return err(result.message);

      // Snapshot history is stale from `date` forward for both legs. An in-kind
      // (investment) transfer stamps the per-user investment marker; a plain
      // cash transfer stamps the per-account cash marker for BOTH accounts so
      // the chart-load cash self-heal rebuilds only those accounts from `date`.
      const stampDate = date ?? new Date().toISOString().slice(0, 10);
      if (result.holding) {
        await markSnapshotsDirty(userId, stampDate);
      } else {
        await markCashSnapshotsDirty(userId, Number(fromAcct.id), stampDate);
        await markCashSnapshotsDirty(userId, Number(toAcct.id), stampDate);
      }

      const inKindNote = result.holding
        ? (() => {
            const h = result.holding;
            const qtyChanged = h.quantity !== h.destQuantity;
            const nameChanged = h.destName !== h.name;
            if (qtyChanged && nameChanged) {
              return ` · in-kind: ${h.quantity} × ${h.name} → ${h.destQuantity} × ${h.destName}`;
            }
            if (qtyChanged) {
              return ` · in-kind: ${h.quantity} → ${h.destQuantity} × ${h.name}`;
            }
            if (nameChanged) {
              return ` · in-kind: ${h.quantity} × ${h.name} → ${h.destName}`;
            }
            return ` · in-kind: ${h.quantity} × ${h.name}`;
          })()
        : "";
      return text({
        success: true,
        data: {
          linkId: result.linkId,
          fromTransactionId: result.fromTransactionId,
          toTransactionId: result.toTransactionId,
          fromAmount: result.fromAmount,
          fromCurrency: result.fromCurrency,
          toAmount: result.toAmount,
          toCurrency: result.toCurrency,
          enteredFxRate: result.enteredFxRate,
          resolvedFromAccount: { id: Number(fromAcct.id), name: String(fromAcct.name ?? "") },
          resolvedToAccount: { id: Number(toAcct.id), name: String(toAcct.name ?? "") },
          ...(result.holding ? { holding: result.holding } : {}),
          message: result.isCrossCurrency
            ? `Transferred ${amount} ${result.fromCurrency} from ${fromAcct.name} to ${toAcct.name} — landed as ${result.toAmount} ${result.toCurrency} (rate ${result.enteredFxRate.toFixed(6)})${inKindNote}`
            : `Transferred ${amount} ${result.fromCurrency} from ${fromAcct.name} to ${toAcct.name}${inKindNote}`,
        },
      });
  }


  // ── update — lifted VERBATIM from update_transfer ──────────────────────────
  async function opTransferUpdate(argsObj: {
    linkId?: string;
    transactionId?: number;
    fromAccount?: string;
    toAccount?: string;
    from_account_id?: number;
    to_account_id?: number;
    amount?: number;
    date?: string;
    receivedAmount?: number;
    holding?: string;
    destHolding?: string;
    quantity?: number;
    destQuantity?: number;
    holdingClear?: boolean;
    note?: string;
    tags?: string;
  }): Promise<ToolResult> {
      const { linkId, transactionId, fromAccount, toAccount, from_account_id, to_account_id, amount, date, receivedAmount, holding, destHolding, quantity, destQuantity, holdingClear, note, tags } = argsObj;
      if (!dek) return err("Transfer updates require an active session DEK — log in again.");
      if (linkId == null && transactionId == null) return err("Either linkId or transactionId is required");

      // FINLYNQ-267: each side resolves via the shared envelope — a mistyped/
      // unmatched name is REFUSED and a 2+ match returns an ambiguous list
      // (was `fuzzyFind` silent-first); `from/to_account_id` are FK fast-paths.
      let fromAccountId: number | undefined;
      let toAccountId: number | undefined;
      if (fromAccount || toAccount || from_account_id != null || to_account_id != null) {
        const rawAccounts = await q(db, sql`
          SELECT id, currency, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
        `);
        const allAccounts = decryptNameish(rawAccounts, dek);
        if (fromAccount || from_account_id != null) {
          const out = resolveOrReport("fromAccount", resolveEntity({ entity: "account", id: from_account_id, name: fromAccount, options: allAccounts }));
          if ("report" in out) return out.report;
          fromAccountId = out.id;
        }
        if (toAccount || to_account_id != null) {
          const out = resolveOrReport("toAccount", resolveEntity({ entity: "account", id: to_account_id, name: toAccount, options: allAccounts }));
          if ("report" in out) return out.report;
          toAccountId = out.id;
        }
      }

      // Translate the boolean `holdingClear` into the helper's tri-state
      // contract (null = clear, undefined = leave alone, value = set).
      const holdingNameArg = holdingClear ? null : holding;
      const destHoldingNameArg = holdingClear ? null : destHolding;
      const quantityArg = holdingClear ? null : quantity;
      const destQuantityArg = holdingClear ? null : destQuantity;

      const result = await updateTransferPair({
        userId,
        dek,
        linkId,
        transactionId,
        fromAccountId,
        toAccountId,
        enteredAmount: amount,
        date,
        receivedAmount,
        holdingName: holdingNameArg,
        destHoldingName: destHoldingNameArg,
        quantity: quantityArg,
        destQuantity: destQuantityArg,
        note,
        tags,
      });

      if (!result.ok) return err(result.message);
      return text({
        success: true,
        data: {
          linkId: result.linkId,
          fromTransactionId: result.fromTransactionId,
          toTransactionId: result.toTransactionId,
          fromAmount: result.fromAmount,
          fromCurrency: result.fromCurrency,
          toAmount: result.toAmount,
          toCurrency: result.toCurrency,
          enteredFxRate: result.enteredFxRate,
          ...(result.holding ? { holding: result.holding } : {}),
          message: `Transfer updated (linkId ${result.linkId})`,
        },
      });
  }


  // ── delete — lifted VERBATIM from delete_transfer (withConfirmation) ───────
  // FINLYNQ-264 Phase 1 (tier-1 — flagship tc-1 case): `delete_transfer`
  // removes BOTH legs (≥2 rows, irreversible), so it REQUIRES the
  // preview→confirmation-token two-step via the shared `withConfirmation`
  // middleware. A bare call reads both legs and returns
  // `{ preview, summary, confirmationToken }` WITHOUT deleting; passing the
  // token commits the identical `deleteTransferPair` body. The token payload
  // binds the resolved link_id so it can't be replayed against another pair.
  // Built ONCE; reused by the manage_transfers op=delete dispatcher + the
  // delete_transfer alias.
  const deleteTransferHandler = withConfirmation<{ linkId?: string; transactionId?: number; confirmation_token?: string }>(userId, {
      operation: "delete_transfer",
      // Payload binds the resolved identity — normalize the two inputs so the
      // same pair hashes identically whether the caller passed linkId or a leg
      // id at preview vs commit.
      tokenPayload: ({ linkId, transactionId }) => ({
        linkId: linkId ?? null,
        transactionId: transactionId ?? null,
      }),
      preview: async ({ linkId, transactionId }) => {
        if (linkId == null && transactionId == null) {
          throw new PreviewAbortError("Either linkId or transactionId is required");
        }
        // Resolve the pair's link_id (read-only) from either input.
        const seedRows = linkId != null
          ? await q(db, sql`SELECT link_id FROM transactions WHERE user_id = ${userId} AND link_id = ${linkId} LIMIT 1`)
          : await q(db, sql`SELECT link_id FROM transactions WHERE user_id = ${userId} AND id = ${transactionId}`);
        if (!seedRows.length || !seedRows[0].link_id) {
          throw new PreviewAbortError("No transfer pair found for the given linkId/transactionId");
        }
        const resolvedLinkId = String(seedRows[0].link_id);
        // Read both legs + their account names for the human-readable summary.
        const legRows = await q(db, sql`
          SELECT t.id, t.amount, t.currency, t.date, t.payee, a.name_ct AS account_ct
          FROM transactions t
          LEFT JOIN accounts a ON a.id = t.account_id
          WHERE t.user_id = ${userId} AND t.link_id = ${resolvedLinkId}
          ORDER BY t.amount
        `);
        const legs = legRows.map((r) => ({
          id: Number(r.id),
          amount: Number(r.amount),
          currency: r.currency,
          date: r.date,
          payee: dek ? (decryptField(dek, String(r.payee ?? "")) ?? "") : r.payee,
          account: r.account_ct && dek ? decryptField(dek, String(r.account_ct)) : null,
        }));
        return { linkId: resolvedLinkId, deletedCount: legs.length, legs };
      },
      commit: async ({ linkId, transactionId }) => {
        // Existing destructive body — verbatim. deleteTransferPair reverses
        // both legs' lots then single-statement DELETEs on link_id, and calls
        // invalidateUser itself.
        const result = await deleteTransferPair({ userId, linkId, transactionId });
        if (!result.ok) return err(result.message);
        return text({
          success: true,
          data: {
            linkId: result.linkId,
            deletedCount: result.deletedCount,
            message: `Transfer deleted (${result.deletedCount} rows)`,
          },
        });
      },
    });

  // ── consolidated tool: manage_transfers ───────
  registerManageTool(
    server,
    "manage_transfers",
    "Manage transfers between two of the user's accounts: `op` selects record / update / delete. record: create BOTH legs atomically (shared link_id; cash, cross-currency via `receivedAmount`, or in-kind via `holding`+`quantity`). update: change both legs of a pair (by linkId OR either leg's transactionId). delete: TWO-STEP — remove BOTH legs (preview + token, then commit). For brokerage moves use the portfolio_* tools.",
    z.discriminatedUnion("op", [
      z.object({
        op: z.literal("record"),
        fromAccount: z.string().optional().describe("Source account name or alias — fuzzy matched against name, exact on alias. PREFER `from_account_id` when known; rejects low-confidence matches. Required if `from_account_id` is not provided."),
        toAccount: z.string().optional().describe("Destination account name or alias. Same as fromAccount is allowed for intra-account in-kind rebalances when `holding`+`destHolding` are set; same-account cash-only transfers are rejected. PREFER `to_account_id`."),
        from_account_id: z.number().int().optional().describe("Source account FK (accounts.id). Exact routing. Wins over `fromAccount`."),
        to_account_id: z.number().int().optional().describe("Destination account FK (accounts.id). Exact routing. Wins over `toAccount`."),
        amount: z.number().nonnegative().describe("Cash amount sent, in the SOURCE account's currency. > 0 for cash; 0 only allowed with `holding`+`quantity` (pure in-kind)."),
        date: ymdDate.optional().describe("YYYY-MM-DD (default: today)"),
        receivedAmount: z.number().nonnegative().optional().describe("Cross-currency override: amount that landed in DESTINATION's currency. Locks FX to receivedAmount/amount. Ignored for same-currency."),
        holding: z.string().optional().describe("Source-side holding name for an in-kind transfer. MUST exist in fromAccount. Pair with `quantity`."),
        destHolding: z.string().optional().describe("Destination-side holding name. Defaults to `holding` (auto-created in toAccount). Set only when the destination uses a different label."),
        quantity: z.number().positive().optional().describe("Positive share count LEAVING source. Required when `holding` is set."),
        destQuantity: z.number().positive().optional().describe("Positive share count ARRIVING at destination. Defaults to `quantity`. Set when source/dest counts differ (split/merger)."),
        note: z.string().optional().describe("Optional note applied to BOTH legs"),
        tags: z.string().optional().describe("Optional comma-separated tags applied to BOTH legs"),
      }),
      z.object({
        op: z.literal("update"),
        linkId: z.string().optional().describe("UUID link_id shared by the pair. Either this OR transactionId is required."),
        transactionId: z.number().int().optional().describe("Any one transaction id from the pair; helper resolves the other side."),
        fromAccount: z.string().optional().describe("New source account name or alias (mistyped/unmatched is REFUSED; 2+ → ambiguous). Re-runs FX if currency changes. PREFER `from_account_id`."),
        toAccount: z.string().optional().describe("New destination account name or alias (mistyped/unmatched is REFUSED; 2+ → ambiguous). PREFER `to_account_id`."),
        from_account_id: z.number().int().positive().optional().describe("New source account FK — wins over the fuzzy `fromAccount` name."),
        to_account_id: z.number().int().positive().optional().describe("New destination account FK — wins over the fuzzy `toAccount` name."),
        amount: z.number().nonnegative().optional().describe("New amount sent (source currency); 0 only allowed when in-kind side is set."),
        date: ymdDate.optional().describe("New date (YYYY-MM-DD); applied to both legs."),
        receivedAmount: z.number().nonnegative().optional().describe("Cross-currency override; rebuilds the destination leg's amount + locked FX rate."),
        holding: z.string().optional().describe("(Re)bind the in-kind source-side to this holding name. Pair with `quantity`."),
        destHolding: z.string().optional().describe("Destination-side holding name. Defaults to `holding`. Use when destination uses a different label."),
        quantity: z.number().positive().optional().describe("Positive share count LEAVING source when (re)binding the in-kind side."),
        destQuantity: z.number().positive().optional().describe("Positive share count ARRIVING at destination. Defaults to `quantity`. Set when source/dest counts differ (split, merger)."),
        holdingClear: z.boolean().optional().describe("Set true to clear the in-kind side and turn the row back into a pure cash transfer."),
        note: z.string().optional().describe("New note applied to both legs."),
        tags: z.string().optional().describe("New tags applied to both legs."),
      }),
      z.object({
        op: z.literal("delete"),
        linkId: z.string().optional().describe("UUID link_id shared by the pair. Either this, transactionId, or id is required."),
        transactionId: z.number().int().optional().describe("Any one transaction id from the pair. `id` is an accepted alias (aligns with manage_transactions op=delete `id`); transactionId wins if both are passed."),
        id: z.number().int().optional().describe("Alias for transactionId — any one transaction id from the pair. Provided so the delete param matches manage_transactions op=delete `id`. transactionId wins if both are passed."),
        confirmation_token: z.string().optional().describe("Omit to preview both legs; pass the preview's token to commit. Single-use, 5-min TTL."),
      }),
    ]),
    async (input) => {
      switch (input.op) {
        case "record":
          return opTransferRecord(input);
        case "update":
          return opTransferUpdate(input);
        case "delete":
          // FINLYNQ-282: accept `id` as an alias for `transactionId` so the
          // delete param aligns with manage_transactions op=delete (`id`).
          // transactionId wins when both are supplied; the resolved value is
          // folded in before the withConfirmation two-step so the token
          // payload hashes identically at preview + commit.
          return deleteTransferHandler({
            linkId: input.linkId,
            transactionId: input.transactionId ?? input.id,
            confirmation_token: input.confirmation_token,
          });
      }
    },
  );





  // ── manage_splits op handlers (lifted VERBATIM) ────────────────────────────
  // FINLYNQ-263 phase 3 — list/add/update/delete/replace_splits folded into
  // manage_splits (op discriminator). Bodies byte-identical; old names stay
  // hidden aliases.
  async function opSplitList(args: { transaction_id: number }): Promise<ToolResult> {
      const { transaction_id } = args;
      const owner = await q(db, sql`SELECT id FROM transactions WHERE id = ${transaction_id} AND user_id = ${userId}`);
      if (!owner.length) return err(`Transaction #${transaction_id} not found`);
      // Stream D Phase 4: c.name + a.name dropped — read *_ct only.
      const rawSplits = await q(db, sql`
        SELECT s.id, s.transaction_id, s.category_id,
               c.name_ct AS category_name_ct,
               s.account_id, a.name_ct AS account_name_ct,
               s.amount, s.note, s.description, s.tags
        FROM transaction_splits s
        LEFT JOIN categories c ON c.id = s.category_id
        LEFT JOIN accounts a ON a.id = s.account_id
        WHERE s.transaction_id = ${transaction_id}
        ORDER BY s.id
      `);
      const rows: Row[] = rawSplits.map((r) => {
        const { category_name_ct, account_name_ct, ...rest } = r;
        return {
          ...rest,
          category_name: category_name_ct && dek ? decryptField(dek, category_name_ct) : null,
          account_name: account_name_ct && dek ? decryptField(dek, account_name_ct) : null,
        };
      });
      const decrypted = rows.map((r) => {
        if (!dek) return r;
        return {
          ...r,
          note: decryptField(dek, String(r.note ?? "")) ?? r.note,
          description: decryptField(dek, String(r.description ?? "")) ?? r.description,
          tags: decryptField(dek, String(r.tags ?? "")) ?? r.tags,
        };
      });
      return text({ success: true, data: decrypted });
  }

  // Split rows must add up to their transaction (2026-11-16): reports count a
  // split transaction through its rows. `amounts` is the set as it would be
  // after this write; an empty set (no splits) is always fine.
  async function splitSetRefusal(transactionId: number, amounts: number[]): Promise<string | null> {
    const parent = await q(db, sql`SELECT amount FROM transactions WHERE id = ${transactionId} AND user_id = ${userId}`);
    const m = splitMismatch(Number(parent[0]?.amount ?? 0), amounts);
    return m ? `${splitMismatchMessage(m)} Use op:"replace" to set every split row at once.` : null;
  }

  async function currentSplitAmounts(transactionId: number): Promise<Array<{ id: number; amount: number }>> {
    const rows = await q(db, sql`SELECT id, amount FROM transaction_splits WHERE transaction_id = ${transactionId}`);
    return rows.map((r) => ({ id: Number(r.id), amount: Number(r.amount) }));
  }

  async function opSplitAdd(args: {
    transaction_id: number;
    category_id?: number;
    account_id?: number;
    amount: number;
    note?: string;
    description?: string;
    tags?: string;
  }): Promise<ToolResult> {
      const { transaction_id, category_id, account_id, amount, note, description, tags } = args;
      const owner = await q(db, sql`SELECT id FROM transactions WHERE id = ${transaction_id} AND user_id = ${userId}`);
      if (!owner.length) return err(`Transaction #${transaction_id} not found`);
      const existing = await currentSplitAmounts(transaction_id);
      const refusal = await splitSetRefusal(transaction_id, [...existing.map((r) => r.amount), amount]);
      if (refusal) return err(refusal);

      const encNote = dek ? encryptField(dek, note ?? "") : (note ?? "");
      const encDesc = dek ? encryptField(dek, description ?? "") : (description ?? "");
      const encTags = dek ? encryptField(dek, tags ?? "") : (tags ?? "");

      const result = await q(db, sql`
        INSERT INTO transaction_splits (transaction_id, category_id, account_id, amount, note, description, tags)
        VALUES (${transaction_id}, ${category_id ?? null}, ${account_id ?? null}, ${amount}, ${encNote}, ${encDesc}, ${encTags})
        RETURNING id
      `);
      invalidateUserTxCache(userId);
      return text({ success: true, data: { id: Number(result[0]?.id), message: `Split added to txn #${transaction_id}` } });
  }

  async function opSplitUpdate(args: {
    split_id: number;
    category_id?: number | null;
    account_id?: number | null;
    amount?: number;
    note?: string;
    description?: string;
    tags?: string;
  }): Promise<ToolResult> {
      const { split_id, category_id, account_id, amount, note, description, tags } = args;
      // Ownership: split → txn → user
      const owner = await q(db, sql`
        SELECT s.id, s.transaction_id FROM transaction_splits s
        JOIN transactions t ON t.id = s.transaction_id
        WHERE s.id = ${split_id} AND t.user_id = ${userId}
      `);
      if (!owner.length) return err(`Split #${split_id} not found`);
      if (amount !== undefined) {
        const txId = Number(owner[0].transaction_id);
        const next = (await currentSplitAmounts(txId)).map((r) => (r.id === split_id ? amount : r.amount));
        const refusal = await splitSetRefusal(txId, next);
        if (refusal) return err(refusal);
      }

      const updates: ReturnType<typeof sql>[] = [];
      if (category_id !== undefined) updates.push(sql`category_id = ${category_id}`);
      if (account_id !== undefined) updates.push(sql`account_id = ${account_id}`);
      if (amount !== undefined) updates.push(sql`amount = ${amount}`);
      if (note !== undefined) {
        const v = dek ? encryptField(dek, note) : note;
        updates.push(sql`note = ${v}`);
      }
      if (description !== undefined) {
        const v = dek ? encryptField(dek, description) : description;
        updates.push(sql`description = ${v}`);
      }
      if (tags !== undefined) {
        const v = dek ? encryptField(dek, tags) : tags;
        updates.push(sql`tags = ${v}`);
      }
      if (!updates.length) return err("No fields to update");

      await db.execute(sql`UPDATE transaction_splits SET ${sql.join(updates, sql`, `)} WHERE id = ${split_id}`);
      invalidateUserTxCache(userId);
      return text({ success: true, data: { id: split_id, message: `Split #${split_id} updated (${updates.length} field(s))` } });
  }

  // FINLYNQ-264 Phase 2 (tier-2): OPTIONAL `expected` amount echo — the
  // round-trip-free hallucinated-id guard. A split carries no payee, so only
  // `amount` is echoable. Omitting `expected` still deletes (back-compat).
  async function opSplitDelete(args: {
    split_id: number;
    expected?: { amount?: number };
  }): Promise<ToolResult> {
      const { split_id, expected } = args;
      const owner = await q(db, sql`
        SELECT s.id, s.amount, s.transaction_id FROM transaction_splits s
        JOIN transactions t ON t.id = s.transaction_id
        WHERE s.id = ${split_id} AND t.user_id = ${userId}
      `);
      if (!owner.length) return err(`Split #${split_id} not found`);
      const mismatch = checkExpectedEcho(expected, { amount: Number(owner[0].amount) }, `split #${split_id}`);
      if (mismatch) return err(mismatch);
      {
        const txId = Number(owner[0].transaction_id);
        const remaining = (await currentSplitAmounts(txId)).filter((r) => r.id !== split_id).map((r) => r.amount);
        const refusal = await splitSetRefusal(txId, remaining);
        if (refusal) return err(refusal);
      }
      await db.execute(sql`DELETE FROM transaction_splits WHERE id = ${split_id}`);
      invalidateUserTxCache(userId);
      return text({ success: true, data: { id: split_id, message: `Split #${split_id} deleted` } });
  }

  async function opSplitReplace(args: {
    transaction_id: number;
    splits: Array<{
      category_id?: number | null;
      account_id?: number | null;
      amount: number;
      note?: string;
      description?: string;
      tags?: string;
    }>;
  }): Promise<ToolResult> {
      const { transaction_id, splits } = args;
      const owner = await q(db, sql`SELECT id, amount FROM transactions WHERE id = ${transaction_id} AND user_id = ${userId}`);
      if (!owner.length) return err(`Transaction #${transaction_id} not found`);
      const sumMismatch = splitMismatch(Number(owner[0].amount), splits.map((x) => Number(x.amount)));
      if (sumMismatch) return err(splitMismatchMessage(sumMismatch));

      // Delete + bulk insert. Not wrapped in a transaction — Drizzle's execute
      // is per-statement here. Risk window is small; if the insert fails the
      // user ends up with zero splits and can retry. Accept for now.
      await db.execute(sql`DELETE FROM transaction_splits WHERE transaction_id = ${transaction_id}`);
      const insertedIds: number[] = [];
      for (const s of splits) {
        const encNote = dek ? encryptField(dek, s.note ?? "") : (s.note ?? "");
        const encDesc = dek ? encryptField(dek, s.description ?? "") : (s.description ?? "");
        const encTags = dek ? encryptField(dek, s.tags ?? "") : (s.tags ?? "");
        const r = await q(db, sql`
          INSERT INTO transaction_splits (transaction_id, category_id, account_id, amount, note, description, tags)
          VALUES (${transaction_id}, ${s.category_id ?? null}, ${s.account_id ?? null}, ${s.amount}, ${encNote}, ${encDesc}, ${encTags})
          RETURNING id
        `);
        insertedIds.push(Number(r[0]?.id));
      }
      invalidateUserTxCache(userId);
      return text({ success: true, data: { transactionId: transaction_id, replacedWith: insertedIds.length, splitIds: insertedIds } });
  }

  // ── consolidated tool: manage_splits ──────────
  registerManageTool(
    server,
    "manage_splits",
    "Manage transaction splits: `op` selects list / add / update / delete / replace. list: all splits for a transaction. add: one split. update: change a split's fields by id. delete: remove a split by id (optional `expected.amount` echo guards a mis-copied id). replace: atomically replace ALL splits on a transaction. Split rows carry the transaction's sign and must add up to it (±$0.01) after every write, so add/update/delete are refused when they would leave them unbalanced; use replace to set several rows at once. Reports count a split transaction by its split rows' categories.",
    z.discriminatedUnion("op", [
      z.object({
        op: z.literal("list"),
        transaction_id: z.number().describe("Parent transaction id"),
      }),
      z.object({
        op: z.literal("add"),
        transaction_id: z.number().describe("Parent transaction id"),
        category_id: z.number().optional().describe("Category id (split into this category)"),
        account_id: z.number().optional().describe("Account id (rare — override parent account)"),
        amount: z.number().describe("Split amount (same sign convention as parent)"),
        note: z.string().optional(),
        description: z.string().optional(),
        tags: z.string().optional(),
      }),
      z.object({
        op: z.literal("update"),
        split_id: z.number().describe("Split id"),
        category_id: z.number().nullable().optional(),
        account_id: z.number().nullable().optional(),
        amount: z.number().optional(),
        note: z.string().optional(),
        description: z.string().optional(),
        tags: z.string().optional(),
      }),
      z.object({
        op: z.literal("delete"),
        split_id: z.number().describe("Split id"),
        expected: z.object({
          amount: z.number().optional().describe("The amount you believe this split has (±0.01)."),
        }).optional().describe("Optional row-content echo. If present and it doesn't match the stored split, the delete is refused."),
      }),
      z.object({
        op: z.literal("replace"),
        transaction_id: z.number().describe("Parent transaction id"),
        splits: z.array(z.object({
          category_id: z.number().nullable().optional(),
          account_id: z.number().nullable().optional(),
          amount: z.number(),
          note: z.string().optional(),
          description: z.string().optional(),
          tags: z.string().optional(),
        })).min(1).describe("New set of splits (replaces all existing)"),
      }),
    ]),
    async (input) => {
      switch (input.op) {
        case "list":
          return opSplitList(input);
        case "add":
          return opSplitAdd(input);
        case "update":
          return opSplitUpdate(input);
        case "delete":
          return opSplitDelete(input);
        case "replace":
          return opSplitReplace(input);
      }
    },
  );



  // ─── Wave 2: bulk edit + detect_subscriptions + upload flow ────────────────

  // FINLYNQ-274: the note carried on a zero-match preview (no rows matched the
  // filter). Single-sourced so all three bulk families use the same wording.
  const NO_MATCH_NOTE = "No rows matched; nothing to confirm.";

  // Zod schema for the filter shape used by preview_bulk_*. Mirrors the logic
  // supported by /api/transactions/bulk but extended with range filters so
  // Claude doesn't have to fetch ids first.
  const bulkFilterSchema = z.object({
    ids: z.array(z.number()).optional().describe("Explicit transaction ids"),
    start_date: ymdDate.optional().describe("YYYY-MM-DD inclusive"),
    end_date: ymdDate.optional().describe("YYYY-MM-DD inclusive"),
    category_id: z.number().nullable().optional().describe("Exact category id (null matches uncategorized)"),
    account_id: z.number().optional().describe("Exact account id"),
    payee_match: z.string().optional().describe("Substring match against plaintext payee (case-insensitive)"),
  }).describe("Filter — at least one field required");

  type BulkFilter = z.infer<typeof bulkFilterSchema>;

  // Issue #61: `.strict()` so unknown keys (e.g. `quantitiy` typos) fail loudly
  // at validation time instead of silently no-op'ing. The previous behavior
  // stripped unknown keys → call returned `updated: N` while no rows actually
  // changed (real-world fallout: 13 IBKR Joint transactions stuck mis-categorized
  // because `bulk_update changes: { category: "Credit Interest" }` resolved to
  // an empty change set under the OLD schema and reported success).
  //
  // NEW HTTP-only fields: `category` (name → category_id), `quantity` (nullable),
  // `portfolioHoldingId` (FK), `portfolioHolding` (name/ticker → FK). These all
  // resolve through the same strict-resolver pattern used by record_transaction
  // / update_transaction. Stdio's bulkChangesSchema mirrors only `category` —
  // stdio has no holding/quantity plumbing (see record_transaction stdio
  // carve-out).
  const bulkChangesSchema = z.object({
    category_id: z.number().nullable().optional(),
    category: z.string().optional().describe("Category name (resolved server-side via the strict resolver — exact / startsWith / token-overlapping substring). Errors with 'did you mean …?' on ambiguous matches."),
    account_id: z.number().optional(),
    // Issue #213 — date validation runs in `resolveBulkChanges` (not the
    // schema) so a single bad date surfaces in `unappliedChanges` rather
    // than collapsing the whole zod parse. When `date` is the ONLY
    // requested change AND it fails, no confirmation token is issued.
    date: z.string().optional().describe("YYYY-MM-DD calendar date. Invalid values are dropped and surfaced via `unappliedChanges`; never silently committed."),
    note: z.string().optional(),
    payee: z.string().optional(),
    is_business: z.number().optional().describe("0 or 1"),
    quantity: z.number().nullable().optional().describe("Share/unit count for portfolio rows. null clears the column."),
    portfolioHoldingId: z.number().int().optional().describe("Portfolio holding FK (ownership-checked)."),
    portfolioHolding: z.string().optional().describe("Holding name OR ticker symbol — resolved via the same lookup-only helper used by record_transaction (no auto-create)."),
    tags: z.object({
      mode: z.enum(["append", "replace", "remove"]),
      value: z.string(),
    }).optional().describe("Tag edit. mode=replace overwrites, append adds if not present, remove strips exact matches"),
  }).strict();

  type BulkChanges = z.infer<typeof bulkChangesSchema>;

  /**
   * Issue #61: post-resolution change set written to the DB. The resolver
   * collapses {category}→category_id and {portfolioHolding}→portfolioHoldingId
   * before commit, so commitBulkUpdate only deals with FK ints. `unapplied[]`
   * surfaces every requested change that didn't make it (missing category,
   * disagreement, etc.) so previews never silently no-op.
   */
  type ResolvedChanges = {
    category_id?: number | null;
    account_id?: number;
    date?: string;
    note?: string;
    payee?: string;
    is_business?: number;
    quantity?: number | null;
    portfolioHoldingId?: number;
    tags?: { mode: "append" | "replace" | "remove"; value: string };
    /**
     * Issue #93: when `category` (name) resolved successfully, carry the
     * resolved display name through so `applyChangesToRow` can re-hydrate
     * `sampleAfter.category` for preview fidelity. Not written to the DB.
     */
    category_name?: string;
  };
  /**
   * Issue #93: preview/execute responses surface every requested change that
   * failed to resolve. `field` is the key the caller passed (e.g. "category",
   * "portfolioHolding"); `requestedValue` is the value they sent so callers
   * don't have to regex the reason string to recover what they tried.
   */
  type UnappliedChange = { field: string; requestedValue: unknown; reason: string };

  /**
   * Resolve a bulk filter to a list of transaction ids owned by the user.
   * Payee match is the only one that needs decryption — everything else is SQL.
   * Hard cap at 10k ids to keep preview/execute payloads tractable.
   */
  async function resolveFilterToIds(filter: BulkFilter): Promise<number[]> {
    const hasAny =
      (filter.ids && filter.ids.length > 0) ||
      filter.start_date !== undefined ||
      filter.end_date !== undefined ||
      filter.category_id !== undefined ||
      filter.account_id !== undefined ||
      (filter.payee_match !== undefined && filter.payee_match !== "");
    if (!hasAny) throw new Error("At least one filter field is required");

    const whereParts: ReturnType<typeof sql>[] = [sql`user_id = ${userId}`];
    if (filter.ids && filter.ids.length > 0) {
      const safeIds = filter.ids.map((n) => Number(n)).filter((n) => Number.isFinite(n));
      if (safeIds.length === 0) return [];
      // Defense-in-depth: parameterized ANY(ARRAY[...]::int[]) instead of
      // hand-rolled CSV (low finding, SECURITY_REVIEW 2026-05-06).
      const safeIdsExpr = sql.join(safeIds.map((id) => sql`${id}`), sql`, `);
      whereParts.push(sql`id = ANY(ARRAY[${safeIdsExpr}]::int[])`);
    }
    if (filter.start_date) whereParts.push(sql`date >= ${filter.start_date}`);
    if (filter.end_date) whereParts.push(sql`date <= ${filter.end_date}`);
    if (filter.category_id === null) whereParts.push(sql`category_id IS NULL`);
    else if (filter.category_id !== undefined) whereParts.push(sql`category_id = ${filter.category_id}`);
    if (filter.account_id !== undefined) whereParts.push(sql`account_id = ${filter.account_id}`);

    const rows = await q(db, sql`
      SELECT id, payee FROM transactions
      WHERE ${sql.join(whereParts, sql` AND `)}
      ORDER BY date DESC, id DESC
      LIMIT 10000
    `);

    if (!filter.payee_match) return rows.map((r) => Number(r.id));

    const needle = filter.payee_match.toLowerCase();
    const out: number[] = [];
    for (const r of rows) {
      const plain = dek ? (decryptField(dek, String(r.payee ?? "")) ?? "") : String(r.payee ?? "");
      if (plain.toLowerCase().includes(needle)) out.push(Number(r.id));
    }
    return out;
  }

  /**
   * Issue #61: resolve names → ids and ownership-check FKs BEFORE preview/commit.
   * Returns `{ resolved, unapplied[], error? }`:
   *   - `resolved` is the post-resolution change set safe to write.
   *   - `unapplied[]` lists every requested key that couldn't resolve (e.g.
   *     category not found, holding ambiguous). The preview surfaces this so
   *     callers don't see "updated: N" with nothing changed.
   *   - `error` is non-null on hard conflicts (id-vs-name disagreement) — the
   *     whole call must fail rather than partial-write.
   */
  async function resolveBulkChanges(
    changes: BulkChanges,
  ): Promise<{ resolved: ResolvedChanges; unapplied: UnappliedChange[]; error?: string }> {
    const resolved: ResolvedChanges = {};
    const unapplied: UnappliedChange[] = [];

    // Carry over the trivially-passthrough fields. category_id is reused below
    // when resolving `category` (id wins on conflict).
    if (changes.category_id !== undefined) resolved.category_id = changes.category_id;
    if (changes.account_id !== undefined) resolved.account_id = changes.account_id;
    // Issue #213 — date validation gate. A bad date NEVER lands in
    // `resolved.date` (commitBulkUpdate writes unconditionally when the
    // key is present), and is surfaced to the caller via `unappliedChanges`.
    // The previous schema-level `z.string().optional()` accepted garbage
    // verbatim; `preview_bulk_update({ changes: { date: 'not-a-date' } })`
    // returned a confirmation token whose `execute_bulk_update` would
    // silently corrupt every matched row.
    if (changes.date !== undefined) {
      if (parseYmdSafe(changes.date) === null) {
        unapplied.push({
          field: "date",
          requestedValue: changes.date,
          reason: `Invalid date "${changes.date}" — expected YYYY-MM-DD calendar date.`,
        });
      } else {
        resolved.date = changes.date;
      }
    }
    if (changes.note !== undefined) resolved.note = changes.note;
    if (changes.payee !== undefined) resolved.payee = changes.payee;
    if (changes.is_business !== undefined) resolved.is_business = changes.is_business;
    if (changes.quantity !== undefined) resolved.quantity = changes.quantity;
    if (changes.tags !== undefined) resolved.tags = changes.tags;

    // ── category (name) ──────────────────────────────────────────────────
    if (changes.category !== undefined) {
      const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
      const allCats = decryptNameish(rawCats, dek);
      const r = resolveCategoryStrict(changes.category, allCats);
      if (!r.ok) {
        if (r.reason === "ambiguous") {
          unapplied.push({
            field: "category",
            requestedValue: changes.category,
            reason: `Category "${changes.category}" is ambiguous (matches ${r.candidates.length} categories). Did you mean: ${suggestionList(changes.category, allCats)}? Pass category_id to disambiguate.`,
          });
        } else if (r.reason === "low_confidence") {
          unapplied.push({
            field: "category",
            requestedValue: changes.category,
            reason: `Category "${changes.category}" did not match strongly — did you mean "${r.suggestion.name}" (id=${Number(r.suggestion.id)})?`,
          });
        } else {
          // Issue #211 Bug e: top-N suggestions only (was full inventory).
          unapplied.push({
            field: "category",
            requestedValue: changes.category,
            reason: `Category "${changes.category}" not found. Did you mean: ${suggestionList(changes.category, allCats)}?`,
          });
        }
      } else {
        const resolvedId = Number(r.category.id);
        if (changes.category_id !== undefined && changes.category_id !== null && changes.category_id !== resolvedId) {
          return {
            resolved,
            unapplied,
            error: `category "${changes.category}" resolves to id=${resolvedId}, but category_id=${changes.category_id} disagrees. Pass only one, or make them match.`,
          };
        }
        resolved.category_id = resolvedId;
        // Issue #93: thread the resolved display name through so
        // `applyChangesToRow` can re-hydrate `sampleAfter.category`.
        resolved.category_name = String(r.category.name ?? "");
      }
    }

    // ── portfolioHoldingId (FK) ──────────────────────────────────────────
    if (changes.portfolioHoldingId !== undefined) {
      const ownsHolding = await q(db, sql`
        SELECT 1 AS ok FROM portfolio_holdings WHERE id = ${changes.portfolioHoldingId} AND user_id = ${userId}
      `);
      if (!ownsHolding.length) {
        return {
          resolved,
          unapplied,
          error: `Portfolio holding #${changes.portfolioHoldingId} not found or not owned by you.`,
        };
      }
      resolved.portfolioHoldingId = changes.portfolioHoldingId;
    }

    // ── portfolioHolding (name/ticker) ───────────────────────────────────
    // Lookup-only — never auto-creates. Cross-account scope: holding lookup
    // is unscoped here because bulk_update may target rows across accounts;
    // ambiguous matches push to `unapplied` rather than rejecting outright.
    if (changes.portfolioHolding !== undefined) {
      const r = await resolvePortfolioHoldingByName(db, userId, changes.portfolioHolding, dek);
      if (!r.ok) {
        unapplied.push({
          field: "portfolioHolding",
          requestedValue: changes.portfolioHolding,
          reason: r.error,
        });
      } else {
        if (resolved.portfolioHoldingId !== undefined && resolved.portfolioHoldingId !== r.id) {
          return {
            resolved,
            unapplied,
            error: `portfolioHolding "${changes.portfolioHolding}" resolves to id=${r.id}, but portfolioHoldingId=${resolved.portfolioHoldingId} disagrees. Pass only one, or make them match.`,
          };
        }
        resolved.portfolioHoldingId = r.id;
      }
    }

    return { resolved, unapplied };
  }

  /** Apply in-memory `resolved` changes to a decrypted row for preview sampleAfter. */
  function applyChangesToRow(row: Record<string, unknown>, resolved: ResolvedChanges): Record<string, unknown> {
    const out = { ...row };
    if (resolved.category_id !== undefined) out.category_id = resolved.category_id;
    // Issue #93: when `category` (name) resolved, re-hydrate the joined
    // category display name so `sampleAfter.category` reflects the new
    // category instead of stale-looking like the old one. Resolution writes
    // `resolved.category_name` only when the name branch succeeded; absent
    // for `category_id`-only callers (we keep the existing joined name for
    // those — preview is only enriched, never broken).
    if (resolved.category_name !== undefined) out.category = resolved.category_name;
    if (resolved.account_id !== undefined) out.account_id = resolved.account_id;
    if (resolved.date !== undefined) out.date = resolved.date;
    if (resolved.note !== undefined) out.note = resolved.note;
    if (resolved.payee !== undefined) out.payee = resolved.payee;
    if (resolved.is_business !== undefined) out.is_business = resolved.is_business;
    if (resolved.quantity !== undefined) out.quantity = resolved.quantity;
    if (resolved.portfolioHoldingId !== undefined) out.portfolio_holding_id = resolved.portfolioHoldingId;
    if (resolved.tags !== undefined) {
      const current = String(out.tags ?? "");
      const currentSet = new Set(current.split(",").map((s) => s.trim()).filter(Boolean));
      const tokens = resolved.tags.value.split(",").map((s) => s.trim()).filter(Boolean);
      if (resolved.tags.mode === "replace") {
        out.tags = tokens.join(",");
      } else if (resolved.tags.mode === "append") {
        for (const t of tokens) currentSet.add(t);
        out.tags = Array.from(currentSet).join(",");
      } else {
        for (const t of tokens) currentSet.delete(t);
        out.tags = Array.from(currentSet).join(",");
      }
    }
    return out;
  }

  /**
   * Shared preview helper — resolves ids + samples before/after. Issue #61:
   * the resolver is called HERE (not in the tool wrapper) so the sample
   * `after` rows reflect the post-resolution change set, AND the response
   * carries `unappliedChanges` so a caller can see "category resolution
   * failed" without ever seeing a `success: true, updated: N` lie. The
   * confirmation token signs the ORIGINAL `changes` payload (not the
   * resolved one) so the same payload round-trips between preview/execute.
   */
  async function previewBulk(filter: BulkFilter, changes: BulkChanges, op: string) {
    const ids = await resolveFilterToIds(filter);

    // Resolve names → ids up front; surface conflicts as a hard error.
    const { resolved, unapplied, error } = await resolveBulkChanges(changes);
    if (error) throw new Error(error);

    if (ids.length === 0) {
      // FINLYNQ-274: a zero-match preview mints NO token. Omit the
      // `confirmationToken` key entirely (the tool wrappers spread it
      // conditionally) and carry an explanatory `note` so an agent doesn't
      // thread an empty string into execute_bulk_* and get `malformed`.
      return {
        affectedCount: 0,
        sampleBefore: [],
        sampleAfter: [],
        unappliedChanges: unapplied,
        ids: [],
        note: NO_MATCH_NOTE,
      };
    }

    const sampleIds = ids.slice(0, 10);
    // Stream D Phase 4: a.name + c.name dropped — read *_ct only.
    // Defense-in-depth: parameterized ANY(ARRAY[...]::int[]) instead of CSV.
    const sampleIdsExpr = sql.join(sampleIds.map((id) => sql`${Number(id)}`), sql`, `);
    const rawRows = await q(db, sql`
      SELECT t.id, t.date, t.account_id, a.name_ct AS account_ct,
             t.category_id, c.name_ct AS category_ct,
             t.currency, t.amount, t.payee, t.note, t.tags, t.is_business,
             t.quantity, t.portfolio_holding_id
      FROM transactions t
      LEFT JOIN accounts a ON t.account_id = a.id
      LEFT JOIN categories c ON t.category_id = c.id
      WHERE t.id = ANY(ARRAY[${sampleIdsExpr}]::int[]) AND t.user_id = ${userId}
      ORDER BY t.id
    `);
    const rows = rawRows.map((r) => {
      const { account_ct, category_ct, ...rest } = r;
      return {
        ...rest,
        account: account_ct && dek ? decryptField(dek, account_ct) : null,
        category: category_ct && dek ? decryptField(dek, category_ct) : null,
      };
    });
    const before = rows.map((r) => decryptTxRowFields(dek, r as Record<string, unknown>));
    const after = before.map((r) => applyChangesToRow(r, resolved));
    // Issue #213 — refuse to mint a confirmation token when every requested
    // change failed to resolve. Without this gate, `preview_bulk_update`
    // accepted `changes: { date: 'not-a-date' }`, the date dropped out at
    // resolveBulkChanges, but a token still signed the (now-empty) update
    // and `execute_bulk_update` would silently bump `updated_at` on every
    // matched row. `category_name` is preview-only metadata; ignore it
    // here — the same logic already excludes it in `commitBulkUpdate`.
    const writableKeys = (Object.keys(resolved) as Array<keyof typeof resolved>).filter(
      (k) => k !== "category_name",
    );
    if (writableKeys.length === 0 && unapplied.length > 0) {
      return {
        affectedCount: ids.length,
        sampleBefore: before,
        sampleAfter: after,
        unappliedChanges: unapplied,
        ids: [],
        confirmationToken: "",
      };
    }
    // The token payload encodes the resolved ids — not the filter — so Claude
    // can't widen the scope between preview and execute. We sign the
    // user-supplied `changes` (not the resolved form) so the execute caller
    // can pass the same payload back unchanged; execute re-runs resolution.
    const token = signPreviewToken(userId, op, { ids, changes });
    return { affectedCount: ids.length, sampleBefore: before, sampleAfter: after, unappliedChanges: unapplied, ids, confirmationToken: token };
  }

  /**
   * Commit a bulk update to the resolved ids. Takes the POST-resolution
   * `ResolvedChanges` shape (issue #61) so name → id resolution is centralized
   * upstream and this function only ever sees FK ints.
   *
   * Issue #28 audit-trio invariant: every UPDATE here bumps `updated_at = NOW()`.
   * `source` is INSERT-only and never modified — adding a `source = 'X'` clause
   * to any branch in this function is wrong.
   */
  async function commitBulkUpdate(ids: number[], resolved: ResolvedChanges): Promise<number> {
    if (ids.length === 0) return 0;
    // MCP-M1 (2026-07-30) — stamp the PRE-update position so an account/date
    // move dirties the day the rows LEFT; the post-update stamp is at the end
    // of this function. Web PUT does the same pair.
    await stampSnapshotDirtyForTxIds(userId, ids);
    // Defense-in-depth (low finding, SECURITY_REVIEW 2026-05-06): use a
    // parameterized `ANY(ARRAY[...]::int[])` predicate rather than a hand-built
    // CSV. Number() coercion above keeps the input safe today; this swap
    // removes the fragile pattern from the call sites.
    const idsExpr = sql.join(ids.map((n) => sql`${Number(n)}`), sql`, `);
    const idMatch = sql`id = ANY(ARRAY[${idsExpr}]::int[])`;

    // Per-field updates: keeps the SQL simple + parameterized, and lets us
    // encrypt payee / note / tags when a DEK is present.
    if (resolved.category_id !== undefined) {
      await db.execute(sql`UPDATE transactions SET category_id = ${resolved.category_id}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.account_id !== undefined) {
      await db.execute(sql`UPDATE transactions SET account_id = ${resolved.account_id}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.date !== undefined) {
      await db.execute(sql`UPDATE transactions SET date = ${resolved.date}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.is_business !== undefined) {
      await db.execute(sql`UPDATE transactions SET is_business = ${resolved.is_business}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.payee !== undefined) {
      const v = dek ? encryptField(dek, resolved.payee) : resolved.payee;
      await db.execute(sql`UPDATE transactions SET payee = ${v}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.note !== undefined) {
      const v = dek ? encryptField(dek, resolved.note) : resolved.note;
      await db.execute(sql`UPDATE transactions SET note = ${v}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.quantity !== undefined) {
      // Issue #61: `null` clears the column; numeric writes go through directly.
      // Source-stamping rule (issue #28): `source` is INSERT-only — never set here.
      await db.execute(sql`UPDATE transactions SET quantity = ${resolved.quantity}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.portfolioHoldingId !== undefined) {
      // Ownership pre-checked at resolveBulkChanges time. Audit invariant:
      // bumps updated_at; never touches `source`.
      await db.execute(sql`UPDATE transactions SET portfolio_holding_id = ${resolved.portfolioHoldingId}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
    }
    if (resolved.tags !== undefined) {
      // Tag edits need per-row merging when mode != replace (because each row
      // carries different existing tags). Fetch the current tags, decrypt,
      // mutate, re-encrypt, write row-by-row. For replace we can write once.
      if (resolved.tags.mode === "replace") {
        const v = dek ? encryptField(dek, resolved.tags.value) : resolved.tags.value;
        await db.execute(sql`UPDATE transactions SET tags = ${v}, updated_at = NOW() WHERE ${idMatch} AND user_id = ${userId}`);
      } else {
        const rows = await q(db, sql`SELECT id, tags FROM transactions WHERE ${idMatch} AND user_id = ${userId}`);
        const tokens = resolved.tags.value.split(",").map((s) => s.trim()).filter(Boolean);
        for (const r of rows) {
          const plain = dek ? (decryptField(dek, String(r.tags ?? "")) ?? "") : String(r.tags ?? "");
          const set = new Set(plain.split(",").map((s) => s.trim()).filter(Boolean));
          if (resolved.tags.mode === "append") {
            for (const t of tokens) set.add(t);
          } else {
            for (const t of tokens) set.delete(t);
          }
          const next = Array.from(set).join(",");
          const v = dek ? encryptField(dek, next) : next;
          await db.execute(sql`UPDATE transactions SET tags = ${v}, updated_at = NOW() WHERE id = ${Number(r.id)} AND user_id = ${userId}`);
        }
      }
    }
    // Post-update stamp — the row's NEW (account, date) position.
    await stampSnapshotDirtyForTxIds(userId, ids);
    return ids.length;
  }

  // ── preview_bulk_update ────────────────────────────────────────────────────
  // Issue #61: schema accepts `category` (name), `quantity`, `portfolioHoldingId`,
  // `portfolioHolding` in addition to the original surface. Unknown keys fail
  // strictly (no more silent no-ops). Response includes `unappliedChanges` so
  // a caller seeing identical sampleBefore/sampleAfter knows WHY.
  server.tool(
    "preview_bulk_update",
    "Preview a bulk update over transactions matching `filter`. Returns affected count, before/after samples, an `unappliedChanges` array, and a confirmationToken (5-min TTL) for execute_bulk_update. Each `unappliedChanges` entry is `{ field, requestedValue, reason }` — `field` is the change key (e.g. \"category\"), `requestedValue` is the value you sent, `reason` explains the failure. `sampleAfter.category` reflects the resolved category display name when `category` (name) resolved. Accepted `changes` keys: category_id, category (name), account_id, date, note, payee, is_business (0/1), quantity (null clears), portfolioHoldingId, portfolioHolding (name/ticker), tags ({ mode: append|replace|remove, value }). Unknown keys fail with a 400.",
    {
      filter: bulkFilterSchema,
      changes: bulkChangesSchema,
    },
    async ({ filter, changes }) => {
      try {
        const { affectedCount, sampleBefore, sampleAfter, unappliedChanges, confirmationToken, note } = await previewBulk(filter, changes, "bulk_update");
        // FINLYNQ-274: omit `confirmationToken` when it wasn't minted (zero
        // match); carry `note` when present. `>0`-match path is byte-identical.
        return text({ success: true, data: {
          affectedCount, sampleBefore, sampleAfter, unappliedChanges,
          ...(confirmationToken != null ? { confirmationToken } : {}),
          ...(note != null ? { note } : {}),
        } });
      } catch (e) {
        return err(String(e instanceof Error ? e.message : e));
      }
    }
  );


  // ── execute_bulk_update ────────────────────────────────────────────────────
  // Issue #61: re-runs name→id resolution and refuses to commit when the
  // resolved set has zero applicable changes (so a failed `category` lookup
  // can no longer report `updated: N` while writing nothing).
  server.tool(
    "execute_bulk_update",
    "Commit a bulk update. Must be preceded by preview_bulk_update; the same filter+changes must be passed. Returns `{ updated, unappliedChanges }` where each `unappliedChanges` entry is `{ field, requestedValue, reason }`. Accepted `changes` keys: category_id, category (name), account_id, date, note, payee, is_business (0/1), quantity (null clears), portfolioHoldingId, portfolioHolding (name/ticker), tags. Unknown keys fail. Aborts (no commit) when ALL requested changes failed to resolve.",
    {
      filter: bulkFilterSchema,
      changes: bulkChangesSchema,
      confirmation_token: z.string().describe("Token returned by preview_bulk_update"),
    },
    async ({ filter, changes, confirmation_token }) => {
      try {
        const ids = await resolveFilterToIds(filter);
        const check = verifyPreviewToken(confirmation_token, userId, "bulk_update", { ids, changes });
        if (!check.valid) return err(renderTokenError(check, "preview_bulk_update"));

        // Issue #61: resolve names → ids HERE so the commit only ever writes
        // FK ints. Refuse hard conflicts (id-vs-name disagreement). Refuse if
        // the resolved set is empty — silently committing zero changes was
        // the root failure mode this issue targets.
        const { resolved, unapplied, error } = await resolveBulkChanges(changes);
        if (error) return err(error);
        const requestedKeys = Object.keys(changes);
        // Issue #93: `category_name` is preview-only metadata, not a DB
        // column. Don't count it as an "applied change" when deciding whether
        // to abort — otherwise a resolved category name would let the abort
        // guard pass even if every other requested change failed. (It can't
        // happen today because `category_name` is only set alongside
        // `category_id`, but be defensive.)
        const resolvedKeys = Object.keys(resolved).filter((k) => k !== "category_name");
        if (requestedKeys.length > 0 && resolvedKeys.length === 0) {
          return err(`No changes could be applied. Resolution failures: ${unapplied.map(u => `${u.field}: ${u.reason}`).join(" | ")}`);
        }

        const n = await commitBulkUpdate(ids, resolved);
        if (n > 0) invalidateUserTxCache(userId);
        return text({ success: true, data: { updated: n, unappliedChanges: unapplied } });
      } catch (e) {
        return err(String(e instanceof Error ? e.message : e));
      }
    }
  );


  // ── preview_bulk_delete ────────────────────────────────────────────────────
  server.tool(
    "preview_bulk_delete",
    "Preview a bulk delete. Returns affected count, sample rows, and a confirmationToken (5-min TTL) for execute_bulk_delete.",
    { filter: bulkFilterSchema },
    async ({ filter }) => {
      try {
        const ids = await resolveFilterToIds(filter);
        if (ids.length === 0) {
          // FINLYNQ-274: a zero-match preview mints NO token. Omit the
          // `confirmationToken` key entirely + carry an explanatory note so an
          // agent doesn't thread an empty string into execute_bulk_delete.
          return text({ success: true, data: { affectedCount: 0, sample: [], note: NO_MATCH_NOTE } });
        }
        const sampleIds = ids.slice(0, 10);
        // Stream D Phase 4: a.name + c.name dropped — read *_ct only.
        // Defense-in-depth: parameterized ANY(ARRAY[...]::int[]) instead of CSV.
        const sampleIdsExpr = sql.join(sampleIds.map((id) => sql`${Number(id)}`), sql`, `);
        const rawRows = await q(db, sql`
          SELECT t.id, t.date, a.name_ct AS account_ct,
                 c.name_ct AS category_ct,
                 t.currency, t.amount, t.payee, t.note, t.tags
          FROM transactions t
          LEFT JOIN accounts a ON t.account_id = a.id
          LEFT JOIN categories c ON t.category_id = c.id
          WHERE t.id = ANY(ARRAY[${sampleIdsExpr}]::int[]) AND t.user_id = ${userId}
          ORDER BY t.id
        `);
        const rows = rawRows.map((r) => {
          const { account_ct, category_ct, ...rest } = r;
          return {
            ...rest,
            account: account_ct && dek ? decryptField(dek, account_ct) : null,
            category: category_ct && dek ? decryptField(dek, category_ct) : null,
          };
        });
        const sample = rows.map((r) => decryptTxRowFields(dek, r as Record<string, unknown>));
        // Disclose the link-sibling cascade (2026-07-30). The filter can match
        // ONE leg of a transfer / trade pair; the delete removes both, so the
        // confirmation must cover the expanded set, not the matched set.
        const plan = await planTransactionDelete(userId, ids, db);
        const token = signPreviewToken(userId, "bulk_delete", { ids });
        return text({
          success: true,
          data: {
            affectedCount: ids.length,
            sample,
            cascadedIds: plan.siblingIds,
            totalToDelete: plan.ids.length,
            ...(plan.siblingIds.length > 0
              ? { cascadeNote: `${plan.siblingIds.length} additional linked row(s) will be deleted with these (transfer / trade / swap siblings): #${plan.siblingIds.join(", #")}` }
              : {}),
            ...(plan.blockingClosureTxIds.length > 0
              ? { blockingClosureTxIds: plan.blockingClosureTxIds, blockedNote: portfolioEditBlockedMessage(plan.blockingClosureTxIds.length) }
              : {}),
            confirmationToken: token,
          },
        });
      } catch (e) {
        return err(String(e instanceof Error ? e.message : e));
      }
    }
  );


  // ── execute_bulk_delete ────────────────────────────────────────────────────
  server.tool(
    "execute_bulk_delete",
    "Commit a bulk delete. Must be preceded by preview_bulk_delete; the same filter must be passed.",
    {
      filter: bulkFilterSchema,
      confirmation_token: z.string().describe("Token returned by preview_bulk_delete"),
    },
    async ({ filter, confirmation_token }) => {
      try {
        const ids = await resolveFilterToIds(filter);
        const check = verifyPreviewToken(confirmation_token, userId, "bulk_delete", { ids });
        if (!check.valid) return err(renderTokenError(check, "preview_bulk_delete"));
        if (ids.length === 0) return text({ success: true, data: { deleted: 0 } });
        // Shared chokepoint (2026-07-30) — was a bare `DELETE ... WHERE id =
        // ANY(...)`: no link-sibling cascade, no lot reversal, no dirty
        // markers. `preview_bulk_delete` discloses the expanded set that this
        // will remove.
        const outcome = await deleteTransactionsCascade(userId, ids, { executor: db, setAsideAutoBankRows: true });
        if (!outcome.ok) return err(outcome.message);
        return text({
          success: true,
          data: {
            deleted: outcome.deletedIds.length,
            deletedIds: outcome.deletedIds,
            cascaded: outcome.cascaded,
          },
        });
      } catch (e) {
        return err(String(e instanceof Error ? e.message : e));
      }
    }
  );


  // ── preview_bulk_categorize ────────────────────────────────────────────────
  server.tool(
    "preview_bulk_categorize",
    "Preview a bulk-categorize (shortcut for preview_bulk_update with only category_id set). Returns affected count + sample + confirmationToken.",
    {
      filter: bulkFilterSchema,
      category_id: z.number().describe("Target category id"),
    },
    async ({ filter, category_id }) => {
      try {
        // Stream D Phase 4 — plaintext name dropped; decrypt name_ct.
        const cat = await q(db, sql`SELECT id, name_ct FROM categories WHERE id = ${category_id} AND user_id = ${userId}`);
        if (!cat.length) return err(`Category #${category_id} not found`);
        const ct = cat[0].name_ct as string | null | undefined;
        const categoryName = ct && dek ? decryptField(dek, String(ct)) : null;
        const changes: BulkChanges = { category_id };
        const { affectedCount, sampleBefore, sampleAfter, confirmationToken, note } = await previewBulk(filter, changes, "bulk_categorize");
        // FINLYNQ-274: omit `confirmationToken` on a zero-match preview; carry
        // the explanatory `note`. The `>0`-match path stays byte-identical.
        return text({
          success: true,
          data: {
            categoryId: category_id,
            categoryName,
            affectedCount,
            sampleBefore,
            sampleAfter,
            ...(confirmationToken != null ? { confirmationToken } : {}),
            ...(note != null ? { note } : {}),
          },
        });
      } catch (e) {
        return err(String(e instanceof Error ? e.message : e));
      }
    }
  );


  // ── execute_bulk_categorize ────────────────────────────────────────────────
  server.tool(
    "execute_bulk_categorize",
    "Commit a bulk-categorize. Must be preceded by preview_bulk_categorize with the same filter + category_id.",
    {
      filter: bulkFilterSchema,
      category_id: z.number(),
      confirmation_token: z.string(),
    },
    async ({ filter, category_id, confirmation_token }) => {
      try {
        const ids = await resolveFilterToIds(filter);
        const changes: BulkChanges = { category_id };
        const check = verifyPreviewToken(confirmation_token, userId, "bulk_categorize", { ids, changes });
        if (!check.valid) return err(renderTokenError(check, "preview_bulk_categorize"));
        // Issue #61: commit takes the resolved shape now. category_id is
        // already an int so resolution is a no-op for this code path.
        const resolved: ResolvedChanges = { category_id };
        const n = await commitBulkUpdate(ids, resolved);
        if (n > 0) invalidateUserTxCache(userId);
        return text({ success: true, data: { updated: n } });
      } catch (e) {
        return err(String(e instanceof Error ? e.message : e));
      }
    }
  );
}
