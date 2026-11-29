/**
 * GH #477: the user chooses which accounts count toward the Financial Health
 * emergency fund. One per-account setting (`accounts.emergency_fund`, null =
 * automatic), edited from the account dialog or the dashboard picker.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  countsTowardEmergencyFund,
  emergencyFundAutomatic,
  emergencyFundChoice,
  emergencyFundSettingFor,
  settingForTick,
} from "@/lib/accounts/emergency-fund";

const savings = { type: "A", group: "Savings", isInvestment: false };
const brokerageMM = { type: "A", group: "Investments", isInvestment: true };
const card = { type: "L", group: "Credit Cards", isInvestment: false };

describe("which accounts count", () => {
  it("automatic keeps the old rule: non-investment cash-group asset accounts", () => {
    expect(countsTowardEmergencyFund({ ...savings, emergencyFund: null })).toBe(true);
    expect(countsTowardEmergencyFund({ ...brokerageMM, emergencyFund: null })).toBe(false);
    expect(emergencyFundAutomatic(savings)).toBe(true);
    expect(emergencyFundAutomatic(brokerageMM)).toBe(false);
  });

  it("Yes counts an investment account; No drops a savings account", () => {
    expect(countsTowardEmergencyFund({ ...brokerageMM, emergencyFund: true })).toBe(true);
    expect(countsTowardEmergencyFund({ ...savings, emergencyFund: false })).toBe(false);
  });

  it("a liability never counts, whatever the setting", () => {
    expect(countsTowardEmergencyFund({ ...card, emergencyFund: true })).toBe(false);
  });

  it("maps the dialog choice to the stored value and back", () => {
    expect(emergencyFundSettingFor("auto")).toBeNull();
    expect(emergencyFundSettingFor("include")).toBe(true);
    expect(emergencyFundSettingFor("exclude")).toBe(false);
    expect(emergencyFundChoice(undefined)).toBe("auto");
    expect(emergencyFundChoice(true)).toBe("include");
    expect(emergencyFundChoice(false)).toBe("exclude");
  });

  it("a picker tick that matches automatic stores null, so the account keeps following its group", () => {
    expect(settingForTick(true, true)).toBeNull();
    expect(settingForTick(false, false)).toBeNull();
    expect(settingForTick(true, false)).toBe(true);
    expect(settingForTick(false, true)).toBe(false);
  });
});

describe("wiring", () => {
  it("the score counts by the setting and hands the picker every asset account", () => {
    const src = readFileSync("src/lib/financial-health.ts", "utf8");
    expect(src).toMatch(/a\.emergency_fund/);
    expect(src).toMatch(/if \(counted\) liquidAssets \+= converted;/);
    expect(src).not.toMatch(/isCashGroup\(b\.group\)/);
    expect(src).toMatch(/emergencyFund: \{ accounts: emergencyFundAccounts/);
  });

  it("the bulk route only touches the caller's own accounts", () => {
    const route = readFileSync("src/app/api/accounts/emergency-fund/route.ts", "utf8");
    expect(route).toMatch(/WHERE id = \$\{accountId\} AND user_id = \$\{userId\}/);
    expect(route).toMatch(/apiHandler\(\{ auth: "auth", body: bodySchema \}/);
  });

  it("both editors write the same column", () => {
    expect(readFileSync("src/app/api/accounts/route.ts", "utf8")).toMatch(/emergencyFund: z\.boolean\(\)\.nullable\(\)\.optional\(\)/);
    const dialog = readFileSync("src/app/(app)/accounts/_components/account-dialog.tsx", "utf8");
    expect(dialog).toMatch(/emergencyFund: emergencyFundSettingFor\(form\.emergencyFund\)/);
    const picker = readFileSync("src/app/(app)/dashboard/_components/emergency-fund-dialog.tsx", "utf8");
    expect(picker).toMatch(/fetch\("\/api\/accounts\/emergency-fund"/);
    const card = readFileSync("src/app/(app)/dashboard/_components/health-score-card.tsx", "utf8");
    expect(card).toMatch(/c\.name === "Emergency Fund" && health\.emergencyFund/);
    const mcp = readFileSync("mcp-server/tools/accounts.ts", "utf8");
    expect(mcp).toMatch(/emergency_fund: z\.enum\(\["auto", "include", "exclude"\]\)/);
  });

  it("the column has a migration and a schema declaration", () => {
    expect(readFileSync("scripts/migrations/20261128_accounts_emergency_fund.sql", "utf8")).toMatch(
      /ALTER TABLE accounts ADD COLUMN IF NOT EXISTS emergency_fund boolean;/,
    );
    expect(readFileSync("src/db/schema-pg.ts", "utf8")).toMatch(/emergencyFund: boolean\("emergency_fund"\)/);
  });
});
