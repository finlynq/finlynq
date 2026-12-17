"use client";

/**
 * TransactionDialog — canonical Add/Edit Transaction dialog. Owns its own
 * form state + submit logic. Used from /transactions for table create/edit
 * and from /reconcile for materialize-from-bank-row.
 *
 * Extracted from /transactions/page.tsx 2026-05-25 per plan/reuse-add-
 * transaction-dialog.md. Behavior preserved verbatim:
 *   - Transaction mode + Transfer mode (atomic both-leg pair via /api/
 *     transactions/transfer)
 *   - Edit mode: parent runs the four-check rule against linkId siblings
 *     before opening and passes `initialState.kind = 'transfer-edit'` or
 *     `'transaction-edit'` accordingly. No async flicker on open.
 *   - Prefill mode: caller provides `initialState.kind = 'transaction-
 *     prefill'` with partial form values. Used by /reconcile and (future)
 *     bulk-create flows.
 *   - Investment-account constraint: the picker hides investment accounts
 *     in new-entry mode (per CLAUDE.md "Investment accounts hidden from
 *     generic Add Transaction"). Edit-mode preserves them so legacy non-
 *     portfolio rows on investment accounts remain editable.
 *   - Live FX preview, holding-clearing effects, split editor, audit
 *     footer all behave as in the original inline dialog.
 *
 * Cross-page state coupling is exposed via callbacks rather than props:
 *   - `onRequestDelete(tx)` — Trash button in transaction-edit mode.
 *     Parent owns the confirmation modal.
 *   - `onLinkedSiblingClick(s)` — sibling button in linked-siblings panel.
 *     Parent owns navigation (table page jump etc).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TagInput } from "@/components/ui/tag-input";
import { PayeeInput } from "@/components/ui/payee-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { useDropdownOrder } from "@/components/dropdown-order-provider";
import { amountInputValue, formatCurrency, formatDate } from "@/lib/currency";
import { formatFxRate } from "@/lib/fx/rate-view";
import { useFxRatesInverted } from "@/components/currency-provider";
import { useActiveCurrencies } from "@/lib/hooks/useActiveCurrencies";
import {
  ArrowRightLeft,
  ChevronDown,
  Link2,
  Plus,
  Scissors,
  Search,
  Trash2,
} from "lucide-react";
import { type TransactionSource } from "@/lib/tx-source";
import { safeName } from "@/lib/safe-name";
import { todayISO } from "@/lib/utils/date";
import {
  RuleEditorDialog,
  type Category as RuleEditorCategory,
  type Account as RuleEditorAccount,
  type Holding as RuleEditorHolding,
} from "@/components/rules/rule-editor-dialog";
import { buildPayeeCategoryRule } from "@/lib/rules/build-payee-category-rule";
import { parseSaveError } from "@/lib/save-error";
import { SPLIT_SUM_TOLERANCE, splitMismatch } from "@/lib/transactions/split-balance";
import { formatMerchantCategory } from "@/lib/transactions/merchant-category-names";
import { lookupUrl } from "@/lib/transactions/lookup";
import type { Condition, Action } from "@/lib/rules/schema";
import { LotReallocationNotice } from "@/components/portfolio/lot-reallocation-notice";
import type { LotReallocationPreview } from "@/lib/portfolio/lots/types";
import { intlTag, flowArrow } from "@/lib/i18n/format-locale";
import { useTranslations } from "next-intl";

// ─── Public types ──────────────────────────────────────────────────────

export interface DialogAccount {
  id: number;
  name: string;
  currency: string;
  alias?: string | null;
  type?: string | null;
  isInvestment?: boolean;
  /** Archived accounts are hidden when CREATING but kept when EDITING — an
   *  existing transaction may well belong to one, and dropping it from the
   *  list would blank out the account select on an otherwise valid row. Same
   *  `!!editId ||` idiom as `isInvestment`. */
  archived?: boolean;
}

export interface DialogCategory {
  id: number;
  name: string;
  type: string;
  group: string;
}

export interface DialogHolding {
  id: number;
  accountId: number | null;
  name: string;
  symbol: string | null;
  accountName: string | null;
  currentShares?: number | null;
}

export interface DialogTransaction {
  id: number;
  date: string;
  accountId: number;
  categoryId: number;
  currency: string;
  amount: number;
  enteredAmount?: number | null;
  enteredCurrency?: string | null;
  enteredFxRate?: number | null;
  quantity: number | null;
  portfolioHolding: string | null;
  note: string;
  payee: string;
  tags: string;
  isBusiness: number | null;
  linkId: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  source?: TransactionSource | null;
  /** GH #450: the id another system gave this charge. Read-only here. */
  externalId?: string | null;
  /** GH #464: the bank's merchant category code (4 digits). Read-only. */
  merchantCategoryCode?: string | null;
}

export interface DialogLinkedSibling {
  id: number;
  date: string;
  accountId: number | null;
  accountName: string | null;
  accountCurrency: string | null;
  categoryId: number | null;
  categoryName: string | null;
  categoryType: string | null;
  amount: number;
  currency: string;
  enteredAmount: number | null;
  enteredCurrency: string | null;
  enteredFxRate: number | null;
  quantity: number | null;
  portfolioHolding: string | null;
  payee: string | null;
  note: string | null;
  tags: string | null;
}

export interface TransactionFormValues {
  date: string;
  accountId: string;
  categoryId: string;
  currency: string;
  amount: string;
  payee: string;
  note: string;
  tags: string;
  isBusiness: boolean;
  quantity: string;
  portfolioHoldingId: string;
}

export type TransactionDialogInitialState =
  | {
      kind: "transaction-edit";
      tx: DialogTransaction;
      linkedSiblings?: DialogLinkedSibling[];
    }
  | {
      kind: "transfer-edit";
      debit: DialogTransaction;
      credit: DialogTransaction;
      linkId: string;
    }
  | {
      kind: "transaction-prefill";
      values: Partial<TransactionFormValues>;
      /** Optional Transfer-tab seed (reconcile materialize, 2026-06-04). When
       *  present, the Transfer tab is pre-filled from the same bank row so
       *  switching tabs no longer wipes the context. `openInTransfer` (set when
       *  a matched `create_transfer` rule named the other account) opens the
       *  dialog directly in Transfer mode; a seeded account alone does not. */
      transferSeed?: {
        fromAccountId?: string;
        toAccountId?: string;
        date?: string;
        amount?: string;
        note?: string;
        openInTransfer?: boolean;
      };
    }
  | {
      /** Open in Transfer mode without any prefill (Quick-add Transfer entry). */
      kind: "transfer-create";
    };

export interface TransactionSavedContext {
  mode: "create" | "update";
  isTransfer: boolean;
  /** Both legs of a newly created transfer, so a caller can pick the leg on a
   *  given account (the reconcile tabs link a bank row to the leg on ITS
   *  account, which is the credit leg for money arriving). */
  legs?: {
    fromTxId: number;
    toTxId: number;
    fromAccountId: number;
    toAccountId: number;
  };
}

export interface TransactionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: DialogAccount[];
  categories: DialogCategory[];
  holdings: DialogHolding[];
  /** Mode discriminator. Unset = plain create. */
  initialState?: TransactionDialogInitialState | null;
  /** FINLYNQ-125 — opt-in: when true AND the dialog is in new-entry
   *  transaction mode with a payee + category set, offer an "Also create a
   *  rule for next time" affordance (auto-create or seed the RuleEditorDialog).
   *  Wired `true` only from the reconcile/import inbox tabs; the generic
   *  /transactions dialog leaves it at the default (off). */
  offerRuleSuggestion?: boolean;
  /** Invoked after a successful create or update (single tx OR transfer
   *  pair). For transfer mode, `savedTxId` is the debit leg id. */
  onSaved: (savedTxId: number, ctx: TransactionSavedContext) => void | Promise<void>;
  /** Trash button in transaction-edit mode. Parent owns the confirm modal. */
  onRequestDelete?: (tx: DialogTransaction) => void;
  /** Sibling button in linked-siblings panel. Parent owns navigation. */
  onLinkedSiblingClick?: (sibling: DialogLinkedSibling) => void;
}

// ─── Internal types ────────────────────────────────────────────────────

type DialogMode = "transaction" | "transfer";

type FxPreview =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; rate: number; source: string; converted: number; date: string; from: string; to: string }
  | { state: "needs-override" }
  | { state: "error"; message: string };

// A split row is a category + amount, with its own note and tags. It has no
// account: a split always belongs to the transaction's account (reports read
// the parent's account), so the field the phone app and the Split dialog used
// to offer did nothing and is gone everywhere.
interface SplitRow {
  categoryId: string;
  amount: string;
  note: string;
  tags: string;
}

interface TransferFormState {
  date: string;
  fromAccountId: string;
  toAccountId: string;
  amount: string;
  receivedAmount: string;
  holdingName: string;
  destHoldingName: string;
  quantity: string;
  destQuantity: string;
  fromHoldingId: string;
  toHoldingId: string;
  note: string;
  tags: string;
}

interface TransferEditState {
  linkId: string;
  fromTxId: number;
  toTxId: number;
}

const emptySplitRow = (): SplitRow => ({ categoryId: "", amount: "", note: "", tags: "" });

const FORM_DEFAULTS: TransactionFormValues = {
  date: todayISO(),
  accountId: "",
  categoryId: "",
  currency: "CAD",
  amount: "",
  payee: "",
  note: "",
  tags: "",
  isBusiness: false,
  quantity: "",
  portfolioHoldingId: "",
};

const TRANSFER_DEFAULTS: TransferFormState = {
  date: todayISO(),
  fromAccountId: "",
  toAccountId: "",
  amount: "",
  receivedAmount: "",
  holdingName: "",
  destHoldingName: "",
  quantity: "",
  destQuantity: "",
  fromHoldingId: "",
  toHoldingId: "",
  note: "",
  tags: "",
};

// ─── Component ─────────────────────────────────────────────────────────

export function TransactionDialog({
  open,
  onOpenChange,
  accounts,
  categories,
  holdings,
  initialState,
  offerRuleSuggestion = false,
  onSaved,
  onRequestDelete,
  onLinkedSiblingClick,
}: TransactionDialogProps) {
  const tr = useTranslations("transactions.dialog");
  const tSource = useTranslations("transactions.sources");
  // Form (transaction mode)
  const [form, setForm] = useState<TransactionFormValues>(FORM_DEFAULTS);
  // Currency options: built-in fiat UNION the user's active currencies (#291).
  const currencyOptions = useActiveCurrencies(form.currency);
  const { inverted: fxRatesInverted } = useFxRatesInverted();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showSplits, setShowSplits] = useState(false);
  const [splitRows, setSplitRows] = useState<SplitRow[]>([emptySplitRow(), emptySplitRow()]);
  // The edited transaction already has saved splits (so "Remove splits" applies).
  const [hasSavedSplits, setHasSavedSplits] = useState(false);
  // "Remove splits" was clicked: the splits are deleted when the dialog saves.
  const [removeSplitsOnSave, setRemoveSplitsOnSave] = useState(false);

  // Mode + transfer state
  const [dialogMode, setDialogMode] = useState<DialogMode>("transaction");
  const [transferForm, setTransferForm] = useState<TransferFormState>(TRANSFER_DEFAULTS);
  const [transferEdit, setTransferEdit] = useState<TransferEditState | null>(null);
  const [destHoldingTouched, setDestHoldingTouched] = useState(false);
  const [destQuantityTouched, setDestQuantityTouched] = useState(false);
  const [transferReceivedTouched, setTransferReceivedTouched] = useState(false);
  // FINLYNQ-317 — the sent/received pair as ORIGINALLY booked, on a
  // cross-currency transfer edit. Lets the rate caption show the rate the user
  // actually got on that date rather than the market rate for the same date.
  const [transferBooked, setTransferBooked] = useState<{ sent: number; received: number } | null>(null);

  // FX preview
  const [fxPreview, setFxPreview] = useState<FxPreview>({ state: "idle" });
  const fxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [transferFxPreview, setTransferFxPreview] = useState<FxPreview>({ state: "idle" });
  const transferFxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // UI state
  const [submitError, setSubmitError] = useState<{ message: string; currency?: string } | null>(null);
  // In-flight guard for the transaction save. Without it a double-click on
  // "Create Transaction" fired two POSTs and booked the transaction twice
  // (review 2026-07-30, finding #10).
  const [saving, setSaving] = useState(false);
  // FINLYNQ-176 — when an edit is lot-locked, hold the reallocation preview so
  // the user can confirm proceeding (reallocate dependents) instead of failing.
  const [reallocPreview, setReallocPreview] = useState<LotReallocationPreview | null>(null);
  const [reallocPending, setReallocPending] = useState(false);
  const [linkedSiblings, setLinkedSiblings] = useState<DialogLinkedSibling[]>([]);
  const [transferDeleting, setTransferDeleting] = useState(false);

  // ─── Rule suggestion (FINLYNQ-125) ──────────────────────────────────
  // Opt-in via `offerRuleSuggestion` (reconcile/import only). The tx always
  // saves + reconciles FIRST; the rule POST is best-effort and never blocks.
  const [alsoCreateRule, setAlsoCreateRule] = useState(false);
  const [ruleNotice, setRuleNotice] = useState<string | null>(null);
  const [ruleEditorOpen, setRuleEditorOpen] = useState(false);
  const [ruleSeed, setRuleSeed] = useState<{ payee: string; categoryId: number } | null>(null);

  // Edit context — derived from initialState. Held in a ref so async splits
  // fetch can match it on resolve.
  const [editingTx, setEditingTx] = useState<DialogTransaction | null>(null);
  const [transferEditCredit, setTransferEditCredit] = useState<DialogTransaction | null>(null);
  const editId = editingTx?.id ?? null;

  const sortAccount = useDropdownOrder("account");
  const sortCategory = useDropdownOrder("category");
  const sortHolding = useDropdownOrder("holding");

  // ─── Seed state on open transition ──────────────────────────────────
  // Tracks the previous `open` value so we only seed on false→true edges.
  // NOTE: the false→true seeding effect is declared *below* the
  // seedFromInitialState/resetToCreateDefaults function declarations so the
  // effect closure doesn't reference them before their lexical declaration
  // (react-hooks/immutability, FINLYNQ-119). Hook call order is unchanged —
  // no hooks sit between here and that effect.
  const wasOpen = useRef(false);

  function seedFromInitialState() {
    setSubmitError(null);
    setTransferDeleting(false);
    if (!initialState) {
      resetToCreateDefaults();
      return;
    }
    if (initialState.kind === "transaction-edit") {
      const t = initialState.tx;
      setEditingTx(t);
      setTransferEditCredit(null);
      setTransferEdit(null);
      setDialogMode("transaction");
      setForm({
        date: t.date,
        accountId: String(t.accountId),
        categoryId: String(t.categoryId),
        currency: t.enteredCurrency ?? t.currency,
        amount: amountInputValue(t.enteredAmount ?? t.amount, t.enteredCurrency ?? t.currency),
        payee: t.payee || "",
        note: t.note || "",
        tags: t.tags || "",
        isBusiness: t.isBusiness === 1,
        quantity: t.quantity != null ? String(t.quantity) : "",
        portfolioHoldingId: t.portfolioHolding || "",
      });
      setShowAdvanced(t.isBusiness === 1 || t.quantity != null || !!t.portfolioHolding);
      setShowSplits(false);
      setSplitRows([emptySplitRow(), emptySplitRow()]);
      setHasSavedSplits(false);
      setRemoveSplitsOnSave(false);
      setLinkedSiblings(initialState.linkedSiblings ?? []);
      // Async load existing splits
      fetch(`/api/transactions/splits?transactionId=${t.id}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((rows: Array<{ categoryId: number | null; amount: number; enteredAmount?: number | null; note: string | null; tags?: string | null }>) => {
          if (Array.isArray(rows) && rows.length > 0) {
            setSplitRows(
              rows.map((r) => ({
                categoryId: r.categoryId ? String(r.categoryId) : "",
                // Rows are typed as positive numbers in the form's (entered)
                // currency; the transaction's sign is applied on save. Stored
                // rows carry the sign and the account currency, so show the
                // entered amount without its sign, or the "left" badge counts
                // a -63.85 purchase's -63.85 of splits as 127.70 short.
                amount: amountInputValue(Math.abs(r.enteredAmount ?? r.amount), t.enteredCurrency ?? t.currency),
                note: r.note ?? "",
                // Loaded so a re-save keeps them: the splits POST replaces
                // every row, and it used to be sent without tags (wiping them).
                tags: r.tags ?? "",
              })),
            );
            setHasSavedSplits(true);
            setShowSplits(true);
          }
        })
        .catch(() => {});
      return;
    }
    if (initialState.kind === "transfer-edit") {
      const { debit, credit, linkId } = initialState;
      setEditingTx(debit);
      setTransferEditCredit(credit);
      setLinkedSiblings([]);
      setDialogMode("transfer");
      setTransferEdit({ linkId, fromTxId: debit.id, toTxId: credit.id });

      const sourceLegAmount = Math.abs(debit.enteredAmount ?? debit.amount);
      // FINLYNQ-317 — the destination leg's `amount` is the ONLY column
      // denominated in the DESTINATION account's currency. createTransferPair
      // stamps BOTH legs with the source currency in `enteredCurrency` /
      // `enteredAmount` and keeps the conversion in `enteredFxRate`, so
      // `credit.enteredAmount` is the amount SENT. Reading it here showed 300
      // USD under an "Amount received (CAD)" label and — because the seed below
      // marks the field user-touched — saving re-booked the pair at 1:1,
      // silently destroying the rate the user actually banked.
      const destLegAmount = Math.abs(credit.amount);
      const sourceAcct = accounts.find((a) => a.id === debit.accountId);
      const destAcct = accounts.find((a) => a.id === credit.accountId);
      const isCrossCcy = !!sourceAcct && !!destAcct && sourceAcct.currency !== destAcct.currency;

      const sourceLegHolding = debit.portfolioHolding;
      const destLegHolding = credit.portfolioHolding;
      const sourceLegQty =
        debit.quantity != null ? Math.abs(debit.quantity) : credit.quantity != null ? Math.abs(credit.quantity) : 0;
      const destLegQty = credit.quantity != null ? Math.abs(credit.quantity) : debit.quantity != null ? Math.abs(debit.quantity) : 0;
      const inKindHolding = sourceLegHolding ?? destLegHolding ?? "";
      const inKindQty = sourceLegQty || destLegQty;
      const isInKind = !!inKindHolding && inKindQty > 0;
      const destQtyDiffers = isInKind && sourceLegQty > 0 && destLegQty > 0 && Math.abs(sourceLegQty - destLegQty) > 1e-9;
      const destHoldingDiffers =
        isInKind && !!sourceLegHolding && !!destLegHolding && destLegHolding !== sourceLegHolding;

      setTransferForm({
        date: debit.date,
        fromAccountId: String(debit.accountId),
        toAccountId: String(credit.accountId),
        amount: amountInputValue(sourceLegAmount, debit.enteredCurrency ?? debit.currency),
        receivedAmount: isCrossCcy ? amountInputValue(destLegAmount, credit.currency) : "",
        holdingName: isInKind ? inKindHolding : "",
        destHoldingName: destHoldingDiffers ? (destLegHolding ?? "") : "",
        quantity: isInKind ? String(sourceLegQty || inKindQty) : "",
        destQuantity: destQtyDiffers ? String(destLegQty) : "",
        fromHoldingId: "",
        toHoldingId: "",
        note: debit.note || credit.note || "",
        tags: debit.tags || credit.tags || "",
      });
      setDestHoldingTouched(destHoldingDiffers);
      setDestQuantityTouched(destQtyDiffers);
      // Pre-filled receivedAmount IS the canonical booked rate; mark touched
      // so the FX preview doesn't auto-overwrite with a fresh market rate.
      setTransferReceivedTouched(true);
      setTransferBooked(isCrossCcy ? { sent: sourceLegAmount, received: destLegAmount } : null);
      return;
    }
    if (initialState.kind === "transfer-create") {
      resetToCreateDefaults();
      setDialogMode("transfer");
      return;
    }
    // transaction-prefill
    resetToCreateDefaults();
    setForm((prev) => ({ ...prev, ...initialState.values }));
    // Reconcile materialize (2026-06-04): seed the Transfer tab from the same
    // bank row so switching tabs keeps the date/amount/source account, and
    // open in Transfer mode when a rule named a destination account.
    const seed = initialState.transferSeed;
    if (seed) {
      setTransferForm((tf) => ({
        ...tf,
        ...(seed.fromAccountId != null ? { fromAccountId: seed.fromAccountId } : {}),
        ...(seed.toAccountId != null ? { toAccountId: seed.toAccountId } : {}),
        ...(seed.date != null ? { date: seed.date } : {}),
        ...(seed.amount != null ? { amount: seed.amount } : {}),
        ...(seed.note != null ? { note: seed.note } : {}),
      }));
      if (seed.openInTransfer) {
        setDialogMode("transfer");
      }
    }
  }

  function resetToCreateDefaults() {
    setEditingTx(null);
    setTransferEditCredit(null);
    setTransferEdit(null);
    setDialogMode("transaction");
    setForm({
      ...FORM_DEFAULTS,
      date: todayISO(),
    });
    setShowAdvanced(false);
    setShowSplits(false);
    setSplitRows([emptySplitRow(), emptySplitRow()]);
    setHasSavedSplits(false);
    setRemoveSplitsOnSave(false);
    setTransferForm({
      ...TRANSFER_DEFAULTS,
      date: todayISO(),
    });
    setTransferReceivedTouched(false);
    setTransferBooked(null);
    setDestHoldingTouched(false);
    setDestQuantityTouched(false);
    setTransferFxPreview({ state: "idle" });
    setLinkedSiblings([]);
    setAlsoCreateRule(false);
    setRuleNotice(null);
  }

  // Seed on the false→true `open` edge. Declared after the two seed helpers
  // above so the effect closure references them post-declaration (FINLYNQ-119).
  useEffect(() => {
    if (open && !wasOpen.current) {
      seedFromInitialState();
    }
    wasOpen.current = open;
    // initialState changes are picked up at next open transition; we don't
    // want a mid-edit re-seed to wipe user edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Reset received-touched flag whenever the user types a new source amount in
  // cross-currency transfer mode (allows FX preview to refill the dest).
  // This is mirrored inside the input's onChange but lifted here for clarity.

  // Clear per-side holding state when an account transitions away from
  // investment (full behavior preserved from the original inline dialog).
  const prevFromIsInvestmentRef = useRef(false);
  const prevToIsInvestmentRef = useRef(false);
  useEffect(() => {
    const fromAcct = accounts.find((a) => String(a.id) === transferForm.fromAccountId);
    const toAcct = accounts.find((a) => String(a.id) === transferForm.toAccountId);
    const fromIsInvestment = fromAcct?.isInvestment === true;
    const toIsInvestment = toAcct?.isInvestment === true;

    if (prevFromIsInvestmentRef.current && !fromIsInvestment) {
      setTransferForm((tf) => ({
        ...tf,
        fromHoldingId: "",
        holdingName: "",
        quantity: "",
      }));
    }
    if (prevToIsInvestmentRef.current && !toIsInvestment) {
      setTransferForm((tf) => ({
        ...tf,
        toHoldingId: "",
        destHoldingName: "",
        destQuantity: "",
      }));
      setDestHoldingTouched(false);
      setDestQuantityTouched(false);
    }
    if (
      !fromIsInvestment &&
      !toIsInvestment &&
      (prevFromIsInvestmentRef.current || prevToIsInvestmentRef.current)
    ) {
      setTransferForm((tf) => ({
        ...tf,
        holdingName: "",
        destHoldingName: "",
        quantity: "",
        destQuantity: "",
        fromHoldingId: "",
        toHoldingId: "",
      }));
      setDestHoldingTouched(false);
      setDestQuantityTouched(false);
    }

    prevFromIsInvestmentRef.current = fromIsInvestment;
    prevToIsInvestmentRef.current = toIsInvestment;
  }, [transferForm.fromAccountId, transferForm.toAccountId, accounts]);

  // ─── FX preview (transaction mode) ──────────────────────────────────
  useEffect(() => {
    if (fxTimer.current) clearTimeout(fxTimer.current);
    if (!open) {
      setFxPreview({ state: "idle" });
      return;
    }
    const acct = accounts.find((a) => String(a.id) === form.accountId);
    const accountCurrency = acct?.currency;
    const amountNum = parseFloat(form.amount);
    if (
      !accountCurrency ||
      !form.currency ||
      !form.amount ||
      !Number.isFinite(amountNum) ||
      amountNum === 0 ||
      form.currency === accountCurrency
    ) {
      setFxPreview({ state: "idle" });
      return;
    }
    setFxPreview({ state: "loading" });
    fxTimer.current = setTimeout(() => {
      const params = new URLSearchParams({
        from: form.currency,
        to: accountCurrency,
        date: form.date,
        amount: String(Math.abs(amountNum)),
      });
      fetch(`/api/fx/preview?${params}`)
        .then(async (r) => {
          const d = await r.json().catch(() => ({}));
          if (!r.ok) {
            setFxPreview({ state: "error", message: d?.error ?? tr("fx.lookupFailed") });
            return;
          }
          if (d?.needsOverride === true) {
            setFxPreview({ state: "needs-override" });
            return;
          }
          const sign = amountNum < 0 ? -1 : 1;
          setFxPreview({
            state: "ok",
            rate: Number(d.rate ?? 0),
            source: String(d.source ?? "—"),
            converted: sign * Number(d.converted ?? 0),
            date: String(d.date ?? form.date),
            from: form.currency,
            to: accountCurrency,
          });
        })
        .catch((e) => setFxPreview({ state: "error", message: String(e?.message ?? tr("fx.networkError")) }));
    }, 300);
    return () => {
      if (fxTimer.current) clearTimeout(fxTimer.current);
    };
    // `tr` is left out on purpose: only the fallback error text uses it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form.accountId, form.amount, form.currency, form.date, accounts]);

  // ─── FX preview (transfer mode) ─────────────────────────────────────
  useEffect(() => {
    if (transferFxTimer.current) clearTimeout(transferFxTimer.current);
    if (!open || dialogMode !== "transfer") {
      setTransferFxPreview({ state: "idle" });
      return;
    }
    const fromAcct = accounts.find((a) => String(a.id) === transferForm.fromAccountId);
    const toAcct = accounts.find((a) => String(a.id) === transferForm.toAccountId);
    const amountNum = parseFloat(transferForm.amount);
    if (
      !fromAcct ||
      !toAcct ||
      !transferForm.amount ||
      !Number.isFinite(amountNum) ||
      amountNum <= 0 ||
      fromAcct.currency === toAcct.currency
    ) {
      setTransferFxPreview({ state: "idle" });
      return;
    }
    setTransferFxPreview({ state: "loading" });
    transferFxTimer.current = setTimeout(() => {
      const params = new URLSearchParams({
        from: fromAcct.currency,
        to: toAcct.currency,
        date: transferForm.date,
        amount: String(amountNum),
      });
      fetch(`/api/fx/preview?${params}`)
        .then(async (r) => {
          const d = await r.json().catch(() => ({}));
          if (!r.ok) {
            setTransferFxPreview({ state: "error", message: d?.error ?? tr("fx.lookupFailed") });
            return;
          }
          if (d?.needsOverride === true) {
            setTransferFxPreview({ state: "needs-override" });
            return;
          }
          const converted = Number(d.converted ?? 0);
          setTransferFxPreview({
            state: "ok",
            rate: Number(d.rate ?? 0),
            source: String(d.source ?? "—"),
            converted,
            date: String(d.date ?? transferForm.date),
            from: fromAcct.currency,
            to: toAcct.currency,
          });
          if (!transferReceivedTouched) {
            setTransferForm((tf) => ({ ...tf, receivedAmount: converted.toFixed(2) }));
          }
        })
        .catch((e) => setTransferFxPreview({ state: "error", message: String(e?.message ?? tr("fx.networkError")) }));
    }, 300);
    return () => {
      if (transferFxTimer.current) clearTimeout(transferFxTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dialogMode, transferForm.fromAccountId, transferForm.toAccountId, transferForm.amount, transferForm.date, accounts]);

  // ─── Handlers ───────────────────────────────────────────────────────
  // FINLYNQ-125 — `ruleIntent` is driven by which submit path fired:
  //   "none"      → plain create/update (default; /transactions + checkbox off)
  //   "auto"      → checkbox ticked: best-effort POST /api/rules after save
  //   "customize" → "Customize…": after save, open the seeded RuleEditorDialog
  // The tx POST + splits + onSaved (reconcile link) ALWAYS complete first; the
  // rule step is best-effort and never blocks the save/reconcile.
  async function handleSubmit(
    e: React.FormEvent,
    ruleIntent: "none" | "auto" | "customize" = "none",
    confirmReallocation = false,
  ) {
    e.preventDefault();
    // Double-submit guard — a second click while the POST is in flight would
    // book the transaction twice (there is no idempotency key on the route).
    if (saving) return;
    setSubmitError(null);
    setRuleNotice(null);
    if (!confirmReallocation) setReallocPreview(null);

    if (!form.accountId) {
      setSubmitError({ message: tr("errors.pickAccount") });
      return;
    }
    if (!form.categoryId) {
      setSubmitError({ message: tr("errors.pickCategory") });
      return;
    }
    if (!form.amount || Number.isNaN(parseFloat(form.amount))) {
      setSubmitError({ message: tr("errors.enterAmount") });
      return;
    }
    const sel = accounts.find((a) => String(a.id) === form.accountId);
    if (sel?.isInvestment === true && !form.portfolioHoldingId) {
      setSubmitError({ message: tr("errors.pickHolding", { account: sel.name }) });
      return;
    }
    // Split rows must add up to the transaction (the server refuses them
    // otherwise, AFTER the transaction itself has saved). Check first.
    if (showSplits) {
      const filled = splitRows.filter((r) => r.amount).map((r) => Math.abs(parseFloat(r.amount) || 0));
      const total = Math.abs(parseFloat(form.amount) || 0);
      const mismatch = splitMismatch(total, filled);
      if (mismatch) {
        setSubmitError({
          message: mismatch.left > 0
            ? tr("errors.splitLeft", { total: formatCurrency(mismatch.splitTotal, form.currency), amount: formatCurrency(mismatch.left, form.currency) })
            : tr("errors.splitOver", { total: formatCurrency(mismatch.splitTotal, form.currency), amount: formatCurrency(-mismatch.left, form.currency) }),
        });
        return;
      }
    }

    const body: Record<string, unknown> = {
      ...(editId ? { id: editId } : {}),
      date: form.date,
      accountId: Number(form.accountId),
      categoryId: Number(form.categoryId),
      enteredCurrency: form.currency,
      enteredAmount: parseFloat(form.amount),
      payee: form.payee,
      note: form.note,
      tags: form.tags,
      isBusiness: form.isBusiness ? 1 : 0,
    };
    if (form.quantity) body.quantity = parseFloat(form.quantity);
    if (form.portfolioHoldingId) body.portfolioHolding = form.portfolioHoldingId;
    // FINLYNQ-176 — on the confirm pass, opt into reallocating dependents.
    if (confirmReallocation && editId) body.confirmReallocation = true;

    // Everything past this point touches the network. A thrown fetch (offline,
    // DNS, aborted connection) used to escape handleSubmit entirely, leaving
    // the user staring at an unchanged dialog with no indication the save
    // failed. The dialog now stays OPEN with input preserved and an error
    // shown, per the form-validation convention.
    setSaving(true);
    try {
      const res = await fetch("/api/transactions", {
        method: editId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        // Read a CLONE so `parseSaveError` below still has an unconsumed body.
        const data = await res.clone().json().catch(() => ({}));
        if (data?.code === "fx-currency-needs-override") {
          setSubmitError({
            message: tr("errors.noFxRate", { currency: data.currency ?? form.currency }),
            currency: data.currency ?? form.currency,
          });
        } else if (data?.code === "portfolio_edit_blocked" && editId) {
          // The edited row opened a lot that's been sold/transferred out.
          // FINLYNQ-176 — fetch the reallocation preview and let the user
          // confirm proceeding instead of dead-ending.
          setSubmitError({
            message: tr("errors.lotBlockedEdit"),
          });
          setReallocPreview(null);
          setReallocPending(true);
          try {
            const pRes = await fetch("/api/transactions/lot-replan-preview", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ op: "edit", id: editId }),
            });
            if (pRes.ok) {
              const pData = await pRes.json().catch(() => null);
              if (pData?.preview) setReallocPreview(pData.preview as LotReallocationPreview);
            }
          } finally {
            setReallocPending(false);
          }
        } else {
          // parseSaveError owns HTTP 423 → the canonical DEK_LOCKED_MESSAGE
          // ("Unlock your data to make changes"), which the hand-rolled
          // `data?.error` read here used to bury under a raw server string.
          setSubmitError({ message: await parseSaveError(res, tr("errors.saveFailed", { status: res.status })) });
        }
        return;
      }
      // A successful (re)save clears any pending reallocation prompt.
      setReallocPreview(null);

      let savedTxId = editId;
      if (!savedTxId) {
        const created = await res.json();
        savedTxId = created.id;
      }

      // Splits are a SEPARATE POST after the transaction exists. Its response
      // was previously never checked, so a failed/locked splits write was
      // silently discarded and the dialog closed as if everything saved. The
      // transaction itself is already committed, so onSaved (reconcile link,
      // list refresh) still runs — but the dialog stays open with the error.
      let splitsError: string | null = null;
      if (removeSplitsOnSave && editId) {
        // "Remove splits": the transaction goes back to one category.
        const delRes = await fetch(`/api/transactions/splits?transactionId=${editId}`, { method: "DELETE" });
        if (!delRes.ok) {
          splitsError = await parseSaveError(delRes, tr("errors.splitsRemoveFailed", { status: delRes.status }));
        }
      } else if (showSplits && splitRows.some((r) => r.amount) && savedTxId) {
        const sign = parseFloat(form.amount) < 0 ? -1 : 1;
        const splitRes = await fetch("/api/transactions/splits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactionId: savedTxId,
            // Rows are in the form's currency; the server converts them to the
            // account currency at the transaction's own rate.
            amountsIn: "entered",
            splits: splitRows
              .filter((r) => r.amount)
              .map((r) => ({
                categoryId: r.categoryId ? parseInt(r.categoryId) : null,
                amount: sign * Math.abs(parseFloat(r.amount) || 0),
                note: r.note,
                tags: r.tags,
              })),
          }),
        });
        if (!splitRes.ok) {
          splitsError = await parseSaveError(
            splitRes,
            tr("errors.splitsFailed", { status: splitRes.status }),
          );
        }
      }

      if (savedTxId) {
        await onSaved(savedTxId, {
          mode: editId ? "update" : "create",
          isTransfer: false,
        });
      }

      if (splitsError) {
        setSubmitError({
          message: tr("errors.savedSplitsNot", { error: splitsError }),
        });
        return;
      }

      // ─── Rule suggestion (FINLYNQ-125) ────────────────────────────────
      // Runs ONLY after the tx save + reconcile link above succeeded. A failure
      // here never unwinds the saved tx — at worst it leaves a soft amber notice
      // and keeps the dialog open.
      const trimmedPayee = form.payee.trim();
      const catId = Number(form.categoryId);
      if (ruleIntent === "customize" && trimmedPayee && catId > 0) {
        setRuleSeed({ payee: trimmedPayee, categoryId: catId });
        setRuleEditorOpen(true);
        onOpenChange(false); // close main dialog; sibling editor opens as it closes
        return;
      }
      if (ruleIntent === "auto" && trimmedPayee && catId > 0) {
        try {
          const ruleRes = await fetch("/api/rules", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildPayeeCategoryRule(trimmedPayee, catId)),
          });
          if (!ruleRes.ok) {
            const data = await ruleRes.json().catch(() => ({}));
            // Transaction is already saved; surface a soft notice and keep the
            // dialog open so the user can retry "Customize…" if they want.
            setRuleNotice(
              data?.error
                ? tr("errors.ruleFailedDetail", { error: String(data.error) })
                : tr("errors.ruleFailed"),
            );
            return;
          }
        } catch (err) {
          setRuleNotice(
            err instanceof Error
              ? tr("errors.ruleFailedDetail", { error: err.message })
              : tr("errors.ruleFailed"),
          );
          return;
        }
      }

      onOpenChange(false);
    } catch (err) {
      setSubmitError({
        message:
          err instanceof Error
            ? tr("errors.unreachableDetail", { error: err.message })
            : tr("errors.unreachable"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTransferSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    const fromAccountId = Number(transferForm.fromAccountId);
    const toAccountId = Number(transferForm.toAccountId);
    if (!fromAccountId || !toAccountId) {
      setSubmitError({ message: tr("errors.pickBothAccounts") });
      return;
    }

    const fromAcctCheck = accounts.find((a) => a.id === fromAccountId);
    const toAcctCheck = accounts.find((a) => a.id === toAccountId);
    const bothInv = fromAcctCheck?.isInvestment === true && toAcctCheck?.isInvestment === true;
    if (fromAccountId === toAccountId && !bothInv) {
      setSubmitError({ message: tr("errors.accountsMustDiffer") });
      return;
    }

    const enteredAmount = parseFloat(transferForm.amount || "0");
    const isInKind = bothInv;
    let quantityNum: number | undefined;
    let holdingName: string | undefined;
    if (isInKind) {
      holdingName = transferForm.holdingName.trim();
      if (!holdingName) {
        setSubmitError({ message: tr("errors.pickInKindHolding") });
        return;
      }
      const q = parseFloat(transferForm.quantity);
      if (!Number.isFinite(q) || q <= 0) {
        setSubmitError({ message: tr("errors.inKindQuantity") });
        return;
      }
      quantityNum = q;
      if (!Number.isFinite(enteredAmount) || enteredAmount < 0) {
        setSubmitError({ message: tr("errors.cashAmountNonNegative") });
        return;
      }
    } else {
      if (!Number.isFinite(enteredAmount) || enteredAmount <= 0) {
        setSubmitError({ message: tr("errors.amountPositive") });
        return;
      }
    }

    const fromAcct = fromAcctCheck;
    const toAcct = toAcctCheck;
    const isCrossCcy = !!fromAcct && !!toAcct && fromAcct.currency !== toAcct.currency;

    let fromHoldingPin: number | undefined;
    let toHoldingPin: number | undefined;
    let singleSideQuantity: number | undefined;
    if (!isInKind) {
      if (fromAcct?.isInvestment === true) {
        if (!transferForm.fromHoldingId) {
          setSubmitError({ message: tr("errors.pickSourceHolding", { account: fromAcct.name }) });
          return;
        }
        fromHoldingPin = Number(transferForm.fromHoldingId);
      }
      if (toAcct?.isInvestment === true) {
        if (!transferForm.toHoldingId) {
          setSubmitError({ message: tr("errors.pickDestHolding", { account: toAcct.name }) });
          return;
        }
        toHoldingPin = Number(transferForm.toHoldingId);
      }
      if (!transferEdit && (fromHoldingPin != null || toHoldingPin != null)) {
        const q = parseFloat(transferForm.quantity);
        if (!Number.isFinite(q) || q <= 0) {
          setSubmitError({
            message: tr("errors.investmentQuantity"),
          });
          return;
        }
        singleSideQuantity = q;
      }
    }

    let receivedAmount: number | undefined;
    if (isCrossCcy && transferForm.receivedAmount) {
      const parsed = parseFloat(transferForm.receivedAmount);
      if (Number.isFinite(parsed) && parsed >= 0) receivedAmount = parsed;
    }

    const body: Record<string, unknown> = {
      fromAccountId,
      toAccountId,
      enteredAmount,
      date: transferForm.date,
      ...(receivedAmount != null ? { receivedAmount } : {}),
      ...(fromHoldingPin != null ? { fromHoldingId: fromHoldingPin } : {}),
      ...(toHoldingPin != null ? { toHoldingId: toHoldingPin } : {}),
      ...(singleSideQuantity != null ? { quantity: singleSideQuantity } : {}),
      ...(transferForm.note ? { note: transferForm.note } : {}),
      ...(transferForm.tags ? { tags: transferForm.tags } : {}),
      ...(transferEdit ? { linkId: transferEdit.linkId } : {}),
    };

    const isEdit = !!transferEdit;
    if (isInKind) {
      body.holdingName = holdingName;
      body.quantity = quantityNum;
      const destOverride = transferForm.destHoldingName.trim();
      if (destOverride && destOverride !== holdingName) {
        body.destHoldingName = destOverride;
      } else if (isEdit) {
        body.destHoldingName = null;
      }
      const destQtyRaw = transferForm.destQuantity.trim();
      if (destQuantityTouched && destQtyRaw) {
        const parsed = parseFloat(destQtyRaw);
        if (Number.isFinite(parsed) && parsed > 0 && parsed !== quantityNum) {
          body.destQuantity = parsed;
        } else if (isEdit) {
          body.destQuantity = null;
        }
      } else if (isEdit) {
        body.destQuantity = null;
      }
    } else if (isEdit) {
      body.holdingName = null;
      body.destHoldingName = null;
      body.quantity = null;
      body.destQuantity = null;
    }

    const res = await fetch("/api/transactions/transfer", {
      method: isEdit ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data?.code === "fx-currency-needs-override") {
        setSubmitError({
          message: tr("errors.noFxRate", { currency: data.currency ?? toAcct?.currency ?? tr("errors.destinationCurrency") }),
          currency: data.currency,
        });
      } else {
        setSubmitError({ message: data?.error ?? tr("errors.saveFailed", { status: res.status }) });
      }
      return;
    }

    // Best-effort: return the debit leg id when we can recover it from the
    // server response, else fall back to the existing edit-pair fromTxId.
    let debitTxId = transferEdit?.fromTxId ?? 0;
    let legs: TransactionSavedContext["legs"];
    try {
      const created = await res.clone().json();
      // `/api/transactions/transfer` returns `fromTransactionId` (the debit
      // leg) and `toTransactionId` (the credit leg). The reconcile tabs link
      // the bank row to whichever leg is on its account; `fromTxId`/`id` kept
      // as defensive fallbacks.
      if (typeof created?.fromTransactionId === "number") debitTxId = created.fromTransactionId;
      else if (typeof created?.fromTxId === "number") debitTxId = created.fromTxId;
      else if (typeof created?.id === "number") debitTxId = created.id;
      if (typeof created?.fromTransactionId === "number" && typeof created?.toTransactionId === "number") {
        legs = {
          fromTxId: created.fromTransactionId,
          toTxId: created.toTransactionId,
          fromAccountId,
          toAccountId,
        };
      }
    } catch {
      /* response may not have JSON body — ignore */
    }
    await onSaved(debitTxId, {
      mode: isEdit ? "update" : "create",
      isTransfer: true,
      ...(legs ? { legs } : {}),
    });
    onOpenChange(false);
  }

  async function handleTransferDelete() {
    if (!transferEdit) return;
    setTransferDeleting(true);
    try {
      await fetch(`/api/transactions/transfer?linkId=${encodeURIComponent(transferEdit.linkId)}`, {
        method: "DELETE",
      });
    } finally {
      setTransferDeleting(false);
    }
    await onSaved(transferEdit.fromTxId, { mode: "update", isTransfer: true });
    onOpenChange(false);
  }

  // ─── Computed ───────────────────────────────────────────────────────
  // Split rows are entered without a sign and saved with the transaction's
  // sign (see the splits POST in handleSubmit), so they are totalled the same
  // way: sizes against the transaction's size.
  const splitAllocated = useMemo(
    () => splitRows.reduce((s, r) => s + Math.abs(parseFloat(r.amount) || 0), 0),
    [splitRows],
  );
  const splitRemaining = Math.abs(parseFloat(form.amount) || 0) - splitAllocated;
  const splitBalanced = Math.abs(splitRemaining) <= SPLIT_SUM_TOLERANCE;

  // ─── Rule suggestion eligibility (FINLYNQ-125) ──────────────────────
  // Render the affordance ONLY when explicitly opted-in AND in new-entry
  // transaction mode with both a payee and a category set. Never in edit mode,
  // transfer mode, or the generic /transactions dialog (prop defaults off).
  const ruleSelectedCategory = useMemo(
    () => categories.find((c) => String(c.id) === form.categoryId) ?? null,
    [categories, form.categoryId],
  );
  const ruleEligible =
    offerRuleSuggestion &&
    dialogMode === "transaction" &&
    !editId &&
    form.payee.trim().length > 0 &&
    !!ruleSelectedCategory;

  // Map the dialog's FK lists into the RuleEditorDialog shapes once (no new
  // fetch — the inbox tabs already pass these in full).
  const ruleEditorCategories: RuleEditorCategory[] = useMemo(
    () => categories.map((c) => ({ id: c.id, name: c.name, type: c.type, group: c.group })),
    [categories],
  );
  const ruleEditorAccounts: RuleEditorAccount[] = useMemo(
    () => accounts.map((a) => ({ id: a.id, name: a.name })),
    [accounts],
  );
  const ruleEditorHoldings: RuleEditorHolding[] = useMemo(
    () => holdings.map((h) => ({ id: h.id, name: h.name })),
    [holdings],
  );
  const ruleSeedConditions: Condition[] = ruleSeed
    ? [{ field: "payee", op: "contains", value: ruleSeed.payee }]
    : [];
  const ruleSeedActions: Action[] = ruleSeed
    ? [{ kind: "set_category", categoryId: ruleSeed.categoryId }]
    : [];
  const ruleSeedName = ruleSeed ? tr("ruleSeedName", { payee: ruleSeed.payee.slice(0, 100) }) : "";

  // ─── Render ─────────────────────────────────────────────────────────
  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setEditingTx(null);
          setTransferEditCredit(null);
          setDialogMode("transaction");
          setSubmitError(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {dialogMode === "transfer"
              ? editId
                ? tr("titleEditTransfer")
                : tr("titleNewTransfer")
              : editId
                ? tr("titleEditTransaction")
                : tr("titleNewTransaction")}
          </DialogTitle>
        </DialogHeader>

        {!editId && (
          <div className="inline-flex rounded-md border bg-muted/40 p-0.5 self-start">
            <button
              type="button"
              onClick={() => {
                setDialogMode("transaction");
                setSubmitError(null);
              }}
              className={`px-3 py-1 text-sm rounded transition-colors ${dialogMode === "transaction" ? "bg-background shadow-sm font-medium" : "text-muted-foreground hover:text-foreground"}`}
            >
              {tr("tabTransaction")}
            </button>
            <button
              type="button"
              onClick={() => {
                setDialogMode("transfer");
                setSubmitError(null);
              }}
              className={`px-3 py-1 text-sm rounded transition-colors flex items-center gap-1.5 ${dialogMode === "transfer" ? "bg-background shadow-sm font-medium" : "text-muted-foreground hover:text-foreground"}`}
            >
              <ArrowRightLeft className="h-3.5 w-3.5" /> {tr("tabTransfer")}
            </button>
          </div>
        )}

        {dialogMode === "transaction" && (
          <form
            onSubmit={(e) => handleSubmit(e, ruleEligible && alsoCreateRule ? "auto" : "none")}
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>{tr("date")}</Label>
                <Input
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>{tr("amount")}</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  onBlur={() => setForm((f) => ({ ...f, amount: amountInputValue(f.amount, f.currency) }))}
                  placeholder="-50.00"
                  required
                />
              </div>
            </div>
            {fxPreview.state !== "idle" && (
              <div className="text-xs text-muted-foreground -mt-2">
                {fxPreview.state === "loading" && <span>{tr("fx.loading")}</span>}
                {fxPreview.state === "ok" && (
                  <span>
                    {tr("fx.accountLabel")}{" "}
                    <span className="font-mono font-medium text-foreground">
                      {formatCurrency(fxPreview.converted, fxPreview.to)}
                    </span>
                    <span className="ms-1.5 opacity-70">
                      ({formatFxRate(fxPreview.rate, fxPreview.from, fxPreview.to, fxRatesInverted)} · {fxPreview.source} · {fxPreview.date})
                    </span>
                  </span>
                )}
                {fxPreview.state === "needs-override" && (
                  <span className="text-amber-600 dark:text-amber-400">
                    {tr.rich("fx.rateUnavailable", {
                      link: (c) => (
                        <Link href="/settings/general" className="underline hover:no-underline">
                          {c}
                        </Link>
                      ),
                    })}
                  </span>
                )}
                {fxPreview.state === "error" && (
                  <span className="text-rose-600 dark:text-rose-400">{fxPreview.message}</span>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>{tr("account")}</Label>
                <Combobox
                  value={form.accountId}
                  onValueChange={(v) => {
                    const acct = accounts.find((a) => String(a.id) === v);
                    const stillValid = form.portfolioHoldingId
                      ? holdings.some(
                          (h) => h.name === form.portfolioHoldingId && String(h.accountId) === v,
                        )
                      : true;
                    setForm({
                      ...form,
                      accountId: v,
                      currency: acct?.currency ?? "CAD",
                      portfolioHoldingId: stillValid ? form.portfolioHoldingId : "",
                    });
                  }}
                  items={sortAccount(
                    accounts
                      .filter((a) => !!editId || (a.isInvestment !== true && a.archived !== true))
                      .map((a): ComboboxItemShape => ({ value: String(a.id), label: a.name })),
                    (a) => Number(a.value),
                    (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                  )}
                  placeholder={tr("selectAccount")}
                  searchPlaceholder={tr("searchAccounts")}
                  emptyMessage={tr("noMatches")}
                  className="w-full"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{tr("category")}</Label>
                <Combobox
                  value={form.categoryId}
                  onValueChange={(v) => setForm({ ...form, categoryId: v })}
                  items={sortCategory(
                    categories.map((c): ComboboxItemShape => ({
                      value: String(c.id),
                      label: `${c.group} - ${c.name}`,
                    })),
                    (c) => Number(c.value),
                    (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                  )}
                  placeholder={tr("selectCategory")}
                  searchPlaceholder={tr("searchCategories")}
                  emptyMessage={tr("noMatches")}
                  className="w-full"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label>{tr("payee")}</Label>
                  {/* GH #494 phase one: search the web for an unfamiliar payee.
                      Opens in a new tab; only the payee text leaves the app. */}
                  {(() => {
                    const href = lookupUrl(form.payee);
                    return href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        title={tr("lookupTitle")}
                      >
                        <Search className="h-3 w-3" /> {tr("lookup")}
                      </a>
                    ) : null;
                  })()}
                </div>
                <PayeeInput
                  value={form.payee}
                  onValueChange={(v) => setForm((f) => ({ ...f, payee: v }))}
                  onPick={(p) =>
                    // A picked payee brings the category last used with it,
                    // but only into an EMPTY category the list still has.
                    setForm((f) => ({
                      ...f,
                      payee: p.name,
                      categoryId:
                        !f.categoryId && p.categoryId != null && categories.some((c) => c.id === p.categoryId)
                          ? String(p.categoryId)
                          : f.categoryId,
                    }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>{tr("currency")}</Label>
                <Select value={form.currency} onValueChange={(v) => setForm({ ...form, currency: v ?? "CAD" })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {currencyOptions.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>{tr("note")}</Label>
              <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>{tr("tagsCommaSeparated")}</Label>
              <TagInput value={form.tags} onValueChange={(v) => setForm({ ...form, tags: v })} />
            </div>

            {(() => {
              const sel = accounts.find((a) => String(a.id) === form.accountId);
              if (sel?.isInvestment !== true) return null;
              const accountHoldings = holdings.filter((h) => h.accountId === sel.id);
              const cash = accountHoldings.find((h) => !h.symbol);
              const items: ComboboxItemShape[] = [
                ...(cash
                  ? [{ value: cash.name, label: tr("cashSleeveOption", { name: cash.name }) } satisfies ComboboxItemShape]
                  : []),
                ...sortHolding(
                  accountHoldings
                    .filter((h) => h !== cash)
                    .map((h): ComboboxItemShape => ({
                      value: h.name,
                      label: h.symbol ? `${h.name} (${h.symbol})` : h.name,
                    })),
                  (h) => accountHoldings.find((x) => x.name === h.value)?.id ?? h.value,
                  (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                ),
              ];
              return (
                <div className="space-y-1.5 rounded-md border border-violet-200 dark:border-violet-900 bg-violet-50/40 dark:bg-violet-950/20 p-3">
                  <Label>
                    {tr("portfolioHolding")} <span className="text-rose-600">*</span>
                  </Label>
                  <Combobox
                    value={form.portfolioHoldingId}
                    onValueChange={(v) => setForm({ ...form, portfolioHoldingId: v })}
                    items={items}
                    placeholder={cash ? tr("cashAuto") : tr("pickHolding")}
                    searchPlaceholder={tr("searchHoldings")}
                    emptyMessage={tr("noMatches")}
                    className="w-full"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {tr.rich("investmentAccountHint", { account: sel.name, bdi: (c) => <bdi>{c}</bdi> })}
                  </p>
                </div>
              );
            })()}

            {editId && linkedSiblings.length > 0 && (
              <div className="space-y-2 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/50 dark:bg-sky-950/30 p-3">
                <div className="text-[11px] text-sky-700/80 dark:text-sky-300/80">
                  {tr("multiLegHint")}
                </div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-300">
                  <Link2 className="h-3.5 w-3.5" />
                  {tr("linkedTransactions", { count: linkedSiblings.length })}
                </div>
                <div className="space-y-1">
                  {linkedSiblings.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onLinkedSiblingClick?.(s)}
                      className="flex w-full items-center justify-between gap-2 rounded-md bg-background/50 px-2 py-1.5 text-xs hover:bg-background transition-colors border border-transparent hover:border-sky-200 dark:hover:border-sky-800"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-muted-foreground font-mono shrink-0">{formatDate(s.date)}</span>
                        <span className="truncate font-medium">{s.accountName ? <bdi>{s.accountName}</bdi> : "—"}</span>
                        {s.portfolioHolding && (
                          <span className="text-muted-foreground truncate">· <bdi>{s.portfolioHolding}</bdi></span>
                        )}
                      </div>
                      <span
                        className={`font-mono font-semibold shrink-0 ${s.amount >= 0 ? "text-emerald-600" : "text-rose-600"}`}
                      >
                        {formatCurrency(s.amount, s.currency)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors w-full"
              onClick={() => {
                // Opening the editor again takes back a pending "Remove splits".
                if (!showSplits) setRemoveSplitsOnSave(false);
                setShowSplits(!showSplits);
              }}
            >
              <Scissors className={`h-4 w-4 transition-transform ${showSplits ? "text-violet-500" : ""}`} />
              {showSplits ? tr("hideSplits") : tr("splitThis")}
            </button>

            {removeSplitsOnSave && (
              <p className="text-xs text-muted-foreground">{tr("splitsRemovedOnSave")}</p>
            )}

            {showSplits && (
              <div className="space-y-2 border rounded-lg p-3 bg-muted/20">
                <div className="text-xs text-muted-foreground font-medium">
                  {tr("splitRowsHint")}
                </div>
                {splitRows.map((row, i) => (
                  <div key={i} className="space-y-1.5 border-b border-border/60 pb-2 last-of-type:border-b-0">
                  <div className="flex gap-1.5 items-center">
                    <Combobox
                      value={row.categoryId}
                      onValueChange={(v) => {
                        const next = [...splitRows];
                        next[i] = { ...next[i], categoryId: v };
                        setSplitRows(next);
                      }}
                      items={sortCategory(
                        categories.map((c): ComboboxItemShape => ({
                          value: String(c.id),
                          label: c.name,
                        })),
                        (c) => Number(c.value),
                        (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                      )}
                      placeholder={tr("category")}
                      searchPlaceholder={tr("searchCategories")}
                      emptyMessage={tr("noMatches")}
                      size="sm"
                      className="h-7 flex-1 text-xs"
                    />
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      className="h-7 text-xs w-24 font-mono"
                      placeholder="0.00"
                      value={row.amount}
                      onChange={(e) => {
                        const next = [...splitRows];
                        next[i] = { ...next[i], amount: e.target.value };
                        setSplitRows(next);
                      }}
                      onBlur={() =>
                        setSplitRows((rows) =>
                          rows.map((r, j) => (j === i ? { ...r, amount: amountInputValue(r.amount, form.currency) } : r)),
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0 text-muted-foreground"
                      onClick={() => setSplitRows(splitRows.filter((_, j) => j !== i))}
                      disabled={splitRows.length <= 2}
                      aria-label={tr("removeSplitRow")}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                  {/* Same fields as the phone app's split editor: note + tags per row. */}
                  <div className="flex gap-1.5 items-start pe-[34px]">
                    <Input
                      className="h-7 text-xs flex-1"
                      placeholder={tr("note")}
                      value={row.note}
                      onChange={(e) => {
                        const next = [...splitRows];
                        next[i] = { ...next[i], note: e.target.value };
                        setSplitRows(next);
                      }}
                    />
                    <div className="flex-1 min-w-0">
                      <TagInput
                        value={row.tags}
                        onValueChange={(v) =>
                          setSplitRows((rows) => rows.map((r, j) => (j === i ? { ...r, tags: v } : r)))
                        }
                        className="min-h-7 py-0.5 text-xs md:text-xs"
                        placeholder={tr("tags")}
                        hideNearDuplicateNote
                      />
                    </div>
                  </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full h-7 text-xs"
                  onClick={() => setSplitRows([...splitRows, emptySplitRow()])}
                >
                  <Plus className="h-3 w-3 me-1" /> {tr("addRow")}
                </Button>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    {tr("allocated")}{" "}
                    <span className="font-mono">{formatCurrency(splitAllocated, form.currency)}</span>
                  </span>
                  {splitBalanced ? (
                    <Badge variant="outline" className="text-[10px] border-emerald-300 text-emerald-600 bg-emerald-50">
                      {tr("balanced")}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[10px] border-rose-300 text-rose-600 bg-rose-50">
                      {splitRemaining > 0
                        ? tr("left", { amount: formatCurrency(splitRemaining, form.currency) })
                        : tr("over", { amount: formatCurrency(Math.abs(splitRemaining), form.currency) })}
                    </Badge>
                  )}
                </div>
                {/* Undo a saved split: back to the transaction's one category on save. */}
                {hasSavedSplits && editingTx && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full h-7 text-xs text-destructive"
                    onClick={() => {
                      setRemoveSplitsOnSave(true);
                      setShowSplits(false);
                    }}
                  >
                    {tr("removeSplits")}
                  </Button>
                )}
              </div>
            )}

            <button
              type="button"
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors w-full"
              onClick={() => setShowAdvanced(!showAdvanced)}
            >
              <ChevronDown className={`h-4 w-4 transition-transform ${showAdvanced ? "rotate-180" : ""}`} />
              {tr("advancedOptions")}
            </button>

            {showAdvanced && (
              <div className="space-y-4 border rounded-lg p-4 bg-muted/20">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>{tr("quantity")}</Label>
                    <Input
                      type="number"
                      step="0.0001"
                      value={form.quantity}
                      onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                      placeholder={tr("quantityPlaceholder")}
                    />
                  </div>
                  {accounts.find((a) => String(a.id) === form.accountId)?.isInvestment !== true && (
                    <div className="space-y-1.5">
                      <Label>{tr("portfolioHolding")}</Label>
                      <Combobox
                        value={form.portfolioHoldingId}
                        onValueChange={(v) => setForm({ ...form, portfolioHoldingId: v })}
                        items={(() => {
                          const accountHoldings = form.accountId
                            ? holdings.filter((h) => String(h.accountId) === form.accountId)
                            : holdings;
                          return [
                            ...sortHolding(
                              accountHoldings.map((h): ComboboxItemShape => ({
                                value: h.name,
                                label: `${h.symbol ? `${h.name} (${h.symbol})` : h.name}${h.accountName ? ` — ${h.accountName}` : ""}`,
                              })),
                              (h) => accountHoldings.find((x) => x.name === h.value)?.id ?? h.value,
                              (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                            ),
                            ...(form.portfolioHoldingId &&
                            !holdings.some((h) => h.name === form.portfolioHoldingId)
                              ? [
                                  {
                                    value: form.portfolioHoldingId,
                                    label: form.portfolioHoldingId,
                                  } satisfies ComboboxItemShape,
                                ]
                              : []),
                          ];
                        })()}
                        placeholder={tr("none")}
                        searchPlaceholder={tr("searchHoldings")}
                        emptyMessage={tr("noMatches")}
                        className="w-full"
                      />
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="isBusiness"
                    checked={form.isBusiness}
                    onChange={(e) => setForm({ ...form, isBusiness: e.target.checked })}
                    className="h-4 w-4 rounded border-input"
                  />
                  <Label htmlFor="isBusiness" className="cursor-pointer">
                    {tr("businessExpense")}
                  </Label>
                </div>
              </div>
            )}

            {submitError && (
              <div className="rounded-md border border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {submitError.message}{" "}
                {submitError.currency && (
                  <Link href="/settings/general" className="underline hover:no-underline">
                    {tr("addCustomRate")}
                  </Link>
                )}
              </div>
            )}

            {/* FINLYNQ-176 — lot-locked edit: show the reallocation preview and
                a confirm button to proceed (reallocate dependents). */}
            {(reallocPreview || reallocPending) && (
              <div className="space-y-2">
                <LotReallocationNotice preview={reallocPreview} loading={reallocPending} />
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="w-full"
                  disabled={reallocPending || saving}
                  onClick={(e) => handleSubmit(e, "none", true)}
                >
                  {tr("reallocateSave")}
                </Button>
              </div>
            )}

            {editingTx && (() => {
              const created = editingTx.createdAt ? new Date(editingTx.createdAt).toLocaleString(intlTag(null)) : null;
              const updated = editingTx.updatedAt ? new Date(editingTx.updatedAt).toLocaleString(intlTag(null)) : null;
              const sourceLabel = editingTx.source ? tSource(editingTx.source) : null;
              const externalId = editingTx.externalId || null;
              const merchantCategory = formatMerchantCategory(editingTx.merchantCategoryCode);
              if (!created && !updated && !sourceLabel && !externalId && !merchantCategory) return null;
              return (
                <div className="text-[11px] text-muted-foreground border-t pt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {created && <span>{tr("createdAt", { date: created })}</span>}
                  {updated && <span>{tr("updatedAtDot", { date: updated })}</span>}
                  {sourceLabel && (
                    <Badge variant="outline" className="text-[10px] py-0 px-1.5">
                      {sourceLabel}
                    </Badge>
                  )}
                  {externalId && (
                    <span className="basis-full break-all" title={tr("externalIdTitle")}>
                      {tr("externalId")} <span className="font-mono">{externalId}</span>
                    </span>
                  )}
                  {merchantCategory && (
                    <span className="basis-full" title={tr("merchantCategoryTitle")}>
                      {tr("merchantCategory", { value: merchantCategory })}
                    </span>
                  )}
                </div>
              );
            })()}

            {/* Rule suggestion (FINLYNQ-125) — opt-in, new-entry tx mode only.
                The tx saves + reconciles first; the rule is best-effort. */}
            {ruleEligible && (
              <div className="space-y-1.5 rounded-md border border-sky-200 dark:border-sky-900 bg-sky-50/40 dark:bg-sky-950/20 p-3">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="alsoCreateRule"
                    checked={alsoCreateRule}
                    onChange={(e) => setAlsoCreateRule(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <Label htmlFor="alsoCreateRule" className="cursor-pointer">
                    {tr("alsoCreateRule")}
                  </Label>
                </div>
                <p className="text-[11px] text-muted-foreground ps-6">
                  {tr.rich("ruleSummary", {
                    payee: form.payee.trim(),
                    category: ruleSelectedCategory?.name ?? "",
                    code: (c) => <span className="font-mono text-foreground">{c}</span>,
                    bdi: (c) => <bdi>{c}</bdi>,
                  })}
                  {" · "}
                  <button
                    type="button"
                    className="underline hover:no-underline text-sky-700 dark:text-sky-300 disabled:opacity-50"
                    disabled={saving}
                    onClick={(e) => handleSubmit(e, "customize")}
                  >
                    {tr("customize")}
                  </button>
                </p>
              </div>
            )}

            {ruleNotice && (
              <div className="rounded-md border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {ruleNotice}
              </div>
            )}

            <div className="flex gap-2">
              {editingTx && onRequestDelete && (
                <Button
                  type="button"
                  variant="outline"
                  className="text-destructive border-destructive/30"
                  onClick={() => {
                    onRequestDelete(editingTx);
                    onOpenChange(false);
                  }}
                >
                  <Trash2 className="h-4 w-4 me-1.5" /> {tr("delete")}
                </Button>
              )}
              <Button type="submit" className="flex-1" disabled={saving}>
                {saving
                  ? editId ? tr("updating") : tr("creating")
                  : editId ? tr("updateTransaction") : tr("createTransaction")}
              </Button>
            </div>
          </form>
        )}

        {dialogMode === "transfer" && (
          <form onSubmit={handleTransferSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>{tr("date")}</Label>
                <Input
                  type="date"
                  value={transferForm.date}
                  onChange={(e) => setTransferForm({ ...transferForm, date: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>{tr("amountSent")}</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={transferForm.amount}
                  onChange={(e) => {
                    setTransferReceivedTouched(false);
                    setTransferForm({ ...transferForm, amount: e.target.value });
                  }}
                  onBlur={() => {
                    const ccy = accounts.find((a) => String(a.id) === transferForm.fromAccountId)?.currency;
                    if (ccy) setTransferForm((f) => ({ ...f, amount: amountInputValue(f.amount, ccy) }));
                  }}
                  placeholder="100.00"
                  required
                />
              </div>
            </div>
            {(() => {
              const fromAcctPicker = accounts.find((a) => String(a.id) === transferForm.fromAccountId);
              const toAcctPicker = accounts.find((a) => String(a.id) === transferForm.toAccountId);
              const fromIsInv = fromAcctPicker?.isInvestment === true;
              const toIsInv = toAcctPicker?.isInvestment === true;
              const allowSameAccount =
                (fromIsInv && toIsInv) ||
                (fromIsInv && !toAcctPicker) ||
                (!fromAcctPicker && toIsInv);
              return (
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>{tr("fromAccount")}</Label>
                    <Combobox
                      value={transferForm.fromAccountId}
                      onValueChange={(v) => setTransferForm({ ...transferForm, fromAccountId: v })}
                      items={sortAccount(
                        accounts
                          .filter((a) => !!editId || (a.isInvestment !== true && a.archived !== true))
                          .filter((a) => allowSameAccount || String(a.id) !== transferForm.toAccountId)
                          .map((a): ComboboxItemShape => ({
                            value: String(a.id),
                            label: `${a.name} · ${a.currency}`,
                          })),
                        (a) => Number(a.value),
                        (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                      )}
                      placeholder={tr("sourceAccount")}
                      searchPlaceholder={tr("searchAccounts")}
                      emptyMessage={tr("noMatches")}
                      className="w-full"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>{tr("toAccount")}</Label>
                    <Combobox
                      value={transferForm.toAccountId}
                      onValueChange={(v) => setTransferForm({ ...transferForm, toAccountId: v })}
                      items={sortAccount(
                        accounts
                          .filter((a) => !!editId || (a.isInvestment !== true && a.archived !== true))
                          .filter((a) => allowSameAccount || String(a.id) !== transferForm.fromAccountId)
                          .map((a): ComboboxItemShape => ({
                            value: String(a.id),
                            label: `${a.name} · ${a.currency}`,
                          })),
                        (a) => Number(a.value),
                        (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                      )}
                      placeholder={tr("destinationAccount")}
                      searchPlaceholder={tr("searchAccounts")}
                      emptyMessage={tr("noMatches")}
                      className="w-full"
                    />
                  </div>
                </div>
              );
            })()}

            {(() => {
              const fromAcct = accounts.find((a) => String(a.id) === transferForm.fromAccountId);
              const toAcct = accounts.find((a) => String(a.id) === transferForm.toAccountId);
              const fromInv = fromAcct?.isInvestment === true;
              const toInv = toAcct?.isInvestment === true;
              if (!fromInv && !toInv) return null;

              const bothInv = fromInv && toInv;

              const sourceHoldings = fromAcct ? holdings.filter((h) => h.accountId === fromAcct.id) : [];
              const destHoldings = toAcct ? holdings.filter((h) => h.accountId === toAcct.id) : [];

              const buildHoldingItems = (acctHoldings: typeof holdings): ComboboxItemShape[] =>
                sortHolding(
                  acctHoldings.map((h): ComboboxItemShape => ({
                    value: bothInv ? h.name : String(h.id),
                    label: h.symbol ? `${h.name} (${h.symbol})` : h.name,
                  })),
                  (h) =>
                    acctHoldings.find((x) => (bothInv ? x.name === h.value : String(x.id) === h.value))?.id ?? h.value,
                  (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                );

              if (bothInv) {
                const sourceName = transferForm.holdingName.trim();
                const destExactMatch =
                  sourceName !== "" ? destHoldings.find((h) => h.name === sourceName) ?? null : null;
                const destSentinel = "__same_as_source__";
                const destSelectValue =
                  transferForm.destHoldingName.trim() !== "" &&
                  transferForm.destHoldingName.trim() !== sourceName
                    ? transferForm.destHoldingName.trim()
                    : destSentinel;
                return (
                  <div className="space-y-3 rounded-md border border-violet-200 dark:border-violet-900 bg-violet-50/40 dark:bg-violet-950/20 p-3">
                    <p className="text-[11px] text-muted-foreground">
                      {tr("inKindHint")}
                    </p>
                    {fromAcct && toAcct && fromAcct.id === toAcct.id && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300">
                        {tr("sameAccountRebalance")}
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs">
                          {tr("sourceHoldingIn", { account: fromAcct?.name ?? "—" })}{" "}
                          <span className="text-rose-600">*</span>
                        </Label>
                        <Combobox
                          value={transferForm.holdingName}
                          onValueChange={(v) => setTransferForm({ ...transferForm, holdingName: v ?? "" })}
                          items={buildHoldingItems(sourceHoldings)}
                          placeholder={tr("pickHolding")}
                          searchPlaceholder={tr("searchHoldings")}
                          emptyMessage={tr("noMatches")}
                          size="sm"
                          className="w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">
                          {tr("quantityShares")} <span className="text-rose-600">*</span>
                        </Label>
                        <Input
                          type="number"
                          step="0.0001"
                          min="0"
                          value={transferForm.quantity}
                          onChange={(e) => setTransferForm({ ...transferForm, quantity: e.target.value })}
                          placeholder={tr("sharesPlaceholder")}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs">{tr("destHoldingIn", { account: toAcct?.name ?? "—" })}</Label>
                        {toAcct ? (
                          <Select
                            value={destSelectValue}
                            onValueChange={(v) => {
                              const val = v ?? destSentinel;
                              if (val === destSentinel) {
                                setDestHoldingTouched(false);
                                setTransferForm({ ...transferForm, destHoldingName: "" });
                              } else if (val === "__custom__") {
                                setDestHoldingTouched(true);
                              } else {
                                setDestHoldingTouched(true);
                                setTransferForm({ ...transferForm, destHoldingName: val });
                              }
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder={tr("sameAsSource")}>
                                {(v) => {
                                  const val = v == null ? "" : String(v);
                                  if (!val || val === destSentinel) {
                                    if (!sourceName) return tr("sameAsSource");
                                    const matchShares = Number(destExactMatch?.currentShares ?? 0);
                                    return destExactMatch
                                      ? tr("destExisting", { name: sourceName, count: matchShares, shares: matchShares.toLocaleString(intlTag(null), { maximumFractionDigits: 4 }) })
                                      : tr("destWillCreate", { name: sourceName });
                                  }
                                  if (val === "__custom__") return transferForm.destHoldingName || tr("customName");
                                  const h = destHoldings.find((x) => x.name === val);
                                  const shares = Number(h?.currentShares ?? 0);
                                  return tr("holdingWithShares", { name: val, count: shares, shares: shares.toLocaleString(intlTag(null), { maximumFractionDigits: 4 }) });
                                }}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={destSentinel}>
                                {sourceName
                                  ? destExactMatch
                                    ? tr("sameAsSourceExisting", {
                                        name: sourceName,
                                        count: Number(destExactMatch.currentShares ?? 0),
                                        shares: Number(destExactMatch.currentShares ?? 0).toLocaleString(intlTag(null), { maximumFractionDigits: 4 }),
                                      })
                                    : tr("sameAsSourceCreate", { name: sourceName })
                                  : tr("sameAsSource")}
                              </SelectItem>
                              {destHoldings
                                .filter((h) => h.name !== sourceName)
                                .map((h) => {
                                  const shares = Number(h.currentShares ?? 0);
                                  return (
                                    <SelectItem key={h.id} value={h.name}>
                                      {tr("holdingWithShares", {
                                        name: h.symbol ? `${h.name} (${h.symbol})` : h.name,
                                        count: shares,
                                        shares: shares.toLocaleString(intlTag(null), { maximumFractionDigits: 4 }),
                                      })}
                                    </SelectItem>
                                  );
                                })}
                              <SelectItem value="__custom__">{tr("typeDifferentName")}</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input value="" placeholder={tr("pickDestinationFirst")} disabled />
                        )}
                        {destHoldingTouched && destSelectValue === "__custom__" && (
                          <Input
                            value={transferForm.destHoldingName}
                            onChange={(e) => setTransferForm({ ...transferForm, destHoldingName: e.target.value })}
                            placeholder={tr("newHoldingNameIn", { account: toAcct?.name ?? tr("destinationFallback") })}
                          />
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{tr("destinationQuantity")}</Label>
                        <Input
                          type="number"
                          step="0.0001"
                          min="0"
                          value={destQuantityTouched ? transferForm.destQuantity : transferForm.quantity}
                          onChange={(e) => {
                            setDestQuantityTouched(true);
                            setTransferForm({ ...transferForm, destQuantity: e.target.value });
                          }}
                          placeholder={transferForm.quantity || tr("sharesPlaceholder")}
                        />
                        {destQuantityTouched &&
                          transferForm.destQuantity &&
                          parseFloat(transferForm.destQuantity) !== parseFloat(transferForm.quantity || "0") && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300">
                              {tr("asymmetric")}
                            </p>
                          )}
                        {destQuantityTouched && (
                          <button
                            type="button"
                            className="text-[11px] text-muted-foreground hover:text-foreground underline"
                            onClick={() => {
                              setDestQuantityTouched(false);
                              setTransferForm({ ...transferForm, destQuantity: "" });
                            }}
                          >
                            {tr("resetToSourceQuantity")}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }

              if (transferEdit) return null;
              return (
                <div className="space-y-2 rounded-md border border-violet-200 dark:border-violet-900 bg-violet-50/40 dark:bg-violet-950/20 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {tr("investmentLegHint")}
                  </p>
                  {fromInv && fromAcct && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs">
                          {tr("holdingIn", { account: fromAcct.name })} <span className="text-rose-600">*</span>
                        </Label>
                        <Combobox
                          value={transferForm.fromHoldingId}
                          onValueChange={(v) => setTransferForm({ ...transferForm, fromHoldingId: v ?? "" })}
                          items={buildHoldingItems(sourceHoldings)}
                          placeholder={tr("pickHolding")}
                          searchPlaceholder={tr("searchHoldings")}
                          emptyMessage={tr("noMatches")}
                          size="sm"
                          className="w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">
                          {tr("quantityShares")} <span className="text-rose-600">*</span>
                        </Label>
                        <Input
                          type="number"
                          step="0.0001"
                          min="0"
                          value={transferForm.quantity}
                          onChange={(e) => setTransferForm({ ...transferForm, quantity: e.target.value })}
                          placeholder={tr("sharesPlaceholder")}
                        />
                      </div>
                    </div>
                  )}
                  {toInv && toAcct && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs">
                          {tr("holdingIn", { account: toAcct.name })} <span className="text-rose-600">*</span>
                        </Label>
                        <Combobox
                          value={transferForm.toHoldingId}
                          onValueChange={(v) => setTransferForm({ ...transferForm, toHoldingId: v ?? "" })}
                          items={buildHoldingItems(destHoldings)}
                          placeholder={tr("pickHolding")}
                          searchPlaceholder={tr("searchHoldings")}
                          emptyMessage={tr("noMatches")}
                          size="sm"
                          className="w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">
                          {tr("quantityShares")} <span className="text-rose-600">*</span>
                        </Label>
                        <Input
                          type="number"
                          step="0.0001"
                          min="0"
                          value={transferForm.quantity}
                          onChange={(e) => setTransferForm({ ...transferForm, quantity: e.target.value })}
                          placeholder={tr("sharesPlaceholder")}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {(() => {
              const fromAcct = accounts.find((a) => String(a.id) === transferForm.fromAccountId);
              const toAcct = accounts.find((a) => String(a.id) === transferForm.toAccountId);
              const isCrossCcy = !!fromAcct && !!toAcct && fromAcct.currency !== toAcct.currency;
              if (!isCrossCcy) return null;
              // FINLYNQ-317 — the caption reports the rate the CURRENT form
              // values imply, because that is the rate that will be booked. A
              // transfer settles at the rate the bank gave, which is rarely the
              // market rate for the date, so captioning the market rate next to
              // a hand-entered amount contradicts the field beside it.
              const sentNum = parseFloat(transferForm.amount);
              const recvNum = parseFloat(transferForm.receivedAmount);
              const impliedRate =
                Number.isFinite(sentNum) && sentNum > 0 && Number.isFinite(recvNum) && recvNum > 0
                  ? recvNum / sentNum
                  : null;
              // Cent-level tolerance: both sides are round2'd on write.
              const isAsBooked =
                !!transferBooked &&
                impliedRate != null &&
                Math.abs(sentNum - transferBooked.sent) < 0.005 &&
                Math.abs(recvNum - transferBooked.received) < 0.005;
              const matchesPreview =
                transferFxPreview.state === "ok" &&
                impliedRate != null &&
                Math.abs(impliedRate - transferFxPreview.rate) < 1e-6;
              const rateSource = isAsBooked
                ? tr("fx.asBooked")
                : matchesPreview && transferFxPreview.state === "ok"
                  ? transferFxPreview.source
                  : tr("fx.entered");
              // Market rate for the transfer's own date, shown as a reference
              // only when it disagrees with what is actually booked.
              const showMarketRef =
                transferFxPreview.state === "ok" && impliedRate != null && !matchesPreview;
              return (
                <div className="space-y-2 rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 p-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">{tr("amountReceived", { currency: toAcct!.currency })}</Label>
                    {impliedRate != null ? (
                      <span className="text-[11px] text-muted-foreground">
                        {formatFxRate(impliedRate, fromAcct!.currency, toAcct!.currency, fxRatesInverted)} · {rateSource}
                      </span>
                    ) : transferFxPreview.state === "loading" ? (
                      <span className="text-[11px] text-muted-foreground">{tr("fx.calculating")}</span>
                    ) : transferFxPreview.state === "ok" ? (
                      <span className="text-[11px] text-muted-foreground">
                        {formatFxRate(transferFxPreview.rate, fromAcct!.currency, toAcct!.currency, fxRatesInverted)} · {transferFxPreview.source}
                      </span>
                    ) : null}
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={transferForm.receivedAmount}
                    onChange={(e) => {
                      setTransferReceivedTouched(true);
                      setTransferForm({ ...transferForm, receivedAmount: e.target.value });
                    }}
                    onBlur={() =>
                      setTransferForm((f) => ({ ...f, receivedAmount: amountInputValue(f.receivedAmount, toAcct!.currency) }))
                    }
                    placeholder={
                      transferFxPreview.state === "ok" ? transferFxPreview.converted.toFixed(2) : "0.00"
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {isAsBooked ? tr("fx.savedFromOriginal") : tr("fx.prefilledFromMarket")}
                  </p>
                  {showMarketRef && transferFxPreview.state === "ok" && (
                    <p className="text-[11px] text-muted-foreground">
                      {tr("fx.marketRateOn", { date: formatDate(transferFxPreview.date) })}{" "}
                      {formatFxRate(transferFxPreview.rate, fromAcct!.currency, toAcct!.currency, fxRatesInverted)} ({transferFxPreview.source}) {flowArrow()}{" "}
                      {formatCurrency(transferFxPreview.converted, transferFxPreview.to)}
                    </p>
                  )}
                  {transferFxPreview.state === "needs-override" && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      {tr.rich("fx.noRateCached", {
                        link: (c) => (
                          <Link href="/settings/general" className="underline">
                            {c}
                          </Link>
                        ),
                      })}
                    </p>
                  )}
                  {transferFxPreview.state === "error" && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">{transferFxPreview.message}</p>
                  )}
                </div>
              );
            })()}

            <div className="space-y-1.5">
              <Label>{tr("noteBothLegs")}</Label>
              <Input
                value={transferForm.note}
                onChange={(e) => setTransferForm({ ...transferForm, note: e.target.value })}
                placeholder={tr("notePlaceholder")}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{tr("tagsBothLegs")}</Label>
              <TagInput
                value={transferForm.tags}
                onValueChange={(v) => setTransferForm({ ...transferForm, tags: v })}
              />
            </div>

            {transferEdit && (() => {
              const debit = editingTx;
              const credit = transferEditCredit;
              if (!debit && !credit) return null;
              const createdCandidates = [debit?.createdAt, credit?.createdAt]
                .filter((v): v is string => !!v)
                .map((v) => new Date(v).getTime())
                .filter((v) => !Number.isNaN(v));
              const updatedCandidates = [debit?.updatedAt, credit?.updatedAt]
                .filter((v): v is string => !!v)
                .map((v) => new Date(v).getTime())
                .filter((v) => !Number.isNaN(v));
              const created = createdCandidates.length
                ? new Date(Math.min(...createdCandidates)).toLocaleString(intlTag(null))
                : null;
              const updated = updatedCandidates.length
                ? new Date(Math.max(...updatedCandidates)).toLocaleString(intlTag(null))
                : null;
              const src = debit?.source ?? credit?.source ?? null;
              const sourceLabel = src ? tSource(src) : null;
              if (!created && !updated && !sourceLabel) return null;
              return (
                <div className="text-[11px] text-muted-foreground border-t pt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {created && <span>{tr("createdAt", { date: created })}</span>}
                  {updated && <span>{tr("updatedAtDot", { date: updated })}</span>}
                  {sourceLabel && (
                    <Badge variant="outline" className="text-[10px] py-0 px-1.5">
                      {sourceLabel}
                    </Badge>
                  )}
                </div>
              );
            })()}

            {submitError && (
              <div className="rounded-md border border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {submitError.message}{" "}
                {submitError.currency && (
                  <Link href="/settings/general" className="underline hover:no-underline">
                    {tr("addCustomRate")}
                  </Link>
                )}
              </div>
            )}

            <div className="flex gap-2">
              {transferEdit && (
                <Button
                  type="button"
                  variant="outline"
                  className="text-destructive border-destructive/30"
                  disabled={transferDeleting}
                  onClick={handleTransferDelete}
                >
                  <Trash2 className="h-4 w-4 me-1.5" />
                  {transferDeleting ? tr("deleting") : tr("deleteTransfer")}
                </Button>
              )}
              <Button type="submit" className="flex-1">
                {transferEdit ? tr("updateTransfer") : tr("createTransfer")}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>

    {/* Rule editor — SIBLING of the main dialog (NOT nested), so it opens as
        the main dialog closes on the "Customize…" path. Nesting two base-ui
        dialogs triggers stacking bugs (CLAUDE.md base-ui handoff). Seeded with
        the same payee + category the user just chose; the user can refine
        (exact vs contains, add conditions) before creating. */}
    {ruleEditorOpen && ruleSeed && (
      <RuleEditorDialog
        initialName={ruleSeedName}
        initialConditions={ruleSeedConditions}
        initialActions={ruleSeedActions}
        categories={ruleEditorCategories}
        accounts={ruleEditorAccounts}
        holdings={ruleEditorHoldings}
        submitLabel={tr("createRule")}
        title={tr("createRuleTitle")}
        onClose={() => {
          setRuleEditorOpen(false);
          setRuleSeed(null);
        }}
        onSubmit={async (payload) => {
          try {
            const res = await fetch("/api/rules", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            if (!res.ok) {
              const data = await res.json().catch(() => ({}));
              return { ok: false, error: data?.error ?? tr("ruleCreationFailed") };
            }
            return { ok: true };
          } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : tr("ruleCreationFailed") };
          }
        }}
      />
    )}
    </>
  );
}
