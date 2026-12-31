/**
 * @vitest-environment jsdom
 *
 * Finlynq is in Claude's connector list, and that entry connects to
 * finlynq.com. So finlynq.com says "pick it from the list" and every other
 * server (self-hosted, dev) still says "add it by its URL".
 */
import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { ClaudeWebSteps } from "@/components/mcp-guide/claude-web-steps";
import { claudeListConnectsHere } from "@/lib/mcp/claude-directory";

afterEach(cleanup);
const steps = (inClaudeList: boolean, mcpUrl: string) => {
  const { container } = render(<ol><ClaudeWebSteps mcpUrl={mcpUrl} inClaudeList={inClaudeList} /></ol>);
  return container;
};

describe("Claude steps", () => {
  it("only finlynq.com is what Claude's list entry connects to", () => {
    expect(["finlynq.com", "www.finlynq.com"].map(claudeListConnectsHere)).toEqual([true, true]);
    expect(["dev.finlynq.com", "localhost", "finlynq.com.example.org", "money.example.org"].map(claudeListConnectsHere)).toEqual([false, false, false, false]);
  });

  it("finlynq.com: pick it from the list, with the URL only as the fallback", () => {
    const el = steps(true, "https://finlynq.com/api/mcp");
    expect(el.querySelectorAll("li")).toHaveLength(3);
    expect(el.textContent).toContain("Search for Finlynq and open it");
    const fallback = el.querySelector("details")!;
    expect(fallback.open).toBe(false);
    expect(fallback.textContent).toContain("Add custom connector");
    expect(fallback.textContent).toContain("https://finlynq.com/api/mcp");
  });

  it("another server: add it by its URL, and say why the list entry is not it", () => {
    const el = steps(false, "https://money.example.org/api/mcp");
    expect(el.querySelectorAll("li")).toHaveLength(4);
    expect(el.querySelector("details")).toBeNull();
    expect(el.textContent).toContain("Add custom connector");
    expect(el.textContent).toContain("https://money.example.org/api/mcp");
    expect(el.textContent).toContain("connects to finlynq.com, so your own server is added by its URL");
  });

  it("the setup wizard makes the same choice", () => {
    const wizard = readFileSync("src/components/onboarding-wizard.tsx", "utf8");
    expect(wizard).toMatch(/inClaudeList \? "mcp\.claudeList" : "mcp\.claude"/);
  });
});
