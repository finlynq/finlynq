"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { localizedServerText } from "@/lib/i18n/server-message";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccountLogoEditor } from "@/components/accounts/account-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  emergencyFundAutomatic,
  emergencyFundChoice,
  emergencyFundSettingFor,
  type EmergencyFundChoice,
} from "@/lib/accounts/emergency-fund";

import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useActiveCurrencies } from "@/lib/hooks/useActiveCurrencies";
import { useDropdownOrder } from "@/components/dropdown-order-provider";
import { ACCOUNT_GROUP_DEFAULTS } from "@/lib/accounts/groups";
import { todayISO } from "@/lib/utils/date";
import { amountInputValue } from "@/lib/currency";
import { parseCreditLimit } from "@/lib/accounts/credit-limit";
import { parsePaymentDueDay } from "@/lib/accounts/payment-due";
import { parseSaveError } from "@/lib/save-error";
import {
  loadOpeningBalance,
  saveOpeningBalance,
  type OpeningBalance,
} from "@/lib/accounts/opening-balance-client";
import { GroupField } from "./group-field";

const EMERGENCY_FUND_KEYS = {
  auto: "automatic",
  include: "include",
  exclude: "exclude",
} as const satisfies Record<EmergencyFundChoice, string>;

const ACCOUNT_TYPES = [
  { value: "A", labelKey: "asset" },
  { value: "L", labelKey: "liability" },
] as const;

export type AccountDialogAccount = {
  id: number;
  name: string;
  type: string;
  group: string;
  currency: string;
  note?: string | null;
  alias?: string | null;
  isInvestment?: boolean;
  archived?: boolean;
  /** GH #477: counts toward the emergency fund; null/absent = automatic. */
  emergencyFund?: boolean | null;
  /** GH #493: credit limit in the account's currency (liability accounts). */
  creditLimit?: number | null;
  /** GH #510: day of the month the payment is due (liability accounts). */
  paymentDueDay?: number | null;
};

/** An extra (edit-only) tab — Reconciliation / Import / Cash sleeves. Rendered
 *  after Details. Hidden in create mode (no account id yet). */
export type AccountDialogTab = { value: string; label: string; content: ReactNode };

type FormState = {
  name: string;
  alias: string;
  type: string;
  group: string;
  currency: string;
  note: string;
  isInvestment: boolean;
  emergencyFund: EmergencyFundChoice;
  creditLimit: string;
  paymentDueDay: string;
  obAmount: string;
  obDate: string;
};

function blankForm(defaultCurrency: string): FormState {
  return {
    name: "",
    alias: "",
    type: "A",
    group: ACCOUNT_GROUP_DEFAULTS.A?.[0] ?? "",
    currency: defaultCurrency,
    note: "",
    isInvestment: false,
    emergencyFund: "auto",
    creditLimit: "",
    paymentDueDay: "",
    obAmount: "",
    obDate: todayISO(),
  };
}

function formFromAccount(a: AccountDialogAccount): FormState {
  return {
    name: a.name,
    alias: a.alias ?? "",
    type: a.type,
    group: a.group || "",
    currency: a.currency,
    note: a.note ?? "",
    isInvestment: a.isInvestment === true,
    emergencyFund: emergencyFundChoice(a.emergencyFund),
    creditLimit: a.creditLimit != null ? amountInputValue(a.creditLimit, a.currency) : "",
    paymentDueDay: a.paymentDueDay != null ? String(a.paymentDueDay) : "",
    obAmount: "",
    obDate: todayISO(),
  };
}

export interface AccountDialogProps {
  mode: "create" | "edit";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** edit: the account being edited. */
  account?: AccountDialogAccount | null;
  /** create: default currency (the user's reporting/display currency). */
  defaultCurrency?: string;
  /** group-name suggestions for the GroupField. */
  existingGroups?: string[];
  /** edit only: extra tabs (Reconciliation / Import / Cash sleeves). */
  extraTabs?: AccountDialogTab[];
  /** edit only: which tab to open initially (deep-link support). */
  initialTab?: string;
  /** optional alias-clash warning; excludeId is the account being edited. */
  aliasWarning?: (alias: string, excludeId: number | null) => string;
  onCreated?: (account: AccountDialogAccount) => void;
  onSaved?: (account: AccountDialogAccount) => void;
  onRemoved?: (result: { archived: boolean }) => void;
  /** edit only (GH #420): the account's logo version, and a callback after it changes. */
  logoVersion?: number;
  onLogoChange?: () => void;
}

/**
 * Shared create/edit account dialog (FINLYNQ-206 follow-up). One component for
 * BOTH the accounts-list "Create Account" flow and the account-detail "Edit
 * Account" flow — identical fields + tabs; only the title and the footer
 * buttons differ. Create shows just the Details form (the extra tabs require an
 * account id that doesn't exist yet, so they're hidden); edit shows all tabs +
 * Save + the smart Archive/Delete action.
 */
export function AccountDialog({
  mode,
  open,
  onOpenChange,
  account,
  defaultCurrency = "USD",
  existingGroups = [],
  extraTabs,
  initialTab = "details",
  aliasWarning,
  onCreated,
  onSaved,
  onRemoved,
  logoVersion,
  onLogoChange,
}: AccountDialogProps) {
  const t = useTranslations("accounts.dialog");
  const tType = useTranslations("accounts.types");
  const tsm = useTranslations("serverMessages");
  const english = useLocale() === "en";
  const accountTypeLabels: Record<string, string> = Object.fromEntries(
    ACCOUNT_TYPES.map((x) => [x.value, tType(x.labelKey)]),
  );
  const emergencyFundLabels = Object.fromEntries(
    (Object.keys(EMERGENCY_FUND_KEYS) as EmergencyFundChoice[]).map((k) => [k, t(`emergencyFund.${EMERGENCY_FUND_KEYS[k]}`)]),
  ) as Record<EmergencyFundChoice, string>;
  const [form, setForm] = useState<FormState>(() => blankForm(defaultCurrency));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [obOriginal, setObOriginal] = useState<OpeningBalance | null>(null);
  const [tab, setTab] = useState(initialTab);
  // Archive/delete confirmation.
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Once a create POST has succeeded, remember the id so a retry (e.g. after an
  // opening-balance hiccup) doesn't create a SECOND account.
  const createdIdRef = useRef<number | null>(null);

  const currencyOptions = useActiveCurrencies(form.currency);
  const sortCurrency = useDropdownOrder("currency");

  const isEdit = mode === "edit";
  const showTabs = isEdit && !!extraTabs && extraTabs.length > 0;
  const archived = account?.archived === true;

  // Seed the form whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    createdIdRef.current = null;
    setErrors({});
    setSaveError("");
    setTab(initialTab);
    if (isEdit && account) {
      setForm(formFromAccount(account));
      setObOriginal(null);
      // Opening balance lives in a backing transaction; load it for cash
      // accounts only (hidden for investment accounts).
      if (account.isInvestment !== true) {
        void loadOpeningBalance(account.id).then((ob) => {
          setObOriginal(ob);
          setForm((f) => ({
            ...f,
            obAmount: ob ? amountInputValue(ob.amount, account.currency) : "",
            obDate: ob ? ob.date : todayISO(),
          }));
        });
      }
    } else {
      setForm(blankForm(defaultCurrency));
      setObOriginal(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function setType(nextType: string) {
    // Mirror the legacy create behavior: changing type seeds the default group.
    const defaultGroup = ACCOUNT_GROUP_DEFAULTS[nextType as "A" | "L"]?.[0] ?? "";
    setForm((f) => ({ ...f, type: nextType, group: defaultGroup }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = t("errors.nameRequired");
    if (!isEdit && !form.type) errs.type = t("errors.typeRequired");
    if (!isEdit && !form.group.trim()) errs.group = t("errors.groupRequired");
    const creditLimit = parseCreditLimit(form.creditLimit);
    // The parser's one error is shown in the user's language (same English text).
    if (form.type === "L" && "error" in creditLimit) errs.creditLimit = t("errors.creditLimitInvalid");
    const paymentDueDay = parsePaymentDueDay(form.paymentDueDay);
    if (form.type === "L" && "error" in paymentDueDay) errs.paymentDueDay = t("errors.paymentDueDayInvalid");
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    setSaveError("");
    try {
      const payload = {
        name: form.name.trim(),
        type: form.type,
        group: form.group.trim(),
        currency: form.currency,
        note: form.note.trim(),
        alias: form.alias.trim() || (isEdit ? null : undefined),
        isInvestment: form.isInvestment,
        // An account turned into an asset drops its limit.
        creditLimit: form.type === "L" && "value" in creditLimit ? creditLimit.value : null,
        // GH #510 — same rule: liabilities only.
        paymentDueDay: form.type === "L" && "value" in paymentDueDay ? paymentDueDay.value : null,
      };

      let accountId: number;
      let saved: AccountDialogAccount;

      if (isEdit && account) {
        accountId = account.id;
        const res = await fetch("/api/accounts", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
          id: account.id,
          ...payload,
          // GH #477: only asset accounts can count toward the emergency fund.
          ...(form.type === "A" ? { emergencyFund: emergencyFundSettingFor(form.emergencyFund) } : {}),
        }),
        });
        if (!res.ok) {
          // 409 (duplicate name) / 423 (locked) / 500: show the server's message
          // and keep the dialog open with the input intact.
          setSaveError(await parseSaveError(res, t("errors.updateFailed")));
          return;
        }
        saved = await res.json();
      } else if (createdIdRef.current != null) {
        // Account was already created on a prior submit that failed at the
        // opening-balance step — don't create a duplicate, just retry the OB.
        accountId = createdIdRef.current;
        saved = { ...payload, id: accountId, alias: payload.alias ?? null };
      } else {
        const res = await fetch("/api/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          setSaveError(await parseSaveError(res, t("errors.createFailed")));
          return;
        }
        saved = await res.json();
        accountId = saved.id;
        createdIdRef.current = accountId;
      }

      // Persist the opening balance (cash accounts only; no-op when unchanged).
      const obRes = await saveOpeningBalance(
        accountId,
        form.isInvestment,
        { amount: form.obAmount, date: form.obDate },
        obOriginal,
      );
      if (!obRes.ok) {
        const obError = localizedServerText(
          tsm,
          english,
          obRes.error,
          obRes.code && `openingBalance.${obRes.code}`,
        );
        setSaveError(
          isEdit ? obError : t("errors.createdButOpeningBalanceFailed", { error: obError }),
        );
        // Edit: the account update committed; surface to the parent so the page
        // refreshes, but keep the dialog open with the error.
        if (isEdit) onSaved?.(saved);
        return;
      }

      if (isEdit) onSaved?.(saved);
      else onCreated?.(saved);
      onOpenChange(false);
    } catch {
      setSaveError(isEdit ? t("errors.updateFailed") : t("errors.createFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleArchiveOrDelete() {
    if (!account) return;
    setRemoving(true);
    setSaveError("");
    try {
      // Try a hard delete first; if the account is still referenced (FK 409),
      // archive it instead (hidden from lists, history kept).
      const del = await fetch(`/api/accounts?id=${account.id}`, { method: "DELETE" });
      if (del.ok) {
        setRemoveOpen(false);
        onRemoved?.({ archived: false });
        onOpenChange(false);
        return;
      }
      if (del.status === 409) {
        const arch = await fetch("/api/accounts", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: account.id, archived: true }),
        });
        if (!arch.ok) {
          const d = await arch.json().catch(() => ({}));
          setSaveError(d.error ?? t("errors.archiveFailed"));
          return;
        }
        setRemoveOpen(false);
        onRemoved?.({ archived: true });
        onOpenChange(false);
        return;
      }
      const d = await del.json().catch(() => ({}));
      setSaveError(d.error ?? t("errors.removeFailed"));
    } catch {
      setSaveError(t("errors.removeFailed"));
    } finally {
      setRemoving(false);
    }
  }

  async function handleUnarchive() {
    if (!account) return;
    setRemoving(true);
    setSaveError("");
    try {
      const res = await fetch("/api/accounts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: account.id, archived: false }),
      });
      if (!res.ok) {
        setSaveError(await parseSaveError(res, t("errors.unarchiveFailed")));
        return;
      }
      const saved = await res.json();
      onSaved?.(saved);
      onOpenChange(false);
    } catch {
      setSaveError(t("errors.unarchiveFailed"));
    } finally {
      setRemoving(false);
    }
  }

  const aliasMsg = aliasWarning?.(form.alias, account?.id ?? null) ?? "";

  // ── Details form (identical in create + edit) ───────────────────────────
  const detailsForm = (
    <form onSubmit={handleSave} className="space-y-4">
      {/* GH #420 — the logo saves on its own (Get logo / Upload / Remove), not with Save. */}
      {isEdit && account && (
        <AccountLogoEditor
          accountId={account.id}
          name={account.name}
          logoVersion={logoVersion}
          onChange={() => onLogoChange?.()}
        />
      )}
      <div className="space-y-1.5">
        <Label>{t("nameLabel")}</Label>
        <Input
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder={t("namePlaceholder")}
          autoFocus
        />
        {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
      </div>

      <div className="space-y-1.5">
        <Label>{t("aliasLabel")} <span className="text-muted-foreground text-xs">{t("optional")}</span></Label>
        <Input
          value={form.alias}
          onChange={(e) => setForm({ ...form, alias: e.target.value })}
          placeholder={t("aliasPlaceholder")}
          maxLength={64}
        />
        <p className="text-xs text-muted-foreground">
          {t("aliasHelp")}
        </p>
        {aliasMsg && <p className="text-xs text-amber-600">{aliasMsg}</p>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>{t("typeLabel")}</Label>
          <Select items={accountTypeLabels} value={form.type} onValueChange={(v) => setType(v ?? "A")}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {ACCOUNT_TYPES.map((x) => <SelectItem key={x.value} value={x.value}>{accountTypeLabels[x.value]}</SelectItem>)}
            </SelectContent>
          </Select>
          {errors.type && <p className="text-xs text-destructive">{errors.type}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="account-dialog-group">{t("groupLabel")}</Label>
          <GroupField
            inputId="account-dialog-group"
            type={form.type}
            value={form.group}
            existingGroups={existingGroups}
            onChange={(v) => setForm({ ...form, group: v })}
          />
          {errors.group && <p className="text-xs text-destructive">{errors.group}</p>}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>{t("currencyLabel")}</Label>
        <Combobox
          value={form.currency}
          onValueChange={(v) => setForm({ ...form, currency: v || defaultCurrency })}
          items={sortCurrency(
            currencyOptions.map((c): ComboboxItemShape => ({ value: c, label: c })),
            (c) => c.value,
            (a, z) => a.label.localeCompare(z.label),
          )}
          placeholder={defaultCurrency}
          searchPlaceholder={t("searchPlaceholder")}
          emptyMessage={t("noMatches")}
          className="w-full"
        />
      </div>

      <div className="space-y-1.5">
        <Label>{t("noteLabel")} <span className="text-muted-foreground text-xs">{t("optional")}</span></Label>
        <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={t("notePlaceholder")} />
      </div>

      {/* GH #493: typed in by hand; gives available credit and % used. */}
      {form.type === "L" && (
        <div className="space-y-1.5">
          <Label htmlFor="account-dialog-credit-limit">
            {t("creditLimitLabel", { currency: form.currency })} <span className="text-muted-foreground text-xs">{t("optional")}</span>
          </Label>
          <Input
            id="account-dialog-credit-limit"
            type="number"
            step="any"
            min="0"
            value={form.creditLimit}
            onChange={(e) => setForm({ ...form, creditLimit: e.target.value })}
            onBlur={() => setForm((f) => ({ ...f, creditLimit: amountInputValue(f.creditLimit, f.currency) }))}
            placeholder={t("creditLimitPlaceholder")}
          />
          {errors.creditLimit ? (
            <p className="text-xs text-destructive">{errors.creditLimit}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("creditLimitHelp")}
            </p>
          )}
        </div>
      )}

      {/* GH #510: shown on the Accounts list as the next due date. */}
      {form.type === "L" && (
        <div className="space-y-1.5">
          <Label htmlFor="account-dialog-payment-due-day">
            {t("paymentDueDayLabel")} <span className="text-muted-foreground text-xs">{t("optional")}</span>
          </Label>
          <Input
            id="account-dialog-payment-due-day"
            type="number"
            inputMode="numeric"
            step="1"
            min="1"
            max="31"
            value={form.paymentDueDay}
            onChange={(e) => setForm({ ...form, paymentDueDay: e.target.value })}
            placeholder={t("paymentDueDayPlaceholder")}
          />
          {errors.paymentDueDay ? (
            <p className="text-xs text-destructive">{errors.paymentDueDay}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("paymentDueDayHelp")}
            </p>
          )}
        </div>
      )}

      {/* Opening balance (FINLYNQ-206) — cash accounts only. Backed by ONE
          kind='opening_balance' transaction; clearing zeroes it (never
          deletes). Hidden when "Investment account" is checked. */}
      {!form.isInvestment && (
        <div className="space-y-2 rounded-lg border border-border/60 p-3">
          <Label>{t("openingBalanceLabel")} <span className="text-muted-foreground text-xs">{t("optional")}</span></Label>
          <p className="text-xs text-muted-foreground">
            {t("openingBalanceHelp")}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="account-dialog-ob-amount">{t("amountLabel")}</Label>
              <Input
                id="account-dialog-ob-amount"
                type="number"
                step="0.01"
                value={form.obAmount}
                onChange={(e) => setForm({ ...form, obAmount: e.target.value })}
                placeholder="0.00"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-dialog-ob-date">{t("dateLabel")}</Label>
              <Input
                id="account-dialog-ob-date"
                type="date"
                value={form.obDate}
                onChange={(e) => setForm({ ...form, obDate: e.target.value })}
              />
            </div>
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            id="account-dialog-isInvestment"
            checked={form.isInvestment}
            onChange={(e) => setForm({ ...form, isInvestment: e.target.checked })}
            className="h-4 w-4 rounded border-input"
          />
          <Label htmlFor="account-dialog-isInvestment" className="cursor-pointer">{t("investmentLabel")}</Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("investmentHelp")}
        </p>
      </div>

      {isEdit && form.type === "A" && (
        <div className="space-y-1.5">
          <Label>{t("emergencyFundLabel")}</Label>
          <Select
            items={emergencyFundLabels}
            value={form.emergencyFund}
            onValueChange={(v) => setForm({ ...form, emergencyFund: (v as EmergencyFundChoice) || "auto" })}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(EMERGENCY_FUND_KEYS) as EmergencyFundChoice[]).map((k) => (
                <SelectItem key={k} value={k}>{emergencyFundLabels[k]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {t("emergencyFundHelp")}
            {form.emergencyFund === "auto" &&
              ` ${emergencyFundAutomatic({ type: form.type, group: form.group, isInvestment: form.isInvestment }) ? t("emergencyFundNowCounted") : t("emergencyFundNowNotCounted")}`}
          </p>
        </div>
      )}

      {saveError && <p className="text-sm text-destructive">{saveError}</p>}

      <div className="flex gap-2 pt-1">
        <Button type="button" variant="outline" className="flex-1" onClick={() => onOpenChange(false)}>
          {t("cancel")}
        </Button>
        <Button type="submit" className="flex-1" disabled={saving || removing}>
          {saving ? (isEdit ? t("saving") : t("creating")) : isEdit ? t("saveChanges") : t("createAccount")}
        </Button>
      </div>

      {/* Account actions (edit only) — one smart Archive/Delete, or Unarchive
          for an archived account. */}
      {isEdit && account && (
        <div className="mt-2 pt-4 border-t space-y-2">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">{t("actionsHeading")}</p>
          {archived ? (
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="flex-1" disabled={removing} onClick={handleUnarchive}>
                {t("unarchive")}
              </Button>
              <Button type="button" variant="destructive" className="flex-1" disabled={removing} onClick={() => setRemoveOpen(true)}>
                {t("delete")}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="destructive" className="w-full" disabled={removing} onClick={() => setRemoveOpen(true)}>
              {t("archiveOrDelete")}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">
            {t("archiveOrDeleteHelp")}
          </p>
        </div>
      )}
    </form>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className={showTabs ? "sm:max-w-xl" : undefined}>
          <DialogHeader>
            <DialogTitle>{isEdit ? t("editTitle") : t("createAccount")}</DialogTitle>
            {/* Bank feeds live in Settings, so people looking for "connect my
                bank" here couldn't find them (in-app feedback 2026-09-15). */}
            {!isEdit && (
              <DialogDescription>
                {t.rich("connectBank", {
                  link: (c) => (
                    <Link
                      href="/settings/bank-feeds"
                      className="text-primary underline-offset-4 hover:underline"
                      onClick={() => onOpenChange(false)}
                    >
                      {c}
                    </Link>
                  ),
                })}
              </DialogDescription>
            )}
          </DialogHeader>

          {showTabs ? (
            <Tabs value={tab} onValueChange={(v) => setTab(v ?? "details")}>
              <TabsList className="w-full">
                <TabsTrigger value="details">{t("detailsTab")}</TabsTrigger>
                {extraTabs!.map((x) => (
                  <TabsTrigger key={x.value} value={x.value}>{x.label}</TabsTrigger>
                ))}
              </TabsList>
              <TabsContent value="details" className="pt-4">
                {detailsForm}
              </TabsContent>
              {extraTabs!.map((x) => (
                <TabsContent key={x.value} value={x.value} className="pt-4 space-y-3">
                  {x.content}
                </TabsContent>
              ))}
            </Tabs>
          ) : (
            detailsForm
          )}
        </DialogContent>
      </Dialog>

      {/* Smart Archive/Delete confirmation. */}
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={(o) => { if (!o) setRemoveOpen(false); }}
        title={t("removeTitle")}
        description={t.rich("removeDescription", {
          name: account?.name ?? "",
          b: (c) => <b>{c}</b>,
          n: (c) => <b><bdi>{c}</bdi></b>,
        })}
        confirmLabel={t("continue")}
        busy={removing}
        onConfirm={handleArchiveOrDelete}
      />
    </>
  );
}
