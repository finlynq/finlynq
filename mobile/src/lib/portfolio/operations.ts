// Config-driven registry for the 8 portfolio operations. PURE + JSX-free so it
// is unit-testable; OperationFormScreen is the single renderer that interprets
// these configs (replaces porting the 8 standalone ~600-line web forms).
//
// Each OpConfig owns: the visible field list, initial state, validation, the
// POST body builder, the edit-prefill mapping, and the cash-sleeve precheck.
import type {
  AccountBalance,
  Category,
  PortfolioHoldingRow,
  PortfolioOpKey,
  PortfolioOpBody,
  OperationLoadData,
} from "../../../../shared/types";
import type { IconName } from "../../components/icon";
import { findCashSleeve } from "./holdings";
import { tr } from "../../i18n";
import { ltrIsolate } from "../../i18n/active";
import type { MessageValues } from "../../i18n/icu";

// Every label here is a catalog key under `portfolioOperationsLib.*`,
// translated when it is READ (getters below), never at module load, so a
// language switch shows at once and English stays exactly as before.
const NS = "portfolioOperationsLib";
const L = (key: string, values?: MessageValues): string => tr(`${NS}.${key}`, values);

// --- Field descriptors --------------------------------------------------

type AccountKey = "accountId" | "sourceAccountId" | "destAccountId";
type HoldingKey = "holdingId" | "sourceHoldingId" | "destHoldingId";
type CurrencyKey = "currency" | "fromCurrency" | "toCurrency";
type NumberKey =
  | "qty"
  | "sourceQty"
  | "destQty"
  | "destCost"
  | "sourceProceeds"
  | "fromAmount"
  | "toAmount"
  | "feeAmount";
type TextKey = "payee" | "note" | "tags";

type FieldShape =
  | { kind: "account"; key: AccountKey; scope: "investment" | "nonInvestment" }
  | { kind: "holding"; key: HoldingKey; accountKey: AccountKey }
  | { kind: "relatedHolding"; accountKey: AccountKey }
  | { kind: "sleeveCurrency"; key: CurrencyKey; accountKey: AccountKey }
  | { kind: "currency"; key: CurrencyKey }
  | { kind: "number"; key: NumberKey; optional?: boolean }
  | { kind: "amount" }
  | { kind: "signToggle" }
  | { kind: "incomeType" }
  | { kind: "lotPicker" }
  | { kind: "category" }
  | { kind: "date" }
  | { kind: "text"; key: TextKey; multiline?: boolean };

/** Catalog keys: `fields.<labelKey>`, `placeholders.<placeholderKey>`. */
type FieldKeys = { labelKey: string; placeholderKey?: string };

/** A field: its shape, its keys, and `label` / `placeholder` in the active language. */
export type FieldSpec = FieldShape &
  FieldKeys & { readonly label: string; readonly placeholder?: string };

function fieldList(specs: Array<FieldShape & FieldKeys>): FieldSpec[] {
  return specs.map(
    (spec) =>
      Object.defineProperties(
        { ...spec },
        {
          label: { get: () => L(`fields.${spec.labelKey}`), enumerable: true },
          placeholder: {
            get: () => (spec.placeholderKey ? L(`placeholders.${spec.placeholderKey}`) : undefined),
            enumerable: true,
          },
        },
      ) as FieldSpec,
  );
}

// --- Form state ---------------------------------------------------------

/** Flat superset of every op's fields — numeric inputs are strings (raw text). */
export interface OpState {
  accountId: number | null;
  holdingId: number | null;
  sourceAccountId: number | null;
  destAccountId: number | null;
  sourceHoldingId: number | null;
  destHoldingId: number | null;
  relatedHoldingId: number | null;
  categoryId: number | null;
  /** Income-expense entry-type preset → server auto-categorization. */
  incomeType: "dividend" | "interest" | "fee" | "other";
  amount: string;
  qty: string;
  sourceQty: string;
  destQty: string;
  destCost: string;
  sourceProceeds: string;
  fromAmount: string;
  toAmount: string;
  feeAmount: string;
  currency: string;
  fromCurrency: string;
  toCurrency: string;
  isExpense: boolean;
  date: string;
  payee: string;
  note: string;
  tags: string;
  useLots: boolean;
  lotSelection: Array<{ lotId: number; qty: number }>;
}

export interface OpContext {
  accounts: AccountBalance[];
  holdings: PortfolioHoldingRow[];
  categories: Category[];
}

export interface OpConfig {
  key: PortfolioOpKey;
  /** Catalog key under `portfolioOperationsLib.ops` (title / submit / subtitle). */
  textKey: string;
  readonly title: string;
  readonly submitLabel: string;
  icon: IconName;
  readonly subtitle: string;
  fields: FieldSpec[];
  /** Big amount-card label (when the op uses the headline amount field). */
  amountLabel?: (state: OpState, ctx: OpContext) => string;
  /** First validation error, or null when the form may submit. */
  validate: (state: OpState, ctx: OpContext) => string | null;
  toBody: (state: OpState, ctx: OpContext) => PortfolioOpBody;
  /** Edit-prefill — guards `data.op === key` then maps to OpState patches. */
  prefillFromLoad: (data: OperationLoadData) => Partial<OpState>;
  /** Client-side cash-sleeve precheck (advisory; server is authority). */
  needsCashSleeve?: (state: OpState, ctx: OpContext) => { accountId: number; currency: string } | null;
}

// --- helpers ------------------------------------------------------------

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

const num = (s: string): number => {
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : 0;
};

export function initialOpState(): OpState {
  return {
    accountId: null,
    holdingId: null,
    sourceAccountId: null,
    destAccountId: null,
    sourceHoldingId: null,
    destHoldingId: null,
    relatedHoldingId: null,
    categoryId: null,
    incomeType: "dividend",
    amount: "",
    qty: "",
    sourceQty: "",
    destQty: "",
    destCost: "",
    sourceProceeds: "",
    fromAmount: "",
    toAmount: "",
    feeAmount: "",
    currency: "",
    fromCurrency: "",
    toCurrency: "",
    isExpense: false,
    date: todayStr(),
    payee: "",
    note: "",
    tags: "",
    useLots: false,
    lotSelection: [],
  };
}

const trimOrUndef = (s: string): string | undefined => (s.trim() ? s.trim() : undefined);

function holdingCurrency(ctx: OpContext, holdingId: number | null): string | null {
  if (holdingId == null) return null;
  const h = ctx.holdings.find((x) => x.id === holdingId);
  return h ? (h.currency ?? "").toUpperCase() : null;
}

/** Adds the translated `title` / `submitLabel` / `subtitle` getters. */
function withOpText(
  textKey: string,
  config: Omit<OpConfig, "textKey" | "title" | "submitLabel" | "subtitle">,
): OpConfig {
  return Object.defineProperties(
    { ...config, textKey },
    {
      title: { get: () => L(`ops.${textKey}.title`), enumerable: true },
      submitLabel: { get: () => L(`ops.${textKey}.submit`), enumerable: true },
      subtitle: { get: () => L(`ops.${textKey}.subtitle`), enumerable: true },
    },
  ) as OpConfig;
}

/** A currency code inside a label, or "—" when there is none yet. */
const ccyOrDash = (ccy: string | null | undefined): string => (ccy == null ? "—" : ltrIsolate(ccy));

// --- The 8 configs ------------------------------------------------------

const buy: OpConfig = withOpText("buy", {
  key: "buy",
  icon: "add",
  fields: fieldList([
    { kind: "amount", labelKey: "totalCost" },
    { kind: "account", key: "accountId", labelKey: "account", scope: "investment" },
    { kind: "holding", key: "holdingId", accountKey: "accountId", labelKey: "holding" },
    { kind: "number", key: "qty", labelKey: "quantity" },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "payee", labelKey: "payeeOptional", placeholderKey: "brokerName" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  amountLabel: (s, ctx) => L("amount.totalCost", { currency: ccyOrDash(holdingCurrency(ctx, s.holdingId)) }),
  validate: (s) => {
    if (num(s.amount) <= 0) return L("errors.enterATotalCost");
    if (s.accountId == null) return L("errors.pickAnAccount");
    if (s.holdingId == null) return L("errors.pickAHolding");
    if (num(s.qty) <= 0) return L("errors.enterAQuantity");
    return null;
  },
  toBody: (s) => ({
    accountId: s.accountId!,
    holdingId: s.holdingId!,
    qty: num(s.qty),
    totalCost: num(s.amount),
    date: s.date,
    payee: trimOrUndef(s.payee),
    note: trimOrUndef(s.note),
    tags: trimOrUndef(s.tags),
    editId: undefined,
  }),
  prefillFromLoad: (d) =>
    d.op !== "buy"
      ? {}
      : {
          accountId: d.accountId ?? null,
          holdingId: d.holdingId ?? null,
          qty: d.qty != null ? String(d.qty) : "",
          amount: d.totalCost != null ? String(d.totalCost) : "",
          date: d.date ?? todayStr(),
          payee: d.payee ?? "",
          note: d.note ?? "",
          tags: d.tags ?? "",
        },
  needsCashSleeve: (s, ctx) => {
    const ccy = holdingCurrency(ctx, s.holdingId);
    if (s.accountId == null || !ccy) return null;
    return findCashSleeve(ctx.holdings, s.accountId, ccy)
      ? null
      : { accountId: s.accountId, currency: ccy };
  },
});

const sell: OpConfig = withOpText("sell", {
  key: "sell",
  icon: "minus",
  fields: fieldList([
    { kind: "amount", labelKey: "totalProceeds" },
    { kind: "account", key: "accountId", labelKey: "account", scope: "investment" },
    { kind: "holding", key: "holdingId", accountKey: "accountId", labelKey: "holding" },
    { kind: "lotPicker", labelKey: "lots" },
    { kind: "number", key: "qty", labelKey: "quantity" },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "payee", labelKey: "payeeOptional" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  amountLabel: (s, ctx) => L("amount.totalProceeds", { currency: ccyOrDash(holdingCurrency(ctx, s.holdingId)) }),
  validate: (s) => {
    if (num(s.amount) <= 0) return L("errors.enterTotalProceeds");
    if (s.accountId == null) return L("errors.pickAnAccount");
    if (s.holdingId == null) return L("errors.pickAHolding");
    if (num(s.qty) <= 0) return L("errors.enterAQuantityToSell");
    if (s.useLots && s.lotSelection.length === 0)
      return L("errors.pickAtLeastOneLot");
    return null;
  },
  toBody: (s) => ({
    accountId: s.accountId!,
    holdingId: s.holdingId!,
    qty: num(s.qty),
    totalProceeds: num(s.amount),
    date: s.date,
    payee: trimOrUndef(s.payee),
    note: trimOrUndef(s.note),
    tags: trimOrUndef(s.tags),
    lotSelection:
      s.useLots && s.lotSelection.length > 0
        ? { method: "SPECIFIC", lots: s.lotSelection }
        : undefined,
  }),
  prefillFromLoad: (d) =>
    d.op !== "sell"
      ? {}
      : {
          accountId: d.accountId ?? null,
          holdingId: d.holdingId ?? null,
          qty: d.qty != null ? String(d.qty) : "",
          amount: d.totalProceeds != null ? String(d.totalProceeds) : "",
          date: d.date ?? todayStr(),
          payee: d.payee ?? "",
          note: d.note ?? "",
          tags: d.tags ?? "",
        },
  needsCashSleeve: (s, ctx) => {
    const ccy = holdingCurrency(ctx, s.holdingId);
    if (s.accountId == null || !ccy) return null;
    return findCashSleeve(ctx.holdings, s.accountId, ccy)
      ? null
      : { accountId: s.accountId, currency: ccy };
  },
});

const swap: OpConfig = withOpText("swap", {
  key: "swap",
  icon: "swap",
  fields: fieldList([
    { kind: "account", key: "accountId", labelKey: "account", scope: "investment" },
    { kind: "holding", key: "sourceHoldingId", accountKey: "accountId", labelKey: "sellHolding" },
    { kind: "number", key: "sourceQty", labelKey: "quantitySold" },
    { kind: "number", key: "sourceProceeds", labelKey: "proceeds" },
    { kind: "holding", key: "destHoldingId", accountKey: "accountId", labelKey: "buyHolding" },
    { kind: "number", key: "destQty", labelKey: "quantityBought" },
    { kind: "number", key: "destCost", labelKey: "cost" },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  validate: (s) => {
    if (s.accountId == null) return L("errors.pickAnAccount");
    if (s.sourceHoldingId == null) return L("errors.pickTheHoldingToSell");
    if (num(s.sourceQty) <= 0) return L("errors.enterQuantitySold");
    if (num(s.sourceProceeds) <= 0) return L("errors.enterProceeds");
    if (s.destHoldingId == null) return L("errors.pickTheHoldingToBuy");
    if (num(s.destQty) <= 0) return L("errors.enterQuantityBought");
    if (num(s.destCost) <= 0) return L("errors.enterCost");
    if (s.sourceHoldingId === s.destHoldingId) return L("errors.sellAndBuyHoldingsMustDiffer");
    return null;
  },
  toBody: (s) => ({
    accountId: s.accountId!,
    sourceHoldingId: s.sourceHoldingId!,
    sourceQty: num(s.sourceQty),
    sourceProceeds: num(s.sourceProceeds),
    destHoldingId: s.destHoldingId!,
    destQty: num(s.destQty),
    destCost: num(s.destCost),
    date: s.date,
    payee: trimOrUndef(s.payee),
    note: trimOrUndef(s.note),
  }),
  prefillFromLoad: (d) =>
    d.op !== "swap"
      ? {}
      : {
          accountId: d.accountId ?? null,
          sourceHoldingId: d.sourceHoldingId ?? null,
          sourceQty: d.sourceQty != null ? String(d.sourceQty) : "",
          sourceProceeds: d.sourceProceeds != null ? String(d.sourceProceeds) : "",
          destHoldingId: d.destHoldingId ?? null,
          destQty: d.destQty != null ? String(d.destQty) : "",
          destCost: d.destCost != null ? String(d.destCost) : "",
          date: d.date ?? todayStr(),
          note: d.note ?? "",
        },
});

const transfer: OpConfig = withOpText("transfer", {
  key: "transfer",
  icon: "transfer",
  fields: fieldList([
    { kind: "account", key: "sourceAccountId", labelKey: "fromAccount", scope: "investment" },
    { kind: "account", key: "destAccountId", labelKey: "toAccount", scope: "investment" },
    { kind: "holding", key: "holdingId", accountKey: "sourceAccountId", labelKey: "holding" },
    { kind: "number", key: "qty", labelKey: "quantity" },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  validate: (s) => {
    if (s.sourceAccountId == null) return L("errors.pickASourceAccount");
    if (s.destAccountId == null) return L("errors.pickADestinationAccount");
    if (s.sourceAccountId === s.destAccountId) return L("errors.fromAndToMustDiffer");
    if (s.holdingId == null) return L("errors.pickAHolding");
    if (num(s.qty) <= 0) return L("errors.enterAQuantity");
    return null;
  },
  toBody: (s) => ({
    sourceAccountId: s.sourceAccountId!,
    destAccountId: s.destAccountId!,
    holdingId: s.holdingId!,
    qty: num(s.qty),
    date: s.date,
    payee: trimOrUndef(s.payee),
    note: trimOrUndef(s.note),
  }),
  prefillFromLoad: (d) =>
    d.op !== "transfer"
      ? {}
      : {
          sourceAccountId: d.sourceAccountId ?? null,
          destAccountId: d.destAccountId ?? null,
          holdingId: d.holdingId ?? null,
          qty: d.qty != null ? String(d.qty) : "",
          date: d.date ?? todayStr(),
          note: d.note ?? "",
        },
});

const incomeExpense: OpConfig = withOpText("incomeExpense", {
  key: "income-expense",
  icon: "dollar",
  fields: fieldList([
    { kind: "amount", labelKey: "amount" },
    { kind: "signToggle", labelKey: "type" },
    { kind: "incomeType", labelKey: "entryType" },
    { kind: "account", key: "accountId", labelKey: "account", scope: "investment" },
    { kind: "sleeveCurrency", key: "currency", accountKey: "accountId", labelKey: "cashSleeve" },
    { kind: "relatedHolding", accountKey: "accountId", labelKey: "relatedHoldingOptional" },
    { kind: "category", labelKey: "categoryOtherOnly" },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "payee", labelKey: "payeeOptional" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  amountLabel: (s) =>
    L("amount.incomeExpense", { currency: ccyOrDash(s.currency || null), kind: s.isExpense ? "expense" : "income" }),
  validate: (s) => {
    if (num(s.amount) <= 0) return L("errors.enterAnAmount");
    if (s.accountId == null) return L("errors.pickAnAccount");
    if (!s.currency) return L("errors.pickACashSleeveCurrency");
    return null;
  },
  toBody: (s) => {
    // Preset entry types auto-resolve the category server-side; "other" sends
    // the manually-picked categoryId. Server precedence: explicit categoryId
    // wins, so for presets we omit it.
    const preset = s.incomeType !== "other";
    return {
      accountId: s.accountId!,
      currency: s.currency.toUpperCase(),
      amount: s.isExpense ? -Math.abs(num(s.amount)) : Math.abs(num(s.amount)),
      relatedHoldingId: s.relatedHoldingId ?? undefined,
      categoryId: preset ? undefined : (s.categoryId ?? undefined),
      incomeType: preset ? s.incomeType : undefined,
      date: s.date,
      payee: trimOrUndef(s.payee),
      note: trimOrUndef(s.note),
      tags: trimOrUndef(s.tags),
    };
  },
  prefillFromLoad: (d) =>
    d.op !== "income-expense"
      ? {}
      : {
          accountId: d.accountId ?? null,
          currency: (d.currency ?? "").toUpperCase(),
          amount: d.amount != null ? String(Math.abs(d.amount)) : "",
          isExpense: (d.amount ?? 0) < 0,
          relatedHoldingId: d.relatedHoldingId ?? null,
          // Editing keeps the row's existing category via the manual picker.
          incomeType: "other",
          categoryId: d.categoryId ?? null,
          date: d.date ?? todayStr(),
          payee: d.payee ?? "",
          note: d.note ?? "",
          tags: d.tags ?? "",
        },
  needsCashSleeve: (s, ctx) =>
    s.accountId != null && s.currency && !findCashSleeve(ctx.holdings, s.accountId, s.currency)
      ? { accountId: s.accountId, currency: s.currency.toUpperCase() }
      : null,
});

const fxConversion: OpConfig = withOpText("fxConversion", {
  key: "fx-conversion",
  icon: "fx",
  fields: fieldList([
    { kind: "account", key: "accountId", labelKey: "account", scope: "investment" },
    { kind: "sleeveCurrency", key: "fromCurrency", accountKey: "accountId", labelKey: "fromCurrency" },
    { kind: "number", key: "fromAmount", labelKey: "fromAmount" },
    { kind: "currency", key: "toCurrency", labelKey: "toCurrency" },
    { kind: "number", key: "toAmount", labelKey: "toAmount" },
    { kind: "number", key: "feeAmount", labelKey: "feeOptional", optional: true },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  validate: (s) => {
    if (s.accountId == null) return L("errors.pickAnAccount");
    if (!s.fromCurrency) return L("errors.pickTheFromCurrency");
    if (num(s.fromAmount) <= 0) return L("errors.enterTheFromAmount");
    if (!s.toCurrency) return L("errors.pickTheToCurrency");
    if (num(s.toAmount) <= 0) return L("errors.enterTheToAmount");
    if (s.fromCurrency.toUpperCase() === s.toCurrency.toUpperCase())
      return L("errors.fromAndToCurrenciesMustDiffer");
    return null;
  },
  toBody: (s) => ({
    accountId: s.accountId!,
    fromCurrency: s.fromCurrency.toUpperCase(),
    fromAmount: num(s.fromAmount),
    toCurrency: s.toCurrency.toUpperCase(),
    toAmount: num(s.toAmount),
    feeAmount: num(s.feeAmount) > 0 ? num(s.feeAmount) : undefined,
    date: s.date,
    payee: trimOrUndef(s.payee),
    note: trimOrUndef(s.note),
  }),
  prefillFromLoad: (d) =>
    d.op !== "fx-conversion"
      ? {}
      : {
          accountId: d.accountId ?? null,
          fromCurrency: (d.fromCurrency ?? "").toUpperCase(),
          fromAmount: d.fromAmount != null ? String(d.fromAmount) : "",
          toCurrency: (d.toCurrency ?? "").toUpperCase(),
          toAmount: d.toAmount != null ? String(d.toAmount) : "",
          feeAmount: d.feeAmount != null ? String(d.feeAmount) : "",
          date: d.date ?? todayStr(),
          note: d.note ?? "",
        },
  needsCashSleeve: (s, ctx) =>
    s.accountId != null && s.fromCurrency && !findCashSleeve(ctx.holdings, s.accountId, s.fromCurrency)
      ? { accountId: s.accountId, currency: s.fromCurrency.toUpperCase() }
      : null,
});

const deposit: OpConfig = withOpText("deposit", {
  key: "deposit",
  icon: "depositDown",
  fields: fieldList([
    { kind: "amount", labelKey: "amount" },
    { kind: "account", key: "sourceAccountId", labelKey: "fromBank", scope: "nonInvestment" },
    { kind: "account", key: "destAccountId", labelKey: "toBrokerage", scope: "investment" },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "payee", labelKey: "payeeOptional" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  amountLabel: (s, ctx) => {
    const acc = ctx.accounts.find((a) => a.accountId === s.sourceAccountId);
    return L("amount.currency", { currency: ccyOrDash(acc?.currency) });
  },
  validate: (s) => {
    if (num(s.amount) <= 0) return L("errors.enterAnAmount");
    if (s.sourceAccountId == null) return L("errors.pickABankAccount");
    if (s.destAccountId == null) return L("errors.pickABrokerageAccount");
    return null;
  },
  toBody: (s) => ({
    sourceAccountId: s.sourceAccountId!,
    destAccountId: s.destAccountId!,
    amount: num(s.amount),
    date: s.date,
    payee: trimOrUndef(s.payee),
    note: trimOrUndef(s.note),
    tags: trimOrUndef(s.tags),
  }),
  prefillFromLoad: (d) =>
    d.op !== "deposit"
      ? {}
      : {
          sourceAccountId: d.sourceAccountId ?? null,
          destAccountId: d.destAccountId ?? null,
          amount: d.amount != null ? String(d.amount) : "",
          date: d.date ?? todayStr(),
          payee: d.payee ?? "",
          note: d.note ?? "",
          tags: d.tags ?? "",
        },
});

const withdrawal: OpConfig = withOpText("withdrawal", {
  key: "withdrawal",
  icon: "withdrawUp",
  fields: fieldList([
    { kind: "amount", labelKey: "amount" },
    { kind: "account", key: "sourceAccountId", labelKey: "fromBrokerage", scope: "investment" },
    { kind: "account", key: "destAccountId", labelKey: "toBank", scope: "nonInvestment" },
    { kind: "date", labelKey: "date" },
    { kind: "text", key: "payee", labelKey: "payeeOptional" },
    { kind: "text", key: "note", labelKey: "noteOptional", multiline: true },
  ]),
  amountLabel: (s, ctx) => {
    const acc = ctx.accounts.find((a) => a.accountId === s.destAccountId);
    return L("amount.currency", { currency: ccyOrDash(acc?.currency) });
  },
  validate: (s) => {
    if (num(s.amount) <= 0) return L("errors.enterAnAmount");
    if (s.sourceAccountId == null) return L("errors.pickABrokerageAccount");
    if (s.destAccountId == null) return L("errors.pickABankAccount");
    return null;
  },
  toBody: (s) => ({
    sourceAccountId: s.sourceAccountId!,
    destAccountId: s.destAccountId!,
    amount: num(s.amount),
    date: s.date,
    payee: trimOrUndef(s.payee),
    note: trimOrUndef(s.note),
    tags: trimOrUndef(s.tags),
  }),
  prefillFromLoad: (d) =>
    d.op !== "withdrawal"
      ? {}
      : {
          sourceAccountId: d.sourceAccountId ?? null,
          destAccountId: d.destAccountId ?? null,
          amount: d.amount != null ? String(d.amount) : "",
          date: d.date ?? todayStr(),
          payee: d.payee ?? "",
          note: d.note ?? "",
          tags: d.tags ?? "",
        },
});

export const OP_CONFIGS: Record<PortfolioOpKey, OpConfig> = {
  buy,
  sell,
  swap,
  transfer,
  "income-expense": incomeExpense,
  "fx-conversion": fxConversion,
  deposit,
  withdrawal,
};

/** Display order for the 8-tile chooser (matches the locked mockup). */
export const OP_ORDER: PortfolioOpKey[] = [
  "buy",
  "sell",
  "swap",
  "transfer",
  "income-expense",
  "fx-conversion",
  "deposit",
  "withdrawal",
];

export function getOpConfig(op: PortfolioOpKey): OpConfig {
  return OP_CONFIGS[op];
}

/** Common currency codes for the free currency picker (FX dest, new holding). */
export const COMMON_CURRENCIES = [
  "CAD",
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "AUD",
  "CHF",
  "CNY",
  "HKD",
  "INR",
  "SGD",
  "NZD",
  "MXN",
  "BRL",
  "XAU",
  "XAG",
];
