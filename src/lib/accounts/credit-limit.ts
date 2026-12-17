/**
 * Credit limit, available credit and how much of the limit is used (GH #493).
 *
 * One optional amount per liability account, in the account's own currency
 * (`accounts.credit_limit`). Everything else is worked out from the current
 * balance: owed = `liabilityOwed(balance)`, so a card in credit has MORE
 * available than its limit and 0% used. Pure and browser-safe.
 */

import { liabilityOwed } from "@/lib/reports/liability-owed";
import { MAX_REASONABLE_AMOUNT, round2 } from "@/lib/utils/number";
import { formatPercent } from "@/lib/currency";

export type CreditLevel = "ok" | "high" | "near_limit";

/** Share of the limit used from which the colour changes. */
export const CREDIT_HIGH_AT = 0.3;
export const CREDIT_NEAR_LIMIT_AT = 0.9;

export type CreditUsage = {
  limit: number;
  /** What is owed; negative when the card is in credit. */
  owed: number;
  /** Limit minus owed; negative when over the limit. */
  available: number;
  /** 0 up to any number above 1 (over the limit); never below 0. */
  used: number;
  level: CreditLevel;
};

export function creditUsage(account: {
  type: string;
  balance: number;
  creditLimit?: number | null;
}): CreditUsage | null {
  const limit = account.creditLimit;
  if (account.type !== "L" || limit == null || !(limit > 0)) return null;
  const owed = round2(liabilityOwed(account.balance));
  const used = Math.max(0, owed / limit);
  return {
    limit,
    owed,
    available: round2(limit - owed),
    used,
    level: used >= CREDIT_NEAR_LIMIT_AT ? "near_limit" : used >= CREDIT_HIGH_AT ? "high" : "ok",
  };
}

/** "25%"; "<1%" for a small balance, and never "100%" while credit is left. */
export function creditUsedLabel(used: number): string {
  if (used > 0 && used < 0.01) return `<${formatPercent(1)}`;
  const pct = Math.round(used * 100);
  return formatPercent(used < 1 ? Math.min(99, pct) : pct);
}

/** Reads the form field: empty = no limit, otherwise an amount above 0. */
export function parseCreditLimit(text: string): { value: number | null } | { error: string } {
  const raw = text.trim();
  if (raw === "") return { value: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_REASONABLE_AMOUNT) {
    return { error: "Enter an amount above 0, or leave it empty" };
  }
  return { value: n };
}
