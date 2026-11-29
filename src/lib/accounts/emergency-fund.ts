/**
 * Which accounts count toward the Financial Health emergency fund (GH #477).
 * Pure and client-safe: the score (src/lib/financial-health.ts), the account
 * dialog and the Emergency Fund picker on the dashboard all use this one rule.
 *
 * `accounts.emergency_fund`:
 *   null  → automatic: an asset account that is not an investment account and
 *           sits in a cash group (Banks, Cash, Checking, Savings, ...). The
 *           rule before the setting existed, so no score moved.
 *   true  → always counted, investment accounts included (a money market or
 *           stablecoin account counts at market value).
 *   false → never counted.
 *
 * Liabilities never count, whatever the setting says.
 */
import { isCashGroup } from "./groups";

export type EmergencyFundSetting = boolean | null;

export type EmergencyFundAccount = {
  type: string;
  group: string | null;
  isInvestment: boolean | null;
  emergencyFund: EmergencyFundSetting;
};

/** What "automatic" means for this account. */
export function emergencyFundAutomatic(a: Omit<EmergencyFundAccount, "emergencyFund">): boolean {
  return a.type === "A" && a.isInvestment !== true && isCashGroup(a.group ?? "");
}

export function countsTowardEmergencyFund(a: EmergencyFundAccount): boolean {
  if (a.type !== "A") return false;
  if (a.emergencyFund === true) return true;
  if (a.emergencyFund === false) return false;
  return emergencyFundAutomatic(a);
}

/** UI choice ↔ stored value. */
export type EmergencyFundChoice = "auto" | "include" | "exclude";

export function emergencyFundChoice(setting: EmergencyFundSetting | undefined): EmergencyFundChoice {
  return setting === true ? "include" : setting === false ? "exclude" : "auto";
}

export function emergencyFundSettingFor(choice: EmergencyFundChoice): EmergencyFundSetting {
  return choice === "include" ? true : choice === "exclude" ? false : null;
}

/**
 * A checkbox in the dashboard picker sets an explicit value only when it
 * differs from what automatic would do; matching automatic stores null, so the
 * account keeps following its group.
 */
export function settingForTick(ticked: boolean, automatic: boolean): EmergencyFundSetting {
  return ticked === automatic ? null : ticked;
}
