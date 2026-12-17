"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useDropdownOrder } from "@/components/dropdown-order-provider";
import { formatCurrency } from "@/lib/currency";
import { loanHref, useLinkedLoans } from "@/lib/hooks/useLinkedLoans";
import { useDisplayCurrency } from "@/components/currency-provider";
import { OnboardingTips } from "@/components/onboarding-tips";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import {
  ACCOUNT_GROUP_DEFAULTS,
  OTHER_GROUP,
  orderGroups,
  parseGroupOrder,
  type AccountGroupOrder,
  type AccountGroupType,
} from "@/lib/accounts/groups";
import { ManageGroupsDialog } from "./_components/manage-groups-dialog";
import { AccountDialog } from "./_components/account-dialog";
import { AccountAvatar, useAccountLogos } from "@/components/accounts/account-logo";
import { CreditUsageBar } from "@/components/accounts/credit-usage";
import { balanceTone } from "@/lib/accounts/balance-tone";
import { nextPaymentDue, type PaymentDue } from "@/lib/accounts/payment-due";
import { intlTag } from "@/lib/i18n/format-locale";
import { localDateISO } from "@/lib/utils/date";
import { AccountNoteButton } from "./_components/account-note-button";
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  ArrowUpRight,
  ArrowDownRight,
  Plus,
  Archive,
  FolderCog,
  Landmark,
} from "lucide-react";

type AccountBalance = {
  accountId: number;
  accountName: string;
  accountType: string;
  accountGroup: string;
  currency: string;
  balance: number;
  convertedBalance?: number;
  archived?: boolean;
  isInvestment?: boolean;
  alias?: string | null;
  creditLimit?: number | null;
};

/** GH #510 — per-account fields the dashboard balances don't carry, from
 *  GET /api/accounts (note decrypted there). */
type AccountExtras = { note: string; paymentDueDay: number | null };

// FINLYNQ-179: the default group suggestions now live in the shared
// src/lib/accounts/groups.ts (single source of truth, also used by the
// settings route + management dialog). The group field is free-text — these
// are seed suggestions, NOT an allow-list.
const ACCOUNT_GROUPS: Record<string, string[]> = ACCOUNT_GROUP_DEFAULTS;

type AccountsT = ReturnType<typeof useTranslations<"accounts">>;

function aliasWarning(t: AccountsT, list: AccountBalance[], alias: string, excludeId: number | null): string {
  const a = alias.trim().toLowerCase();
  if (!a) return "";
  const clash = list.find((acc) => {
    if (acc.accountId === excludeId) return false;
    const otherAlias = (acc.alias ?? "").trim().toLowerCase();
    const otherName = acc.accountName.trim().toLowerCase();
    return otherAlias === a || otherName === a;
  });
  return clash
    ? t("list.aliasClash", { name: clash.accountName })
    : "";
}

function SummarySkeleton() {
  return (
    <div className="space-y-6">
      <div>
        <div className="h-8 w-40 bg-muted animate-pulse rounded-lg" />
        <div className="h-4 w-64 bg-muted animate-pulse rounded-lg mt-2" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-muted animate-pulse" />
                <div className="h-4 w-24 bg-muted animate-pulse rounded" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-7 w-32 bg-muted animate-pulse rounded mt-1" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="space-y-4">
            <div className="h-6 w-28 bg-muted animate-pulse rounded" />
            <Card>
              <CardHeader className="pb-2">
                <div className="h-4 w-20 bg-muted animate-pulse rounded" />
              </CardHeader>
              <CardContent className="space-y-3">
                {Array.from({ length: 3 }).map((_, j) => (
                  <div key={j} className="flex items-center justify-between py-2.5 px-3">
                    <div className="flex items-center gap-3">
                      <div className="h-8 w-8 rounded-lg bg-muted animate-pulse" />
                      <div className="h-4 w-32 bg-muted animate-pulse rounded" />
                    </div>
                    <div className="h-4 w-20 bg-muted animate-pulse rounded" />
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        ))}
      </div>
    </div>
  );
}

/** "Due today", "Due tomorrow", "Due in 3 days" when soon, else "Due Jan 14" (mirrors paymentDueLabel). */
function paymentDueText(t: AccountsT, due: PaymentDue): string {
  if (due.days === 0) return t("list.dueToday");
  if (due.days === 1) return t("list.dueTomorrow");
  if (due.soon) return t("list.dueInDays", { count: due.days });
  const short = new Date(`${due.date}T00:00:00Z`).toLocaleDateString(intlTag(null), {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return t("list.dueOn", { date: short });
}

export default function AccountsPage() {
  const t = useTranslations("accounts");
  const { displayCurrency } = useDisplayCurrency();
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);
  // GH #420 — which accounts have a logo (letter avatar otherwise).
  const { versions: logoVersions } = useAccountLogos();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // Create account dialog — the form + save flow live in the shared
  // <AccountDialog> (FINLYNQ-206 follow-up); this page only owns open state.
  // Editing an account lives on its detail page (/accounts/[id]).
  const [dialogOpen, setDialogOpen] = useState(false);

  // Show-archived toggle (persists archived accounts in the list with a badge)
  const [showArchived, setShowArchived] = useState(false);
  // Loans keyed by their linked account, for the per-row "Loan" link.
  const loansByAccount = useLinkedLoans();
  // FINLYNQ-148: the Settings → Dropdown Ordering "account" list is the user's
  // configured account sort order. The /accounts list must honour it (it was
  // ignoring the setting and rendering in raw API order). Pinned accounts lead
  // in the saved order; the rest fall back to a null-safe name sort (account
  // names are decrypted display values — defend against null per the safeName
  // invariant).
  const sortAccountOrder = useDropdownOrder("account");

  // FINLYNQ-179: user-customizable account groups. The saved per-type display
  // order is a settings key/value (no migration); the management surface
  // (rename / reorder / merge-into-Other) lives behind the "Manage groups"
  // button.
  const [groupOrder, setGroupOrder] = useState<AccountGroupOrder>({ A: [], L: [] });
  const [manageGroupsOpen, setManageGroupsOpen] = useState(false);

  function loadGroupOrder() {
    fetch("/api/settings/account-group-order")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.order) setGroupOrder(parseGroupOrder(JSON.stringify(d.order)));
      })
      .catch(() => {});
  }

  useEffect(() => { loadGroupOrder(); }, []);

  // Always fetch EVERY account, archived included — /api/dashboard returns them
  // unconditionally now, and the totals below need them to match the dashboard
  // hero and the net-worth chart. "Show archived" is a pure list filter.
  function loadAccounts() {
    setLoading(true);
    setError(false);
    const params = new URLSearchParams();
    params.set("currency", displayCurrency);
    const url = `/api/dashboard?${params.toString()}`;
    fetch(url)
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d) => {
        setAccounts(d.balances ?? []);
        setLoading(false);
      })
      .catch(() => { setError(true); setLoading(false); });
  }

  useEffect(() => { loadAccounts();   }, [displayCurrency]);

  // GH #510 — note + payment due day per account. Best effort: without it the
  // rows just show no due date or note.
  const [extras, setExtras] = useState<Map<number, AccountExtras>>(new Map());
  function loadExtras() {
    fetch("/api/accounts?includeArchived=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((rows: { id: number; note?: string | null; paymentDueDay?: number | null }[] | null) => {
        if (!Array.isArray(rows)) return;
        setExtras(new Map(rows.map((r) => [r.id, { note: r.note ?? "", paymentDueDay: r.paymentDueDay ?? null }])));
      })
      .catch(() => {});
  }
  useEffect(() => { loadExtras(); }, []);
  const today = localDateISO();

  // The toggle hides archived rows from the LIST only.
  const visible = showArchived ? accounts : accounts.filter((a) => !a.archived);
  const assets = visible.filter((a) => a.accountType === "A");
  const liabilities = visible.filter((a) => a.accountType === "L");
  // Totals INCLUDE archived regardless of the toggle — an archived account's
  // balance is still the user's money, and excluding it here made this page's
  // Total Assets / Total Liabilities disagree with both the dashboard hero and
  // the net-worth chart. Read off the unfiltered `accounts`, not `visible`.
  const activeAssets = accounts.filter((a) => a.accountType === "A");
  const activeLiabilities = accounts.filter((a) => a.accountType === "L");

  // FINLYNQ-179: the set of group names currently in use, for combobox
  // suggestions (any type) and the management dialog (scoped per type).
  const existingGroups = Array.from(
    new Set(accounts.map((a) => (a.accountGroup || "").trim()).filter(Boolean)),
  );
  const groupsByType: Record<AccountGroupType, string[]> = {
    A: Array.from(new Set(assets.map((a) => a.accountGroup || "Other"))),
    L: Array.from(new Set(liabilities.map((a) => a.accountGroup || "Other"))),
  };

  const groups = (list: AccountBalance[]) => {
    const map = new Map<string, AccountBalance[]>();
    list.forEach((a) => {
      const group = a.accountGroup || "Other";
      map.set(group, [...(map.get(group) ?? []), a]);
    });
    // FINLYNQ-179: order the GROUP SECTIONS by the user's saved per-type order
    // (settings key/value), with "Other" always last and the rest alphabetical.
    const type: AccountGroupType = list[0]?.accountType === "L" ? "L" : "A";
    const orderedGroupNames = orderGroups(
      Array.from(map.keys()),
      groupOrder[type] ?? [],
    );
    // Within each group, honour the user's configured account order (Settings →
    // Dropdown Ordering). Pinned accounts lead in saved order; the rest fall
    // back to a null-safe name sort.
    return orderedGroupNames.map(
      (group) =>
        [
          group,
          sortAccountOrder(
            map.get(group) ?? [],
            (a) => a.accountId,
            (a, b) => (a.accountName ?? "").localeCompare(b.accountName ?? ""),
          ),
        ] as const,
    );
  };

  const renderSection = (
    isLiability: boolean,
    list: AccountBalance[],
    color: string,
    SectionIcon: typeof TrendingUp,
    avatarClasses: string,
  ) => (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <SectionIcon className={`h-5 w-5 ${color}`} />
        <h2 className="text-xl font-semibold">{isLiability ? t("list.liabilities") : t("list.assets")}</h2>
      </div>
      {groups(list).map(([group, accts]) => (
        <Card key={group} size="sm">
          {/* GH #440: the group header is a gray band across the top of the
              card (-mt-3 cancels the sm card's top padding) with the group's
              total in the display currency, over the accounts shown in this
              card (same basis as the page totals). */}
          <CardHeader className="-mt-3 flex flex-row items-center justify-between gap-2 border-b border-border/60 bg-muted/60 py-2.5">
            <CardTitle className="flex items-baseline gap-2 text-xs font-semibold uppercase tracking-wider text-foreground/80">
              {group === OTHER_GROUP ? t("manageGroups.otherGroup") : <bdi>{group}</bdi>}
              <span className="text-[11px] font-normal normal-case tracking-normal text-muted-foreground">
                {t("list.accountCount", { count: accts.length })}
              </span>
            </CardTitle>
            {(() => {
              const total = Math.round(accts.reduce((s, a) => s + (a.convertedBalance ?? a.balance), 0) * 100) / 100;
              return (
                <span className={`font-mono text-sm font-bold me-2 ${balanceTone(total, isLiability, displayCurrency)}`}>
                  {formatCurrency(total, displayCurrency)}
                </span>
              );
            })()}
          </CardHeader>
          <CardContent className="space-y-1">
            {accts.map((a) => (
              <div key={a.accountId} className={`flex items-center gap-1 rounded-lg hover:bg-muted/50 transition-colors group ${a.archived ? "opacity-60" : ""}`}>
                <Link
                  href={`/accounts/${a.accountId}`}
                  className="flex items-center justify-between flex-1 py-1.5 px-3 gap-2 min-w-0"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <AccountAvatar
                      accountId={a.accountId}
                      name={a.accountName}
                      logoVersion={logoVersions[a.accountId]}
                      className="h-7 w-7 rounded-lg text-xs"
                      letterClassName={avatarClasses}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <p className="font-medium text-sm truncate">
                          <bdi>{a.accountName}</bdi>
                          {a.alias && <span className="ms-1.5 text-xs text-muted-foreground font-normal">(<bdi>{a.alias}</bdi>)</span>}
                        </p>
                        <Badge variant="outline" className="text-[10px] shrink-0">{a.currency}</Badge>
                        {a.archived && <Badge variant="secondary" className="text-[10px] shrink-0">{t("list.archived")}</Badge>}
                        {(() => {
                          // GH #510 — next payment due date; amber within a week.
                          const due = nextPaymentDue(
                            { type: a.accountType, paymentDueDay: extras.get(a.accountId)?.paymentDueDay },
                            today,
                          );
                          if (!due) return null;
                          return (
                            <span
                              title={t("list.paymentDueTitle", { date: due.date })}
                              className={`shrink-0 text-[11px] ${
                                due.soon ? "font-semibold text-amber-600 dark:text-amber-400" : "text-muted-foreground"
                              }`}
                            >
                              {paymentDueText(t, due)}
                            </span>
                          );
                        })()}
                      </div>
                      <CreditUsageBar
                        variant="row"
                        type={a.accountType}
                        balance={a.balance}
                        creditLimit={a.creditLimit}
                        currency={a.currency}
                      />
                    </div>
                  </div>
                  {/* FINLYNQ-303 — both bases per row: the account's own
                      currency is the primary figure, with the display-currency
                      equivalent beneath it when they differ. The totals below
                      remain reporting-only (a cross-currency sum has no native
                      basis). */}
                  <span className="shrink-0 me-2 text-end">
                    <span className={`font-mono text-sm font-semibold block ${balanceTone(a.balance, isLiability, a.currency)}`}>
                      {formatCurrency(a.balance, a.currency)}
                    </span>
                    {a.convertedBalance != null &&
                      a.currency.toUpperCase() !== displayCurrency.toUpperCase() && (
                        <span className="font-mono text-[11px] text-muted-foreground block">
                          {formatCurrency(a.convertedBalance, displayCurrency)}
                        </span>
                      )}
                  </span>
                </Link>
                {/* GH #510 — quick note on liability rows (the account's own note).
                    A sibling of the row link, like the Loan link below. */}
                {a.accountType === "L" && (
                  <AccountNoteButton
                    accountId={a.accountId}
                    accountName={a.accountName}
                    note={extras.get(a.accountId)?.note ?? ""}
                    onSaved={(note) =>
                      setExtras((prev) => {
                        const next = new Map(prev);
                        next.set(a.accountId, { note, paymentDueDay: prev.get(a.accountId)?.paymentDueDay ?? null });
                        return next;
                      })
                    }
                  />
                )}
                {/* A sibling of the row link, not inside it: anchors cannot nest. */}
                {(loansByAccount.get(a.accountId) ?? []).map((l) => (
                  <Link
                    key={l.id}
                    href={loanHref(l.id)}
                    title={t("list.openLoanTitle", { name: l.name })}
                    aria-label={t("list.openLoanAria", { name: l.name })}
                    className="shrink-0 me-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-primary"
                  >
                    <Landmark className="h-3.5 w-3.5" /> {t("list.loan")}
                  </Link>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );

  // Totals are aggregations across all currencies — sum the API-provided
  // convertedBalance (in displayCurrency) when present, fall back to raw balance.
  const totalAssetsConverted = activeAssets.reduce((s, a) => s + (a.convertedBalance ?? a.balance), 0);
  const totalLiabilitiesConverted = activeLiabilities.reduce((s, a) => s + (a.convertedBalance ?? a.balance), 0);

  const createAccountDialog = (
    <>
      <Button
        size="sm"
        className="bg-gradient-to-r from-primary to-primary/80 hover:from-primary/90 hover:to-primary/70 shadow-sm"
        onClick={() => setDialogOpen(true)}
      >
        <Plus className="h-4 w-4 me-1.5" /> {t("dialog.createAccount")}
      </Button>
      <AccountDialog
        mode="create"
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        defaultCurrency={displayCurrency}
        existingGroups={existingGroups}
        aliasWarning={(alias, excludeId) => aliasWarning(t, accounts, alias, excludeId)}
        onCreated={() => { loadAccounts(); loadExtras(); }}
      />
    </>
  );

  if (loading) return <SummarySkeleton />;

  if (error) {
    return <ErrorState title={t("list.loadErrorTitle")} message={t("list.loadErrorMessage")} onRetry={loadAccounts} />;
  }

  if (accounts.length === 0) {
    return (
      <div className="space-y-4">
        <OnboardingTips page="accounts" />
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">{t("list.title")}</h1>
            <p className="text-sm text-muted-foreground mt-1">{t("list.subtitle")}</p>
          </div>
          {createAccountDialog}
        </div>
        <EmptyState
          icon={Wallet}
          title={t("list.emptyTitle")}
          description={t("list.emptyDescription")}
          action={{ label: t("list.importData"), href: "/import" }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <OnboardingTips page="accounts" />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{t("list.title")}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t("list.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setManageGroupsOpen(true)}
            title={t("list.manageGroupsTitle")}
          >
            <FolderCog className="h-4 w-4 me-1.5" />
            {t("list.manageGroups")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowArchived((v) => !v)}
            title={showArchived ? t("list.hideArchivedTitle") : t("list.showArchivedTitle")}
          >
            <Archive className="h-4 w-4 me-1.5" />
            {showArchived ? t("list.hideArchived") : t("list.showArchived")}
          </Button>
          {createAccountDialog}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {[
          { label: t("list.totalAssets"), value: totalAssetsConverted, Icon: TrendingUp, color: "emerald" },
          { label: t("list.totalLiabilities"), value: totalLiabilitiesConverted, Icon: TrendingDown, color: "rose" },
        ].map(({ label, value, Icon, color }) => (
          <Card key={label}>
            <CardContent className="pt-3 pb-3">
              <div className={`flex h-7 w-7 items-center justify-center rounded-lg mb-1.5 ${color === "emerald" ? "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400" : "bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400"}`}>
                <Icon className="h-4 w-4" />
              </div>
              <p className="text-xs text-muted-foreground truncate">{label}</p>
              <p className={`text-lg font-bold mt-0 ${color === "emerald" ? "text-emerald-600" : "text-rose-600"}`}>
                {formatCurrency(value, displayCurrency)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {renderSection(false, assets, "text-emerald-600", ArrowUpRight, "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300")}
        {renderSection(true, liabilities, "text-rose-600", ArrowDownRight, "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300")}
      </div>

      {/* FINLYNQ-179 — rename / reorder / merge-into-Other account groups */}
      <ManageGroupsDialog
        open={manageGroupsOpen}
        onOpenChange={setManageGroupsOpen}
        groupsByType={groupsByType}
        onChanged={() => {
          loadAccounts();
          loadGroupOrder();
        }}
      />
    </div>
  );
}
