/**
 * Reconcile → "Create" on an investment account's bank row (GH #488).
 *
 * The portfolio forms open with the bank row's date, amount and payee already
 * filled in, and the entry they save is linked to that bank row so it leaves
 * the bank-only list. Client-safe; the pure parts are tested directly.
 *
 * The row's details travel in sessionStorage, not the URL: the URL carries only
 * the bank row id and the account id, so no payee or amount ends up in browser
 * history or a proxy log. Without the stored details (a new tab) the form opens
 * with the account only, and the saved entry is still linked.
 */

export const BANK_ROW_PARAM = "fromBankTransactionId";
const STORAGE_KEY = "pf-bank-row-prefill";

export type BankRowPrefill = {
  bankId: string;
  accountId: number;
  date: string;
  /** Signed, in the account's currency: negative = money out. */
  amount: number;
  currency: string;
  payee: string | null;
};

export function stashBankRowPrefill(p: BankRowPrefill): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    // Storage refused: the form opens with the account only.
  }
}

export function parseBankRowPrefill(raw: string | null, bankId: string): BankRowPrefill | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<BankRowPrefill>;
    if (
      p.bankId !== bankId ||
      typeof p.accountId !== "number" ||
      typeof p.date !== "string" ||
      typeof p.amount !== "number" ||
      !Number.isFinite(p.amount) ||
      typeof p.currency !== "string"
    ) {
      return null;
    }
    return {
      bankId,
      accountId: p.accountId,
      date: p.date,
      amount: p.amount,
      currency: p.currency,
      payee: typeof p.payee === "string" ? p.payee : null,
    };
  } catch {
    return null;
  }
}

export function readBankRowPrefill(bankId: string): BankRowPrefill | null {
  try {
    return parseBankRowPrefill(sessionStorage.getItem(STORAGE_KEY), bankId);
  } catch {
    return null;
  }
}

export function clearBankRowPrefill(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing to clear
  }
}

/** Where Reconcile sends the user: the operation chooser, bank row in tow. */
export function bankRowCreateHref(bankId: string, accountId: number): string {
  const params = new URLSearchParams({ [BANK_ROW_PARAM]: bankId, account: String(accountId) });
  return `/portfolio/new?${params.toString()}`;
}

/**
 * The chooser's link for one operation, keeping the bank row and account. For a
 * deposit the brokerage account is the DESTINATION, so the account param seeds
 * that side.
 */
export function opHrefKeepingBankRow(op: string, current: URLSearchParams): string {
  const params = new URLSearchParams({ op });
  const bankId = current.get(BANK_ROW_PARAM);
  const account = current.get("account");
  if (bankId) params.set(BANK_ROW_PARAM, bankId);
  if (account) params.set("account", account);
  const field = bankId ? (op === "deposit" ? "dest" : null) : current.get("accountField");
  if (field) params.set("accountField", field);
  return `/portfolio/new?${params.toString()}`;
}

/**
 * Transaction ids a portfolio operation's response names, in the order to try
 * linking: the single entry, then cash legs (what a bank row shows), then the
 * rest. A bank row links only to an entry in its own account, so a leg in the
 * other account is refused by the server and the next one is tried.
 */
const ID_KEYS = ["txId", "cashLegTxId", "destTxId", "sourceTxId", "toTxId", "fromTxId", "stockLegTxId"] as const;

export function createdTransactionIds(result: unknown): number[] {
  if (!result || typeof result !== "object") return [];
  const r = result as Record<string, unknown>;
  const ids: number[] = [];
  for (const key of ID_KEYS) {
    const v = r[key];
    if (typeof v === "number" && Number.isInteger(v) && v > 0 && !ids.includes(v)) ids.push(v);
  }
  return ids;
}

/** Link the new entry to the bank row. True when one of its legs was linked. */
export async function linkCreatedToBankRow(result: unknown, bankId: string): Promise<boolean> {
  for (const transactionId of createdTransactionIds(result)) {
    try {
      const res = await fetch("/api/reconcile/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId, bankTransactionId: bankId, linkType: "primary" }),
      });
      if (res.ok) return true;
    } catch {
      // try the next leg
    }
  }
  return false;
}
