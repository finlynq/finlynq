/**
 * SERVER ONLY. Builds the forecast's snapshot of real data (ForecastInputs)
 * through the helpers the rest of the app already uses, never copies of
 * their SQL (plan/forecast-scenarios.md section 10):
 *  - lines + budget months: the budget's own context, its lines under the
 *    user's budget structure (`budgetUnits`: categories, groups or attribute
 *    values budgeted as one line, excluded categories/groups; GH #509) and
 *    `loadBudgetsByMonth` (stored months, budget rules for any month, display
 *    currency at the current rate);
 *  - loans: `buildLoanSchedule` + `loanScheduleExtras`, re-anchored to today by
 *    `projectLoanFromToday` exactly like the Loans page;
 *  - balances: `getAccountBalances` + `applyInvestmentMarketOverlay`
 *    (investments at market value, ledger fallback with a note).
 * The forecast starts NEXT month; opening balances are today's.
 */
import { convertWithRateMap } from "@/lib/fx-service";
import { getAccountBalances } from "@/lib/queries";
import { getHoldingsValueByAccount, verifyHoldingDecryptHealth } from "@/lib/holdings-value";
import { applyInvestmentMarketOverlay } from "@/lib/accounts/investment-balance-overlay";
import { isCashGroup } from "@/lib/accounts/groups";
import { decryptName } from "@/lib/crypto/encrypted-columns";
import { safeName } from "@/lib/safe-name";
import { buildLoanSchedule, loanScheduleExtras, LoanValidationError } from "@/lib/loan-calculator";
import { projectLoanFromToday } from "@/lib/loans/projection";
import { getLinkedAccountBalances } from "@/lib/loans/linked-account-balances";
import { loadActualsByMonth, loadBudgetContext, loadBudgetsByMonth, loadScheduledBetween, type BudgetsByMonth } from "@/lib/budgets/load-month";
import { categoryKey, monthEndDate, monthStartDate, parseLineKey } from "@/lib/budgets/lines";
import { budgetUnits, sumByUnit } from "@/lib/budgets/units";
import { horizonEnd, loadRules, rulesByLine } from "@/lib/budgets/rule-store";
import { forecastMonths, shiftMonth } from "./layers";
import { getBirthYear } from "@/lib/settings/birth-year";
import type { BudgetSeries, ForecastInputs, ForecastLineDef, LoanInput, PoolAccount } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Inputs always cover the longest horizon (50 years), so any horizon change re-runs in the browser. */
export const FORECAST_INPUT_HORIZON_MONTHS = 600;
/** Complete past months loaded for the History and Budget realism layers. */
export const FORECAST_HISTORY_MONTHS = 24;

export async function loadForecastInputs(
  userId: string,
  dek: Buffer | null,
  opts: { horizonMonths?: number } = {},
): Promise<ForecastInputs> {
  const ctx = await loadBudgetContext(userId, dek);
  const maxHorizonMonths = Math.max(1, Math.min(opts.horizonMonths ?? FORECAST_INPUT_HORIZON_MONTHS, 600));
  const startMonth = shiftMonth(ctx.currentMonth, 1);
  const months = forecastMonths(startMonth, maxHorizonMonths);
  const endMonth = months[months.length - 1];
  const budgetHorizonEnd = horizonEnd(ctx.currentMonth);
  const notes: string[] = [];
  const leftOut: ForecastInputs["leftOut"] = [];

  // ── Lines (same rules as the budget page) ──────────────────────────────
  const coveredByLoan = new Set<number>();
  for (const a of ctx.accounts) {
    if (a.role !== "debt_payment") continue;
    for (const l of ctx.loansByAccount.get(a.id) ?? []) {
      if (l.interestCategoryId != null) coveredByLoan.add(l.interestCategoryId);
    }
  }
  // From THIS month, so the page can tell a line budgeted for this month only
  // (the forecast starts next month and does not carry it; GH #463).
  const [budgets, rules] = await Promise.all([loadBudgetsByMonth(ctx, ctx.currentMonth, endMonth), loadRules(userId)]);
  const ruleKeys = new Set(rulesByLine(rules).keys());

  // The budget's own lines under its structure (units.ts, GH #509): a
  // category, a group budgeted as one line, or an attribute value budgeted as
  // one line. Loan interest covered by a debt-payment line is left out.
  const counted = ctx.categories.filter((c) => {
    if (!coveredByLoan.has(c.id)) return true;
    if (Object.keys(budgets.categories.get(c.id) ?? {}).some((m) => m >= startMonth)) {
      leftOut.push({ key: categoryKey(c.id), label: c.name, reason: "Loan interest: the loan payment already includes it, so its budget is not counted again." });
    }
    return false;
  });
  const { units, unitOf, notInBudget } = budgetUnits({
    structure: ctx.structure,
    categories: counted,
    groupSettings: ctx.groupSettings,
    attribute: ctx.attribute,
  });
  const byGroupThenName = (a: ForecastLineDef, b: ForecastLineDef) =>
    a.group.localeCompare(b.group) || a.label.localeCompare(b.label);
  const toDef = (u: (typeof units)[number]): ForecastLineDef => ({ key: u.key, label: u.name, type: u.type, group: u.section });
  const incomeLines = units.filter((u) => u.type === "income").map(toDef).sort(byGroupThenName);
  const allExpense = units.filter((u) => u.type === "expense").map(toDef).sort(byGroupThenName);
  /** A line's stored budget months. */
  const storedFor = (b: BudgetsByMonth, key: string): Record<string, number> | undefined => {
    const p = parseLineKey(key);
    if (!p) return undefined;
    return p.kind === "category" ? b.categories.get(p.categoryId) : p.kind === "group" ? b.groups.get(p.group) : b.values.get(p.valueId);
  };

  // ── Budget series ───────────────────────────────────────────────────────
  const budget: Record<string, BudgetSeries> = {};
  const seriesFor = (key: string, byMonth: Record<string, number> | undefined): BudgetSeries | null => {
    if (!byMonth || Object.keys(byMonth).length === 0) return null;
    const monthsIn = Object.fromEntries(Object.entries(byMonth).filter(([m]) => m >= startMonth && m <= endMonth));
    // Carry past the stored horizon only for lines WITHOUT rules (rules already
    // give any month) that still have a budget in the horizon's last month.
    let carryFrom: string | null = null;
    let carryAmount: number | null = null;
    const atEnd = byMonth[budgetHorizonEnd];
    const anyAfter = Object.keys(byMonth).some((m) => m > budgetHorizonEnd);
    if (!ruleKeys.has(key) && atEnd != null && !anyAfter) {
      carryFrom = budgetHorizonEnd;
      carryAmount = atEnd;
    }
    if (Object.keys(monthsIn).length === 0 && carryFrom == null) return null;
    return { months: monthsIn, carryFrom, carryAmount };
  };
  const currentMonthBudget: Record<string, number> = {};
  for (const l of [...incomeLines, ...allExpense]) {
    const now = storedFor(budgets, l.key)?.[ctx.currentMonth];
    if (now != null && now !== 0) currentMonthBudget[l.key] = now;
  }
  for (const l of [...incomeLines, ...allExpense]) {
    const s = seriesFor(l.key, storedFor(budgets, l.key));
    if (s) budget[l.key] = s;
  }

  // ── History, past budgets, scheduled payments (Phase 2 layers) ─────────
  const historyFrom = shiftMonth(ctx.currentMonth, -FORECAST_HISTORY_MONTHS);
  const historyTo = shiftMonth(ctx.currentMonth, -1);
  const historyMonths = forecastMonths(historyFrom, FORECAST_HISTORY_MONTHS);
  const [actuals, pastBudgets, scheduledByCat] = await Promise.all([
    loadActualsByMonth(ctx, historyFrom, historyTo),
    loadBudgetsByMonth(ctx, historyFrom, historyTo),
    loadScheduledBetween(ctx, monthStartDate(startMonth), monthEndDate(endMonth)),
  ]);
  const sumInto = (target: Record<string, Record<string, number>>, key: string, byMonth: Record<string, number>) => {
    const t = target[key] ?? {};
    for (const [m, v] of Object.entries(byMonth)) t[m] = round2((t[m] ?? 0) + v);
    target[key] = t;
  };
  const history: Record<string, Record<string, number>> = Object.fromEntries(sumByUnit(unitOf, actuals));
  const pastBudget: Record<string, Record<string, number>> = {};
  for (const l of [...incomeLines, ...allExpense]) {
    const past = storedFor(pastBudgets, l.key);
    if (past && Object.keys(past).length) pastBudget[l.key] = { ...past };
  }
  const scheduled: Record<string, Record<string, number>> = {};
  let unassignedScheduled = 0;
  for (const [catId, byMonth] of scheduledByCat) {
    const key = unitOf.get(catId)?.key;
    if (key) sumInto(scheduled, key, byMonth);
    else unassignedScheduled++;
  }
  if (unassignedScheduled) notes.push(`${unassignedScheduled} scheduled payment categor${unassignedScheduled === 1 ? "y is" : "ies are"} left out or excluded from the budget, so the Scheduled layer skips ${unassignedScheduled === 1 ? "it" : "them"}.`);

  // Not in this budget (attribute budgets): categories Not set or Hidden in the
  // attribute have no budget, but their money still moves. One expense line,
  // projected at the average of the last 12 complete months (owner, GH #509).
  if (notInBudget.length) {
    const typeOf = new Map(ctx.categories.map((c) => [c.id, c.type]));
    const nibHistory: Record<string, number> = {};
    for (const id of notInBudget) {
      for (const [m, v] of Object.entries(actuals.get(id) ?? {})) {
        nibHistory[m] = round2((nibHistory[m] ?? 0) + (typeOf.get(id) === "I" ? -v : v));
      }
    }
    const last12 = forecastMonths(shiftMonth(ctx.currentMonth, -12), 12);
    const avg = round2(last12.reduce((t, m) => t + (nibHistory[m] ?? 0), 0) / 12);
    const nib: ForecastLineDef = { key: "nib", label: "Not in this budget", type: "expense", group: "Not in this budget" };
    allExpense.push(nib);
    history[nib.key] = nibHistory;
    if (avg !== 0) budget[nib.key] = { months: {}, carryFrom: ctx.currentMonth, carryAmount: avg };
    notes.push(
      `${notInBudget.length} categor${notInBudget.length === 1 ? "y has" : "ies have"} no value in the budget's attribute, so ${notInBudget.length === 1 ? "it is" : "they are"} projected as "Not in this budget" at the last 12 months' average.`,
    );
  }

  // ── Balances and pools ─────────────────────────────────────────────────
  const rows = await getAccountBalances(userId, { includeArchived: true });
  const marked = await applyInvestmentMarketOverlay(
    rows.map((b) => ({ id: b.accountId, currency: b.currency, isInvestment: b.isInvestment === true, ledgerBalance: Number(b.balance) })),
    dek,
    () => getHoldingsValueByAccount(userId, dek),
    () => verifyHoldingDecryptHealth(userId, dek),
  );
  if (marked.note) notes.push(marked.note);
  const roleOf = new Map(ctx.accounts.map((a) => [a.id, a.role]));
  const accounts: PoolAccount[] = rows.map((b, i) => {
    const native = marked.rows[i]?.balance ?? Number(b.balance);
    const balance = round2(convertWithRateMap(native, b.currency, ctx.rateMap));
    const label = safeName(decryptName(b.accountNameCt, dek, null), "Account", b.accountId);
    let pool: PoolAccount["pool"];
    if (roleOf.get(b.accountId) === "debt_payment") pool = "loans";
    else if (b.isInvestment) pool = "investments";
    else if (b.accountType === "A") pool = isCashGroup(b.accountGroup) || !(b.accountGroup ?? "").trim() ? "cash" : "otherAssets";
    else pool = "otherLiabilities";
    return { id: b.accountId, label, pool, balance };
  });

  // ── Loans (debt-payment accounts) ───────────────────────────────────────
  const debtAccounts = ctx.accounts.filter((a) => a.role === "debt_payment");
  const acctBalances = await getLinkedAccountBalances(userId, debtAccounts.map((a) => a.id));
  const loans: LoanInput[] = [];
  const debtLines: ForecastLineDef[] = [];
  for (const a of debtAccounts) {
    const linked = ctx.loansByAccount.get(a.id) ?? [];
    const acct = acctBalances.get(a.id);
    const label = a.linkedLoans.length === 1 ? a.linkedLoans[0].name : a.name;
    const monthsOut: LoanInput["months"] = {};
    let opening = 0;
    let source: LoanInput["balanceSource"] = "projection";
    let terms: LoanInput["terms"] = null;
    if (linked.length > 1) notes.push(`${a.name} has ${linked.length} loans; they are projected from their own schedules, not the account balance.`);
    for (const loan of linked) {
      let summary;
      try {
        summary = buildLoanSchedule({
          principal: loan.principal,
          annualRate: loan.annualRate,
          termMonths: loan.termMonths,
          startDate: loan.startDate,
          paymentAmount: loan.paymentAmount,
          paymentFrequency: loan.paymentFrequency,
          extraPayment: loan.extraPayment ?? 0,
          residualValue: loan.residualValue,
          ...loanScheduleExtras(loan),
        });
      } catch (e) {
        if (e instanceof LoanValidationError) {
          notes.push(`${label}: its schedule can't be worked out (${e.message}), so it is left out.`);
          continue;
        }
        throw e;
      }
      const p = projectLoanFromToday(loan, summary, linked.length === 1 ? acct : undefined, ctx.today);
      const ccy = loan.currency ?? a.currency;
      const conv = (n: number) => convertWithRateMap(n, ccy, ctx.rateMap);
      // Re-amortizing (extra payments, refinancing, a debt strategy) needs the
      // rate and the monthly payment; only a single, calculated, rate-based loan
      // can be re-amortized honestly.
      terms = {
        annualRatePct: loan.annualRate,
        monthlyPayment: round2(conv(summary.monthlyEquivalentPayment + ((loan.extraPayment ?? 0) * summary.periodsPerYear) / 12)),
        residual: round2(conv(loan.residualValue ?? 0)),
        reamortizable: linked.length === 1 && summary.scheduleMode !== "manual" && summary.interestMethod === "rate",
      };
      opening += conv(p.remainingBalance);
      if (p.balanceSource === "account") source = "account";
      for (const r of p.upcoming) {
        const m = r.date.slice(0, 7);
        if (m < startMonth || m > endMonth) continue;
        const cur = monthsOut[m] ?? { payment: 0, interest: 0, principal: 0, balance: 0 };
        cur.payment += conv(r.payment);
        cur.interest += conv(r.interest);
        cur.principal += conv(r.principal);
        monthsOut[m] = cur;
      }
      // Balance after each month: this loan's last row in the month, carried through gaps.
      let bal = conv(p.remainingBalance);
      const byMonthBal = new Map<string, number>();
      for (const r of p.upcoming) byMonthBal.set(r.date.slice(0, 7), conv(r.balance));
      for (const m of months) {
        if (byMonthBal.has(m)) bal = byMonthBal.get(m)!;
        if (monthsOut[m]) monthsOut[m].balance += bal;
        else if (linked.length > 0) {
          // keep a balance entry only where the loan is still owed, so the
          // simulate stage can read it; payment 0 that month.
          if (bal > 0.005) monthsOut[m] = { payment: 0, interest: 0, principal: 0, balance: bal };
        }
      }
    }
    let fixedPayment: number | null = null;
    if (linked.length === 0) {
      // A debt account with no loan: its own balance, paid down by the fixed amount (no interest modelled).
      const owed = Math.max(0, -(accounts.find((x) => x.id === a.id)?.balance ?? 0));
      opening = owed;
      source = "fixed";
      fixedPayment = a.paymentAmount != null && a.paymentAmount > 0 ? round2(convertWithRateMap(a.paymentAmount, a.currency, ctx.rateMap)) : null;
      if (fixedPayment != null) terms = { annualRatePct: 0, monthlyPayment: fixedPayment, residual: 0, reamortizable: true };
      if (fixedPayment == null && owed > 0.005) notes.push(`${a.name} counts as a debt payment but has no loan or fixed payment, so it is not paid down in the forecast.`);
    }
    for (const m of Object.keys(monthsOut)) {
      const v = monthsOut[m];
      monthsOut[m] = { payment: round2(v.payment), interest: round2(v.interest), principal: round2(v.principal), balance: round2(v.balance) };
    }
    if (opening <= 0.005 && Object.keys(monthsOut).length === 0 && fixedPayment == null) continue;
    if (terms && linked.length > 1) terms = { ...terms, reamortizable: false };
    loans.push({ accountId: a.id, label, openingBalance: round2(opening), balanceSource: source, months: monthsOut, fixedPayment, terms });
    debtLines.push({ key: `debt:${a.id}`, label, type: "debt", group: "Debt payments" });
  }

  const birthYear = await getBirthYear(userId);
  return {
    inputsAsOf: new Date().toISOString(),
    today: ctx.today,
    startMonth,
    birthYear,
    currency: ctx.currency,
    maxHorizonMonths,
    budgetHorizonEnd,
    lines: [...incomeLines, ...allExpense, ...debtLines],
    budget,
    currentMonthBudget,
    historyMonths,
    history,
    pastBudget,
    scheduled,
    loans,
    accounts,
    notes,
    leftOut,
  };
}
