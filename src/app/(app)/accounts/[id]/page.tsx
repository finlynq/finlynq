"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { mutate as globalMutate } from "swr";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/currency";
import { loanHref, useLinkedLoans } from "@/lib/hooks/useLinkedLoans";
import {
  ArrowLeft,
  Wallet,
  Layers,
  Hash,
  Pencil,
  Coins,
  Plus,
  Trash2,
  Inbox,
  FileCog,
  Receipt,
  TrendingUp,
  ChevronDown,
  Landmark,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AccountDialog } from "../_components/account-dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorState } from "@/components/error-state";
import { AccountPendingChargesCard } from "@/components/pending-charges";
import { AccountAvatar, useAccountLogos } from "@/components/accounts/account-logo";
import { CreditUsageBar } from "@/components/accounts/credit-usage";
import { useActiveCurrencies } from "@/lib/hooks/useActiveCurrencies";
import { ModePicker } from "@/components/inbox/mode-picker";
import { ImportPrefsPicker } from "@/components/inbox/import-prefs-picker";
import { isMode, type Mode } from "@/components/inbox/modes";
import { NetWorthHistoryChart } from "@/components/net-worth-history-chart";
import {
  TransactionDialog,
  type DialogAccount,
  type DialogCategory,
  type DialogHolding,
} from "@/components/transactions/transaction-dialog";
import { TransactionsWorkspace } from "../../transactions/_components/transactions-workspace";

type Account = {
  id: number;
  type: string;
  group: string;
  name: string;
  currency: string;
  alias?: string | null;
  note?: string | null;
  archived?: boolean;
  isInvestment?: boolean;
  creditLimit?: number | null;
  /** GH #510: day of the month the payment is due. */
  paymentDueDay?: number | null;
  mode?: Mode;
  /** Statement-upload field-mapping prefs (2026-06-04). */
  csvMappingMode?: "confirm" | "auto";
  ofxPayeeSource?: "name" | "memo";
};

type CashSleeve = {
  id: number;
  currency: string;
  name: string | null;
  /** Total tx count referencing this sleeve — server-side from /api/portfolio's currentShares is a sum, not a count, so we derive client-side from a separate fetch. */
  txCount?: number;
};

type AccountBalance = {
  accountId: number;
  balance: number;
  cashFlowBasis?: number;
  holdingsValue?: number;
  holdingsCostBasis?: number;
};

/** Edit-dialog tab ids. `#reconciliation-mode` / `#import-prefs` deep-links
 *  map onto the reconciliation / import tabs (FINLYNQ-227). */
type EditTab = "details" | "reconciliation" | "import" | "sleeves";

/** All 8 portfolio ops for the investment-account quick-actions menu. The op
 *  keys match the `/portfolio/new?op=<key>` route (hyphenated, NOT underscore). */
const INVESTMENT_OPS = [
  { op: "buy", labelKey: "buy" },
  { op: "sell", labelKey: "sell" },
  { op: "swap", labelKey: "swap" },
  { op: "transfer", labelKey: "transfer" },
  { op: "deposit", labelKey: "deposit" },
  { op: "withdrawal", labelKey: "withdrawal" },
  { op: "income-expense", labelKey: "incomeExpense" },
  { op: "fx-conversion", labelKey: "fxConversion" },
] as const;

export default function AccountDetailPage() {
  const t = useTranslations("accounts.detail");
  const tl = useTranslations("accounts.list");
  const tType = useTranslations("accounts.types");
  const { id } = useParams();
  const router = useRouter();
  const [account, setAccount] = useState<Account | null>(null);
  // Loans that track this account, so the account can link straight to them.
  const linkedLoans = useLinkedLoans().get(Number(id)) ?? [];
  const { versions: logoVersions, reload: reloadLogos } = useAccountLogos();
  const [accounts, setAccounts] = useState<Account[]>([]);
  /** The account lookup finished and produced nothing (missing id, not yours,
   *  or the request failed) — as opposed to "still in flight". */
  const [loadFailed, setLoadFailed] = useState(false);
  // Transaction COUNT for the stat card. The list itself is rendered by the
  // embedded <TransactionsWorkspace> below (its own SWR fetch); this page only
  // needs the total for the header tile.
  const [total, setTotal] = useState(0);
  const [balance, setBalance] = useState<number | null>(null);
  const [cashFlowBasis, setCashFlowBasis] = useState<number | null>(null);
  const [holdingsValue, setHoldingsValue] = useState<number | null>(null);

  // Edit dialog (Details / Reconciliation / Import / Cash sleeves tabs). The
  // form + save logic live in the shared <AccountDialog> (FINLYNQ-206 follow-up);
  // this page only owns open/tab + the extra-tab content.
  const [editOpen, setEditOpen] = useState(false);
  const [editTab, setEditTab] = useState<EditTab>("details");

  // Generic "New transaction" dialog (normal accounts only) — embeds the shared
  // TransactionDialog seeded with this account pre-selected (FINLYNQ-227).
  const [txDialogOpen, setTxDialogOpen] = useState(false);
  const [dialogCategories, setDialogCategories] = useState<DialogCategory[]>([]);
  const [dialogHoldings, setDialogHoldings] = useState<DialogHolding[]>([]);

  // Cash sleeves panel — list + create + delete, surfaced inside the Edit
  // dialog (FINLYNQ-227). Cash sleeves are explicit `portfolio_holdings.is_cash`
  // rows, one per (account, currency); users provision them before recording
  // Buy/Sell/FX operations.
  const [sleeves, setSleeves] = useState<CashSleeve[]>([]);
  const [sleevesLoading, setSleevesLoading] = useState(false);
  const [newSleeveOpen, setNewSleeveOpen] = useState(false);
  const [newSleeveCurrency, setNewSleeveCurrency] = useState<string>("");
  const [newSleeveSaving, setNewSleeveSaving] = useState(false);
  const [newSleeveError, setNewSleeveError] = useState("");
  const sleeveCurrencyOptions = useActiveCurrencies(newSleeveCurrency);
  // Sleeve-delete confirm (shared ConfirmDialog, replaces window.confirm).
  const [deleteSleeveId, setDeleteSleeveId] = useState<number | null>(null);
  const [deletingSleeve, setDeletingSleeve] = useState(false);
  const [deleteSleeveError, setDeleteSleeveError] = useState("");

  // Group suggestions: the user's existing group names across all accounts.
  const existingGroups = useMemo(
    () =>
      Array.from(
        new Set(accounts.map((a) => (a.group || "").trim()).filter(Boolean)),
      ),
    [accounts],
  );

  async function refreshSleeves() {
    if (!id) return;
    setSleevesLoading(true);
    try {
      const res = await fetch("/api/portfolio");
      if (!res.ok) return;
      const all: Array<{
        id: number;
        accountId: number | null;
        currency: string;
        isCash: boolean;
        name: string | null;
      }> = await res.json();
      const mine = all.filter(
        (h) => h.accountId === Number(id) && h.isCash === true,
      );
      // Pull tx count per sleeve for the "Delete" gating.
      const withCounts = await Promise.all(
        mine.map(async (h) => {
          const r = await fetch(
            `/api/transactions?portfolioHoldingId=${h.id}&limit=1`,
          );
          const j = await r.json();
          return {
            id: h.id,
            currency: h.currency,
            name: h.name,
            txCount: Number(j.total ?? 0),
          };
        }),
      );
      setSleeves(withCounts);
    } finally {
      setSleevesLoading(false);
    }
  }

  useEffect(() => {
    void refreshSleeves();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function openNewSleeve() {
    setNewSleeveCurrency(account?.currency ?? "USD");
    setNewSleeveError("");
    setNewSleeveOpen(true);
  }

  async function handleCreateSleeve(e: React.FormEvent) {
    e.preventDefault();
    setNewSleeveSaving(true);
    setNewSleeveError("");
    try {
      const res = await fetch("/api/portfolio/holdings/cash-sleeve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: Number(id),
          currency: newSleeveCurrency,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        setNewSleeveError(data.error ?? t("sleeves.createFailed"));
        return;
      }
      setNewSleeveOpen(false);
      await refreshSleeves();
    } catch {
      setNewSleeveError(t("sleeves.createFailed"));
    } finally {
      setNewSleeveSaving(false);
    }
  }

  const sleeveToDelete = sleeves.find((s) => s.id === deleteSleeveId) ?? null;

  async function confirmDeleteSleeve() {
    if (deleteSleeveId == null) return;
    setDeletingSleeve(true);
    setDeleteSleeveError("");
    const res = await fetch(
      `/api/portfolio/holdings/cash-sleeve?id=${deleteSleeveId}`,
      { method: "DELETE" },
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setDeleteSleeveError(data.error ?? t("sleeves.deleteFailed"));
      setDeletingSleeve(false);
      return;
    }
    setDeletingSleeve(false);
    setDeleteSleeveId(null);
    await refreshSleeves();
  }

  // Re-fetch the computed balance + transaction count (the opening balance
  // feeds both). Mirrors the initial load effect. Passed as the workspace's
  // `onDataChange` so the header tiles stay in sync after a bulk/inline edit.
  function refreshBalanceAndTxns() {
    fetch("/api/dashboard")
      .then((r) => r.json())
      .then((d) => {
        const b = d.balances?.find((x: AccountBalance) => x.accountId === Number(id));
        setBalance(b?.balance ?? 0);
        setCashFlowBasis(b?.cashFlowBasis ?? null);
        setHoldingsValue(b?.holdingsValue ?? null);
      })
      .catch(() => {});
    fetch(`/api/transactions?accountId=${id}&limit=1`)
      .then((r) => r.json())
      .then((d) => setTotal(d.total))
      .catch(() => {});
  }

  function openEdit(tab: EditTab = "details") {
    if (!account) return;
    setEditTab(tab);
    setEditOpen(true);
  }

  // Re-fetch this account fresh (decrypted name/alias) after a save — avoids
  // depending on the PUT response shape and keeps `accounts` in sync.
  // `includeArchived=1` is load-bearing here as well as on the initial load:
  // archiving from this page's own Edit dialog re-runs this, and without it the
  // account the user just archived would vanish from under them.
  function reloadAccount() {
    fetch("/api/accounts?includeArchived=1")
      .then((r) => r.json())
      .then((accts: Account[]) => {
        if (!Array.isArray(accts)) return;
        setAccounts(accts);
        const found = accts.find((a) => a.id === Number(id));
        if (found) setAccount(found);
      })
      .catch(() => {});
  }

  // Lazily fetch categories + holdings the first time the user opens the
  // generic transaction dialog (normal accounts only).
  function openTxDialog() {
    setTxDialogOpen(true);
    if (dialogCategories.length === 0) {
      fetch("/api/categories")
        .then((r) => (r.ok ? r.json() : []))
        .then((c) => setDialogCategories(Array.isArray(c) ? c : []))
        .catch(() => {});
    }
    if (dialogHoldings.length === 0) {
      fetch("/api/portfolio")
        .then((r) => (r.ok ? r.json() : []))
        .then((h) => setDialogHoldings(Array.isArray(h) ? h : []))
        .catch(() => {});
    }
  }

  useEffect(() => {
    // `includeArchived=1`: GET /api/accounts hides archived accounts by default
    // (it is the lists/pickers source), but THIS page is the detail view — and
    // the only place the Unarchive button lives. Without the flag an archived
    // account was never found, `account` stayed null, and the render guard
    // below sat on its loading skeleton forever: the account became both
    // unviewable and permanently un-unarchivable from the web UI.
    setLoadFailed(false);
    fetch("/api/accounts?includeArchived=1")
      .then((r) => r.json())
      .then((accts: Account[]) => {
        setAccounts(Array.isArray(accts) ? accts : []);
        const found = Array.isArray(accts)
          ? accts.find((a: Account) => a.id === Number(id))
          : undefined;
        setAccount(found ?? null);
        // Distinguish "still loading" from "no such account". Both used to
        // render the same endless skeleton, so a bad/foreign id looked
        // identical to a slow network.
        if (!found) setLoadFailed(true);
      })
      .catch(() => setLoadFailed(true));

    // Fetch the computed balance from the dashboard API. For investment
    // accounts, balance = market value of holdings; cashFlowBasis is the
    // transaction sum surfaced separately.
    fetch("/api/dashboard")
      .then((r) => r.json())
      .then((d) => {
        const acctBalance = d.balances?.find((b: AccountBalance) => b.accountId === Number(id));
        setBalance(acctBalance?.balance ?? 0);
        setCashFlowBasis(acctBalance?.cashFlowBasis ?? null);
        setHoldingsValue(acctBalance?.holdingsValue ?? null);
      });

    fetch(`/api/transactions?accountId=${id}&limit=1`)
      .then((r) => r.json())
      .then((d) => setTotal(d.total));
  }, [id]);

  // Deep-link preservation (FINLYNQ-227): `/accounts/[id]#reconciliation-mode`
  // (from the /inbox lens-chip gear) and `#import-prefs` now open the Edit
  // dialog on the matching tab instead of scrolling to a (removed) card. Runs
  // once the account has loaded so openEdit has data to seed the form.
  useEffect(() => {
    if (!account) return;
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (hash === "#reconciliation-mode") openEdit("reconciliation");
    else if (hash === "#import-prefs") openEdit("import");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);

  if (!account && loadFailed) return (
    <div className="space-y-6">
      <Link href="/accounts" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
        <ArrowLeft className="h-4 w-4" /> {t("back")}
      </Link>
      <ErrorState
        title={t("notFoundTitle")}
        message={t("notFoundMessage")}
      />
    </div>
  );

  if (!account) return (
    <div className="space-y-6">
      <div className="h-4 w-32 bg-muted animate-pulse rounded" />
      <div className="h-8 w-64 bg-muted animate-pulse rounded-lg" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[1, 2, 3].map((i) => <div key={i} className="h-24 bg-muted animate-pulse rounded-xl" />)}
      </div>
    </div>
  );

  const displayBalance = balance ?? 0;
  const isInvestment = account.isInvestment === true;

  // Build a `/portfolio/new?op=<key>&account=<id>[&accountField=…]` href for an
  // op launched from THIS account. The accountField tells Deposit/Withdrawal
  // which of their two account sides this account fills.
  function opHref(op: string): string {
    const params = new URLSearchParams({ op, account: String(account!.id) });
    if (isInvestment) {
      // Investment account: it is the brokerage side. For Deposit that's the
      // DEST; for everything else (incl. Withdrawal source) it's the default.
      if (op === "deposit") params.set("accountField", "dest");
    } else {
      // Normal account: it is the cash side. Deposit source is the default;
      // Withdrawal dest needs the override.
      if (op === "withdrawal") params.set("accountField", "dest");
    }
    return `/portfolio/new?${params.toString()}`;
  }

  // Normal accounts can only deposit to / withdraw from a brokerage.
  const normalInvestmentOps = INVESTMENT_OPS.filter(
    (o) => o.op === "deposit" || o.op === "withdrawal",
  );

  // EVERY account goes to the dialog, with this one pre-selected. It used to
  // get this account alone, which left the Transfer tab with no destination to
  // offer ("No matches"): a transfer needs a second account. The viewed account
  // is passed as not archived so it stays selectable on its own page, as it
  // always was; the dialog hides other archived accounts when creating.
  const dialogAccounts: DialogAccount[] = accounts.map((a) =>
    a.id === account.id ? { ...a, archived: false } : a,
  );

  return (
    <div className="space-y-6">
      <Link href="/accounts" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
        <ArrowLeft className="h-4 w-4" /> {t("back")}
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <AccountAvatar
            accountId={account.id}
            name={account.name}
            logoVersion={logoVersions[account.id]}
            className="h-10 w-10 rounded-xl text-sm"
            letterClassName={account.type === "A" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}
          />
          <div>
            <h1 className="text-2xl font-bold tracking-tight"><bdi>{account.name}</bdi></h1>
            <div className="flex gap-2 mt-0.5">
              <Badge variant="outline" className="text-[10px]">{account.currency}</Badge>
              <Badge variant={account.type === "A" ? "default" : "destructive"} className="text-[10px]">
                {account.type === "A" ? tType("asset") : tType("liability")}
              </Badge>
              {isInvestment && (
                <Badge variant="secondary" className="text-[10px]">{t("investmentBadge")}</Badge>
              )}
              {account.archived === true && (
                <Badge variant="secondary" className="text-[10px]">{tl("archived")}</Badge>
              )}
              {linkedLoans.length > 0 && (
                <Badge variant="secondary" className="text-[10px]">{tl("loan")}</Badge>
              )}
            </div>
          </div>
        </div>

        {/* Quick-actions (FINLYNQ-227). Normal accounts: New transaction +
            Deposit/Withdrawal. Investment accounts: all 8 portfolio ops, no
            generic New transaction (per the investment-hidden-from-generic
            -dialog invariant). */}
        <div className="flex items-center gap-1.5">
          {!isInvestment && (
            <Button size="sm" onClick={openTxDialog}>
              <Receipt className="h-3.5 w-3.5 me-1.5" /> {t("newTransaction")}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline" size="sm">
                  <TrendingUp className="h-3.5 w-3.5 me-1.5" /> {t("investmentTransaction")}
                  <ChevronDown className="h-3.5 w-3.5 ms-1.5" />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {isInvestment ? t("portfolioOperations") : t("brokerageCashMove")}
                </DropdownMenuLabel>
                {(isInvestment ? INVESTMENT_OPS : normalInvestmentOps).map((o) => (
                  <DropdownMenuItem
                    key={o.op}
                    onClick={() => router.push(opHref(o.op))}
                  >
                    {t(`ops.${o.labelKey}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {linkedLoans.map((l) => (
            <Button
              key={l.id}
              variant="outline"
              size="sm"
              render={<Link href={loanHref(l.id)} />}
              title={tl("openLoanTitle", { name: l.name })}
            >
              <Landmark className="h-3.5 w-3.5 me-1.5" />
              {linkedLoans.length === 1 ? t("viewLoan") : <bdi>{l.name}</bdi>}
            </Button>
          ))}
          <Button variant="outline" size="sm" onClick={() => openEdit("details")}>
            <Pencil className="h-3.5 w-3.5 me-1.5" /> {t("edit")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {holdingsValue && holdingsValue > 0 ? t("marketValue") : t("balance")}
                </p>
                <p className={`text-2xl font-bold tracking-tight mt-1 ${displayBalance >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                  {formatCurrency(displayBalance, account.currency)}
                </p>
                {holdingsValue && holdingsValue > 0 && cashFlowBasis !== null ? (
                  <p className="text-xs text-muted-foreground mt-2">
                    {t("cashFlow")}{" "}
                    <span className="font-medium text-foreground">
                      {formatCurrency(cashFlowBasis, account.currency)}
                    </span>
                  </p>
                ) : null}
              </div>
              <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${displayBalance >= 0 ? "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400" : "bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400"}`}>
                <Wallet className="h-5 w-5" />
              </div>
            </div>
            {balance != null && (
              <CreditUsageBar
                variant="card"
                type={account.type}
                balance={balance}
                creditLimit={account.creditLimit}
                currency={account.currency}
              />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("group")}</p>
                <p className="text-lg font-semibold mt-1">{account.group ? <bdi>{account.group}</bdi> : t("noGroup")}</p>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
                <Layers className="h-5 w-5" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("transactions")}</p>
                <p className="text-lg font-semibold mt-1">{total}</p>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                <Hash className="h-5 w-5" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Balance Over Time — accurate daily series (cash live from
          transactions, investments from stored snapshots).
          plan/net-worth-over-time.md Part A. */}
      <NetWorthHistoryChart
        accountId={account.id}
        title={t("balanceOverTime")}
        accountCurrency={account.currency}
      />

      {/* Reconciliation mode, Import preferences, and Cash sleeves moved into
          the Edit dialog (FINLYNQ-227) — they declutter the main page and are
          reachable via the Edit button (or the #reconciliation-mode /
          #import-prefs deep-links, which open the dialog to the right tab). */}

      {/* Transactions — the FULL transactions surface (multi-select bulk
          update/delete, filters, per-column customize, sort, CSV export)
          reused verbatim from the /transactions page (DRY), scoped to this
          account. `lockedAccountId` forces + hides the account filter and
          disables URL sync; the other filter options stay available.
          `onDataChange` keeps the header tiles (balance + tx count) in sync
          after a bulk/inline edit. Wrapped in Suspense for its useSearchParams. */}
      {/* SimpleFIN holds not yet posted (GH #421): shown above the transactions,
          never counted in them or in the balance. Renders nothing for an
          account without pending charges. */}
      <AccountPendingChargesCard accountId={account.id} balance={balance} currency={account.currency} />

      <Suspense fallback={<div className="h-40 bg-muted animate-pulse rounded-xl" />}>
        <TransactionsWorkspace
          lockedAccountId={account.id}
          showHeader={false}
          onDataChange={refreshBalanceAndTxns}
        />
      </Suspense>

      {/* Generic transaction dialog — normal accounts only, seeded with THIS
          account pre-selected (FINLYNQ-227). */}
      <TransactionDialog
        open={txDialogOpen}
        onOpenChange={setTxDialogOpen}
        accounts={dialogAccounts}
        categories={dialogCategories}
        holdings={dialogHoldings}
        initialState={{
          kind: "transaction-prefill",
          values: { accountId: String(account.id), currency: account.currency },
          // Transfer tab: money leaves this account unless the user says otherwise.
          transferSeed: { fromAccountId: String(account.id) },
        }}
        onSaved={() => {
          setTxDialogOpen(false);
          // Refresh the header tiles (balance + count) and revalidate the
          // embedded workspace's SWR list so the new row shows immediately.
          refreshBalanceAndTxns();
          void globalMutate(
            (key) => typeof key === "string" && key.startsWith("/api/transactions"),
          );
        }}
      />

      {/* Create cash sleeve dialog */}
      <Dialog open={newSleeveOpen} onOpenChange={setNewSleeveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("sleeves.addTitle")}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateSleeve} className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t.rich("sleeves.addDescription", { name: account.name, b: (c) => <b><bdi>{c}</bdi></b> })}
            </p>
            <div className="space-y-1.5">
              <Label>{t("sleeves.currency")}</Label>
              <Combobox
                value={newSleeveCurrency}
                onValueChange={(v) => setNewSleeveCurrency(v || "")}
                items={sleeveCurrencyOptions.map(
                  (c): ComboboxItemShape => ({ value: c, label: c }),
                )}
                placeholder={t("sleeves.pickCurrency")}
                searchPlaceholder={t("sleeves.search")}
                emptyMessage={t("sleeves.noMatches")}
                className="w-full"
              />
            </div>
            {newSleeveError && (
              <p className="text-sm text-destructive">{newSleeveError}</p>
            )}
            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setNewSleeveOpen(false)}
              >
                {t("sleeves.cancel")}
              </Button>
              <Button
                type="submit"
                className="flex-1"
                disabled={newSleeveSaving || !newSleeveCurrency}
              >
                {newSleeveSaving ? t("sleeves.creating") : t("sleeves.create")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cash-sleeve delete confirmation (shared ConfirmDialog). */}
      <ConfirmDialog
        open={deleteSleeveId != null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteSleeveId(null);
            setDeleteSleeveError("");
          }
        }}
        title={t("sleeves.deleteTitle")}
        description={
          <>
            {t("sleeves.deleteDescription", { currency: sleeveToDelete?.currency ?? "" })}
            {deleteSleeveError && (
              <span className="mt-2 block text-destructive">{deleteSleeveError}</span>
            )}
          </>
        }
        confirmLabel={t("sleeves.deleteButton")}
        busy={deletingSleeve}
        onConfirm={() => void confirmDeleteSleeve()}
      />

      {/* Edit account dialog — the shared <AccountDialog> (FINLYNQ-206
          follow-up). Identical form to the Create dialog; only the title and
          footer buttons differ. Reconciliation / Import / Cash sleeves are
          edit-only extra tabs (they act on this account's id). */}
      <AccountDialog
        mode="edit"
        logoVersion={logoVersions[account.id]}
        onLogoChange={() => void reloadLogos()}
        open={editOpen}
        onOpenChange={setEditOpen}
        account={account}
        existingGroups={existingGroups}
        initialTab={editTab}
        onSaved={() => { reloadAccount(); refreshBalanceAndTxns(); }}
        onRemoved={() => router.push("/accounts")}
        extraTabs={[
          {
            value: "reconciliation",
            label: t("tabs.reconciliation"),
            content: (
              <>
                <div className="flex items-center gap-2">
                  <Inbox className="h-4 w-4 text-sky-600" />
                  <h3 className="text-sm font-medium">{t("tabs.reconciliationMode")}</h3>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t.rich("tabs.reconciliationHelp", {
                    code: (c) => <code className="px-1 mx-0.5 rounded bg-muted text-[10px]">{c}</code>,
                  })}
                </p>
                <ModePicker
                  accountId={account.id}
                  initialMode={isMode(account.mode) ? account.mode : "manual"}
                  onSaved={(m) => setAccount({ ...account, mode: m })}
                />
              </>
            ),
          },
          {
            value: "import",
            label: t("tabs.import"),
            content: (
              <>
                <div className="flex items-center gap-2">
                  <FileCog className="h-4 w-4 text-violet-600" />
                  <h3 className="text-sm font-medium">{t("tabs.importPreferences")}</h3>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("tabs.importHelp")}
                </p>
                <ImportPrefsPicker
                  accountId={account.id}
                  initialCsvMappingMode={account.csvMappingMode === "auto" ? "auto" : "confirm"}
                  initialOfxPayeeSource={account.ofxPayeeSource === "memo" ? "memo" : "name"}
                  onSaved={(prefs) =>
                    setAccount({
                      ...account,
                      csvMappingMode: prefs.csvMappingMode,
                      ofxPayeeSource: prefs.ofxPayeeSource,
                    })
                  }
                />
              </>
            ),
          },
          {
            value: "sleeves",
            label: t("tabs.cashSleeves"),
            content: (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Coins className="h-4 w-4 text-emerald-600" />
                      <h3 className="text-sm font-medium">{t("tabs.cashSleeves")}</h3>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {t("sleeves.help")}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={openNewSleeve}>
                    <Plus className="h-3.5 w-3.5 me-1.5" /> {t("sleeves.add")}
                  </Button>
                </div>
                {sleevesLoading && sleeves.length === 0 ? (
                  <div className="h-12 bg-muted animate-pulse rounded-md" />
                ) : sleeves.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    {t("sleeves.empty")}
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">{t("sleeves.currency")}</TableHead>
                        <TableHead className="text-xs">{t("sleeves.name")}</TableHead>
                        <TableHead className="text-xs text-end">{t("transactions")}</TableHead>
                        <TableHead className="text-xs text-end">{t("sleeves.actions")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {sleeves.map((s) => (
                        <TableRow key={s.id} className="hover:bg-muted/30">
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {s.currency}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm">{s.name != null ? <bdi>{s.name}</bdi> : t("sleeves.defaultName", { currency: s.currency })}</TableCell>
                          <TableCell className="text-end text-sm tabular-nums">
                            {s.txCount ?? 0}
                          </TableCell>
                          <TableCell className="text-end">
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={(s.txCount ?? 0) > 0}
                              title={
                                (s.txCount ?? 0) > 0
                                  ? t("sleeves.hasTransactions")
                                  : t("sleeves.deleteButton")
                              }
                              onClick={() => {
                                setDeleteSleeveError("");
                                setDeleteSleeveId(s.id);
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
