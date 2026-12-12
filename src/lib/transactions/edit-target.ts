/**
 * What "Edit" opens for a transaction, wherever the button is: the Transactions
 * page and the reconcile page's Transactions pane. Client-side (it fetches).
 */

import { withReturnTo } from "@/lib/navigation/return-to";
import type {
  DialogLinkedSibling,
  DialogTransaction,
  TransactionDialogInitialState,
} from "@/components/transactions/transaction-dialog";

export type EditableTransaction = DialogTransaction & { kind?: string | null };

export type EditTarget =
  /** A page of its own: portfolio entries, which are edited as a whole pair. */
  | { kind: "page"; href: string }
  | { kind: "dialog"; state: TransactionDialogInitialState };

// Portfolio-kind rows go to /portfolio/new: the generic dialog can't safely
// edit paired rows because it would leave the cash-leg sibling stale.
// `*_cash_leg` rows resolve back via trade_link_id on the form's load path.
const PORTFOLIO_OP_FOR_KIND = new Map<string, string>([
  ["buy", "buy"],
  ["buy_cash_leg", "buy"],
  ["sell", "sell"],
  ["sell_cash_leg", "sell"],
  ["in_kind_transfer_in", "transfer"],
  ["in_kind_transfer_out", "transfer"],
  ["fx_from", "fx-conversion"],
  ["fx_to", "fx-conversion"],
  ["fx_fee", "fx-conversion"],
  ["portfolio_income", "income-expense"],
  ["portfolio_expense", "income-expense"],
  ["brokerage_deposit_in", "deposit"],
  ["brokerage_deposit_out", "deposit"],
  ["brokerage_withdrawal_in", "withdrawal"],
  ["brokerage_withdrawal_out", "withdrawal"],
]);

/** One transaction as the dialog needs it; null when it isn't there. */
export async function fetchEditableTransaction(id: number): Promise<EditableTransaction | null> {
  const res = await fetch(`/api/transactions?id=${id}`);
  if (!res.ok) throw new Error(`Could not load the transaction (HTTP ${res.status})`);
  const body = (await res.json()) as { data?: EditableTransaction[] };
  return body.data?.[0] ?? null;
}

/**
 * Siblings are fetched BEFORE the dialog opens, so it doesn't flicker open in
 * transaction mode and then flip to transfer mode.
 *
 * GH #512 — `returnTo` is where the portfolio form's Cancel and Save go back
 * to (the caller's own page, filters included).
 */
export async function loadEditTarget(
  t: EditableTransaction,
  opts: { returnTo?: string | null } = {},
): Promise<EditTarget> {
  const op = t.kind ? PORTFOLIO_OP_FOR_KIND.get(t.kind) : undefined;
  if (op) return { kind: "page", href: withReturnTo(`/portfolio/new?op=${op}&editId=${t.id}`, opts.returnTo) };

  // Rule for "open this in unified Transfer mode":
  //   1. row has link_id
  //   2. exactly one sibling shares the link_id (so N≤2 legs)
  //   3. the two rows reference DIFFERENT accounts
  // The legacy `category_type === 'R'` check was intentionally relaxed
  // (#8): transfer-shaped pairs whose category was renamed by the user
  // (e.g. `Non-Cash - Transfers`) still open here. Anything that fails
  // the rule (WP liquidations with N>2 legs, same-account conversions)
  // falls back to the standard transaction-mode edit + linked-siblings.
  let siblings: DialogLinkedSibling[] = [];
  if (t.linkId) {
    try {
      const r = await fetch(
        `/api/transactions/linked?linkId=${encodeURIComponent(t.linkId)}&excludeId=${t.id}`,
      );
      const d = r.ok ? ((await r.json()) as { data?: DialogLinkedSibling[] }) : { data: [] };
      siblings = Array.isArray(d.data) ? d.data : [];
    } catch {
      siblings = [];
    }
    const sibling = siblings.length === 1 ? siblings[0] : null;
    if (sibling && sibling.accountId != null && sibling.accountId !== t.accountId) {
      const other = siblingToTransaction(sibling);
      // Direction: the negative-amount leg is the source.
      const [debit, credit] = t.amount < 0 ? [t, other] : [other, t];
      return { kind: "dialog", state: { kind: "transfer-edit", debit, credit, linkId: t.linkId } };
    }
  }
  return { kind: "dialog", state: { kind: "transaction-edit", tx: t, linkedSiblings: siblings } };
}

/** Sibling responses are partial; fill in what the dialog's shape expects. */
function siblingToTransaction(s: DialogLinkedSibling): DialogTransaction {
  return {
    id: s.id,
    date: s.date,
    accountId: s.accountId ?? 0,
    categoryId: s.categoryId ?? 0,
    currency: s.currency,
    amount: s.amount,
    enteredAmount: s.enteredAmount,
    enteredCurrency: s.enteredCurrency,
    enteredFxRate: s.enteredFxRate,
    quantity: s.quantity,
    portfolioHolding: s.portfolioHolding,
    note: s.note ?? "",
    payee: s.payee ?? "",
    tags: s.tags ?? "",
    isBusiness: null,
    linkId: null,
  };
}
