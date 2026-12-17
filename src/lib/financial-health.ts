/**
 * Canonical financial-health calculator (FINLYNQ-94, 2026-05-23).
 *
 * Single source of truth for the 6-component health score consumed by both
 * the REST dashboard (`/api/health-score`) and the MCP HTTP tool
 * (`get_financial_health_score`). Promoted from the MCP tool body
 * (register-tools-pg.ts:1962-2258, issue #235) and extended with the 6th
 * component (Age of Money) that was dropped from the MCP version.
 *
 * Component weights (canonical, do NOT change without a deliberate audit):
 *   Savings Rate      0.25
 *   Debt-to-Income    0.20
 *   Emergency Fund    0.15
 *   Net Worth Trend   0.15
 *   Budget Adherence  0.15
 *   Age of Money      0.10
 *                     ----
 *                     1.00
 *
 * Issue #235 features preserved:
 *   - Components with `excluded: true` are dropped from the weighted average
 *     and the remaining weights renormalize across the kept ones.
 *     `excludedComponents[]` surfaces what was dropped + the reason.
 *   - Liquid assets exclude `is_investment=true` accounts and use a cash-group
 *     whitelist (not substring matching on `group`).
 *   - Net Worth Trend is a real 3M delta with `{ direction, magnitudePct,
 *     descriptor }` structured detail (surfaced as `detailRich` on the MCP
 *     response; the REST `detail` is the human descriptor).
 *   - DTI uses trailing-12-month debt payments / trailing-12-month income
 *     (no 3m × 4 extrapolation).
 *   - Sub-component scores accumulate un-rounded; final score is rounded once.
 *
 * Queries are over plaintext columns (`categories.type`, `accounts.type`,
 * `accounts.group`, `accounts.is_investment`, `transactions.amount`,
 * `transactions.date`, `transactions.currency`, `accounts.currency`,
 * the budget month model) — no DEK required to SCORE.
 *
 * `dek` IS used (2026-08-27): the money totals value investment accounts at
 * market through the shared `applyInvestmentMarketOverlay`, which needs the DEK
 * to decrypt holding symbols before pricing. Without one the totals fall back
 * to ledger and `netWorthBasis: "ledger"` says so. The DTI numerator stays
 * DEK-free by construction (see health/debt-service.ts) so the ratio itself is
 * identical on every surface.
 */

import { loadBudgetMonth } from "./budgets/load-month";
import { spendingUnits } from "./budgets/month-units";
import { liabilityOwed } from "./reports/liability-owed";
import { sql } from "drizzle-orm";
import { calculateAgeOfMoney } from "./age-of-money";
import { getRate } from "./fx-service";
import { tagAmount, type TaggedAmount } from "../../mcp-server/currency-tagging";
import { countsTowardEmergencyFund, emergencyFundAutomatic } from "./accounts/emergency-fund";
import { applyInvestmentMarketOverlay } from "./accounts/investment-balance-overlay";
import { getHoldingsValueByAccount, verifyHoldingDecryptHealth } from "./holdings-value";
import {
  computeDebtService,
  type DebtServiceLoan,
  type UntrackedLiabilityAccount,
} from "./health/debt-service";
import { loanScheduleExtras } from "./loan-calculator";

/**
 * Transaction `kind`s that are NEVER debt service, excluded from the DTI
 * numerator (GH #333).
 *
 * Both are bookkeeping rows that STATE a balance rather than pay one:
 *  - `opening_balance` — the single linked row backing an account's opening
 *    balance (FINLYNQ-206). On a liability it is one large negative amount with
 *    a neutral type-'R' category and no link ids, i.e. indistinguishable from a
 *    payment to the old predicate.
 *  - `balance_adjustment` — a manual correction to a stated balance.
 *
 * Kept local rather than reusing `PAIRLESS_CANONICAL_KINDS`: that set means
 * "the backfill planner should not look for a paired leg", which overlaps by
 * coincidence, not by meaning.
 */
export const NON_DEBT_SERVICE_KINDS = ["opening_balance", "balance_adjustment"] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = { execute: (q: ReturnType<typeof sql>) => Promise<any> };

function asRows(result: unknown): Array<Record<string, unknown>> {
  if (result && typeof result === "object") {
    if ("rows" in result && Array.isArray((result as { rows?: unknown }).rows)) {
      return (result as { rows: Array<Record<string, unknown>> }).rows;
    }
    if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  }
  return [];
}

// Cash-group whitelist for the liquid-assets filter — now the shared canonical
// set (GH #307). `isCashGroup` (from accounts/groups) is the single source of
// truth, reused by the cash-flow forecast + chat balance summary. Extend the
// list THERE rather than reverting to a local copy or substring matching.

// Canonical weights (must sum to 1.0).
export const HEALTH_WEIGHTS = {
  savingsRate: 0.25,
  dti: 0.2,
  emergencyFund: 0.15,
  netWorthTrend: 0.15,
  budgetAdherence: 0.15,
  ageOfMoney: 0.1,
} as const;

export type NetWorthTrendDetail = {
  direction: "up" | "down" | "flat";
  magnitudePct: number;
  descriptor: string;
};

/**
 * A server-built sentence as a message key under `serverText.health`
 * (messages/en.json), so a non-English UI can render it translated (the Action
 * Center pattern, docs/localization.md "Text the server writes"). `values` are
 * plain ICU arguments; a `pct` value is a bare number the client shows as a
 * percentage. `caveat` is a second key the sentence is wrapped in
 * (`{detail}` argument). The English `detail` / `netWorthNote` strings stay
 * as they are. Only sent when the caller asks (`withText`), so the MCP tool's
 * output is unchanged.
 */
export type HealthText = {
  key: string;
  values?: Record<string, string | number>;
  caveat?: string;
};

export type HealthComponent = {
  name: string;
  score: number;
  weight: number;
  weighted: number;
  detail: string;
  /** Structured detail (only Net Worth Trend today). MCP-surface field. */
  detailRich?: NetWorthTrendDetail;
  /** `detail` as a message key (web UI only, `withText`). */
  detailText?: HealthText;
};

export type HealthExclusion = {
  name: string;
  reason: string;
  detail: string;
  /** `detail` as a message key (web UI only, `withText`). */
  detailText?: HealthText;
};

export type HealthTotals = {
  totalIncome3m: TaggedAmount;
  totalExpenses3m: TaggedAmount;
  totalIncome12m: TaggedAmount;
  totalDebtPayments12m: TaggedAmount;
  totalLiabilities: TaggedAmount;
  liquidAssets: TaggedAmount;
  netWorthToday: TaggedAmount;
  netWorth90DaysAgo: TaggedAmount;
  avgMonthlyExpenses3m: TaggedAmount;
  ageOfMoneyDays: number;
  ageOfMoneyTrendDays: number;
};

/** One asset account as the emergency fund sees it (GH #477), balance in the reporting currency. */
export type EmergencyFundAccountRow = {
  accountId: number;
  balance: number;
  counted: boolean;
  /** What "automatic" would do for this account. */
  automatic: boolean;
  /** The stored setting: null = automatic. */
  setting: boolean | null;
  archived: boolean;
};

export type HealthPayload = {
  score: number;
  grade: "Excellent" | "Good" | "Fair" | "Needs Work";
  components: HealthComponent[];
  excludedComponents: HealthExclusion[];
  reportingCurrency: string;
  totals: HealthTotals;
  /**
   * FINLYNQ-291 — the real headline percentages surfaced as first-class figures
   * on the dashboard. The composite score only ever exposes these as normalized
   * 0-100 sub-scores; here we carry the actual ratios.
   *   - `savingsRatePct`: 3-month (income − expenses) / income, `null` when there
   *     is no income to divide by.
   *   - `dti.pct`: trailing-12-month debt-service / income, `null` with no income.
   *   - `dti.reliable`: mirrors the anomaly backstop that drops DTI from the score
   *     (payments > 1.2× outstanding liabilities). When `false` the raw ratio is
   *     likely inflated by mis-linked transfer legs, so the UI must caveat it
   *     rather than present it as authoritative.
   */
  savingsRatePct: number | null;
  dti: { pct: number | null; reliable: boolean };
  /**
   * How the money totals were valued — `"market"` when investment accounts were
   * marked to market through the shared overlay (the normal web/OAuth case),
   * `"ledger"` (net contributions) when no usable DEK was available to price
   * holdings. Callers MUST label the totals with this rather than assuming one,
   * and `netWorthNote` explains a `"ledger"` fallback in words.
   */
  netWorthBasis: "market" | "ledger";
  netWorthNote?: string;
  /** `netWorthNote` as a message key (web UI only, `withText`). */
  netWorthNoteText?: HealthText;
  /**
   * GH #477: every asset account with whether it counts toward the emergency
   * fund, so the dashboard picker can show and change it. No names (they are
   * encrypted); the page joins them from /api/accounts.
   */
  emergencyFund: { accounts: EmergencyFundAccountRow[]; monthlyExpenses: number };
};

export type CalculateFinancialHealthArgs = {
  db: DbLike;
  userId: string;
  /**
   * Required to value investment accounts at MARKET. Every query here is over
   * plaintext columns, but the shared net-worth overlay needs the DEK to
   * decrypt holding symbols before pricing them; without one the money totals
   * fall back to ledger (net contributions) and `netWorthBasis` says so. Pass
   * the caller's real DEK whenever there is one — the DTI numerator stays
   * DEK-free either way, so the score itself never differs between surfaces.
   */
  dek: Buffer | null;
  reportingCurrency: string;
  /**
   * Also return each English sentence as a message key (`detailText`,
   * `netWorthNoteText`) for the translated web UI. Off by default so the MCP
   * tool, which returns the whole payload, is unchanged.
   */
  withText?: boolean;
};

function gradeFor(score: number): HealthPayload["grade"] {
  return score >= 80 ? "Excellent" : score >= 60 ? "Good" : score >= 40 ? "Fair" : "Needs Work";
}

/**
 * Compute the 6-component financial health score for `userId`.
 *
 * Caller responsibilities:
 *   - resolve `reportingCurrency` (e.g. via getDisplayCurrency or
 *     resolveReportingCurrency) before calling.
 *   - pass the bound `db` proxy (REST) or the raw adapter db (MCP). Both
 *     speak `execute(sql\`...\`)`.
 *   - `dek` is unused today; pass `null` if not in scope.
 */
export async function calculateFinancialHealth(
  args: CalculateFinancialHealthArgs,
): Promise<HealthPayload> {
  const { db, userId, dek, reportingCurrency, withText = false } = args;
  const reporting = reportingCurrency.toUpperCase();

  const now = new Date();
  const today = now.toISOString().split("T")[0];
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const threeAgo = new Date(now);
  threeAgo.setMonth(threeAgo.getMonth() - 3);
  const threeStart = `${threeAgo.getFullYear()}-${String(threeAgo.getMonth() + 1).padStart(2, "0")}-01`;
  const twelveAgo = new Date(now);
  twelveAgo.setFullYear(twelveAgo.getFullYear() - 1);
  const twelveStart = twelveAgo.toISOString().split("T")[0];

  // Per-currency FX cache against `today` — one call per distinct currency.
  const fxCache = new Map<string, number>();
  const fxFor = async (ccy: string): Promise<number> => {
    const k = (ccy || reporting).toUpperCase();
    if (fxCache.has(k)) return fxCache.get(k)!;
    const r = await getRate(k, reporting, today, userId);
    fxCache.set(k, r);
    return r;
  };

  // ── 1. Savings Rate (3-month window) ───────────────────────────────────
  const incomeExpenses = asRows(await db.execute(sql`
    SELECT TO_CHAR(t.date::date, 'YYYY-MM') AS month, c.type AS cat_type,
           COALESCE(t.currency, a.currency) AS currency,
           SUM(t.amount) AS total
    FROM transaction_category_flows t
    LEFT JOIN categories c ON t.category_id = c.id
    LEFT JOIN accounts a ON a.id = t.account_id
    WHERE t.user_id = ${userId} AND t.date >= ${threeStart} AND c.type IN ('E','I')
    GROUP BY TO_CHAR(t.date::date, 'YYYY-MM'), c.type, COALESCE(t.currency, a.currency)
  `)) as Array<{ month: string; cat_type: string; currency: string | null; total: number | string }>;

  let totalIncome = 0;
  let totalExpenses = 0;
  for (const r of incomeExpenses) {
    const fx = await fxFor(String(r.currency ?? reporting));
    const converted = Number(r.total) * fx;
    if (r.cat_type === "I") totalIncome += converted;
    if (r.cat_type === "E") totalExpenses += Math.abs(converted);
  }
  const savingsRateScore =
    totalIncome > 0
      ? Math.min(100, Math.max(0, ((totalIncome - totalExpenses) / totalIncome) * 500))
      : 0;
  const savingsRateDetail =
    totalIncome > 0
      ? `${Math.round(((totalIncome - totalExpenses) / totalIncome) * 100)}% savings rate`
      : "No income data";
  const savingsRateText: HealthText =
    totalIncome > 0
      ? { key: "savingsRate", values: { pct: Math.round(((totalIncome - totalExpenses) / totalIncome) * 100) } }
      : { key: "noIncome" };

  // ── 2. Debt-to-Income (trailing 12 months) ─────────────────────────────
  // Issue #235: annualizing 3-month income distorts in months with skewed
  // payment timing. Compute trailing-12m on both sides directly.
  //
  // The NUMERATOR lives in the pure `computeDebtService` (health/debt-service.ts)
  // — read its header for the full rationale. In short (GH #333 follow-up):
  // liability balances are stored NEGATIVE-when-owed, so the old
  // `a.type='L' AND amount<0 AND <no link ids>` predicate selected new
  // BORROWING rather than debt service, and excluded real payments twice over
  // (wrong sign AND link-excluded). It is replaced by scheduled service from
  // tracked `loans` + realized payments into liability accounts no loan points
  // at. Both sources are plaintext columns, so this stays DEK-free — the MCP
  // caller passes `dek: null`, and a DEK-dependent branch would give the same
  // user a different DTI on the dashboard than in their AI assistant.
  const incomeRows = asRows(await db.execute(sql`
    SELECT COALESCE(t.currency, a.currency) AS currency,
           SUM(t.amount) AS total
    FROM transaction_category_flows t
    LEFT JOIN categories c ON t.category_id = c.id
    LEFT JOIN accounts a ON a.id = t.account_id
    WHERE t.user_id = ${userId} AND t.date >= ${twelveStart}
      AND c.type = 'I'
    GROUP BY COALESCE(t.currency, a.currency)
  `)) as Array<{ currency: string | null; total: number | string }>;

  let income12m = 0;
  for (const r of incomeRows) {
    const fx = await fxFor(String(r.currency ?? reporting));
    income12m += Number(r.total) * fx;
  }

  // Tracked loans — plaintext numeric columns only (no name_ct → no DEK).
  const loanRows = asRows(await db.execute(sql`
    SELECT id, account_id, currency, principal, annual_rate, term_months,
           start_date, payment_amount, payment_frequency, extra_payment,
           residual_value, manual_schedule, interest_overrides, payment_overrides,
           interest_method, interest_amount, payment_count
    FROM loans
    WHERE user_id = ${userId}
  `)) as Array<Record<string, unknown>>;

  const debtLoans: DebtServiceLoan[] = loanRows.map((r) => ({
    id: Number(r.id),
    accountId: r.account_id == null ? null : Number(r.account_id),
    currency: (r.currency as string | null) ?? null,
    principal: Number(r.principal),
    annualRate: Number(r.annual_rate),
    termMonths: r.term_months == null ? null : Number(r.term_months),
    startDate: String(r.start_date),
    paymentAmount: r.payment_amount == null ? null : Number(r.payment_amount),
    paymentFrequency: (r.payment_frequency as string | null) ?? null,
    extraPayment: r.extra_payment == null ? null : Number(r.extra_payment),
    residualValue: r.residual_value == null ? null : Number(r.residual_value),
    ...loanScheduleExtras(r),
  }));

  // Built from the exported const so the rule has ONE definition (the test
  // pins it). `t.kind IS NULL` must be spelled out: `NULL NOT IN (...)` is NULL,
  // not true, and would silently drop every ordinary un-kinded transaction.
  const nonDebtServiceKinds = sql.join(
    NON_DEBT_SERVICE_KINDS.map((k) => sql`${k}`),
    sql`, `,
  );

  // Realized payments into liability accounts NO loan points at. A positive
  // amount on a liability is the balance moving back toward zero. Scoping to
  // loan-less accounts is what stops a transfer into a loan account being
  // counted twice — once scheduled, once realized. `opening_balance` /
  // `balance_adjustment` are excluded here too: a positive opening balance on a
  // liability is still a stated balance, not a payment (the GH #333 bug,
  // mirrored on the other side of zero).
  //
  // The loan exclusion is CORRELATED ON DATE, not just on account. A loan
  // linked to an account only covers the window from its own `start_date`
  // onward; payments made BEFORE it was opened have no schedule describing
  // them and must still count. Measured on dev 2026-08-23: a loan created 16
  // days earlier suppressed that card's entire 12-month history, turning $6,600
  // of real payments into a $58 prorated sliver and reporting DTI as 0%. The
  // scheduled path covers `date >= start_date`; the realized path covers the
  // rest, so the two partition the window instead of one silently eating it.
  //
  // NO `link_id IS NOT NULL` REQUIREMENT — that was this rewrite's own bug,
  // caught validating on prod 2026-08-23. Only `createTransferPair` stamps a
  // link id; a card payment that arrived by IMPORT, or was typed as two
  // independent rows, carries none. Requiring it dropped all six of the demo's
  // $1,100 Visa payments ($6,600 against a $3,552 balance), reporting DTI as 0%
  // and scoring that component a perfect 100 — understating debt, which is the
  // flattering direction nobody reports. A refund or chargeback also lands here
  // and also genuinely reduces what is owed, so counting it is not wrong; a
  // write-off is rare enough not to justify re-introducing a filter that
  // silently deletes real payments.
  const untrackedRows = asRows(await db.execute(sql`
    SELECT a.id AS account_id,
           a.currency AS account_currency,
           COALESCE(t.currency, a.currency) AS currency,
           SUM(t.amount) AS total
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    WHERE t.user_id = ${userId} AND t.date >= ${twelveStart}
      AND a.type = 'L'
      AND t.amount > 0
      AND (t.kind IS NULL OR t.kind NOT IN (${nonDebtServiceKinds}))
      AND NOT EXISTS (
        SELECT 1 FROM loans l
        WHERE l.user_id = ${userId} AND l.account_id = a.id
          AND t.date >= l.start_date
      )
    GROUP BY a.id, a.currency, COALESCE(t.currency, a.currency)
  `)) as Array<{
    account_id: number | string;
    account_currency: string | null;
    currency: string | null;
    total: number | string;
  }>;

  // Balance owed by each liability account at BOTH ends of the window — the
  // input to the pay-in-full cap (see health/debt-service.ts). Liability
  // balances are stored NEGATIVE-when-owed, so the sums are flipped below.
  //
  // Both endpoints, not just the opening balance: a card opened inside the
  // window has an opening balance of 0 while genuinely carrying debt today,
  // and capping on the opening balance alone would erase it.
  const liabilityBalanceRows = asRows(await db.execute(sql`
    SELECT a.id AS account_id, a.currency,
           COALESCE(SUM(t.amount) FILTER (WHERE t.date < ${twelveStart}), 0) AS opening_balance,
           COALESCE(SUM(t.amount), 0) AS closing_balance
    FROM accounts a
    LEFT JOIN transactions t
      ON t.account_id = a.id AND t.user_id = ${userId} AND t.date <= ${today}
    WHERE a.user_id = ${userId} AND a.type = 'L'
    GROUP BY a.id, a.currency
  `)) as Array<{
    account_id: number | string;
    currency: string | null;
    opening_balance: number | string;
    closing_balance: number | string;
  }>;

  const owedByAccount = new Map<number, { start: number; end: number }>();
  for (const r of liabilityBalanceRows) {
    owedByAccount.set(Number(r.account_id), {
      // Negative-when-owed → positive-when-owed; a credit balance clamps to 0.
      start: Math.max(0, -Number(r.opening_balance)),
      end: Math.max(0, -Number(r.closing_balance)),
    });
  }

  // Collapse the per-(account, currency) payment rows into one entry per
  // account, which is the grain the pay-in-full cap is applied at.
  const untrackedByAccount = new Map<number, UntrackedLiabilityAccount>();
  for (const r of untrackedRows) {
    const accountId = Number(r.account_id);
    let entry = untrackedByAccount.get(accountId);
    if (!entry) {
      const owed = owedByAccount.get(accountId);
      entry = {
        accountId,
        currency: r.account_currency,
        payments: [],
        owedAtWindowStart: owed?.start ?? 0,
        owedAtWindowEnd: owed?.end ?? 0,
      };
      untrackedByAccount.set(accountId, entry);
    }
    entry.payments.push({ currency: r.currency, total: Number(r.total) });
  }
  const untrackedLiabilities = [...untrackedByAccount.values()];

  // Pre-resolve every rate the pure calculator will need — `convert` must be
  // synchronous, and fxFor is async.
  const debtCurrencies = new Set<string>();
  for (const l of debtLoans) debtCurrencies.add(String(l.currency ?? reporting));
  for (const a of untrackedLiabilities) {
    debtCurrencies.add(String(a.currency ?? reporting));
    for (const p of a.payments) debtCurrencies.add(String(p.currency ?? reporting));
  }
  const debtRates = new Map<string, number>();
  for (const cur of debtCurrencies) debtRates.set(cur, await fxFor(cur));

  const debtService = computeDebtService({
    loans: debtLoans,
    untrackedLiabilities,
    windowStart: twelveStart,
    windowEnd: today,
    convert: (amount, currency) =>
      amount * (debtRates.get(String(currency ?? reporting)) ?? 1),
  });

  const debtPayments12m = debtService.total;
  const dtiRatio = income12m > 0 ? debtPayments12m / income12m : null;
  const dtiScore =
    dtiRatio !== null
      ? Math.min(100, Math.max(0, (1 - dtiRatio) * 100))
      : debtPayments12m === 0
        ? 100
        : 0;

  // The old 1.2×-liabilities anomaly backstop is GONE. It existed to catch a
  // numerator that could exceed everything the user owed, which was a symptom
  // of the mis-signed predicate above — measured firing on our own demo data.
  // A scheduled numerator cannot blow up that way, and keeping a blunt guard
  // would silently drop the component again for anyone whose liabilities are
  // small relative to a year of payments (a nearly-repaid loan). `reliable`
  // now carries a MEANINGFUL caveat instead: false when at least one revolving
  // account hit the pay-in-full cap, i.e. we ESTIMATED its debt service from
  // the balance it carries rather than measuring it from payments.
  const dtiReliable = debtService.reliable;
  const dtiDetail =
    dtiRatio !== null
      ? `${Math.round(dtiRatio * 100)}% debt-to-income (12m)`
      : debtPayments12m === 0
        ? "No debt payments (12m)"
        : "No income data (12m)";
  const dtiText: HealthText =
    dtiRatio !== null
      ? { key: "debtToIncome", values: { pct: Math.round(dtiRatio * 100) } }
      : debtPayments12m === 0
        ? { key: "noDebtPayments12m" }
        : { key: "noIncome12m" };

  // ── 3. Emergency Fund + 4. Net Worth Trend (account-balance roll-up) ──
  //
  // NET WORTH IS ONE CALCULATION FOR THE WHOLE APP (2026-08-27). Every account
  // balance goes through the shared `applyInvestmentMarketOverlay`, the same
  // helper behind the dashboard, the Reports balance sheet, the reconcile
  // summary, the built-in chat, and the MCP balance tools — so this score can
  // no longer disagree with the number on the screen next to it.
  //
  // What it fixes: a raw `SUM(transactions.amount)` on an INVESTMENT account is
  // net contributions, not market value (a buy writes a +stock / −cash pair
  // that nets to zero, and a realized gain cancels the same way). Reported by
  // the user 2026-08-27: the health card showed C$485,714 next to a dashboard
  // reading C$589,864 on identical data — a six-figure gap that was entirely
  // unrealized investment gains this calculator could not see.
  const balances = asRows(await db.execute(sql`
    SELECT a.id, a.type, a."group", a.currency, a.is_investment, a.emergency_fund, a.archived,
           COALESCE(SUM(t.amount), 0) AS balance
    FROM accounts a LEFT JOIN transactions t ON a.id = t.account_id AND t.user_id = ${userId}
    WHERE a.user_id = ${userId}
    GROUP BY a.id, a.type, a."group", a.currency, a.is_investment, a.emergency_fund, a.archived
  `)) as Array<{
    id: number | string;
    type: string;
    group: string;
    currency: string | null;
    is_investment: boolean | null;
    emergency_fund: boolean | null;
    archived: boolean | null;
    balance: number | string;
  }>;

  // The overlay is DEK-gated by construction: with `dek == null` (a `pf_` MCP
  // API key) it never prices — an undecryptable symbol would be valued at
  // qty×1 — and returns ledger balances plus an explanatory note. The
  // `verifyHoldingDecryptHealth` probe does the same for a present-but-stale
  // DEK (FINLYNQ-281), so a wrong key degrades to ledger rather than emitting
  // silently-wrong money.
  const marked = await applyInvestmentMarketOverlay(
    balances.map((b) => ({
      id: Number(b.id),
      currency: String(b.currency ?? reporting),
      isInvestment: b.is_investment === true,
      ledgerBalance: Number(b.balance),
    })),
    dek,
    () => getHoldingsValueByAccount(userId, dek),
    () => verifyHoldingDecryptHealth(userId, dek),
  );
  const netWorthBasis: "market" | "ledger" = marked.marketApplied ? "market" : "ledger";

  let totalLiabilities = 0;
  let liquidAssets = 0;
  const emergencyFundAccounts: EmergencyFundAccountRow[] = [];
  for (let i = 0; i < balances.length; i++) {
    const b = balances[i];
    const fx = await fxFor(String(b.currency ?? reporting));
    // Liability and cash accounts are never `is_investment`, so the overlay
    // returns their ledger balance unchanged — these two totals are unaffected
    // by the market pass, and only net worth below actually moves.
    const converted = (marked.rows[i]?.balance ?? Number(b.balance)) * fx;
    // GH #433: a liability in credit reduces what is owed, never adds to it.
    if (b.type === "L") totalLiabilities += liabilityOwed(converted);
    if (b.type === "A") {
      // GH #477: the account's own "Counts toward emergency fund" setting
      // decides; unset = the old rule (non-investment, cash group). An
      // investment account the user includes counts at market value (the
      // overlay above already priced it).
      const ef = { type: b.type, group: b.group, isInvestment: b.is_investment, emergencyFund: b.emergency_fund ?? null };
      const counted = countsTowardEmergencyFund(ef);
      if (counted) liquidAssets += converted;
      emergencyFundAccounts.push({
        accountId: Number(b.id),
        balance: Math.round(converted * 100) / 100,
        counted,
        automatic: emergencyFundAutomatic(ef),
        setting: ef.emergencyFund,
        archived: b.archived === true,
      });
    }
  }

  // (FINLYNQ-255's 1.2×-liabilities anomaly backstop was REMOVED with the
  // GH #333 numerator rewrite — see the DTI block above. It existed to contain
  // a numerator that could exceed everything the user owed, which was a symptom
  // of the mis-signed predicate rather than a data anomaly, and it was observed
  // firing on our own demo dataset. A scheduled numerator cannot blow up that
  // way; `dtiReliable` carries the meaningful caveat now.)

  const avgMonthlyExpenses = totalExpenses / 3;
  const emergencyScore =
    avgMonthlyExpenses > 0
      ? Math.min(100, Math.max(0, (liquidAssets / avgMonthlyExpenses / 6) * 100))
      : liquidAssets > 0
        ? 50
        : 0;
  const emergencyDetail =
    avgMonthlyExpenses > 0
      ? `${(liquidAssets / avgMonthlyExpenses).toFixed(1)} months covered`
      : "No expense data";
  const emergencyText: HealthText =
    avgMonthlyExpenses > 0
      ? { key: "monthsCovered", values: { months: (liquidAssets / avgMonthlyExpenses).toFixed(1) } }
      : { key: "noExpenseData" };

  // ── 4. Net Worth Trend (3-month delta) ─────────────────────────────────
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 86400000);
  const ninetyDaysAgoStr = ninetyDaysAgo.toISOString().split("T")[0];
  const balancesPast = asRows(await db.execute(sql`
    SELECT a.id, a.currency, a.is_investment, COALESCE(SUM(t.amount), 0) AS balance
    FROM accounts a LEFT JOIN transactions t ON a.id = t.account_id AND t.user_id = ${userId} AND t.date <= ${ninetyDaysAgoStr}
    WHERE a.user_id = ${userId}
    GROUP BY a.id, a.currency, a.is_investment
  `)) as Array<{ id: number | string; currency: string | null; is_investment: boolean | null; balance: number | string }>;

  // BOTH ENDS OF THE TREND MUST SHARE ONE BASIS. Marking today to market while
  // leaving the 90-day-ago figure at ledger would report the entire unrealized
  // gain as if it were three months of movement — a basis shift dressed up as
  // growth. So the past side is marked to market too, priced AS OF that date,
  // and only when the overlay actually ran today (a DEK-less or stale-DEK
  // caller keeps both ends on ledger, which is at least self-consistent).
  const markedPast = marked.marketApplied
    ? await applyInvestmentMarketOverlay(
        balancesPast.map((b) => ({
          id: Number(b.id),
          currency: String(b.currency ?? reporting),
          isInvestment: b.is_investment === true,
          ledgerBalance: Number(b.balance),
        })),
        dek,
        () => getHoldingsValueByAccount(userId, dek, { asOfDate: ninetyDaysAgoStr }),
      )
    : null;

  let nwToday = 0;
  let nwPast = 0;
  for (let i = 0; i < balances.length; i++) {
    const b = balances[i];
    const fx = await fxFor(String(b.currency ?? reporting));
    nwToday += (marked.rows[i]?.balance ?? Number(b.balance)) * fx;
  }
  for (let i = 0; i < balancesPast.length; i++) {
    const b = balancesPast[i];
    const fx = await fxFor(String(b.currency ?? reporting));
    nwPast += (markedPast?.rows[i]?.balance ?? Number(b.balance)) * fx;
  }

  // "Not enough history" detection — oldest tx must be ≥60 days back.
  const oldestRow = asRows(await db.execute(sql`
    SELECT MIN(t.date) AS oldest FROM transactions t WHERE t.user_id = ${userId}
  `)) as Array<{ oldest: string | null }>;
  const oldestStr = oldestRow[0]?.oldest ?? null;
  const oldestAgeDays = oldestStr
    ? Math.round((now.getTime() - new Date(oldestStr + "T00:00:00").getTime()) / 86400000)
    : 0;
  const insufficientHistory = !oldestStr || oldestAgeDays < 60;

  const nwAbsBase = Math.max(Math.abs(nwToday), Math.abs(nwPast), 1);
  const nwDelta = nwToday - nwPast;
  const nwMagnitudePct = insufficientHistory ? 0 : Math.round((nwDelta / nwAbsBase) * 1000) / 10;
  const nwDirection: NetWorthTrendDetail["direction"] = insufficientHistory
    ? "flat"
    : Math.abs(nwMagnitudePct) < 0.5
      ? "flat"
      : nwMagnitudePct > 0
        ? "up"
        : "down";
  const nwDescriptor = insufficientHistory
    ? "Not enough history"
    : nwDirection === "flat"
      ? "Flat over the last 3 months"
      : `${nwDirection === "up" ? "Up" : "Down"} ${Math.abs(nwMagnitudePct).toFixed(1)}% over the last 3 months`;
  const nwText: HealthText = insufficientHistory
    ? { key: "notEnoughHistory" }
    : nwDirection === "flat"
      ? { key: "flat3m" }
      : { key: nwDirection === "up" ? "up3m" : "down3m", values: { pct: Math.abs(nwMagnitudePct).toFixed(1) } };
  // Score: -10% magnitude → 0, +10% → 100, flat → 50.
  const nwScore = insufficientHistory ? 0 : Math.min(100, Math.max(0, 50 + nwMagnitudePct * 5));

  // ── 5. Budget Adherence (current month) ────────────────────────────────
  // The month model the Budgets page shows (GH #509 phase 1): a category
  // group or attribute value budgeted as one line is one budget, rollover is
  // included, and accounts set to count as debt payments or not at all are
  // left out. Names are not used, so no DEK is needed to score.
  const units = spendingUnits(await loadBudgetMonth(userId, null, currentMonth, reporting));
  const budgetOnTrackCount = units.filter((u) => u.left >= -0.005).length;
  const budgetScore = units.length > 0 ? (budgetOnTrackCount / units.length) * 100 : 0;
  const budgetDetail = units.length > 0 ? `${budgetOnTrackCount}/${units.length} on track` : "No budgets set";
  const budgetText: HealthText =
    units.length > 0 ? { key: "onTrack", values: { onTrack: budgetOnTrackCount, total: units.length } } : { key: "noBudgets" };
  const budgetsData = units;

  // ── 6. Age of Money (FIFO income-to-expense matching) ──────────────────
  let aomScore = 50;
  let aomDetail = "Insufficient data";
  let aomText: HealthText = { key: "insufficientData" };
  let aomAgeDays = 0;
  let aomTrend = 0;
  try {
    const aom = await calculateAgeOfMoney(userId);
    aomAgeDays = aom.ageInDays;
    aomTrend = aom.trend;
    if (aom.ageInDays > 0) {
      aomScore = Math.min(100, Math.max(0, (aom.ageInDays / 30) * 100));
      aomDetail = `${aom.ageInDays} days`;
      if (aom.trend > 0) aomDetail += ` (+${aom.trend}d trend)`;
      else if (aom.trend < 0) aomDetail += ` (${aom.trend}d trend)`;
      aomText =
        aom.trend !== 0
          ? { key: "daysWithTrend", values: { days: aom.ageInDays, trend: aom.trend > 0 ? `+${aom.trend}` : String(aom.trend) } }
          : { key: "days", values: { days: aom.ageInDays } };
    }
  } catch {
    // Keep defaults (50/insufficient) on calculator failure.
  }
  const aomExcluded = aomAgeDays <= 0;

  // ── Compose + renormalize ─────────────────────────────────────────────
  type Candidate = {
    name: string;
    scoreRaw: number;
    weightCanonical: number;
    detail: string;
    detailRich?: NetWorthTrendDetail;
    detailText: HealthText;
    excluded: boolean;
    excludeReason?: string;
  };

  const candidates: Candidate[] = [
    {
      name: "Savings Rate",
      scoreRaw: savingsRateScore,
      weightCanonical: HEALTH_WEIGHTS.savingsRate,
      detail: savingsRateDetail,
      detailText: savingsRateText,
      excluded: false,
    },
    {
      name: "Debt-to-Income",
      scoreRaw: dtiScore,
      weightCanonical: HEALTH_WEIGHTS.dti,
      detail: !dtiReliable
        ? `${dtiDetail} — card payments above the balance carried are counted as spending, not debt service`
        : dtiDetail,
      detailText: !dtiReliable ? { ...dtiText, caveat: "dtiCaveat" } : dtiText,
      excluded: false,
      excludeReason: undefined,
    },
    {
      name: "Emergency Fund",
      scoreRaw: emergencyScore,
      weightCanonical: HEALTH_WEIGHTS.emergencyFund,
      detail: emergencyDetail,
      detailText: emergencyText,
      excluded: false,
    },
    {
      name: "Net Worth Trend",
      scoreRaw: nwScore,
      weightCanonical: HEALTH_WEIGHTS.netWorthTrend,
      detail: nwDescriptor,
      detailRich: { direction: nwDirection, magnitudePct: nwMagnitudePct, descriptor: nwDescriptor },
      detailText: nwText,
      excluded: insufficientHistory,
      excludeReason: insufficientHistory ? "insufficient_history" : undefined,
    },
    {
      name: "Budget Adherence",
      scoreRaw: budgetScore,
      weightCanonical: HEALTH_WEIGHTS.budgetAdherence,
      detail: budgetDetail,
      detailText: budgetText,
      excluded: budgetsData.length === 0,
      excludeReason: budgetsData.length === 0 ? "no_budgets" : undefined,
    },
    {
      name: "Age of Money",
      scoreRaw: aomScore,
      weightCanonical: HEALTH_WEIGHTS.ageOfMoney,
      detail: aomDetail,
      detailText: aomText,
      excluded: aomExcluded,
      excludeReason: aomExcluded ? "insufficient_data" : undefined,
    },
  ];

  const keptWeightSum = candidates
    .filter((c) => !c.excluded)
    .reduce((s, c) => s + c.weightCanonical, 0);

  type ComponentWithRaw = HealthComponent & { weightedRaw: number };
  const kept: ComponentWithRaw[] = candidates
    .filter((c) => !c.excluded)
    .map((c) => {
      const weight = keptWeightSum > 0 ? c.weightCanonical / keptWeightSum : 0;
      const weightedRaw = c.scoreRaw * weight;
      const out: ComponentWithRaw = {
        name: c.name,
        score: Math.round(c.scoreRaw),
        weight: Math.round(weight * 1000) / 1000,
        weighted: Math.round(weightedRaw),
        detail: c.detail,
        weightedRaw,
      };
      if (c.detailRich) out.detailRich = c.detailRich;
      if (withText) out.detailText = c.detailText;
      return out;
    });

  const totalScoreRaw = kept.reduce((s, c) => s + c.weightedRaw, 0);
  const totalScore = Math.round(Math.min(100, Math.max(0, totalScoreRaw)));

  const excludedComponents: HealthExclusion[] = candidates
    .filter((c) => c.excluded)
    .map((c) => ({
      name: c.name,
      reason: c.excludeReason ?? "excluded",
      detail: c.detail,
      ...(withText ? { detailText: c.detailText } : {}),
    }));

  const components: HealthComponent[] = kept.map(({ weightedRaw: _wr, ...rest }) => rest);

  // FINLYNQ-291 — standalone headline percentages for the dashboard metrics strip.
  // Savings rate reuses the 3-month income/expense window (same basis as the
  // Savings Rate component); DTI reuses the trailing-12m ratio. `dti.reliable`
  // is the negation of the anomaly backstop so the UI can present a caveated
  // figure instead of a suspect number when payments exceed outstanding debt.
  const savingsRatePct =
    totalIncome > 0
      ? Math.round(((totalIncome - totalExpenses) / totalIncome) * 100)
      : null;
  const dtiPct = dtiRatio !== null ? Math.round(dtiRatio * 100) : null;

  return {
    score: totalScore,
    grade: gradeFor(totalScore),
    components,
    excludedComponents,
    reportingCurrency: reporting,
    savingsRatePct,
    dti: { pct: dtiPct, reliable: dtiReliable },
    netWorthBasis,
    netWorthNote: marked.note,
    ...(withText && marked.note
      ? { netWorthNoteText: { key: marked.decryptionFailed ? "noteDecryptFailed" : "noteNoKey" } }
      : {}),
    emergencyFund: { accounts: emergencyFundAccounts, monthlyExpenses: Math.round(avgMonthlyExpenses * 100) / 100 },
    totals: {
      totalIncome3m: tagAmount(totalIncome, reporting, "reporting"),
      totalExpenses3m: tagAmount(totalExpenses, reporting, "reporting"),
      totalIncome12m: tagAmount(income12m, reporting, "reporting"),
      totalDebtPayments12m: tagAmount(debtPayments12m, reporting, "reporting"),
      totalLiabilities: tagAmount(totalLiabilities, reporting, "reporting"),
      liquidAssets: tagAmount(liquidAssets, reporting, "reporting"),
      netWorthToday: tagAmount(nwToday, reporting, "reporting"),
      netWorth90DaysAgo: tagAmount(nwPast, reporting, "reporting"),
      avgMonthlyExpenses3m: tagAmount(avgMonthlyExpenses, reporting, "reporting"),
      ageOfMoneyDays: aomAgeDays,
      ageOfMoneyTrendDays: aomTrend,
    },
  };
}
