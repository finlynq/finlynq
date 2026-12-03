/**
 * Rules for the rows of the reconcile page's two panes. Pure, client-safe.
 */

/**
 * What a transaction row says in its Payee column. Transfers have no payee
 * (2026-11-24: the description lives in the note), so they name the account on
 * the other side; an older payee that already names it is left alone.
 */
export function reconcilePayee(tx: {
  payee: string | null;
  amount: number;
  transferAccountName?: string | null;
}): string | null {
  const payee = tx.payee?.trim() || null;
  const other = tx.transferAccountName?.trim();
  if (!other) return payee;
  const out = tx.amount < 0;
  if (!payee) return out ? `To ${other}` : `From ${other}`;
  if (payee.toLowerCase().includes(other.toLowerCase())) return payee;
  return `${payee} (${out ? "to" : "from"} ${other})`;
}

/**
 * Bank rows newest first, and within a day in the order their transactions
 * have on the other pane, so a matched pair sits side by side. Rows with no
 * transaction come last in their day.
 */
export function orderBankRows<T extends { id: string; date: string }>(
  rows: T[],
  txOrder: number[],
  txFor: (bankId: string) => number | undefined,
): T[] {
  const position = new Map(txOrder.map((id, i) => [id, i]));
  const rank = (r: T) => {
    const tx = txFor(r.id);
    return (tx != null ? position.get(tx) : undefined) ?? Number.MAX_SAFE_INTEGER;
  };
  return [...rows].sort(
    (a, b) => b.date.localeCompare(a.date) || rank(a) - rank(b) || a.id.localeCompare(b.id),
  );
}
