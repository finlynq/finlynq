// @vitest-environment jsdom
/**
 * The two-pane views (2026-12-02, owner request): rows on both sides share one
 * fixed height, and the reconcile page's transactions have an edit button that
 * doesn't also select or highlight the row.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TransactionsPane, type TxRow } from "@/components/reconcile/transactions-pane";
import { BankPane, type BankRow } from "@/components/reconcile/bank-pane";
import { DbPane, type DbTransactionRow } from "@/components/import/reconcile/db-pane";
import { FilePane } from "@/components/import/reconcile/file-pane";
import { PANE_ROW, PANE_ROW_TWO_LINE } from "@/components/import/reconcile/pane-table";

afterEach(cleanup);

const txRow: TxRow = {
  id: 7,
  date: "2026-11-16",
  amount: -2000,
  currency: "USD",
  payee: "To Example Card",
  category: "Transfer",
  status: "linked_primary",
  linkedBankTransactionId: "b1",
  suggestion: null,
};

const rowClass = (text: string) => screen.getByText(text).closest("tr")!.className;
const hasAll = (className: string, wanted: string) =>
  wanted.split(" ").every((c) => className.split(" ").includes(c));

describe("reconcile page", () => {
  it("edits a transaction from its pencil, without triggering the row", () => {
    const onEdit = vi.fn();
    const onRowClick = vi.fn();
    const props = {
      rows: [txRow], loading: false, onAccept: vi.fn(), onReject: vi.fn(), busySuggestionKey: null, onEdit, onRowClick,
    };
    const { rerender } = render(<TransactionsPane {...props} editingTxId={null} />);
    fireEvent.click(screen.getByTitle("Edit transaction"));
    expect(onEdit).toHaveBeenCalledWith(7);
    expect(onRowClick).not.toHaveBeenCalled();

    rerender(<TransactionsPane {...props} editingTxId={7} />);
    fireEvent.click(screen.getByTitle("Edit transaction"));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("gives both sides the same row height", () => {
    const bank = {
      id: "b1", date: "2026-11-16", amount: -2000, currency: "USD", payee: "Payment", status: "linked_primary",
      linkedTransactionId: 7, suggestedTransactionId: null, seenCount: 1, suggestedCategoryId: null, accountId: 1,
    } as BankRow;
    render(
      <>
        <TransactionsPane
          rows={[txRow]} loading={false} onAccept={vi.fn()} onReject={vi.fn()} busySuggestionKey={null}
          onEdit={vi.fn()} editingTxId={null}
        />
        <BankPane
          rows={[bank]} loading={false} onMaterialize={vi.fn()} onUnlink={vi.fn()} onDelete={vi.fn()} busyBankId={null}
        />
      </>,
    );
    expect(hasAll(rowClass("Payment"), PANE_ROW)).toBe(true);
    expect(hasAll(screen.getByTitle("Edit transaction").closest("tr")!.className, PANE_ROW)).toBe(true);
  });
});

describe("a suggested match", () => {
  it("takes one row on each side, so the rows below stay level", () => {
    const onAccept = vi.fn();
    const suggestion = {
      transactionId: 7, bankTransactionId: "b1", strategy: "fuzzy" as const, score: 0.7, reason: "±1d", daysOff: 1,
      amountDeltaAbs: 0, bankDate: "2026-11-17", bankAmount: -2000, bankCurrency: "USD", bankPayee: "Payment",
    };
    const bank = {
      id: "b1", date: "2026-11-17", amount: -2000, currency: "USD", payee: "Payment", status: "suggested_fuzzy",
      linkedTransactionId: null, suggestedTransactionId: 7, seenCount: 1, suggestedCategoryId: null, accountId: 1,
    } as BankRow;
    const { container } = render(
      <>
        <TransactionsPane
          rows={[{ ...txRow, status: "suggested_fuzzy", suggestion }]} loading={false} onAccept={onAccept}
          onReject={vi.fn()} busySuggestionKey={null} onEdit={vi.fn()} editingTxId={null}
        />
        <BankPane
          rows={[bank]} loading={false} onMaterialize={vi.fn()} onUnlink={vi.fn()} onDelete={vi.fn()} busyBankId={null}
        />
      </>,
    );
    const bodies = [...container.querySelectorAll("tbody")].map((b) => [...b.rows]);
    expect(bodies.map((rows) => rows.length)).toEqual([2, 2]);
    for (const row of bodies.flat()) expect(hasAll(row.className, PANE_ROW)).toBe(true);
    fireEvent.click(screen.getByText("Accept"));
    expect(onAccept).toHaveBeenCalledWith(suggestion);
  });
});

describe("staging review", () => {
  it("shows type and status under the payee, at the same height on both sides", () => {
    const ledger = {
      id: "b1", bankTransactionId: "b1", linkedTransactionId: 7, date: "2026-11-16", amount: -2000, currency: "USD",
      payee: "Ledger Payee", category: "Water", note: null, txType: "E", linkedStagedRowId: null,
      reconciliationFlag: null, runningBalance: 15898.66, anchorBalance: 15898.66,
    } as DbTransactionRow;
    const staged = {
      id: "s1", rowIndex: 1, date: "2026-11-16", amount: -2000, currency: "USD", payee: "File Payee", category: null,
      txType: "E", isDuplicate: false, rowStatus: "pending", reconcileState: "skipped_duplicate",
    } as never;
    render(
      <>
        <DbPane rows={[ledger]} loading={false} rowActions={() => null} />
        <FilePane
          stagedImportId="i1" rows={[staged]} selected={new Set()} expanded={new Set()} accounts={[]} holdings={[]}
          onToggleSelect={vi.fn()} onToggleExpand={vi.fn()} onRowUpdated={vi.fn()}
        />
      </>,
    );
    for (const payee of ["Ledger Payee", "File Payee"]) expect(hasAll(rowClass(payee), PANE_ROW_TWO_LINE)).toBe(true);
    expect(screen.getByText("File Payee").closest("td")!.textContent).toContain("already imported");
    expect(screen.getByText("Ledger Payee").closest("td")!.textContent).toContain("Water");
    expect(screen.queryByRole("columnheader", { name: "Type" })).toBeNull();
  });
});
