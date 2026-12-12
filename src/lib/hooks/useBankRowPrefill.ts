"use client";

import { useCallback, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import {
  BANK_ROW_PARAM,
  clearBankRowPrefill,
  linkCreatedToBankRow,
  readBankRowPrefill,
  type BankRowPrefill,
} from "@/lib/reconcile/bank-row-prefill";
import { readReturnTo } from "@/lib/navigation/return-to";

/**
 * useBankRowPrefill — a portfolio form opened from Reconcile → Create on a
 * bank row (GH #488).
 *
 * `apply` runs ONCE with the bank row's details so the form can fill its own
 * fields (never in edit mode). `finish(res)` is called with the successful save
 * response: it links the new entry to the bank row and returns where to go
 * next (back to that account's Reconcile tab, or `?returnTo=` / /transactions
 * when the form was not opened from a bank row).
 */
export function useBankRowPrefill({
  isEdit,
  apply,
}: {
  isEdit: boolean;
  apply: (row: BankRowPrefill) => void;
}): { bankId: string | null; finish: (res: Response) => Promise<string> } {
  const params = useSearchParams();
  const bankId = isEdit ? null : params.get(BANK_ROW_PARAM);
  const accountParam = params.get("account");
  const appliedRef = useRef(false);
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });

  useEffect(() => {
    if (appliedRef.current || !bankId) return;
    appliedRef.current = true;
    const row = readBankRowPrefill(bankId);
    if (row) applyRef.current(row);
  }, [bankId]);

  // GH #512 — an edit opened from a list goes back to that list.
  const returnTo = readReturnTo(params);
  const finish = useCallback(
    async (res: Response): Promise<string> => {
      if (!bankId) return returnTo ?? "/transactions";
      const result = await res.json().catch(() => null);
      await linkCreatedToBankRow(result, bankId);
      clearBankRowPrefill();
      const account = accountParam && /^\d+$/.test(accountParam) ? accountParam : null;
      return account ? `/import?account=${account}&tab=reconcile` : "/import";
    },
    [bankId, accountParam, returnTo],
  );

  return { bankId, finish };
}
