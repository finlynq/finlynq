// @vitest-environment jsdom
/**
 * GH #490: a click anywhere on a transaction row opens it for editing, but the
 * row's own controls, a near miss around them, selecting text and the second
 * click of a double click do not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TransactionTable } from "@/app/(app)/transactions/_components/transaction-table";
import type { Transaction } from "@/app/(app)/transactions/_types";

const tx = {
  id: 7,
  date: "2026-01-15",
  accountId: 1,
  accountName: "Example Card",
  accountAlias: null,
  accountType: "L",
  categoryId: 2,
  categoryName: "Coffee",
  categoryType: "E",
  currency: "USD",
  amount: -4.5,
  payee: "Coffee Shop",
  note: "",
  tags: "treat",
  isBusiness: 0,
  quantity: null,
  portfolioHolding: null,
} as unknown as Transaction;

const startEdit = vi.fn();
const toggleOne = vi.fn();
const confirmDelete = vi.fn();
const setFilters = vi.fn();

function renderTable() {
  const columns = ["select", "date", "payee", "tags", "amount", "actions"].map((id) => ({ id, visible: true }));
  render(
    <TransactionTable
      loading={false}
      txns={[tx]}
      columnPrefs={columns as never}
      accounts={[]}
      categories={[]}
      selected={new Set()}
      allSelected={false}
      draggingCol={null}
      sortPref={{ columnId: "date", direction: "desc" } as never}
      filters={{ tag: "" }}
      setFilters={setFilters}
      setPage={vi.fn()}
      toggleAll={vi.fn()}
      toggleOne={toggleOne}
      cycleSort={vi.fn()}
      findColFilter={() => undefined}
      setColFilter={vi.fn()}
      onColDragStart={() => vi.fn()}
      onColDragOver={() => vi.fn()}
      onColDragEnd={vi.fn()}
      startEdit={startEdit}
      duplicateTransaction={vi.fn()}
      openSplitDialog={vi.fn()}
      confirmDelete={confirmDelete}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
  window.getSelection()?.removeAllRanges();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("transaction row click", () => {
  it("opens the transaction from any plain cell", () => {
    renderTable();
    fireEvent.click(screen.getByText("Coffee Shop"), { detail: 1 });
    fireEvent.click(screen.getByText("-$4.50"), { detail: 1 });
    expect(startEdit).toHaveBeenCalledTimes(2);
    expect(startEdit).toHaveBeenCalledWith(tx);
  });

  it("leaves the checkbox, tag chip and action buttons to themselves", () => {
    renderTable();
    fireEvent.click(screen.getByLabelText("Select Coffee Shop"));
    expect(toggleOne).toHaveBeenCalledWith(7);
    fireEvent.click(screen.getByTitle("Filter by tag: treat"));
    expect(setFilters).toHaveBeenCalled();
    fireEvent.click(screen.getByTitle("Delete"));
    expect(confirmDelete).toHaveBeenCalledWith(tx);
    expect(startEdit).not.toHaveBeenCalled();
  });

  it("a near miss around the action buttons does nothing", () => {
    renderTable();
    fireEvent.click(screen.getByTitle("Delete").closest("td")!);
    expect(startEdit).not.toHaveBeenCalled();
  });

  it("the pencil still opens it, once", () => {
    renderTable();
    fireEvent.click(screen.getByTitle("Edit"));
    expect(startEdit).toHaveBeenCalledTimes(1);
  });

  it("selecting text, or the second click of a double click, does not open it", () => {
    renderTable();
    const payee = screen.getByText("Coffee Shop");
    fireEvent.click(payee, { detail: 2 });
    const range = document.createRange();
    range.selectNodeContents(payee);
    window.getSelection()!.addRange(range);
    fireEvent.click(payee, { detail: 1 });
    expect(startEdit).not.toHaveBeenCalled();
  });
});
