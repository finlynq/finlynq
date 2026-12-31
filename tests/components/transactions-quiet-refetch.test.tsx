/**
 * @vitest-environment jsdom
 *
 * GH #542 / #543 — refetching the Transactions list keeps the rows on screen.
 * `loading` swaps the table for a skeleton, which collapses the page and jumps
 * to the top, so it may only be true when there is nothing to show yet.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { useTransactions } from "@/app/(app)/transactions/_hooks/use-transactions";
import { ReviewToolbar } from "@/app/(app)/transactions/_components/review-toolbar";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const filters = {
  id: "", startDate: "", endDate: "", accountId: "", categoryId: "", search: "", portfolioHolding: "", tag: "",
};
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>
);
const reply = (ids: number[]) => ({ ok: true, json: async () => ({ data: ids.map((id) => ({ id })), total: ids.length }) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useTransactions", () => {
  it("loadTxns keeps the rows and never reports loading; a page not fetched yet does", async () => {
    const answers = [deferred<unknown>(), deferred<unknown>(), deferred<unknown>()];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(() => answers[n++].promise));
    const seen: { loading: boolean; ids: number[] }[] = [];
    const { result, rerender } = renderHook(
      ({ page }) => {
        const r = useTransactions(filters, { columnId: "date", direction: "desc" }, [], [], page, { review: true });
        seen.push({ loading: r.loading, ids: r.txns.map((t) => t.id) });
        return r;
      },
      { wrapper, initialProps: { page: 0 } },
    );
    expect(result.current.loading).toBe(true);
    await act(async () => answers[0].resolve(reply([1, 2, 3])));
    await waitFor(() => expect(result.current.txns).toHaveLength(3));

    seen.length = 0;
    let settled = false;
    await act(async () => {
      void Promise.resolve(result.current.loadTxns()).then(() => (settled = true));
      await new Promise((r) => setTimeout(r, 20));
    });
    // In flight: same rows, not loading, and the caller is still waiting.
    expect(result.current.txns.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(settled).toBe(false);
    await act(async () => answers[1].resolve(reply([1, 3])));
    await waitFor(() => expect(result.current.txns.map((t) => t.id)).toEqual([1, 3]));
    expect(settled).toBe(true);
    expect(seen.some((s) => s.loading || s.ids.length === 0)).toBe(false);

    rerender({ page: 1 });
    await waitFor(() => expect(result.current.loading).toBe(true));
  });

  it("a failed refetch keeps the rows and does not reject", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply([1])).mockResolvedValue({ ok: false, status: 500 }));
    const { result } = renderHook(
      () => useTransactions(filters, { columnId: "date", direction: "desc" }, [], [], 0),
      { wrapper },
    );
    await waitFor(() => expect(result.current.txns).toHaveLength(1));
    await act(async () => expect(result.current.loadTxns()).resolves.toBeUndefined());
    expect(result.current.txns).toHaveLength(1);
  });
});

describe("ReviewToolbar", () => {
  const base = {
    total: 4, hasRows: true, includeMcp: false, assistantCount: 2,
    setIncludeMcp: async () => true, reloadRows: async () => {}, onMarkAllReviewed: () => {},
  };

  it("holds its sentence and the ticked box until both answers are in", async () => {
    const saved = deferred<boolean>();
    const rows = deferred<void>();
    const props = { ...base, setIncludeMcp: () => saved.promise, reloadRows: () => rows.promise };
    const { rerender } = render(<ReviewToolbar {...props} />);
    const box = () => screen.getByRole("checkbox") as HTMLInputElement;
    const before = screen.getByText(/^4 rows arrived/).textContent;

    fireEvent.click(box());
    expect(box().checked).toBe(true);
    // The setting is re-read before the rows are.
    rerender(<ReviewToolbar {...props} includeMcp />);
    await act(async () => saved.resolve(true));
    expect(screen.getByText(/^4 rows arrived/).textContent).toBe(before);
    expect(box().disabled).toBe(true);

    rerender(<ReviewToolbar {...props} includeMcp total={6} />);
    await act(async () => rows.resolve());
    expect(screen.getByText(/^6 rows arrived.*or an AI assistant/)).toBeTruthy();
    expect(box().checked).toBe(true);
    expect(box().disabled).toBe(false);
  });

  it("a failed save puts the box back and says so", async () => {
    const reloadRows = vi.fn(async () => {});
    render(<ReviewToolbar {...base} setIncludeMcp={async () => false} reloadRows={reloadRows} />);
    await act(async () => fireEvent.click(screen.getByRole("checkbox")));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Couldn't save that setting. Please try again.")).toBeTruthy();
    expect(reloadRows).not.toHaveBeenCalled();
  });
});
