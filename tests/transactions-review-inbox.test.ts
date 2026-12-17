/**
 * GH #474 — the "New" review list on the Transactions page.
 * Pure rules (review-inbox.ts) + static wiring gates over the places that
 * must honour them.
 */
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  BACKDATED_DAYS,
  MCP_REVIEW_SOURCES,
  MCP_REVIEW_START,
  REVIEW_INBOX_START,
  REVIEW_SOURCES,
  isBackdated,
  nextReviewedThrough,
  parseIncludeMcp,
  parseReviewedThrough,
} from "@/lib/transactions/review-inbox";
import { SOURCES } from "@/lib/tx-source";

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8");

describe("isBackdated", () => {
  it("flags a row dated more than 7 days before it arrived", () => {
    expect(BACKDATED_DAYS).toBe(7);
    expect(isBackdated("2026-10-03", "2026-11-02T14:00:00.000Z")).toBe(true);
    expect(isBackdated("2026-10-25", "2026-11-02T00:30:00.000Z")).toBe(true); // 8 days
  });
  it("does not flag a row within the week, or one dated after it arrived", () => {
    expect(isBackdated("2026-10-26", "2026-11-02T23:59:00.000Z")).toBe(false); // exactly 7
    expect(isBackdated("2026-11-02", "2026-11-02T08:00:00.000Z")).toBe(false);
    expect(isBackdated("2026-11-10", "2026-11-02T08:00:00.000Z")).toBe(false);
  });
  it("is false when either date is missing or unreadable", () => {
    expect(isBackdated(null, "2026-11-02T08:00:00Z")).toBe(false);
    expect(isBackdated("2026-10-01", null)).toBe(false);
    expect(isBackdated("nope", "2026-11-02T08:00:00Z")).toBe(false);
  });
});

describe("reviewed-through time", () => {
  it("falls back to the launch time when missing, unreadable or earlier", () => {
    expect(parseReviewedThrough(null)).toBe(REVIEW_INBOX_START);
    expect(parseReviewedThrough("garbage")).toBe(REVIEW_INBOX_START);
    expect(parseReviewedThrough("2026-01-01T00:00:00Z")).toBe(REVIEW_INBOX_START);
    expect(parseReviewedThrough("2026-12-05T10:00:00Z")).toBe("2026-12-05T10:00:00.000Z");
  });
  it("Mark all stores the newest arrival shown, capped at now, never backwards", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(nextReviewedThrough("2026-12-02T00:00:00Z", "2026-12-09T08:00:00Z", now)).toBe("2026-12-09T08:00:00.000Z");
    // A clock-skewed "shown" time can't push past now.
    expect(nextReviewedThrough("2026-12-02T00:00:00Z", "2026-12-20T00:00:00Z", now)).toBe(now.toISOString());
    // A stale tab can't bring reviewed rows back.
    expect(nextReviewedThrough("2026-12-09T00:00:00Z", "2026-12-03T00:00:00Z", now)).toBe("2026-12-09T00:00:00.000Z");
    // Nothing shown = now.
    expect(nextReviewedThrough("2026-12-02T00:00:00Z", null, now)).toBe(now.toISOString());
  });
});

describe("which rows count as new", () => {
  it("only rows that arrived without the user typing or clicking them", () => {
    expect([...REVIEW_SOURCES].sort()).toEqual(["auto_rule", "connector", "import"]);
    for (const s of REVIEW_SOURCES) expect(SOURCES).toContain(s);
  });
  it("GH #519: rows an AI assistant recorded over MCP count too, by default", () => {
    expect([...MCP_REVIEW_SOURCES].sort()).toEqual(["mcp_http", "mcp_stdio"]);
    for (const s of MCP_REVIEW_SOURCES) expect(SOURCES).toContain(s);
    expect(parseIncludeMcp(undefined)).toBe(true);
    expect(parseIncludeMcp(null)).toBe(true);
    expect(parseIncludeMcp("true")).toBe(true);
    expect(parseIncludeMcp("false")).toBe(false);
  });
  it("GH #519: only MCP rows from the day it shipped count, so older history never floods the list", () => {
    expect(Date.parse(MCP_REVIEW_START)).toBeGreaterThan(Date.parse(REVIEW_INBOX_START));
    const store = read("src/lib/transactions/review-store.ts");
    expect(store).toMatch(/inArray\(t\.source, \[\.\.\.MCP_REVIEW_SOURCES\]\), gt\(t\.createdAt, new Date\(MCP_REVIEW_START\)\)/);
    // Turned off = the synced sources only.
    expect(store).toMatch(/state\.includeMcp\s*\?[\s\S]*?:\s*synced;/);
  });
});

describe("wiring", () => {
  it("the list query narrows on review=new through the shared conditions", () => {
    const route = read("src/app/api/transactions/route.ts");
    expect(route).toMatch(/reviewNew:\s*params\.get\("review"\) === "new" \? await getReviewState\(userId\)/);
    const queries = read("src/lib/queries.ts");
    expect(queries).toMatch(/filters\?\.reviewNew\) conditions\.push\(\.\.\.newRowConditions\(filters\.reviewNew\)/);
  });
  it("GH #519: the count and the list read the same setting, and the page can change it", () => {
    const review = read("src/app/api/transactions/review/route.ts");
    expect(review).toMatch(/countNewTransactions\(userId, state\)/);
    expect(review).toMatch(/z\.object\(\{ includeMcp: z\.boolean\(\) \}\)/);
    expect(review).toMatch(/setReviewIncludeMcp\(userId, b\.includeMcp\)/);
    expect(read("src/app/(app)/transactions/_components/transactions-workspace.tsx")).toMatch(
      /reviewInbox\.setIncludeMcp\(e\.target\.checked\)/,
    );
  });
  it("GH #533: the assistant count ignores the setting, and the toolbar keeps the checkbox in place", () => {
    const store = read("src/lib/transactions/review-store.ts");
    // Same unreviewed + assistant predicates as the list, never state.includeMcp.
    const fn = store.slice(store.indexOf("export async function countAssistantRows"));
    expect(fn.slice(0, fn.indexOf("\n}\n"))).toMatch(/unreviewedConditions\(state\), assistantRowsCondition\(\)/);
    expect(fn.slice(0, fn.indexOf("\n}\n"))).not.toMatch(/includeMcp/);
    expect(read("src/app/api/transactions/review/route.ts")).toMatch(/countAssistantRows\(userId, state\)/);
    const page = read("src/app/(app)/transactions/_components/transactions-workspace.tsx");
    expect(page).toMatch(/className="ms-auto flex flex-wrap items-center gap-3"/);
    // Mark all reviewed is disabled when empty, never removed (removing it shifted the checkbox).
    expect(page).toMatch(/disabled=\{txns\.length === 0\}/);
    expect(page).not.toMatch(/\{txns\.length > 0 && \(\s*<Button/);
  });
  it("editing a row (single and bulk) marks it reviewed", () => {
    expect(read("src/app/api/transactions/route.ts")).toMatch(/markTransactionsReviewed\(auth\.userId, \[id\]\)/);
    expect(read("src/app/api/transactions/bulk/route.ts")).toMatch(/reviewedAt:\s*sql`COALESCE\(/);
  });
  it("marking reviewed never bumps updated_at (it would rebuild cash history)", () => {
    const store = read("src/lib/transactions/review-store.ts")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(store).not.toMatch(/updatedAt|updated_at/);
  });
  it("the migration and the schema both declare reviewed_at", () => {
    expect(read("scripts/migrations/20261201_transactions_reviewed_at.sql")).toMatch(
      /ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reviewed_at timestamptz/,
    );
    expect(read("src/db/schema-pg.ts")).toMatch(/reviewedAt: timestamp\("reviewed_at", \{ withTimezone: true \}\)/);
  });
});
