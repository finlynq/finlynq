/**
 * @vitest-environment jsdom
 *
 * Settings > Categorization says "No categories found" only when the answer is
 * in and empty: not while the list loads, and not when loading failed.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import CategorizationSettingsPage from "@/app/(app)/settings/categorization/page";

const EMPTY = "No categories found";
let answer!: (res: unknown) => void;

function open() {
  vi.stubGlobal("fetch", vi.fn(() => new Promise((r) => (answer = r))));
  render(<CategorizationSettingsPage />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Categorization page, before and after the list arrives", () => {
  it("shows a loading line first, then the empty message", async () => {
    open();
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.getByText("Loading…")).toBeTruthy();
    await act(async () => answer({ ok: true, json: async () => [] }));
    expect(screen.getByText(EMPTY)).toBeTruthy();
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("a failed load is an error, not an empty list", async () => {
    open();
    await act(async () => answer({ ok: false, status: 500, json: async () => ({}) }));
    expect(screen.getByText("Failed to load categories")).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
  });
});
