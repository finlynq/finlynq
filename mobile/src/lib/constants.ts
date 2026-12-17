// Option constants for the mobile create flows. Mobile can't import the web
// `src/lib`, so these small enum lists mirror the web sources directly:
//   - ACCOUNT_TYPES / ACCOUNT_GROUPS — accounts page (src/app/(app)/accounts/page.tsx)
//   - CATEGORY_TYPES — category type label set (settings/categorization page)
//   - GOAL_TYPES / GOAL_PRIORITIES — goals page (src/app/(app)/goals/page.tsx)
// Keep these in sync if the web lists change.

import type { PickerOption } from "../components/picker-sheet";
import { tr } from "../i18n";
import { ENGLISH_CURRENCY_NAMES, currencyName } from "../i18n/currency-names";

// Labels are getters, read in the active language each time a screen renders
// them (never frozen at module load); `value` is what the API stores.
export const ACCOUNT_TYPES: { value: "A" | "L"; readonly label: string }[] = [
  { value: "A", get label() { return tr("constantsLib.accountType.asset"); } },
  { value: "L", get label() { return tr("constantsLib.accountType.liability"); } },
];

// Per-type account group options (dynamic: the picker swaps lists on type flip).
// These are stored values (free-text `accounts.group`), so they stay English.
export const ACCOUNT_GROUPS: Record<"A" | "L", string[]> = {
  A: ["Cash", "Checking", "Savings", "Investment", "Property", "Other"],
  L: ["Credit Card", "Loan", "Mortgage", "Other"],
};

// Category type labels mirror the web (settings/categorization page): R is
// "Reconciliation", not "Transfer".
export const CATEGORY_TYPES: { value: "E" | "I" | "R"; readonly label: string }[] = [
  { value: "E", get label() { return tr("constantsLib.categoryType.expense"); } },
  { value: "I", get label() { return tr("constantsLib.categoryType.income"); } },
  { value: "R", get label() { return tr("constantsLib.categoryType.reconciliation"); } },
];

export const GOAL_TYPES: { value: string; readonly label: string }[] = [
  { value: "savings", get label() { return tr("constantsLib.goalType.savings"); } },
  { value: "debt_payoff", get label() { return tr("constantsLib.goalType.debtPayoff"); } },
  { value: "investment", get label() { return tr("constantsLib.goalType.investment"); } },
  { value: "emergency_fund", get label() { return tr("constantsLib.goalType.emergencyFund"); } },
];

export const GOAL_PRIORITIES: { value: number; readonly label: string }[] = [
  { value: 1, get label() { return tr("constantsLib.goalPriority.high"); } },
  { value: 2, get label() { return tr("constantsLib.goalPriority.medium"); } },
  { value: 3, get label() { return tr("constantsLib.goalPriority.low"); } },
];

// Fallback currency chips, shown only until the user's own list (GET
// /api/settings/active-currencies) arrives, or if that fetch fails. A record's
// currency chips come from that list, never from this one.
export const COMMON_CURRENCIES = ["CAD", "USD", "EUR", "GBP"] as const;

// Fallback when the user's display currency (GET /api/settings/display-currency)
// is unknown or the fetch failed. Matches the server's DEFAULT_DISPLAY_CURRENCY
// (USD, FINLYNQ-183) — never CAD. Accounts, goals and budgets default new
// records to the display currency.
export const DISPLAY_CURRENCY_FALLBACK = "USD";

// Display-currency picker (Settings → GENERAL). Mirrors the web
// SUPPORTED_FIAT_CURRENCIES list + CURRENCY_LABELS (src/lib/fx/
// supported-currencies.ts). Display currency is a 3-letter ISO code — the
// PUT /api/settings/display-currency route enforces `^[A-Z]{3}$` + the
// supported set, so we offer the fiat list only (no 4-letter crypto codes).
// The English names live in src/i18n/currency-names.ts (other languages: the
// generated table there); `label` is the name in the active language.
export const DISPLAY_CURRENCIES: { code: string; readonly label: string }[] = Object.keys(
  ENGLISH_CURRENCY_NAMES,
).map((code) => ({
  code,
  get label() {
    return currencyName(code);
  },
}));

// DISPLAY_CURRENCIES as PickerSheet rows (display-currency picker in Settings,
// "More…" on Add Account). PickerSheet keys on a numeric id, so each row's id is
// its index in DISPLAY_CURRENCIES; map it back with DISPLAY_CURRENCIES[id].code.
export const CURRENCY_PICKER_OPTIONS: PickerOption[] = DISPLAY_CURRENCIES.map((c, i) => ({
  id: i,
  get label() {
    return `${c.code} — ${c.label}`;
  },
}));
