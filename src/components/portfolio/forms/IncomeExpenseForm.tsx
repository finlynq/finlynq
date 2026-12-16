"use client";

/**
 * IncomeExpenseForm — portfolio dividends/interest (income) or fees (expense).
 *
 * POST /api/portfolio/operations/income-expense:
 *   pick account → pick cash sleeve currency → toggle income/expense + amount
 *   optional: relatedHoldingId (for attribution), categoryId.
 *
 * Sign convention: positive amount = income, negative = expense. We always
 * collect a positive number from the user and negate when "Expense" is
 * selected — simpler UX than asking them to think in signs.
 */

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useReturnTo } from "@/lib/hooks/useReturnTo";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TagInput } from "@/components/ui/tag-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { todayISO } from "@/lib/utils/date";
import { useEditId } from "@/lib/hooks/useEditId";
import { buildTxDrillUrl } from "@/lib/transactions/drill-url";
import { usePortfolioFormData } from "@/lib/hooks/usePortfolioFormData";
import { useAccountHoldingSelection } from "@/lib/hooks/useAccountHoldingSelection";
import { useSeedAccountFromParam } from "@/lib/hooks/useSeedAccountFromParam";
import { useBankRowPrefill } from "@/lib/hooks/useBankRowPrefill";
import { amountInputValue } from "@/lib/currency";
import { intlTag, ltrIsolate } from "@/lib/i18n/format-locale";

type Direction = "income" | "expense";

export default function IncomeExpenseForm() {
  const router = useRouter();
  const t = useTranslations("portfolioForms");
  const tc = useTranslations("common");
  // GH #512 — Cancel / Save go back to the list this was opened from.
  const returnTo = useReturnTo();
  const { editId, isEdit } = useEditId();

  const { accounts, holdings, categories, loading, loadError, editData } =
    usePortfolioFormData({ editId, opType: "income-expense", includeCategories: true });

  const [accountId, setAccountId] = useState<string>("");
  const [currency, setCurrency] = useState<string>("");
  const [direction, setDirection] = useState<Direction>("income");
  // Settle into: "cash" (the cash sleeve, legacy) or "shares" (a holding —
  // income received as shares, single-leg DRIP). Offered when creating an
  // income entry, and when editing a row that was itself settled as shares.
  const [settleAs, setSettleAs] = useState<"cash" | "shares">("cash");
  // Whether the row being edited was originally a shares-settled (DRIP) row.
  // Keeps the toggle visible across a shares↔cash switch in edit mode.
  const [editLoadedAsShares, setEditLoadedAsShares] = useState(false);
  const [quantity, setQuantity] = useState<string>("");
  const [amount, setAmount] = useState<string>("");
  const [relatedHoldingId, setRelatedHoldingId] = useState<string>("");
  // Entry type drives auto-categorization. A preset (dividend/interest/fee)
  // resolves-or-creates its canonical category server-side; "other" falls back
  // to the manual category picker below.
  const [incomeType, setIncomeType] = useState<
    "dividend" | "interest" | "fee" | "other"
  >("dividend");
  const [categoryId, setCategoryId] = useState<string>("");
  const [date, setDate] = useState<string>(todayISO());
  const [payee, setPayee] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [tags, setTags] = useState<string>("");

  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [blockingClosureTxIds, setBlockingClosureTxIds] = useState<number[]>(
    [],
  );

  useEffect(() => {
    if (!editData) return;
    if (editData.accountId != null) setAccountId(String(editData.accountId));
    if (editData.currency) setCurrency(editData.currency as string);
    if (typeof editData.amount === "number") {
      setDirection(editData.amount < 0 ? "expense" : "income");
      setAmount(String(Math.abs(editData.amount)));
    }
    // Shares-settled (DRIP) income: load the destination holding + qty and
    // stay in shares mode so saving re-records it as shares (not a silent
    // conversion to cash). The form reuses `relatedHoldingId` state as the
    // holding the shares land on (submitted as `holdingId`).
    if (editData.settleAs === "shares") {
      setEditLoadedAsShares(true);
      setSettleAs("shares");
      setDirection("income");
      if (editData.quantity != null) setQuantity(String(editData.quantity));
      if (editData.holdingId != null)
        setRelatedHoldingId(String(editData.holdingId));
    } else if (editData.relatedHoldingId != null) {
      setRelatedHoldingId(String(editData.relatedHoldingId));
    }
    // Editing an existing row: keep its category exactly as-is via the
    // manual picker — don't re-infer a preset and silently re-tag.
    setIncomeType("other");
    if (editData.categoryId != null) setCategoryId(String(editData.categoryId));
    if (editData.date) setDate(editData.date as string);
    setPayee((editData.payee as string) ?? "");
    setNote((editData.note as string) ?? "");
    setTags((editData.tags as string) ?? "");
  }, [editData]);

  const { investmentAccounts, selectedAccount, accountHoldings } =
    useAccountHoldingSelection(accounts, holdings, accountId);

  // GH #488 — opened from Reconcile → Create on a bank row: start from that
  // row's date, amount and payee, and link the saved entry back to it.
  const bankRow = useBankRowPrefill({
    isEdit,
    apply: (row) => {
      setDate(row.date);
      if (row.payee) setPayee(row.payee);
      setAmount(amountInputValue(Math.abs(row.amount), row.currency));
      // Money out is an expense (a fee); money in is income.
      setDirection(row.amount < 0 ? "expense" : "income");
      setIncomeType(row.amount < 0 ? "fee" : "dividend");
    },
  });

  // FINLYNQ-227 — pre-select the investment account from `?account=<id>`.
  useSeedAccountFromParam({
    isEdit,
    field: "source",
    validIds: useMemo(
      () => investmentAccounts.map((a) => a.id),
      [investmentAccounts],
    ),
    setValue: setAccountId,
  });

  // Source currency list from cash sleeves on the selected account.
  const cashSleeves = useMemo(
    () =>
      selectedAccount
        ? holdings.filter(
            (h) => h.accountId === selectedAccount.id && !!h.isCash,
          )
        : [],
    [holdings, selectedAccount],
  );

  // Auto-default currency to the account's currency when changing accounts
  // (or to the first sleeve if the account currency lacks a sleeve).
  useEffect(() => {
    if (!selectedAccount) {
      setCurrency("");
      return;
    }
    setCurrency((prev) => {
      const stillValid = cashSleeves.some((s) => s.currency === prev);
      if (stillValid) return prev;
      const matchAcct = cashSleeves.find(
        (s) => s.currency === selectedAccount.currency,
      );
      return matchAcct?.currency ?? cashSleeves[0]?.currency ?? "";
    });
  }, [selectedAccount, cashSleeves]);

  // value→label maps so base-ui Select triggers show names, not ids (FINLYNQ-197).
  const accountLabelById = useMemo(
    () =>
      Object.fromEntries(
        investmentAccounts.map((a) => [
          String(a.id),
          `${a.name ?? `#${a.id}`} (${a.currency})`,
        ]),
      ),
    [investmentAccounts],
  );
  const relatedHoldingLabelById = useMemo(
    () =>
      Object.fromEntries(
        accountHoldings.map((h) => [
          String(h.id),
          `${h.symbol ? `${h.symbol} — ` : ""}${h.name ?? `#${h.id}`}`,
        ]),
      ),
    [accountHoldings],
  );
  const categoryLabelById = useMemo(
    () =>
      Object.fromEntries(
        categories.map((c) => [
          String(c.id),
          `${c.name ?? `#${c.id}`}${c.group ? ` (${c.group})` : ""}`,
        ]),
      ),
    [categories],
  );
  // Direction and entry-type enum→label maps (value differs from displayed text).
  const directionLabels: Record<string, string> = {
    income: t("incomeExpense.income"),
    expense: t("incomeExpense.expense"),
  };
  // incomeType labels depend on direction context; cover the full set to
  // handle both directions without re-computing on direction change.
  const incomeTypeLabels: Record<string, string> = {
    dividend: t("incomeExpense.dividend"),
    interest: t("incomeExpense.interest"),
    fee: t("incomeExpense.fee"),
    other:
      direction === "income"
        ? t("incomeExpense.otherIncome")
        : t("incomeExpense.otherExpense"),
  };

  // Income-as-shares is income-only. Offered when creating an income entry,
  // and when editing a row that was originally settled as shares (so the edit
  // keeps it as shares instead of converting to cash). `editLoadedAsShares`
  // keeps the toggle visible across a shares↔cash switch in edit mode.
  const sharesAllowed =
    (!isEdit && direction === "income") || (isEdit && editLoadedAsShares);
  const sharesMode = sharesAllowed && settleAs === "shares";

  // Implied price/share preview for shares mode (cosmetic).
  const impliedPricePerShare = useMemo(() => {
    const q = parseFloat(quantity);
    const v = parseFloat(amount);
    if (!q || !v || Number.isNaN(q) || Number.isNaN(v) || q <= 0) return null;
    return v / q;
  }, [quantity, amount]);

  function validate(): boolean {
    const e: Record<string, string> = {};
    if (!accountId) e.accountId = t("validation.pickAccount");
    const amt = parseFloat(amount);
    if (!amount || Number.isNaN(amt) || amt <= 0)
      e.amount = sharesMode ? t("incomeExpense.valuePositive") : t("validation.amountPositive");
    if (sharesMode) {
      if (!relatedHoldingId)
        e.relatedHoldingId = t("incomeExpense.pickHoldingReceive");
      const q = parseFloat(quantity);
      if (!quantity || Number.isNaN(q) || q <= 0)
        e.quantity = t("validation.quantityPositive");
    } else {
      if (!currency) e.currency = t("incomeExpense.pickCurrencySleeve");
    }
    if (!date) e.date = t("validation.pickDate");
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setBlockingClosureTxIds([]);
    if (!validate()) return;
    setSubmitting(true);
    try {
      const positive = parseFloat(amount);
      const body: Record<string, unknown> = {
        accountId: Number(accountId),
        date,
      };
      if (sharesMode) {
        // Single-leg DRIP: income lands as shares on the chosen holding.
        // Value is always positive; quantity = shares; no currency (derived
        // from the holding server-side).
        body.settleAs = "shares";
        body.holdingId = Number(relatedHoldingId);
        body.quantity = parseFloat(quantity);
        body.amount = positive;
      } else {
        // Cash sleeve: positive = income, negative = expense.
        body.currency = currency;
        body.amount = direction === "income" ? positive : -positive;
        if (relatedHoldingId) body.relatedHoldingId = Number(relatedHoldingId);
      }
      // Preset entry types auto-resolve the category server-side; "other" uses
      // the manually-picked category. An explicit categoryId always wins on the
      // server, so for presets we deliberately omit it.
      if (incomeType === "other") {
        if (categoryId) body.categoryId = Number(categoryId);
      } else {
        body.incomeType = incomeType;
      }
      if (payee.trim()) body.payee = payee.trim();
      if (note.trim()) body.note = note.trim();
      if (tags.trim()) body.tags = tags.trim();
      // Always send editId on edit — both the cash and shares branches do an
      // edit-as-replace (cascade-delete the original, then re-record).
      if (isEdit) body.editId = editId;
      const res = await fetch("/api/portfolio/operations/income-expense", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data: {
          error?: string;
          code?: string;
          currency?: string;
          blockingClosureTxIds?: unknown;
        } = await res.json().catch(() => ({}));
        if (data.code === "cash_sleeve_not_found") {
          setSubmitError(
            t("errors.noCashSleeveCreate", { currency: ltrIsolate(data.currency ?? currency) }),
          );
        } else if (data.code === "portfolio_edit_blocked") {
          setBlockingClosureTxIds(
            Array.isArray(data.blockingClosureTxIds)
              ? (data.blockingClosureTxIds.filter(
                  (n) => typeof n === "number",
                ) as number[])
              : [],
          );
          setSubmitError(
            data.error ?? t("errors.editBlocked"),
          );
        } else {
          setSubmitError(data.error ?? t("errors.saveFailedStatus", { status: res.status }));
        }
        return;
      }
      // GH #488: opened from a bank row → link the new entry to it and go back.
      router.push(await bankRow.finish(res));
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : t("errors.saveFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="py-8 text-sm text-muted-foreground">
          {tc("loading")}
        </CardContent>
      </Card>
    );
  }
  if (loadError) {
    return (
      <Card>
        <CardContent className="py-8 text-sm text-destructive">
          {loadError}
        </CardContent>
      </Card>
    );
  }
  if (investmentAccounts.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("common.noInvestmentAccounts")}</CardTitle>
          <CardDescription>
            {t("incomeExpense.noAccountsDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/accounts" className="text-sm text-primary underline">
            {t("common.goToAccounts")} <span className="inline-block rtl-mirror">→</span>
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {isEdit
            ? t("incomeExpense.editTitle")
            : t("incomeExpense.title")}
        </CardTitle>
        <CardDescription>
          {t.rich("incomeExpense.description", {
            b: (chunks) => <span className="font-medium">{chunks}</span>,
          })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t("fields.account")}</Label>
            <Select
              items={accountLabelById}
              value={accountId}
              onValueChange={(v) => {
                setAccountId(v ?? "");
                setRelatedHoldingId("");
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={t("placeholders.pickInvestmentAccount")} />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} side="bottom">
                {investmentAccounts.map((a) => (
                  <SelectItem key={a.id} value={String(a.id)}>
                    <bdi>{a.name ?? `#${a.id}`}</bdi> ({a.currency})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.accountId && (
              <p className="text-xs text-destructive">{errors.accountId}</p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("incomeExpense.direction")}</Label>
              <Select
                items={directionLabels}
                value={direction}
                onValueChange={(v) => {
                  const d = (v ?? "income") as Direction;
                  setDirection(d);
                  // Reset the entry-type preset to the sensible default for the
                  // new sign (income→dividend, expense→fee).
                  setIncomeType(d === "income" ? "dividend" : "fee");
                  // Income-as-shares is income-only — drop back to cash for an
                  // expense so the form stays consistent.
                  if (d === "expense") setSettleAs("cash");
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} side="bottom">
                  <SelectItem value="income">{t("incomeExpense.income")}</SelectItem>
                  <SelectItem value="expense">{t("incomeExpense.expense")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {sharesMode ? (
              <div className="space-y-1.5">
                <Label>{t("incomeExpense.quantityShares")}</Label>
                <Input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder={t("incomeExpense.quantityPlaceholder")}
                />
                {errors.quantity && (
                  <p className="text-xs text-destructive">{errors.quantity}</p>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label>{t("incomeExpense.currencySleeve")}</Label>
                <Select
                  value={currency}
                  onValueChange={(v) => setCurrency(v ?? "")}
                  disabled={!selectedAccount || cashSleeves.length === 0}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue
                      placeholder={
                        selectedAccount && cashSleeves.length === 0
                          ? t("incomeExpense.noCashSleeves")
                          : t("incomeExpense.pickSleeve")
                      }
                    />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false} side="bottom">
                    {cashSleeves.map((s) => (
                      <SelectItem key={s.id} value={s.currency}>
                        {s.currency}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.currency && (
                  <p className="text-xs text-destructive">{errors.currency}</p>
                )}
              </div>
            )}
          </div>

          {sharesAllowed && (
            <div className="space-y-1.5">
              <Label>{t("incomeExpense.settleInto")}</Label>
              <Select
                items={{
                  cash: t("incomeExpense.settleCash"),
                  shares: t("incomeExpense.settleShares"),
                }}
                value={settleAs}
                onValueChange={(v) =>
                  setSettleAs((v ?? "cash") as "cash" | "shares")
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} side="bottom">
                  <SelectItem value="cash">{t("incomeExpense.settleCash")}</SelectItem>
                  <SelectItem value="shares">{t("incomeExpense.settleShares")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {settleAs === "shares"
                  ? t("incomeExpense.settleSharesHint")
                  : t("incomeExpense.settleCashHint")}
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>{t("incomeExpense.entryType")}</Label>
            <Select
              items={incomeTypeLabels}
              value={incomeType}
              onValueChange={(v) =>
                setIncomeType(
                  (v ?? "other") as "dividend" | "interest" | "fee" | "other",
                )
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} side="bottom">
                {direction === "income" ? (
                  <>
                    <SelectItem value="dividend">{t("incomeExpense.dividend")}</SelectItem>
                    <SelectItem value="interest">{t("incomeExpense.interest")}</SelectItem>
                    <SelectItem value="other">{t("incomeExpense.otherIncome")}</SelectItem>
                  </>
                ) : (
                  <>
                    <SelectItem value="fee">{t("incomeExpense.fee")}</SelectItem>
                    <SelectItem value="other">{t("incomeExpense.otherExpense")}</SelectItem>
                  </>
                )}
              </SelectContent>
            </Select>
            {incomeType !== "other" && (
              <p className="text-xs text-muted-foreground">
                {t.rich("incomeExpense.autoCategorized", {
                  // Stored category names (created server-side), not UI text.
                  category:
                    incomeType === "dividend"
                      ? "Dividends" // i18n-ignore
                      : incomeType === "interest"
                        ? "Interest" // i18n-ignore
                        : "Investment Fees", // i18n-ignore
                  b: (chunks) => (
                    <bdi className="font-medium">{chunks}</bdi>
                  ),
                })}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>
                {sharesMode
                  ? t("incomeExpense.dollarValue")
                  : t("fields.amount")}{" "}
                <span className="text-muted-foreground text-xs">
                  {t("incomeExpense.positive")}
                </span>
              </Label>
              <Input
                type="number"
                step="any"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="25.00"
              />
              {errors.amount && (
                <p className="text-xs text-destructive">{errors.amount}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>{t("fields.date")}</Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              {errors.date && (
                <p className="text-xs text-destructive">{errors.date}</p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>
              {sharesMode ? (
                t("incomeExpense.holdingToReceive")
              ) : (
                <>
                  {t("incomeExpense.relatedHolding")}{" "}
                  <span className="text-muted-foreground text-xs">{t("fields.optional")}</span>
                </>
              )}
            </Label>
            <Select
              items={relatedHoldingLabelById}
              value={relatedHoldingId}
              onValueChange={(v) => setRelatedHoldingId(v ?? "")}
              disabled={!selectedAccount || accountHoldings.length === 0}
            >
              <SelectTrigger className="w-full">
                <SelectValue
                  placeholder={
                    selectedAccount
                      ? accountHoldings.length === 0
                        ? t("incomeExpense.noNonCashHoldings")
                        : sharesMode
                          ? t("incomeExpense.pickHoldingShares")
                          : t("incomeExpense.pickHoldingAttribution")
                      : t("placeholders.pickAccountFirst")
                  }
                />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} side="bottom">
                {accountHoldings.map((h) => (
                  <SelectItem key={h.id} value={String(h.id)}>
                    {h.symbol ? `${h.symbol} — ` : ""}
                    <bdi>{h.name ?? `#${h.id}`}</bdi>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {sharesMode && errors.relatedHoldingId && (
              <p className="text-xs text-destructive">
                {errors.relatedHoldingId}
              </p>
            )}
            {sharesMode && impliedPricePerShare != null && (
              <p className="text-xs text-muted-foreground">
                {t("incomeExpense.perShare", {
                  price: impliedPricePerShare.toLocaleString(intlTag(null), {
                    maximumFractionDigits: 6,
                  }),
                })}
              </p>
            )}
          </div>

          {incomeType === "other" && (
            <div className="space-y-1.5">
              <Label>
                {t("fields.category")}{" "}
                <span className="text-muted-foreground text-xs">{t("fields.optional")}</span>
              </Label>
              <Select
                items={categoryLabelById}
                value={categoryId}
                onValueChange={(v) => setCategoryId(v ?? "")}
                disabled={categories.length === 0}
              >
                <SelectTrigger className="w-full">
                  <SelectValue
                    placeholder={
                      categories.length === 0
                        ? t("incomeExpense.noCategories")
                        : t("incomeExpense.pickCategory")
                    }
                  />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} side="bottom">
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      <bdi>{c.name ?? `#${c.id}`}</bdi>
                      {c.group ? ` (${c.group})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>
              {t("fields.payee")}{" "}
              <span className="text-muted-foreground text-xs">{t("fields.optional")}</span>
            </Label>
            <Input
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              placeholder={t("incomeExpense.payeePlaceholder")}
            />
          </div>

          <div className="space-y-1.5">
            <Label>
              {t("fields.note")}{" "}
              <span className="text-muted-foreground text-xs">{t("fields.optional")}</span>
            </Label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder=""
            />
          </div>

          <div className="space-y-1.5">
            <Label>
              {t("fields.tags")}{" "}
              <span className="text-muted-foreground text-xs">{t("fields.optional")}</span>
            </Label>
            <TagInput
              value={tags}
              onValueChange={setTags}
              placeholder={t("placeholders.tags")}
            />
          </div>

          {submitError && (
            <p className="text-sm text-destructive">{submitError}</p>
          )}

          {blockingClosureTxIds.length > 0 && (
            <div className="rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800/60 p-3 text-xs">
              <p className="font-medium text-amber-900 dark:text-amber-200 mb-1.5">
                {t("common.deleteDependentFirst")}
              </p>
              <ul className="space-y-1">
                {blockingClosureTxIds.map((id) => (
                  <li key={id}>
                    <Link
                      href={buildTxDrillUrl({ id: String(id) })}
                      className="text-amber-700 dark:text-amber-300 underline hover:no-underline"
                    >
                      {t("common.transactionNumber", { id })}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => router.push(returnTo ?? "/portfolio/new")}
              disabled={submitting}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              className="flex-1"
              disabled={submitting || !!loadError}
            >
              {submitting
                ? isEdit
                  ? tc("saving")
                  : t("common.recording")
                : isEdit
                  ? t("common.saveEdit")
                  : sharesMode
                    ? t("incomeExpense.recordIncomeShares")
                    : direction === "income"
                      ? t("incomeExpense.recordIncome")
                      : t("incomeExpense.recordExpense")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
