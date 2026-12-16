export type Balance = {
  accountId: number;
  accountName: string;
  accountType: string;
  accountGroup: string;
  currency: string;
  balance: number;
  // Server-converted fields populated by /api/dashboard since 2026-04-27.
  // convertedBalance is the row's balance + holdings value expressed in the
  // user's display currency. displayCurrency is the same value the API used.
  convertedBalance?: number;
  displayCurrency?: string;
  holdingsValue?: number;
};

export type IncomeExpense = { month: string; type: string; total: number };

export type CategorySpend = {
  categoryId: number;
  categoryName: string;
  categoryGroup: string;
  total: number;
};

export type NetWorthPoint = { month: string; currency: string; cumulative: number };

/** One ranked member in a tooltip breakdown (top-10 + "Other"). FINLYNQ-128. */
export type BreakdownRow = { name: string; value: number };

/** Per-month income/expense category breakdown, keyed by "YYYY-MM". */
export type IncomeExpenseBreakdown = Record<
  string,
  { income: BreakdownRow[]; expenses: BreakdownRow[] }
>;

export type DashboardData = {
  balances: Balance[];
  incomeVsExpenses: IncomeExpense[];
  incomeExpenseBreakdown?: IncomeExpenseBreakdown;
  spendingByCategory: CategorySpend[];
  netWorthOverTime: NetWorthPoint[];
  displayCurrency?: string;
};

/** A health sentence as a `serverText.health` message key (see HealthText in src/lib/financial-health.ts). */
export type HealthText = { key: string; values?: Record<string, string | number>; caveat?: string };

export type HealthExclusion = { name: string; reason: string; detail: string; detailText?: HealthText };

export type HealthTotals = {
  totalIncome3m?: { amount: number; currency: string; type: string };
  totalExpenses3m?: { amount: number; currency: string; type: string };
  totalIncome12m?: { amount: number; currency: string; type: string };
  totalDebtPayments12m?: { amount: number; currency: string; type: string };
  totalLiabilities?: { amount: number; currency: string; type: string };
  liquidAssets?: { amount: number; currency: string; type: string };
  netWorthToday?: { amount: number; currency: string; type: string };
  netWorth90DaysAgo?: { amount: number; currency: string; type: string };
  avgMonthlyExpenses3m?: { amount: number; currency: string; type: string };
  ageOfMoneyDays?: number;
  ageOfMoneyTrendDays?: number;
};

/** GH #477: asset accounts as the emergency fund sees them (balances in the reporting currency). */
export type EmergencyFundData = {
  accounts: Array<{ accountId: number; balance: number; counted: boolean; automatic: boolean; setting: boolean | null; archived: boolean }>;
  monthlyExpenses: number;
};

export type HealthData = {
  score: number;
  grade: string;
  components: { name: string; score: number; weight: number; weighted: number; detail: string; detailText?: HealthText }[];
  excludedComponents?: HealthExclusion[];
  reportingCurrency?: string;
  totals?: HealthTotals;
  // FINLYNQ-291 — standalone headline percentages (see HealthPayload in
  // src/lib/financial-health.ts). Optional here since older payloads omit them.
  savingsRatePct?: number | null;
  dti?: { pct: number | null; reliable: boolean };
  /**
   * How the money totals above were valued (2026-08-27). `"market"` means
   * investment accounts were marked to market through the same shared overlay
   * the dashboard tiles use, so `netWorthToday` ties to the Total Net Worth
   * headline. `"ledger"` means no usable decryption key was available to price
   * holdings, so investment accounts are net CONTRIBUTIONS — `netWorthNote`
   * explains it. Optional: an older server omits both.
   */
  netWorthBasis?: "market" | "ledger";
  netWorthNote?: string;
  /** `netWorthNote` as a message key, for the translated UI. */
  netWorthNoteText?: HealthText;
  /** Optional: an older server omits it, and the Emergency Fund line is then not clickable. */
  emergencyFund?: EmergencyFundData;
};

export type SpotlightText = {
  key: string;
  values?: Record<string, string | number>;
  money?: Record<string, number>;
};

export type SpotlightItem = {
  id: string;
  type: string;
  severity: "critical" | "warning" | "info";
  title: string;
  description: string;
  actionUrl: string;
  /** Title/description as `dashboard.actionCenter.items` keys (see lib/spotlight.ts). */
  text?: { title: SpotlightText; description: SpotlightText };
  amount?: number;
  /**
   * Currency of `amount` and of the figures inside `description` — always the
   * user's display currency, converted server-side. Optional so a payload from
   * an older server doesn't break the card; the render falls back to USD, the
   * app-wide default (FINLYNQ-183), never CAD.
   */
  currency?: string;
};

export type WeeklyRecapData = {
  weekStart: string;
  weekEnd: string;
  spending: {
    total: number;
    previousWeekTotal: number;
    changePercent: number;
    topCategories: { name: string; total: number }[];
  };
  income: { total: number; previousWeekTotal: number };
  netCashFlow: number;
  budgetStatus: { category: string; budget: number; spent: number; pctUsed: number }[];
  notableTransactions: { date: string; payee: string; category: string; amount: number }[];
  upcomingBills: { name: string; amount: number; date: string }[];
  netWorthChange: number;
};

export type MonthlyData = {
  month: string;
  income: number;
  expenses: number;
  /** Per-category top-10 (+ "Other") breakdown for this month's tooltip. FINLYNQ-128. */
  incomeBreakdown?: BreakdownRow[];
  expenseBreakdown?: BreakdownRow[];
};

export type InsightsData = {
  /** GH #457 — the months Top Merchants + Category Trends cover. */
  period?: { key: string; label: string; previousLabel: string; from: string; to: string };
  displayCurrency?: string;
  payeesLocked?: boolean;
  anomalies: { category: string; currentMonth: number; average: number; percentAbove: number; severity: string }[];
  trends: {
    category: string;
    trend: string;
    changePercent: number | null;
    currentTotal?: number;
    previousTotal?: number;
  }[];
  topMerchants: { payee: string; totalSpent: number; count: number }[];
  spendingByDay: { day: string; total: number; count: number }[];
};

export type RecurringData = {
  // `avgAmount` is NATIVE (in `currency`); `monthlyRecurringTotal` is already
  // converted to `displayCurrency` at the current rate (FINLYNQ-123).
  recurring: { payee: string; avgAmount: number; currency: string; frequency: string; nextDate: string }[];
  displayCurrency: string;
  monthlyRecurringTotal: number;
  count: number;
};
