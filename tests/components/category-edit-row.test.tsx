/**
 * @vitest-environment jsdom
 *
 * GH #544: editing a category in Settings > Categorization. Picking another
 * type says what it touches before the save goes out.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// A plain <select>: the popup itself is covered by select-value-label.test.tsx.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <select aria-label="Type" value={value} onChange={(e) => onValueChange(e.target.value)}>{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}));

import { CategoryEditRow } from "@/app/(app)/settings/categorization/_components/category-edit-row";

const category = { id: 5, name: "Dividends", type: "I" };
const saveButton = () => screen.getByLabelText("Save category") as HTMLButtonElement;

function setup(impact: Promise<unknown>, put: unknown = { ok: true, status: 200, json: async () => ({}) }) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => (init?.method === "PUT" ? Promise.resolve(put) : impact.then((d) => ({ ok: d != null, json: async () => ({ data: d }) }))));
  vi.stubGlobal("fetch", fetchMock);
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  render(<CategoryEditRow category={category} onSaved={onSaved} onCancel={onCancel} />);
  const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT").map(([, init]) => JSON.parse(String(init!.body)));
  return { onSaved, onCancel, puts, fetchMock };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CategoryEditRow", () => {
  it("shows the note before the type can be saved, then sends only the type", async () => {
    let answer!: (v: unknown) => void;
    const { onSaved, puts } = setup(new Promise((r) => (answer = r)));
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "R" } });
    expect(saveButton().disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Enter" });
    expect(puts()).toEqual([]);

    await act(async () => answer({ transactions: 12, amount: 1234.56, currency: "USD", budgeted: true }));
    const note = await screen.findByRole("status");
    expect(note.textContent).toContain("from Income to Transfer applies to all 12 of its existing transactions ($1,234.56).");
    expect(note.textContent).toContain("no longer count it as income or an expense, in past months too.");
    expect(note.textContent).toContain("Its budget is no longer used");

    await act(async () => fireEvent.click(saveButton()));
    expect(puts()).toEqual([{ id: 5, type: "R" }]);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("a rename alone asks for nothing; no change at all sends nothing", async () => {
    const { onSaved, onCancel, puts, fetchMock } = setup(Promise.resolve(null));
    await act(async () => fireEvent.click(saveButton()));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Payouts " } });
    await act(async () => fireEvent.click(saveButton()));
    expect(puts()).toEqual([{ id: 5, name: "Payouts" }]);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("keeps the row open with the server's reason when the change is refused", async () => {
    const { onSaved } = setup(Promise.resolve({ transactions: 0, amount: 0, currency: "USD", budgeted: false }), {
      ok: false, status: 409, json: async () => ({ error: '"Transfer" has to stay a transfer category' }),
    });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "E" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => fireEvent.click(saveButton()));
    expect(screen.getByRole("alert").textContent).toContain("has to stay a transfer");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("still warns, without numbers, when the impact can't be read", async () => {
    setup(Promise.resolve(null));
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "E" } });
    expect((await screen.findByRole("status")).textContent).toContain("applies to all of its existing transactions");
    expect(saveButton().disabled).toBe(false);
  });
});
