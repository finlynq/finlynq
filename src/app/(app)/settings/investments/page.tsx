"use client";

/**
 * /settings/investments — the consolidated Investments surface (3 tabs).
 *
 * Tab "Securities"   — the catalog: one row per security (Symbol / Description /
 *   Type / Currency), filterable by column header. "Add security" DEFINES a bare
 *   security from a ticker (auto-filling name + currency from the quote lookup
 *   when possible) with NO account — it's a catalog entry until linked. Rename;
 *   Delete is offered only for securities not held in any account.
 * Tab "By security" — collapsible securities → the accounts that hold them, with
 *   "+ Account" to link another account (creates an empty position).
 * Tab "By account"  — the reverse: collapsible investment accounts → the
 *   securities they hold, with "+ Security" to add one.
 *
 * Linking (Tab 2/3) reuses POST /api/securities {securityId, accountId};
 * unlinking a tx-free position uses DELETE /api/securities?positionId. Bare
 * create/delete use /api/securities/define; ticker auto-fill uses
 * /api/securities/lookup. Absorbs the former /settings/holding-accounts +
 * /settings/securities pages (both redirect here). Bespoke fetch/useState (NO
 * SWR). → plan/architecture/securities.md
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { CostBasisSetting } from "@/components/portfolio/cost-basis-method";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageSkeleton } from "@/components/page-skeleton";
import { ErrorState } from "@/components/error-state";
import { EmptyState } from "@/components/empty-state";
import { parseSaveError } from "@/lib/save-error";
import { formatCurrency } from "@/lib/currency";
import {
  Briefcase,
  Plus,
  Pencil,
  Trash2,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  Loader2,
  AlertTriangle,
  DollarSign,
} from "lucide-react";
import { resolveTickerAdvisory, type TickerAdvisory } from "@/lib/securities/ticker-advisories";
import { localizedServerText } from "@/lib/i18n/server-message";
import { ManagePricesDialog } from "./_components/manage-prices-dialog";

type SecurityAccount = {
  accountId: number;
  accountName: string | null;
  isInvestment: boolean;
  positionId: number;
  isCash: boolean;
};

type Security = {
  id: number;
  symbol: string | null;
  name: string | null;
  /** GH #365 — the ISIN this security was entered/imported by, if any. */
  isin?: string | null;
  assetType: string;
  currency: string;
  isCash: boolean;
  isCrypto: boolean;
  // Manual / custom pricing (excluded from the Yahoo/CoinGecko API; valued off
  // the user's price marks). `latestPrice` is the newest mark for the status cell.
  priceSource: "auto" | "manual";
  latestPrice: { date: string; price: number } | null;
  // Server-detected: this held, auto-priced ticker has never produced a single
  // price_cache row — no provider recognizes it. Drives the `unpriced` advisory.
  neverPriced?: boolean;
  image: string | null;
  accounts: SecurityAccount[];
};

type Account = {
  id: number;
  name: string;
  type: string;
  currency: string;
  isInvestment: boolean;
  archived?: boolean;
};

function symbolLabel(s: Security): string {
  return s.symbol?.trim() || s.name?.trim() || "—";
}

/** The human display name, only when it's distinct from the ticker code. */
function descriptionOf(s: Security): string {
  const sym = symbolLabel(s);
  const nm = s.name?.trim() ?? "";
  return nm && nm.toUpperCase() !== sym.toUpperCase() ? nm : "";
}

/**
 * The pricing advisory for a security: a curated entry (POL → MATIC …) if one
 * exists, else the server-detected "we've never priced this ticker" warning.
 */
function advisoryFor(s: Security) {
  return resolveTickerAdvisory(s.symbol, { neverPriced: s.neverPriced });
}

type SortKey = "symbol" | "description" | "type" | "currency";
type SortDir = "asc" | "desc";
type FilterKey = "symbol" | "description" | "type" | "currency";

const EMPTY_FILTERS: Record<FilterKey, string> = {
  symbol: "",
  description: "",
  type: "",
  currency: "",
};

type LinkDialogState =
  | { mode: "account"; securityId: number } // pick an account for this security
  | { mode: "security"; accountId: number } // pick a security for this account
  | null;

export default function InvestmentsSettingsPage() {
  const t = useTranslations("settingsTools.investments");
  const tc = useTranslations("common");
  const tAdv = useTranslations("serverMessages.tickerAdvisories");
  const english = useLocale() === "en";
  // English keeps the advisory's own sentence; other languages use its key.
  const advisoryText = (a: TickerAdvisory): string =>
    localizedServerText(tAdv, english, a.message, a.messageKey, a.messageValues);
  // base-ui Select needs an items value→label map so the trigger shows the label
  // (not the raw value). FINLYNQ-201: user-settable asset type for tradable
  // securities. Cosmetic — never re-clusters.
  const assetTypeLabels: Record<string, string> = { stock: t("assetTypes.stock"), etf: t("assetTypes.etf") };
  const [securities, setSecurities] = useState<Security[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; msg: string } | null>(null);

  // Tab 1 table controls.
  const [filters, setFilters] = useState<Record<FilterKey, string>>(EMPTY_FILTERS);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "symbol", dir: "asc" });

  // Add-security dialog (bare catalog entry — no account).
  const [addOpen, setAddOpen] = useState(false);
  const [addSymbol, setAddSymbol] = useState("");
  const [addName, setAddName] = useState("");
  const [addCurrency, setAddCurrency] = useState("USD");
  const [addIsCrypto, setAddIsCrypto] = useState(false);
  const [addErrors, setAddErrors] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  // Manual / custom pricing for the new security. `addPriceSource` defaults from
  // the ticker lookup (found a live price → 'auto', else 'manual') unless the
  // user toggles it. `addLookupFound` drives the status line (null = not looked
  // up yet).
  const [addPriceSource, setAddPriceSource] = useState<"auto" | "manual">("auto");
  const [addLookupFound, setAddLookupFound] = useState<boolean | null>(null);
  // GH #365 — what happened to an ISIN typed into Ticker (resolved, or not found).
  const [addIsinNote, setAddIsinNote] = useState<string | null>(null);
  // The ISIN behind the ticker now in the field (sent on save so the security remembers it).
  const [addIsin, setAddIsin] = useState<{ isin: string; symbol: string } | null>(null);
  const priceSourceTouchedRef = useRef(false);
  // Auto-fill bookkeeping (refs avoid stale-closure reads inside the async
  // lookup): which fields the user edited by hand + a sequence guard so a slow
  // lookup for a previous ticker can't clobber a newer one.
  const nameTouchedRef = useRef(false);
  const currencyTouchedRef = useRef(false);
  const cryptoTouchedRef = useRef(false);
  const lookupSeqRef = useRef(0);

  // Add-cash-sleeve dialog (Tab 3 "+ Cash").
  const [cashAccountId, setCashAccountId] = useState<number | null>(null);
  const [cashCurrency, setCashCurrency] = useState("");
  const [cashError, setCashError] = useState("");
  const [cashSubmitting, setCashSubmitting] = useState(false);

  // Edit dialog (rename + FINLYNQ-201 user-settable asset type + pricing mode).
  const [renameSecurity, setRenameSecurity] = useState<Security | null>(null);
  const [renameValue, setRenameValue] = useState("");
  // Ticker. Changing it RE-CLUSTERS (PATCH {symbol}) — the fix for a mistyped or
  // provider-unknown symbol surfaced by the `unpriced` advisory.
  const [renameSymbol, setRenameSymbol] = useState("");
  const [assetTypeValue, setAssetTypeValue] = useState("stock");
  const [editPriceSource, setEditPriceSource] = useState<"auto" | "manual">("auto");
  const [renameErrors, setRenameErrors] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState(false);

  // Manage-prices dialog (manual securities).
  const [pricesTarget, setPricesTarget] = useState<Security | null>(null);

  // Delete confirm (catalog cleanup, unused securities only).
  const [deleteTarget, setDeleteTarget] = useState<Security | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Ticker change (re-cluster) confirm — from the unpriceable-ticker advisory.
  const [tickerTarget, setTickerTarget] = useState<{ security: Security; toSymbol: string } | null>(null);
  const [tickerBusy, setTickerBusy] = useState(false);
  // Which security is mid-flight switching to manual pricing (advisory action).
  const [manualBusyId, setManualBusyId] = useState<number | null>(null);

  // Link dialog (Tab 2 "+ Account" / Tab 3 "+ Security").
  const [linkDialog, setLinkDialog] = useState<LinkDialogState>(null);
  const [linkValue, setLinkValue] = useState("");
  const [linkError, setLinkError] = useState("");
  const [linking, setLinking] = useState(false);

  // Collapsible expand sets.
  const [expandedSecurities, setExpandedSecurities] = useState<Set<number>>(new Set());
  const [expandedAccounts, setExpandedAccounts] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sRes, aRes] = await Promise.all([
        fetch("/api/securities"),
        fetch("/api/accounts"),
      ]);
      if (!sRes.ok) throw new Error(t("errors.loadSecurities"));
      const json: { data: Security[] } = await sRes.json();
      setSecurities(json.data ?? []);
      setAccounts(aRes.ok ? ((await aRes.json()) as Account[]) : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("errors.load"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  function showToast(type: "success" | "error", msg: string) {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4000);
  }

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" },
    );
  }

  // ---- value→label maps (base-ui Select shows the raw value otherwise) ----
  const securityLabelById = useMemo(() => {
    const m: Record<string, string> = {};
    for (const s of securities ?? []) {
      const d = descriptionOf(s);
      m[String(s.id)] = `${symbolLabel(s)}${d ? ` — ${d}` : ""} (${s.currency})`;
    }
    return m;
  }, [securities]);
  const accountLabelById = useMemo(() => {
    const m: Record<string, string> = {};
    for (const a of accounts) m[String(a.id)] = `${a.name} (${a.currency})`;
    return m;
  }, [accounts]);

  // ---- Tab 1 rows ----
  const rows = useMemo(() => {
    if (!securities) return [];
    const mapped = securities.map((s) => ({
      s,
      symbol: symbolLabel(s),
      description: descriptionOf(s),
      type: s.assetType,
      currency: s.currency,
    }));
    const filtered = mapped.filter(
      (r) =>
        (!filters.symbol || r.symbol.toLowerCase().includes(filters.symbol.toLowerCase())) &&
        (!filters.description ||
          r.description.toLowerCase().includes(filters.description.toLowerCase())) &&
        (!filters.type || r.type.toLowerCase().includes(filters.type.toLowerCase())) &&
        (!filters.currency ||
          r.currency.toLowerCase().includes(filters.currency.toLowerCase())),
    );
    const dir = sort.dir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      const av = String(a[sort.key] ?? "").toLowerCase();
      const bv = String(b[sort.key] ?? "").toLowerCase();
      return av.localeCompare(bv) * dir;
    });
    return filtered;
  }, [securities, filters, sort]);

  const hasActiveFilter = Object.values(filters).some((v) => v.trim() !== "");

  // ---- Tab 3 inversion: investment accounts → their securities ----
  const byAccount = useMemo(() => {
    const map = new Map<
      number,
      { account: Account; items: { security: Security; positionId: number; isCash: boolean }[] }
    >();
    for (const a of accounts) {
      if (a.isInvestment && !a.archived) map.set(a.id, { account: a, items: [] });
    }
    for (const s of securities ?? []) {
      for (const a of s.accounts) {
        let entry = map.get(a.accountId);
        if (!entry) {
          const acct = accounts.find((x) => x.id === a.accountId);
          if (!acct) continue;
          entry = { account: acct, items: [] };
          map.set(a.accountId, entry);
        }
        entry.items.push({ security: s, positionId: a.positionId, isCash: a.isCash });
      }
    }
    return Array.from(map.values()).sort((x, y) => x.account.name.localeCompare(y.account.name));
  }, [securities, accounts]);

  // ---- Add security (bare catalog entry) ----
  function openAdd() {
    setAddSymbol("");
    setAddName("");
    setAddCurrency("USD");
    setAddIsCrypto(false);
    setAddPriceSource("auto");
    setAddLookupFound(null);
    setAddIsinNote(null);
    setAddIsin(null);
    priceSourceTouchedRef.current = false;
    nameTouchedRef.current = false;
    currencyTouchedRef.current = false;
    cryptoTouchedRef.current = false;
    lookupSeqRef.current++; // invalidate any in-flight lookup
    setAddErrors({});
    setAddOpen(true);
  }

  // Resolve name/currency (+ crypto detection) for a ticker. Refreshes the
  // auto-managed fields to match THIS ticker — clearing a stale auto-name when
  // the new ticker is unknown — but never overwrites a field the user edited.
  async function lookupTicker(rawSymbol: string, crypto: boolean) {
    const symbol = rawSymbol.trim();
    const seq = ++lookupSeqRef.current;
    if (!symbol) {
      if (!nameTouchedRef.current) setAddName("");
      setAddLookupFound(null);
      return;
    }
    setLookupLoading(true);
    try {
      // Only FORCE the crypto path when the user MANUALLY ticked the box — an
      // auto-detected crypto flag left over from a previous ticker must not
      // force-classify the next one (else BTC→AAPL stays "crypto" + no name).
      const forceCrypto = cryptoTouchedRef.current && crypto;
      const res = await fetch(
        `/api/securities/lookup?symbol=${encodeURIComponent(symbol)}${forceCrypto ? "&crypto=1" : ""}`,
      );
      let name: string | null = null;
      let currency: string | null = null;
      let isCrypto: boolean | undefined;
      let found = false;
      if (res.ok) {
        const json = await res.json();
        const d = (json.data ?? json) as {
          found?: boolean;
          name?: string | null;
          currency?: string | null;
          isCrypto?: boolean;
          symbol?: string;
          resolvedFromIsin?: string | null;
          isinNotFound?: boolean;
        };
        name = d?.name ?? null;
        currency = d?.currency ?? null;
        isCrypto = d?.isCrypto;
        found = d?.found === true;
        if (seq !== lookupSeqRef.current) return; // superseded by a newer lookup
        // An ISIN never prices: swap in the Yahoo symbol it resolved to.
        if (d?.resolvedFromIsin && d.symbol) {
          setAddSymbol(d.symbol);
          setAddIsin({ isin: d.resolvedFromIsin, symbol: d.symbol });
          setAddIsinNote(t("add.isinFound", { isin: d.resolvedFromIsin, symbol: d.symbol }));
        } else {
          setAddIsinNote(
            d?.isinNotFound
              ? t("add.isinNotFound")
              : null,
          );
        }
      }
      if (seq !== lookupSeqRef.current) return; // superseded by a newer lookup
      if (!nameTouchedRef.current) setAddName(name ?? "");
      if (!currencyTouchedRef.current && currency) setAddCurrency(currency);
      if (!cryptoTouchedRef.current && typeof isCrypto === "boolean") setAddIsCrypto(isCrypto);
      // A live price was found ⇒ auto-fetch; nothing found ⇒ this is a custom
      // holding the user must price manually. The user can still override.
      setAddLookupFound(found);
      if (!priceSourceTouchedRef.current) setAddPriceSource(found ? "auto" : "manual");
    } catch {
      /* best-effort — manual entry */
    } finally {
      if (seq === lookupSeqRef.current) setLookupLoading(false);
    }
  }

  function openCash(accountId: number) {
    setCashAccountId(accountId);
    setCashCurrency("");
    setCashError("");
  }

  async function submitCash() {
    if (cashAccountId == null) return;
    const currency = cashCurrency.trim().toUpperCase();
    if (!/^[A-Z]{3,4}$/.test(currency)) {
      setCashError(t("errors.currencyCode"));
      return;
    }
    setCashSubmitting(true);
    try {
      const res = await fetch("/api/portfolio/holdings/cash-sleeve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: cashAccountId, currency }),
      });
      if (!res.ok) {
        const msg = await parseSaveError(res, t("errors.addCash"));
        setCashError(msg);
        return;
      }
      setCashAccountId(null);
      showToast("success", t("toasts.cashAdded"));
      await load();
    } catch (e) {
      setCashError(e instanceof Error ? e.message : t("errors.failed"));
    } finally {
      setCashSubmitting(false);
    }
  }

  async function submitAddSecurity() {
    const symbol = addSymbol.trim();
    const currency = addCurrency.trim().toUpperCase();
    const errs: Record<string, string> = {};
    if (!symbol) errs.symbol = t("errors.tickerRequired");
    if (!/^[A-Z]{3,4}$/.test(currency)) errs.currency = t("errors.currencyCode");
    setAddErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setAdding(true);
    try {
      const res = await fetch("/api/securities/define", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          name: addName.trim() || undefined,
          currency,
          isCrypto: addIsCrypto,
          priceSource: addPriceSource,
          // Only while the field still holds the ticker that ISIN resolved to.
          isin: addIsin && addIsin.symbol.toUpperCase() === symbol.toUpperCase() ? addIsin.isin : undefined,
        }),
      });
      if (!res.ok) {
        const msg = await parseSaveError(res, t("errors.addSecurity"));
        setAddErrors({ symbol: msg });
        return;
      }
      setAddOpen(false);
      showToast(
        "success",
        addPriceSource === "manual"
          ? t("toasts.securityAddedManual")
          : t("toasts.securityAdded"),
      );
      await load();
    } catch (e) {
      setAddErrors({ symbol: e instanceof Error ? e.message : t("errors.failed") });
    } finally {
      setAdding(false);
    }
  }

  // ---- Edit (rename + asset type) ----
  function openRename(s: Security) {
    setRenameSecurity(s);
    setRenameValue(s.name ?? "");
    setRenameSymbol(s.symbol ?? "");
    setAssetTypeValue(s.assetType || "stock");
    setEditPriceSource(s.priceSource ?? "auto");
    setRenameErrors({});
  }

  async function submitRename() {
    if (!renameSecurity) return;
    const name = renameValue.trim();
    if (!name) {
      setRenameErrors({ name: t("errors.nameRequired") });
      return;
    }
    const symbol = renameSymbol.trim();
    const symbolChanged =
      !renameSecurity.isCash && symbol !== "" && symbol !== (renameSecurity.symbol ?? "").trim();
    setRenameErrors({});
    setRenaming(true);
    try {
      // A ticker change is a RE-CLUSTER and the server handles it EXCLUSIVELY —
      // PATCH {symbol} returns before it looks at name/assetType/priceSource. So
      // send it as its own request FIRST, then fold the remaining edits into the
      // usual PATCH against whichever security the re-cluster landed on (an
      // existing security for the new ticker is reused = a legitimate merge, and
      // that target's id is what the rest of the edits must address).
      let targetId = renameSecurity.id;
      if (symbolChanged) {
        const symRes = await fetch("/api/securities", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: renameSecurity.id, symbol }),
        });
        if (!symRes.ok) {
          setRenameErrors({ symbol: await parseSaveError(symRes, t("errors.changeTicker")) });
          return;
        }
        const symJson = await symRes.json().catch(() => null);
        const newId = symJson?.data?.newSecurityId;
        if (typeof newId === "number") targetId = newId;
      }

      // Send the asset type only when the user changed it (FINLYNQ-201). It's a
      // cosmetic, user-settable override — the server never re-clusters on it.
      const body: { id: number; name: string; assetType?: string; priceSource?: "auto" | "manual" } = {
        id: targetId,
        name,
      };
      if (assetTypeValue && assetTypeValue !== renameSecurity.assetType) {
        body.assetType = assetTypeValue;
      }
      if (editPriceSource !== renameSecurity.priceSource) {
        body.priceSource = editPriceSource;
      }
      const res = await fetch("/api/securities", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const msg = await parseSaveError(res, t("errors.updateSecurity"));
        setRenameErrors({ name: msg });
        return;
      }
      setRenameSecurity(null);
      showToast("success", symbolChanged ? t("toasts.tickerChanged", { symbol }) : t("toasts.securityUpdated"));
      await load();
    } catch (e) {
      setRenameErrors({ name: e instanceof Error ? e.message : t("errors.updateFailed") });
    } finally {
      setRenaming(false);
    }
  }

  // ---- Ticker change (re-cluster) from the unpriceable-ticker advisory ----
  async function confirmTickerChange() {
    if (!tickerTarget) return;
    setTickerBusy(true);
    try {
      const res = await fetch("/api/securities", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: tickerTarget.security.id, symbol: tickerTarget.toSymbol }),
      });
      if (!res.ok) {
        const msg = await parseSaveError(res, t("errors.changeTicker"));
        showToast("error", msg);
        return;
      }
      showToast("success", t("toasts.tickerChanged", { symbol: tickerTarget.toSymbol }));
      setTickerTarget(null);
      await load();
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : t("errors.changeTicker"));
    } finally {
      setTickerBusy(false);
    }
  }

  // ---- Switch an unpriceable ticker to manual pricing ----
  // The other half of the `unpriced` advisory's fix (the first being "correct
  // the symbol", handled by the Edit dialog). Flipping price_source to 'manual'
  // takes the security out of the Yahoo/CoinGecko path entirely — no more
  // doomed 404s — and values it off the user's own marks, entered via the
  // "Prices" button that appears on the row once the mode has changed.
  // NB: not named `use…` — that reads as a React Hook to rules-of-hooks.
  async function switchToManualPricing(s: Security) {
    setManualBusyId(s.id);
    try {
      const res = await fetch("/api/securities", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: s.id, priceSource: "manual" }),
      });
      if (!res.ok) {
        showToast("error", await parseSaveError(res, t("errors.switchManual")));
        return;
      }
      showToast("success", t("toasts.nowManual", { symbol: symbolLabel(s) }));
      await load();
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : t("errors.switchManual"));
    } finally {
      setManualBusyId(null);
    }
  }

  // ---- Delete (unused securities only) ----
  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/securities/define?id=${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) {
        const msg = await parseSaveError(res, t("errors.deleteSecurity"));
        showToast("error", msg);
        return;
      }
      showToast("success", t("toasts.securityDeleted"));
      setDeleteTarget(null);
      await load();
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : t("errors.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }

  // ---- Link / unlink (Tab 2 + Tab 3) ----
  function openLinkAccount(securityId: number) {
    setLinkDialog({ mode: "account", securityId });
    setLinkValue("");
    setLinkError("");
  }
  function openLinkSecurity(accountId: number) {
    setLinkDialog({ mode: "security", accountId });
    setLinkValue("");
    setLinkError("");
  }

  const linkEligible = useMemo(() => {
    if (!linkDialog) return [] as { value: string; label: string }[];
    if (linkDialog.mode === "account") {
      const sec = securities?.find((s) => s.id === linkDialog.securityId);
      const taken = new Set(sec?.accounts.map((a) => a.accountId) ?? []);
      return accounts
        .filter((a) => a.isInvestment && !a.archived && !taken.has(a.id))
        .map((a) => ({ value: String(a.id), label: `${a.name} (${a.currency})` }));
    }
    const heldHere = new Set(
      (securities ?? [])
        .filter((s) => s.accounts.some((a) => a.accountId === linkDialog.accountId))
        .map((s) => s.id),
    );
    return (securities ?? [])
      .filter((s) => !heldHere.has(s.id))
      .map((s) => {
        const d = descriptionOf(s);
        return { value: String(s.id), label: `${symbolLabel(s)}${d ? ` — ${d}` : ""} (${s.currency})` };
      });
  }, [linkDialog, securities, accounts]);

  const linkItems = useMemo(() => {
    const m: Record<string, string> = {};
    for (const e of linkEligible) m[e.value] = e.label;
    return m;
  }, [linkEligible]);

  async function submitLink() {
    if (!linkDialog) return;
    const picked = parseInt(linkValue, 10);
    if (!Number.isFinite(picked) || picked <= 0) {
      setLinkError(linkDialog.mode === "account" ? t("errors.pickAccount") : t("errors.pickSecurity"));
      return;
    }
    const securityId = linkDialog.mode === "account" ? linkDialog.securityId : picked;
    const accountId = linkDialog.mode === "account" ? picked : linkDialog.accountId;
    setLinking(true);
    try {
      const res = await fetch("/api/securities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ securityId, accountId }),
      });
      if (!res.ok) {
        const msg = await parseSaveError(res, t("errors.link"));
        setLinkError(msg);
        return;
      }
      setLinkDialog(null);
      showToast("success", t("toasts.linked"));
      await load();
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : t("errors.failed"));
    } finally {
      setLinking(false);
    }
  }

  async function unlinkPosition(positionId: number) {
    try {
      const res = await fetch(`/api/securities?positionId=${positionId}`, { method: "DELETE" });
      if (!res.ok) {
        const msg = await parseSaveError(res, t("errors.unlink"));
        showToast("error", msg);
        return;
      }
      showToast("success", t("toasts.unlinked"));
      await load();
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : t("errors.unlinkFailed"));
    }
  }

  function toggleSecurity(id: number) {
    setExpandedSecurities((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleAccount(id: number) {
    setExpandedAccounts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // ---- Render ----
  if (loading && !securities) {
    return (
      <div className="max-w-5xl">
        <PageSkeleton variant="cards" rows={4} />
      </div>
    );
  }
  if (error && !securities) {
    return (
      <div className="max-w-5xl">
        <ErrorState title={t("errors.loadTitle")} message={error} onRetry={load} />
      </div>
    );
  }

  const sortHeader = (k: SortKey, label: string) => {
    const active = sort.key === k;
    return (
      <button
        type="button"
        onClick={() => toggleSort(k)}
        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
      >
        {label}
        {active ? (
          sort.dir === "asc" ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-40" />
        )}
      </button>
    );
  };

  const filterInput = (col: FilterKey) => (
    <Input
      value={filters[col]}
      onChange={(e) => setFilters((p) => ({ ...p, [col]: e.target.value }))}
      placeholder={t("table.filterPlaceholder")}
      className="h-7 text-xs"
      aria-label={t("table.filterBy", { col })}
    />
  );

  const allSecurities = securities ?? [];

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("subtitle")}
          </p>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            toast.type === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-900"
              : "border-rose-300 bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-900"
          }`}
        >
          {toast.msg}
        </div>
      )}

      <CostBasisSetting />

      <Tabs defaultValue="securities" className="w-full">
        <TabsList>
          <TabsTrigger value="securities">{t("tabs.securities")}</TabsTrigger>
          <TabsTrigger value="by-security">{t("tabs.bySecurity")}</TabsTrigger>
          <TabsTrigger value="by-account">{t("tabs.byAccount")}</TabsTrigger>
        </TabsList>

        {/* ── Tab 1: Securities catalog ─────────────────────────────────── */}
        <TabsContent value="securities" className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {t("catalog.intro")}
            </p>
            <Button onClick={openAdd} size="sm">
              <Plus className="h-4 w-4 me-1.5" /> {t("addSecurity")}
            </Button>
          </div>

          {(() => {
            const flagged = allSecurities.filter((s) => advisoryFor(s));
            if (flagged.length === 0) return null;
            return (
              <Card className="border-amber-300 bg-amber-50/50 dark:border-amber-900/50 dark:bg-amber-950/20">
                <CardContent className="space-y-2 py-3">
                  <div className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="h-4 w-4" />
                    {t("advisory.heading", { count: flagged.length })}
                  </div>
                  <ul className="space-y-1 text-xs text-amber-800/90 dark:text-amber-200/80">
                    {flagged.map((s) => {
                      const a = advisoryFor(s)!;
                      return (
                        <li key={s.id} className="flex flex-wrap items-center gap-2">
                          <span>
                            <span className="font-mono font-semibold">{s.symbol}</span>
                            {a.suggestedSymbol && (
                              <>
                                {" → "}
                                <span className="font-mono font-semibold">{a.suggestedSymbol}</span>
                              </>
                            )}
                            {`: ${advisoryText(a)}`}
                          </span>
                          {a.suggestedSymbol ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-6 shrink-0 border-amber-400 px-2 text-[11px] text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/40"
                              onClick={() => setTickerTarget({ security: s, toSymbol: a.suggestedSymbol! })}
                            >
                              {t("advisory.changeTo", { symbol: a.suggestedSymbol })}
                            </Button>
                          ) : (
                            // No replacement ticker to suggest (detected/unknown
                            // symbol) — offer the other fix: price it by hand.
                            <div className="flex shrink-0 items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 shrink-0 border-amber-400 px-2 text-[11px] text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/40"
                                onClick={() => openRename(s)}
                              >
                                {t("advisory.fixSymbol")}
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={manualBusyId === s.id}
                                className="h-6 shrink-0 border-amber-400 px-2 text-[11px] text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/40"
                                onClick={() => switchToManualPricing(s)}
                              >
                                {manualBusyId === s.id && (
                                  <Loader2 className="me-1 h-3 w-3 animate-spin" />
                                )}
                                {t("advisory.useManual")}
                              </Button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-[11px] text-amber-700/80 dark:text-amber-300/70">
                    {t("advisory.footer")}
                  </p>
                </CardContent>
              </Card>
            );
          })()}

          {allSecurities.length === 0 ? (
            <EmptyState
              icon={Briefcase}
              title={t("empty.noSecuritiesTitle")}
              description={t("empty.noSecuritiesCatalog")}
              action={{ label: t("addSecurity"), onClick: openAdd }}
            />
          ) : (
            <div className="rounded-md border overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{sortHeader("symbol", t("table.symbol"))}</TableHead>
                    <TableHead>{sortHeader("description", t("table.description"))}</TableHead>
                    <TableHead>{sortHeader("type", t("table.type"))}</TableHead>
                    <TableHead>{sortHeader("currency", t("table.currency"))}</TableHead>
                    <TableHead>{t("table.pricing")}</TableHead>
                    <TableHead className="text-end" />
                  </TableRow>
                  <TableRow>
                    <TableHead className="py-1">{filterInput("symbol")}</TableHead>
                    <TableHead className="py-1">{filterInput("description")}</TableHead>
                    <TableHead className="py-1">{filterInput("type")}</TableHead>
                    <TableHead className="py-1">{filterInput("currency")}</TableHead>
                    <TableHead className="py-1" />
                    <TableHead className="py-1" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-8">
                        {hasActiveFilter ? t("table.noMatch") : t("table.none")}
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((r) => (
                      <TableRow key={r.s.id}>
                        <TableCell className="text-sm font-mono font-medium">
                          {r.symbol}
                          {r.s.isin && (
                            <span className="block text-[11px] font-normal text-muted-foreground" title="ISIN">
                              {r.s.isin}
                            </span>
                          )}
                          {r.s.isCash && (
                            <Badge variant="outline" className="ms-1.5 text-[10px]">
                              {t("table.cashBadge")}
                            </Badge>
                          )}
                          {advisoryFor(r.s) && (
                            <span
                              className="ms-1.5 inline-flex align-text-bottom"
                              title={advisoryText(advisoryFor(r.s)!)}
                            >
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          {r.description ? <bdi>{r.description}</bdi> : <span className="text-muted-foreground">--</span>}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">
                            {t.has(`assetTypeBadge.${r.type}` as "assetTypeBadge.stock") ? t(`assetTypeBadge.${r.type}` as "assetTypeBadge.stock") : r.type}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {r.currency}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {r.s.priceSource === "manual" ? (
                            <div className="flex flex-col gap-0.5">
                              <Badge
                                variant="secondary"
                                className="w-fit text-[10px] border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
                              >
                                {t("pricing.manual")}
                              </Badge>
                              {r.s.latestPrice ? (
                                <span className="text-[11px] text-muted-foreground tabular-nums">
                                  {formatCurrency(r.s.latestPrice.price, r.s.currency)} · {r.s.latestPrice.date}
                                </span>
                              ) : (
                                <span className="text-[11px] text-amber-600 dark:text-amber-400">
                                  {t("table.noPriceYet")}
                                </span>
                              )}
                            </div>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              {t("pricing.auto")}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-end">
                          <div className="inline-flex gap-1">
                            {r.s.priceSource === "manual" && (
                              <Button variant="ghost" size="sm" onClick={() => setPricesTarget(r.s)}>
                                <DollarSign className="h-3.5 w-3.5 me-1" /> {t("table.prices")}
                              </Button>
                            )}
                            <Button variant="ghost" size="sm" onClick={() => openRename(r.s)}>
                              <Pencil className="h-3.5 w-3.5 me-1" /> {tc("edit")}
                            </Button>
                            {r.s.accounts.length === 0 && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget(r.s)}
                                title={t("table.deleteUnused")}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}
          {allSecurities.length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t("table.count", { shown: rows.length, total: allSecurities.length })}
              {hasActiveFilter ? t("table.filtered") : ""}.
            </p>
          )}
        </TabsContent>

        {/* ── Tab 2: By security → accounts ─────────────────────────────── */}
        <TabsContent value="by-security" className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {t("bySecurity.intro")}
          </p>
          {allSecurities.length === 0 ? (
            <EmptyState
              icon={Briefcase}
              title={t("empty.noSecuritiesTitle")}
              description={t("empty.addOnSecuritiesTab")}
            />
          ) : (
            <div className="rounded-md border divide-y">
              {allSecurities.map((s) => {
                const open = expandedSecurities.has(s.id);
                return (
                  <div key={s.id}>
                    <button
                      type="button"
                      onClick={() => toggleSecurity(s.id)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start hover:bg-muted/40"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {open ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="font-mono text-sm font-medium">{symbolLabel(s)}</span>
                        {descriptionOf(s) && (
                          <span className="truncate text-xs text-muted-foreground"><bdi>{descriptionOf(s)}</bdi></span>
                        )}
                      </div>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {t("bySecurity.accountCount", { count: s.accounts.length })}
                      </Badge>
                    </button>
                    {open && (
                      <div className="px-3 pb-3 ps-9 space-y-1.5">
                        {s.accounts.length === 0 ? (
                          <p className="text-xs text-muted-foreground">{t("bySecurity.notInAccount")}</p>
                        ) : (
                          s.accounts.map((a) => (
                            <div
                              key={a.positionId}
                              className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-1.5"
                            >
                              <span className="text-sm">
                                <bdi>{a.accountName ?? t("bySecurity.accountFallback")}</bdi>
                                {a.isCash && (
                                  <span className="ms-1.5 text-[10px] text-muted-foreground">{t("cashSleeve")}</span>
                                )}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => unlinkPosition(a.positionId)}
                                title={t("unlinkTitle")}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                              </Button>
                            </div>
                          ))
                        )}
                        <Button variant="outline" size="sm" onClick={() => openLinkAccount(s.id)}>
                          <Plus className="h-3.5 w-3.5 me-1" /> {t("bySecurity.addAccount")}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* ── Tab 3: By account → securities ────────────────────────────── */}
        <TabsContent value="by-account" className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {t("byAccount.intro")}
          </p>
          {byAccount.length === 0 ? (
            <EmptyState
              icon={Briefcase}
              title={t("empty.noAccountsTitle")}
              description={t("empty.noAccountsDescription")}
            />
          ) : (
            <div className="rounded-md border divide-y">
              {byAccount.map(({ account, items }) => {
                const open = expandedAccounts.has(account.id);
                return (
                  <div key={account.id}>
                    <button
                      type="button"
                      onClick={() => toggleAccount(account.id)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start hover:bg-muted/40"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {open ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="text-sm font-medium truncate"><bdi>{account.name}</bdi></span>
                        <Badge variant="outline" className="font-mono text-[10px] shrink-0">
                          {account.currency}
                        </Badge>
                      </div>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {t("byAccount.securityCount", { count: items.length })}
                      </Badge>
                    </button>
                    {open && (
                      <div className="px-3 pb-3 ps-9 space-y-1.5">
                        {items.length === 0 ? (
                          <p className="text-xs text-muted-foreground">{t("byAccount.empty")}</p>
                        ) : (
                          items.map(({ security, positionId, isCash }) => (
                            <div
                              key={positionId}
                              className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-1.5"
                            >
                              <span className="text-sm font-mono">
                                {symbolLabel(security)}
                                {isCash && (
                                  <span className="ms-1.5 font-sans text-[10px] text-muted-foreground">
                                    {t("cashSleeve")}
                                  </span>
                                )}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => unlinkPosition(positionId)}
                                title={t("unlinkTitle")}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                              </Button>
                            </div>
                          ))
                        )}
                        <div className="flex flex-wrap gap-2">
                          <Button variant="outline" size="sm" onClick={() => openLinkSecurity(account.id)}>
                            <Plus className="h-3.5 w-3.5 me-1" /> {t("byAccount.addSecurity")}
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => openCash(account.id)}>
                            <Plus className="h-3.5 w-3.5 me-1" /> {t("byAccount.addCash")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ── Add security dialog (bare catalog entry) ───────────────────── */}
      <Dialog open={addOpen} onOpenChange={(o) => { if (!o) setAddOpen(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("addSecurity")}</DialogTitle>
            <DialogDescription>
              {t("add.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("fields.ticker")}</Label>
              <div className="relative">
                <Input
                  value={addSymbol}
                  onChange={(e) => {
                    setAddSymbol(e.target.value);
                    setAddIsinNote(null);
                    setAddIsin(null);
                    if (!nameTouchedRef.current) setAddName(""); // drop stale auto-name
                  }}
                  onBlur={() => lookupTicker(addSymbol, addIsCrypto)}
                  placeholder={t("add.tickerPlaceholder")}
                  autoFocus
                />
                {lookupLoading && (
                  <Loader2 className="absolute end-2.5 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
                )}
              </div>
              {addErrors.symbol && <p className="text-xs text-rose-600 mt-1">{addErrors.symbol}</p>}
              {addIsinNote && <p className="text-[11px] text-muted-foreground mt-1">{addIsinNote}</p>}
              <p className="text-[11px] text-muted-foreground mt-1">
                {t("add.autofillHint")}
              </p>
            </div>
            <div>
              <Label>{t("fields.name")}</Label>
              <Input
                value={addName}
                onChange={(e) => {
                  setAddName(e.target.value);
                  nameTouchedRef.current = true;
                }}
                placeholder={t("add.namePlaceholder")}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("fields.holdingCurrency")}</Label>
                <Input
                  value={addCurrency}
                  onChange={(e) => {
                    setAddCurrency(e.target.value.toUpperCase());
                    currencyTouchedRef.current = true;
                  }}
                  placeholder="USD"
                  maxLength={4}
                />
                {addErrors.currency && <p className="text-xs text-rose-600 mt-1">{addErrors.currency}</p>}
              </div>
              <label className="flex items-end gap-2 text-sm cursor-pointer pb-2">
                <input
                  type="checkbox"
                  checked={addIsCrypto}
                  onChange={(e) => {
                    setAddIsCrypto(e.target.checked);
                    cryptoTouchedRef.current = true;
                    lookupTicker(addSymbol, e.target.checked);
                  }}
                />
                {t("add.crypto")}
              </label>
            </div>
            <div>
              <Label>{t("table.pricing")}</Label>
              <div className="mt-1 inline-flex rounded-lg border p-0.5">
                {(["auto", "manual"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setAddPriceSource(mode);
                      priceSourceTouchedRef.current = true;
                    }}
                    className={cn(
                      "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                      addPriceSource === mode
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {mode === "auto" ? t("pricing.autoFetch") : t("pricing.manual")}
                  </button>
                ))}
              </div>
              <p
                className={cn(
                  "text-[11px] mt-1",
                  addPriceSource === "manual"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground",
                )}
              >
                {addPriceSource === "manual"
                  ? t("add.pricingManual")
                  : addLookupFound === true
                    ? t("add.pricingFound")
                    : addLookupFound === false
                      ? t("add.pricingNotFound")
                      : t("add.pricingAuto")}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)} disabled={adding}>
              {tc("cancel")}
            </Button>
            <Button onClick={submitAddSecurity} disabled={adding}>
              {adding ? t("adding") : t("addSecurity")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Link dialog (Tab 2 "+ Account" / Tab 3 "+ Security") ───────── */}
      <Dialog open={linkDialog != null} onOpenChange={(o) => { if (!o) setLinkDialog(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{linkDialog?.mode === "account" ? t("link.titleAccount") : t("link.titleSecurity")}</DialogTitle>
            <DialogDescription>
              {linkDialog?.mode === "account"
                ? t("link.descriptionAccount")
                : t("link.descriptionSecurity")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{linkDialog?.mode === "account" ? t("link.account") : t("link.security")}</Label>
              <Select items={linkItems} value={linkValue} onValueChange={(v) => setLinkValue(v ?? "")}>
                <SelectTrigger>
                  <SelectValue placeholder={linkDialog?.mode === "account" ? t("link.chooseAccount") : t("link.chooseSecurity")} />
                </SelectTrigger>
                <SelectContent>
                  {linkEligible.length === 0 ? (
                    <SelectItem value="__none__" disabled>
                      {linkDialog?.mode === "account" ? t("link.noAccounts") : t("link.noSecurities")}
                    </SelectItem>
                  ) : (
                    linkEligible.map((e) => (
                      <SelectItem key={e.value} value={e.value}>
                        {e.label}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              {linkError && <p className="text-xs text-rose-600 mt-1">{linkError}</p>}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkDialog(null)} disabled={linking}>
              {tc("cancel")}
            </Button>
            <Button onClick={submitLink} disabled={linking}>
              {linking ? t("adding") : tc("add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Add cash sleeve dialog (Tab 3 "+ Cash") ───────────────────── */}
      <Dialog open={cashAccountId != null} onOpenChange={(o) => { if (!o) setCashAccountId(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("cash.title")}</DialogTitle>
            <DialogDescription>
              {t("cash.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("table.currency")}</Label>
              <Input
                value={cashCurrency}
                onChange={(e) => setCashCurrency(e.target.value.toUpperCase())}
                placeholder={t("cash.placeholder")}
                maxLength={4}
                autoFocus
              />
              {cashError && <p className="text-xs text-rose-600 mt-1">{cashError}</p>}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCashAccountId(null)} disabled={cashSubmitting}>
              {tc("cancel")}
            </Button>
            <Button onClick={submitCash} disabled={cashSubmitting}>
              {cashSubmitting ? t("adding") : t("cash.title")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Edit dialog (rename + asset type, FINLYNQ-201) ─────────────── */}
      <Dialog open={renameSecurity != null} onOpenChange={(o) => { if (!o) setRenameSecurity(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("edit.title")}</DialogTitle>
            <DialogDescription>
              {renameSecurity
                ? t("edit.description", { symbol: symbolLabel(renameSecurity) })
                : t("edit.descriptionGeneric")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* Ticker. Hidden for cash sleeves — their symbol IS a currency code
                and is structural, not a lookup key. Changing it re-points every
                position (and its full history) at the new ticker; the server
                reuses an existing security for that symbol if there is one. */}
            {renameSecurity && !renameSecurity.isCash && (
              <div>
                <Label>{t("fields.ticker")}</Label>
                <Input
                  value={renameSymbol}
                  onChange={(e) => setRenameSymbol(e.target.value)}
                  placeholder={t("edit.tickerPlaceholder")}
                  className="font-mono"
                />
                {renameErrors.symbol ? (
                  <p className="text-xs text-rose-600 mt-1">{renameErrors.symbol}</p>
                ) : (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {advisoryFor(renameSecurity)
                      ? t("edit.tickerUnpriced")
                      : t("edit.tickerHint")}
                  </p>
                )}
              </div>
            )}
            <div>
              <Label>{t("edit.displayName")}</Label>
              <Input
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                placeholder={t("edit.displayNamePlaceholder")}
              />
              {renameErrors.name && <p className="text-xs text-rose-600 mt-1">{renameErrors.name}</p>}
            </div>
            {/* Asset type override is meaningful only for tradable securities
                (the eq: stock/etf bucket). Cash sleeves / metals / crypto derive
                their type and aren't user-retypable here. Changing it is purely
                a display override (never re-clusters). */}
            {renameSecurity && !renameSecurity.isCash && !renameSecurity.isCrypto && (
              <div>
                <Label>{t("edit.assetType")}</Label>
                <Select
                  items={assetTypeLabels}
                  value={assetTypeValue}
                  onValueChange={(v) => setAssetTypeValue(v ?? "stock")}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("edit.assetType")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="stock">{t("assetTypes.stock")}</SelectItem>
                    <SelectItem value="etf">{t("assetTypes.etf")}</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {t("edit.assetTypeHint")}
                </p>
              </div>
            )}
            {/* Pricing mode — manual securities are excluded from the market
                price API and valued off the prices you enter. Hidden for cash
                sleeves (always priced at 1). */}
            {renameSecurity && !renameSecurity.isCash && (
              <div>
                <Label>{t("table.pricing")}</Label>
                <div className="mt-1 inline-flex rounded-lg border p-0.5">
                  {(["auto", "manual"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setEditPriceSource(mode)}
                      className={cn(
                        "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                        editPriceSource === mode
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {mode === "auto" ? t("pricing.autoFetch") : t("pricing.manual")}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {editPriceSource === "manual"
                    ? t("edit.pricingManual")
                    : t("edit.pricingAuto")}
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameSecurity(null)} disabled={renaming}>
              {tc("cancel")}
            </Button>
            <Button onClick={submitRename} disabled={renaming}>
              {renaming ? tc("saving") : tc("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete confirm (unused securities only) ────────────────────── */}
      <ConfirmDialog
        open={deleteTarget != null}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title={t("deleteDialog.title")}
        description={
          deleteTarget
            ? t("deleteDialog.description", { symbol: symbolLabel(deleteTarget) })
            : ""
        }
        confirmLabel={tc("delete")}
        busyLabel={t("deleteDialog.busy")}
        busy={deleting}
        onConfirm={confirmDelete}
      />

      {/* ── Ticker change confirm (re-cluster) ─────────────────────────── */}
      <ConfirmDialog
        open={tickerTarget != null}
        onOpenChange={(o) => { if (!o) setTickerTarget(null); }}
        title={t("tickerDialog.title")}
        description={
          tickerTarget
            ? t("tickerDialog.description", {
                from: symbolLabel(tickerTarget.security),
                to: tickerTarget.toSymbol,
              })
            : ""
        }
        confirmLabel={t("tickerDialog.title")}
        busyLabel={t("tickerDialog.busy")}
        busy={tickerBusy}
        onConfirm={confirmTickerChange}
      />

      {/* ── Manage prices (manual securities) ──────────────────────────── */}
      <ManagePricesDialog
        securityId={pricesTarget?.id ?? null}
        securityLabel={pricesTarget ? symbolLabel(pricesTarget) : ""}
        currency={pricesTarget?.currency ?? "USD"}
        open={pricesTarget != null}
        onOpenChange={(o) => {
          if (!o) setPricesTarget(null);
        }}
        onChanged={load}
      />
    </div>
  );
}
