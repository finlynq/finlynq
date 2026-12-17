"use client";

import { ltrIsolate, flowArrow } from "@/lib/i18n/format-locale";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { NO_CATEGORY_FILTER_LABEL, NO_CATEGORY_FILTER_VALUE } from "@/lib/transactions/category-filter";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TagInput } from "@/components/ui/tag-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { useDropdownOrder } from "@/components/dropdown-order-provider";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { OnboardingTips } from "@/components/onboarding-tips";
import { Badge } from "@/components/ui/badge";
import { Plus, SlidersHorizontal, ChevronDown, Receipt, Search, X, AlertTriangle, ArrowRightLeft, Columns3, TrendingUp, Download, List, CalendarDays, Rows3, Inbox, CheckCheck } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { periodRange, shiftAnchor, type CalendarMode } from "@/lib/transactions/calendar";
import { Pagination } from "@/components/ui/pagination";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { SplitDialog } from "./split-dialog";
import { TransactionDialog, type TransactionDialogInitialState, type DialogLinkedSibling } from "@/components/transactions/transaction-dialog";
import { loadEditTarget } from "@/lib/transactions/edit-target";
import { amountInputValue } from "@/lib/currency";
import { formatAccountLabel } from "@/lib/account-label";
import { type TransactionSource } from "@/lib/tx-source";
import {
  TOGGLEABLE_COLUMN_IDS as SHARED_TOGGLEABLE_COLUMN_IDS,
  type ColumnId as SharedColumnId,
} from "@/lib/transactions/columns";
import type {
  Transaction,
  LinkedSibling,
  ColFilterShape,
  SortPref,
} from "../_types";
import { useLookups, useTxColumnPrefs, useTxSortPref, useTxFilterPrefs, mergeColPrefs } from "../_hooks/use-tx-prefs";
import { SavedViewsMenu, type SavedViewDateChoice } from "@/components/saved-views/saved-views-menu";
import {
  rangeForDates,
  resolveSavedDateRange,
  type TransactionsViewConfig,
} from "@/lib/saved-views/config";
import { useTransactions } from "../_hooks/use-transactions";
import { useReviewInbox, refreshReviewCount } from "../_hooks/use-review-inbox";
import { TransactionTable } from "./transaction-table";
import { TransactionsCalendar, describeCalendarSelection, refreshTransactionsCalendar } from "./transactions-calendar";
import { TransactionsByDay } from "./transactions-by-day";
import { byDaySort } from "@/lib/transactions/by-day";
import { buildTransactionQuery } from "@/lib/transactions/build-query";
import { buildTxDrillUrl } from "@/lib/transactions/drill-url";
import { exportCsv, type CsvColumn } from "@/lib/csv-export";
import { splitExportLines } from "@/lib/transactions/split-export";
import { localDateISO, todayISO } from "@/lib/utils/date";
import { LotReallocationNotice } from "@/components/portfolio/lot-reallocation-notice";
import type { LotReallocationPreview } from "@/lib/portfolio/lots/types";
import { useTranslations } from "next-intl";

/**
 * TransactionsWorkspace — the full transactions surface (filters, per-column
 * customize, header sort, multi-select bulk update/delete, CSV export,
 * pagination, add/edit/split dialogs). Extracted from the `/transactions` page
 * so it can be REUSED verbatim on the account detail page (DRY).
 *
 * `/transactions` renders it with no props (full page). `/accounts/[id]`
 * renders it with `lockedAccountId` set, which:
 *   - seeds + FORCES the account filter to that account,
 *   - hides the account picker (the view is already scoped),
 *   - disables the URL⇄filter sync (the embedding page owns the URL/hash).
 * `showHeader={false}` drops the page title + Add-Transaction buttons (the
 * account page has its own quick-actions), and `onDataChange` lets the
 * embedding page refresh sibling data (e.g. the account balance header) after
 * any create/edit/delete/bulk mutation.
 */
export interface TransactionsWorkspaceProps {
  /** When set, scope the workspace to this account: force + hide the account
   *  filter and disable URL sync so it can be embedded in a page that owns the
   *  URL (e.g. `/accounts/[id]`). */
  lockedAccountId?: number;
  /** Render the page header (title + Add Transaction split-button). Default
   *  true; the account page passes false and keeps its own quick-actions. */
  showHeader?: boolean;
  /** Called after any create / edit / delete / bulk mutation so an embedding
   *  page can refresh sibling data (e.g. the account balance header). */
  onDataChange?: () => void;
}

/** URL parameters that mean "the page was opened with filters": with any of
 *  them, the default saved view does not open (GH #427). */
const SAVED_VIEW_URL_KEYS = [
  "id",
  "startDate",
  "endDate",
  "accountId",
  "categoryId",
  "search",
  "portfolioHolding",
  "tag",
  "view",
  "savedView",
] as const;

export function TransactionsWorkspace({
  lockedAccountId,
  showHeader = true,
  onDataChange,
}: TransactionsWorkspaceProps = {}) {
  const locked = lockedAccountId != null;
  const tr = useTranslations("transactions");
  const urlParams = useSearchParams();
  const router = useRouter();
  // Lookups (accounts / categories / holdings) — extracted to useLookups
  // (FINLYNQ-111 Phase 2). Same uncoordinated mount-time parallel fetch.
  const { accounts, categories, holdings } = useLookups();
  const sortAccount = useDropdownOrder("account");
  const sortCategory = useDropdownOrder("category");
  const sortHolding = useDropdownOrder("holding");
  const [searchInput, setSearchInput] = useState("");
  // Filter state is synced FROM the URL via the `useEffect` below (not a
  // `useState(urlParams.get(...))` initialiser). `useState` only runs on
  // mount, so client-side drill-through navigation while already on
  // `/transactions` (e.g. clicking a dashboard/budget/portfolio drill link)
  // would NOT remount the component and the new query params were silently
  // ignored, leaving stale filters in place (FINLYNQ-130). The effect
  // re-syncs `filters` + `searchInput` and resets the page on every
  // `urlParams` change so a drill REPLACES (not merges) the prior filters.
  // `portfolioHolding` is a server-side post-decrypt filter (ciphertext-at-
  // rest on this column), `accountId` is a standard SQL filter.
  //
  // When `locked`, the account filter is seeded to `lockedAccountId` and the
  // URL⇄filter sync below is skipped entirely (the embedding page owns the URL).
  const [filters, setFilters] = useState({
    // FINLYNQ-177 — single-transaction deep link (`/transactions?id=<n>`).
    id: "",
    startDate: "",
    endDate: "",
    accountId: locked ? String(lockedAccountId) : "",
    categoryId: "",
    search: "",
    portfolioHolding: "",
    tag: "",
  });
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // GH #427 saved views: read the URL the page OPENED with, once. A
  // `?savedView=<id>` link opens that view; with no filter in the URL at all,
  // the user's default view opens (a drill-through link always wins).
  const [openedWith] = useState(() => {
    const raw = urlParams.get("savedView");
    const id = raw ? Number(raw) : NaN;
    return {
      savedViewId: Number.isInteger(id) && id > 0 ? id : null,
      hadFilters: SAVED_VIEW_URL_KEYS.some((k) => urlParams.has(k)),
    };
  });

  type ColumnId = SharedColumnId;
  const colLabel = (id: ColumnId) => tr(`columns.${id}`);
  const TOGGLEABLE_COLUMNS = new Set<ColumnId>(SHARED_TOGGLEABLE_COLUMN_IDS);

  // Pagination index lives at the page level (as it did pre-refactor) so the
  // sort/filter hooks can reset it to 0 on change without a forward reference.
  const [page, setPage] = useState(0);

  // List / Calendar view (in-app feedback 2026-10-07). `?view=calendar` opens
  // straight into the calendar; toggling is local state so it never fights
  // the URL⇄filter sync below. In calendar view the calendar OWNS the date
  // range: the list shows the selected day, or the whole month when no day is
  // selected, layered over every other filter via `listFilters` — `filters`
  // itself (and so the URL-driven state) is left untouched.
  // GH #465 adds a third view, "By day" (`?view=day`): the list's own rows
  // and paging, grouped under one header per day with that day's totals.
  // GH #474 adds "New" (`?view=new`): rows that arrived by sync or import and
  // haven't been reviewed, newest arrival first. Not on the account embed.
  const [view, setView] = useState<"list" | "calendar" | "day" | "new">(() => {
    const v = locked ? null : urlParams.get("view");
    return v === "calendar" || v === "day" || v === "new" ? v : "list";
  });
  // Week / month / year (in-app feedback asked for all three); `calAnchor` is
  // any date inside the visible period, `calDay` the selected day if any.
  const [calMode, setCalMode] = useState<CalendarMode>("month");
  const [calAnchor, setCalAnchor] = useState(() => localDateISO());
  const [calDay, setCalDay] = useState<string | null>(null);
  const calRange = useMemo(
    () => (calDay ? { start: calDay, end: calDay } : periodRange(calMode, calAnchor)),
    [calDay, calMode, calAnchor],
  );
  const listFilters = useMemo(
    () => (view === "calendar" ? { ...filters, startDate: calRange.start, endDate: calRange.end } : filters),
    [view, filters, calRange],
  );
  const shiftCal = (delta: number) => {
    setCalAnchor((a) => shiftAnchor(calMode, a, delta));
    setCalDay(null);
    setPage(0);
  };
  const calToday = () => {
    const t = localDateISO();
    setCalAnchor(t);
    setCalDay(calMode === "year" ? null : t);
    setPage(0);
  };
  const changeCalMode = (mode: CalendarMode) => {
    // Keep the selected day (or the anchor) in view across the switch.
    if (calDay) setCalAnchor(calDay);
    if (mode === "year") setCalDay(null);
    setCalMode(mode);
    setPage(0);
  };
  const openCalMonth = (firstOfMonth: string) => {
    setCalMode("month");
    setCalAnchor(firstOfMonth);
    setCalDay(null);
    setPage(0);
  };

  // FINLYNQ-130 — re-sync filters from the URL on every navigation (including
  // client-side drill-through while already mounted on /transactions). Resets
  // the page index and the controlled search input so a drill fully REPLACES
  // any prior filter state rather than merging into it. Skipped when `locked`
  // (the account-scoped embed keeps its forced accountId and ignores the URL).
  useEffect(() => {
    if (locked) return;
    setFilters({
      // FINLYNQ-177 — single-tx id deep link is URL-driven like the rest, so a
      // drill while already mounted REPLACES (not merges) prior filters.
      id: urlParams.get("id") ?? "",
      startDate: urlParams.get("startDate") ?? "",
      endDate: urlParams.get("endDate") ?? "",
      accountId: urlParams.get("accountId") ?? "",
      categoryId: urlParams.get("categoryId") ?? "",
      search: urlParams.get("search") ?? "",
      portfolioHolding: urlParams.get("portfolioHolding") ?? "",
      tag: urlParams.get("tag") ?? "",
    });
    setSearchInput(urlParams.get("search") ?? "");
    // GH #512 — `?page=` (0-based) is only set by a "come back" link
    // (`currentListUrl`); drill-through links never carry it.
    const pageParam = Number(urlParams.get("page"));
    setPage(Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 0);
  }, [urlParams, locked]);

  // Per-user table column layout (visibility + order), header sort, and
  // per-column filters — all extracted to hooks (FINLYNQ-111 Phase 2). Each
  // hook owns the same load-on-mount + debounced-PUT-on-change effects + the
  // legacy localStorage migration. `cycleSort` / `setColFilter` reset the page
  // to 0 via the onChange callback (verbatim with the old inline setPage(0)).
  const { columnPrefs, setColumnPrefs, resetColPrefs, loaded: colPrefsLoaded } = useTxColumnPrefs();
  const { sortPref, setSortPref, cycleSort, loaded: sortLoaded } = useTxSortPref(() => setPage(0));
  const { colFilters, setColFilters, findColFilter, setColFilter, loaded: colFiltersLoaded } = useTxFilterPrefs(() => setPage(0));

  // GH #427 saved views: everything on screen as a config, and back. Dates
  // follow the Save dialog's choice; "keep" (Save changes) keeps a preset
  // while the dates shown still match it.
  function buildTxViewConfig({
    previous,
    dateChoice,
  }: {
    previous: TransactionsViewConfig | null;
    dateChoice: SavedViewDateChoice;
  }): TransactionsViewConfig {
    const date =
      dateChoice === "none"
        ? ({ kind: "custom" } as const)
        : dateChoice === "shown" || dateChoice === "keep"
          ? rangeForDates(filters.startDate, filters.endDate, dateChoice === "keep" ? previous?.date : null)
          : ({ kind: "preset", preset: dateChoice } as const);
    return {
      date,
      accountId: filters.accountId,
      categoryId: filters.categoryId,
      search: filters.search,
      portfolioHolding: filters.portfolioHolding,
      tag: filters.tag,
      sort: sortPref,
      colFilters,
      columns: columnPrefs,
      // The New review list isn't a saved-view layout; it saves as List.
      view: view === "new" ? "list" : view,
      calMode,
    };
  }

  function applyTxViewConfig(c: TransactionsViewConfig) {
    const { start, end } = resolveSavedDateRange(c.date);
    setFilters({
      id: "",
      startDate: start,
      endDate: end,
      accountId: c.accountId,
      categoryId: c.categoryId,
      search: c.search,
      portfolioHolding: c.portfolioHolding,
      tag: c.tag,
    });
    setSearchInput(c.search);
    setSortPref(c.sort);
    setColFilters(c.colFilters as ColFilterShape[]);
    if (c.columns) setColumnPrefs(mergeColPrefs(c.columns));
    setView(c.view);
    setCalMode(c.calMode);
    setCalDay(null);
    setPage(0);
  }

  // Main list (txns / total / loading) + loadTxns — extracted to
  // useTransactions (FINLYNQ-111 Phase 2). Same deps, fetch URL, {data,total}
  // unwrap, and driving effect; `page` is owned by the page-level state above.
  // The By day view needs rows in date order: a non-date column sort is set
  // aside there (and the view says so); a date sort is kept either way.
  const dayView = byDaySort(sortPref);
  const listSort: SortPref =
    view === "day"
      ? dayView.sort
      : view === "new"
        ? { columnId: "createdAt", direction: "desc" }
        : sortPref;
  const { txns, total, loading, limit, loadTxns, removeRows, dayTotals } = useTransactions(
    listFilters,
    listSort,
    colFilters,
    accounts,
    page,
    { dayTotals: view === "day", review: view === "new" },
  );
  const reviewInbox = useReviewInbox(!locked);
  // Opening the New view re-reads its count and assistant badge too.
  useEffect(() => {
    if (view === "new") refreshReviewCount();
  }, [view]);
  // GH #519: the "Include rows added by AI assistants" toggle on the New list.
  const [savingReviewMcp, setSavingReviewMcp] = useState(false);
  const [reviewMcpError, setReviewMcpError] = useState("");

  // Post-mutation refresh: reload the list AND notify the embedding page so it
  // can refresh sibling data (e.g. the account balance header). Used after
  // every create / edit / delete / bulk action below.
  const afterMutate = useCallback(() => {
    loadTxns();
    refreshTransactionsCalendar();
    refreshReviewCount();
    onDataChange?.();
  }, [loadTxns, onDataChange]);

  // Native HTML5 drag state — id of the column currently being dragged. The
  // ondragover handler reorders in place, so we only need to track the source.
  const [draggingCol, setDraggingCol] = useState<ColumnId | null>(null);
  const onColDragStart = (id: ColumnId) => (e: React.DragEvent<HTMLTableCellElement>) => {
    setDraggingCol(id);
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", id); } catch { /* ignore */ }
  };
  const onColDragOver = (id: ColumnId) => (e: React.DragEvent<HTMLTableCellElement>) => {
    if (!draggingCol || draggingCol === id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setColumnPrefs((prev) => {
      const fromIdx = prev.findIndex((c) => c.id === draggingCol);
      const toIdx = prev.findIndex((c) => c.id === id);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      const next = prev.slice();
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };
  const onColDragEnd = () => setDraggingCol(null);

  const toggleCol = (id: ColumnId, value: boolean) => {
    setColumnPrefs((prev) => prev.map((c) => (c.id === id ? { ...c, visible: value } : c)));
  };

  // Add/edit dialog. State that used to live inline (form, transferForm,
  // FX preview, splits, etc.) now belongs to TransactionDialog. The parent
  // only tracks open + the seed `initialState` it hands the dialog on
  // open. startEdit builds the appropriate initialState; the dialog reads
  // it on the open transition.
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogInitial, setDialogInitial] = useState<TransactionDialogInitialState | null>(null);

  // Delete confirmation
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);
  // Phase 2 portfolio-ops refactor: server returns 409 with this shape when
  // the row being deleted is the open-tx of a lot that's already been sold
  // or transferred out. UI surfaces the blocking tx ids so the user knows
  // exactly which rows to delete first.
  const [deleteBlockedError, setDeleteBlockedError] = useState<{
    message: string;
    blockingIds: number[];
  } | null>(null);
  const [deleteConfirmPayee, setDeleteConfirmPayee] = useState("");
  const [deleting, setDeleting] = useState(false);
  // FINLYNQ-176 — warn-and-reallocate. When a delete is lot-locked, fetch the
  // dry-run preview so the user can see the proposed reallocation (affected
  // calendar years + any short lot that will open) and choose to proceed.
  const [reallocPreview, setReallocPreview] = useState<LotReallocationPreview | null>(null);
  const [reallocLoading, setReallocLoading] = useState(false);

  // Split dialog (for existing transactions)
  const [splitDialogOpen, setSplitDialogOpen] = useState(false);
  const [splitTxn, setSplitTxn] = useState<Transaction | null>(null);

  // Bulk selection
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkAction, setBulkAction] = useState("");
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [bulkAccountId, setBulkAccountId] = useState("");
  const [bulkDate, setBulkDate] = useState("");
  const [bulkNote, setBulkNote] = useState("");
  const [bulkPayee, setBulkPayee] = useState("");
  const [bulkTags, setBulkTags] = useState("");
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);

  function handleSearchChange(value: string) {
    setSearchInput(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setFilters((f) => ({ ...f, search: value }));
      setPage(0);
    }, 350);
  }

  function clearFilters() {
    setSearchInput("");
    // When locked, keep the account scope — only the OTHER filters clear.
    setFilters({ id: "", startDate: "", endDate: "", accountId: locked ? String(lockedAccountId) : "", categoryId: "", search: "", portfolioHolding: "", tag: "" });
    // Issue #59 — also wipe the per-column filters + sort. The chip row
    // below the top-bar shows both, so "Clear all" should drop both.
    setColFilters([]);
    setSortPref({ columnId: null, direction: null });
    setPage(0);
  }

  // ── CSV export of the current filtered view ──────────────────────────
  // Re-fetches GET /api/transactions with the SAME buildTransactionQuery the
  // table uses (FINLYNQ-115 — never hand-roll params), but with page 0 + a
  // high limit so a single request returns the whole filtered set, text
  // searches included (the route matches them across the whole history).
  const [exporting, setExporting] = useState(false);
  const exportColumns: CsvColumn<Transaction>[] = [
    { header: "Date", accessor: (t) => t.date },
    { header: "Account", accessor: (t) => t.accountAlias || t.accountName },
    { header: "Category", accessor: (t) => t.categoryName },
    { header: "Payee", accessor: (t) => t.payee },
    { header: "Note", accessor: (t) => t.note },
    { header: "Tags", accessor: (t) => t.tags },
    { header: "Quantity", accessor: (t) => t.quantity ?? "" },
    { header: "Amount", accessor: (t) => t.amount },
    { header: "Currency", accessor: (t) => t.currency },
    { header: "Portfolio", accessor: (t) => t.portfolioHolding ?? "" },
    { header: "Source", accessor: (t) => t.source ?? "" },
  ];

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    try {
      // Same builder + filter/sort state the table uses; page 0 + high limit
      // pulls the entire filtered view in one shot.
      const params = buildTransactionQuery(listFilters, listSort, colFilters, accounts, {
        page: 0,
        limit: 100000,
      });
      const res = await fetch(`/api/transactions?${params}`);
      if (!res.ok) return;
      const json: { data?: Transaction[] } = await res.json();
      // A split transaction exports one line per split part (Reports' rule).
      const rows = (json.data ?? []).flatMap((t) => splitExportLines(t));
      exportCsv(rows, exportColumns, `transactions-${todayISO()}.csv`);
    } finally {
      setExporting(false);
    }
  }

  /* resetForm / handleSubmit / handleTransferSubmit / handleTransferDelete
   * now live inside <TransactionDialog>. The parent only builds the
   * initialState seed in startEdit and refreshes the table via onSaved. */


  /** Open a new transaction pre-filled from an existing ordinary transaction. */
  function duplicateTransaction(t: Transaction) {
    setDialogInitial({
      kind: "transaction-prefill",
      values: {
        date: todayISO(),
        accountId: String(t.accountId),
        categoryId: String(t.categoryId),
        currency: t.enteredCurrency ?? t.currency,
        amount: amountInputValue(t.enteredAmount ?? t.amount, t.enteredCurrency ?? t.currency),
        payee: t.payee || "",
        note: t.note || "",
        tags: t.tags || "",
        isBusiness: t.isBusiness === 1,
      },
    });
    setDialogOpen(true);
  }

  /** GH #512 — this list as a URL (filters, view, page), so a portfolio form
   *  opened from it can come back to the same rows. Column filters and sort
   *  are saved per user already. The account embed owns its own URL. */
  function currentListUrl(): string {
    if (locked) return `${window.location.pathname}${window.location.search}`;
    const base = buildTxDrillUrl(filters);
    const extra = new URLSearchParams();
    if (view !== "list") extra.set("view", view);
    if (page > 0) extra.set("page", String(page));
    const qs = extra.toString();
    if (!qs) return base;
    return `${base}${base.includes("?") ? "&" : "?"}${qs}`;
  }

  /** Edit-row entry point: the dialog, or the portfolio form for paired
   *  portfolio entries (`loadEditTarget` decides). */
  async function startEdit(t: Transaction) {
    const target = await loadEditTarget(t, { returnTo: currentListUrl() });
    if (target.kind === "page") {
      router.push(target.href);
      return;
    }
    setDialogInitial(target.state);
    setDialogOpen(true);
  }

  function openLinkedSibling(sibling: LinkedSibling) {
    const match = txns.find((t) => t.id === sibling.id);
    if (match) {
      startEdit(match);
      return;
    }
    // Sibling isn't on the current page — jump to the first page filtered
    // by date so the user can find it. The user can then click Edit.
    setFilters((f) => ({ ...f, startDate: sibling.date, endDate: sibling.date }));
    setPage(0);
    setDialogOpen(false);
  }

  function confirmDelete(t: Transaction) {
    setDeleteConfirmId(t.id);
    setDeleteConfirmPayee(t.payee || tr("page.transactionNumber", { id: t.id }));
  }

  async function handleDelete() {
    if (!deleteConfirmId) return;
    setDeleting(true);
    setDeleteBlockedError(null);
    const res = await fetch(`/api/transactions?id=${deleteConfirmId}`, { method: "DELETE" });
    setDeleting(false);
    if (!res.ok) {
      // Portfolio edit-guard refusal. The server returns 409 + the list of
      // dependent closure tx ids when the row being deleted opens a lot that's
      // been sold or transferred out. FINLYNQ-176 — instead of dead-ending,
      // fetch the reallocation preview so the user can proceed.
      const data = await res.json().catch(() => ({}));
      if (data?.code === "portfolio_edit_blocked") {
        const blockingIds: number[] = Array.isArray(data.blockingClosureTxIds)
          ? (data.blockingClosureTxIds as number[])
          : [];
        setDeleteBlockedError({
          message: data.error ?? tr("deleteDialog.blockedFallback"),
          blockingIds,
        });
        // Fetch the dry-run reallocation preview (best-effort).
        setReallocPreview(null);
        setReallocLoading(true);
        try {
          const pRes = await fetch("/api/transactions/lot-replan-preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ op: "delete", id: deleteConfirmId }),
          });
          if (pRes.ok) {
            const pData = await pRes.json().catch(() => null);
            if (pData?.preview) setReallocPreview(pData.preview as LotReallocationPreview);
          }
        } finally {
          setReallocLoading(false);
        }
        return;
      }
      alert(data?.error ?? tr("deleteDialog.failed", { status: res.status }));
      return;
    }
    setDeleteConfirmId(null);
    setReallocPreview(null);
    afterMutate();
  }

  // FINLYNQ-176 — proceed with the lot-locked delete, reallocating dependents.
  async function handleReallocateDelete() {
    if (!deleteConfirmId) return;
    setDeleting(true);
    const res = await fetch(
      `/api/transactions?id=${deleteConfirmId}&confirmReallocation=1`,
      { method: "DELETE" },
    );
    setDeleting(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data?.error ?? tr("deleteDialog.failed", { status: res.status }));
      return;
    }
    setDeleteConfirmId(null);
    setDeleteBlockedError(null);
    setReallocPreview(null);
    afterMutate();
  }

  function openSplitDialog(t: Transaction) {
    setSplitTxn(t);
    setSplitDialogOpen(true);
  }

  // Bulk selection helpers
  const allSelected = txns.length > 0 && txns.every((t) => selected.has(t.id));
  const someSelected = selected.size > 0;

  function toggleAll() {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(txns.map((t) => t.id)));
    }
  }

  function toggleOne(id: number) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  }

  function resetBulkFields() {
    setBulkCategoryId("");
    setBulkAccountId("");
    setBulkDate("");
    setBulkNote("");
    setBulkPayee("");
    setBulkTags("");
  }

  async function executeBulkAction() {
    if (!someSelected) return;
    const ids = Array.from(selected);

    if (bulkAction === "delete") {
      setBulkDeleteConfirm(true);
      return;
    }

    setBulkProcessing(true);
    const body: Record<string, unknown> = { action: bulkAction, ids };
    if (bulkAction === "update_category") body.categoryId = Number(bulkCategoryId);
    if (bulkAction === "update_account") body.accountId = Number(bulkAccountId);
    if (bulkAction === "update_date") body.date = bulkDate;
    if (bulkAction === "update_note") body.note = bulkNote;
    if (bulkAction === "update_payee") body.payee = bulkPayee;
    if (bulkAction === "update_tags") body.tags = bulkTags;

    await fetch("/api/transactions/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    setSelected(new Set());
    setBulkAction("");
    resetBulkFields();
    setBulkProcessing(false);
    afterMutate();
  }

  async function confirmBulkDelete() {
    setBulkProcessing(true);
    await fetch("/api/transactions/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", ids: Array.from(selected) }),
    });
    setSelected(new Set());
    setBulkAction("");
    setBulkDeleteConfirm(false);
    setBulkProcessing(false);
    afterMutate();
  }

  const isBulkApplyDisabled =
    bulkProcessing ||
    !bulkAction ||
    (bulkAction === "update_category" && !bulkCategoryId) ||
    (bulkAction === "update_account" && !bulkAccountId) ||
    (bulkAction === "update_date" && !bulkDate) ||
    (bulkAction === "update_note" && bulkNote === "" && bulkAction === "update_note") ||
    (bulkAction === "update_payee" && bulkPayee === "" && bulkAction === "update_payee");

  // Pagination math + control now live in the shared <Pagination>
  // (src/components/ui/pagination.tsx) — extracted from here verbatim so the
  // admin users table could reuse it instead of forking a third copy.

  // Split allocated total for inline split editor
  return (
    /* FINLYNQ-52 (was issue #59 workaround): the (app)-shell width clamp
       was removed in src/app/(app)/layout.tsx, so this page no longer
       needs the negative-margin escape hatch. The card body still wraps
       the table in `overflow-x-auto` so long column lists scroll
       horizontally rather than truncate. */
    <div className="space-y-6">
      {showHeader && (
        <>
          <OnboardingTips page="transactions" />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold">{tr("page.title")}</h1>
              <p className="text-sm text-muted-foreground mt-0.5">{tr("page.subtitle")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Split button: main click → quick Transaction dialog. Chevron →
                  dropdown with every kind (Transfer + the 6 portfolio operations).
                  Phase 2 portfolio-ops UX (2026-05-25). */}
              <Button
                className="bg-gradient-to-r from-primary to-primary/80 hover:from-primary/90 hover:to-primary/70 shadow-sm"
                onClick={() => {
                  setDialogInitial(null);
                  setDialogOpen(true);
                }}
              >
                <Plus className="h-4 w-4 me-2" /> {tr("page.addTransaction")}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={tr("page.moreTypes")}
                    >
                      <ChevronDown className="h-4 w-4" />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="min-w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{tr("page.quickAdd")}</DropdownMenuLabel>
                    <DropdownMenuItem
                      onClick={() => {
                        setDialogInitial(null);
                        setDialogOpen(true);
                      }}
                    >
                      <Receipt className="h-4 w-4 me-2" /> {tr("page.menuTransaction")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        setDialogInitial({ kind: "transfer-create" });
                        setDialogOpen(true);
                      }}
                    >
                      <ArrowRightLeft className="h-4 w-4 me-2" /> {tr("page.menuTransfer")}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{tr("page.portfolioOperations")}</DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=buy")}>
                      {tr("page.opBuy")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=sell")}>
                      {tr("page.opSell")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=swap")}>
                      {tr("page.opSwap")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=transfer")}>
                      {tr("page.opInKindTransfer")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=income-expense")}>
                      {tr("page.opIncomeExpense")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=fx-conversion")}>
                      {tr("page.opFxConversion")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=deposit")}>
                      {tr("page.opBrokerageDeposit")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/portfolio/new?op=withdrawal")}>
                      {tr("page.opBrokerageWithdrawal")}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="outline"
                onClick={() => router.push("/portfolio/new")}
              >
                <TrendingUp className="h-4 w-4 me-2" /> {tr("page.investmentTransactions")}
              </Button>
            </div>
          </div>
        </>
      )}
      {/* Add/edit dialog is always mounted — startEdit opens it even when the
          page header (and its Add button) is hidden on the account embed. */}
      <TransactionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        accounts={accounts}
        categories={categories}
        holdings={holdings}
        initialState={dialogInitial}
        onSaved={async () => {
          afterMutate();
        }}
        onRequestDelete={(t) => confirmDelete(t as Transaction)}
        onLinkedSiblingClick={(s) => openLinkedSibling(s as LinkedSibling)}
      />

      <div className="flex flex-wrap items-center gap-3">
        {/* List / Calendar toggle (in-app feedback 2026-10-07). */}
        <Tabs
          value={view}
          onValueChange={(v) => {
            setView(v === "calendar" || v === "day" || v === "new" ? v : "list");
            setPage(0);
          }}
        >
          <TabsList>
            <TabsTrigger value="list" className="px-3"><List className="h-4 w-4" /> {tr("page.viewList")}</TabsTrigger>
            <TabsTrigger value="calendar" className="px-3"><CalendarDays className="h-4 w-4" /> {tr("page.viewCalendar")}</TabsTrigger>
            <TabsTrigger value="day" className="px-3"><Rows3 className="h-4 w-4" /> {tr("page.viewByDay")}</TabsTrigger>
            {!locked && (
              <TabsTrigger value="new" className="px-3">
                <Inbox className="h-4 w-4" /> {tr("page.viewNew")}
                {reviewInbox.count > 0 && (
                  <span className="ms-1 rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground">
                    {reviewInbox.count > 999 ? "999+" : reviewInbox.count}
                  </span>
                )}
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
        {/* Saved views (GH #427). Not on the account-scoped embed, whose
            filters belong to the account page. */}
        {!locked && (
          <SavedViewsMenu<TransactionsViewConfig>
            kind="transactions"
            title={tr("page.savedViewsTitle")}
            noun="view"
            buildConfig={buildTxViewConfig}
            onApply={applyTxViewConfig}
            allowDefault
            offerDateChoice
            openViewId={openedWith.savedViewId}
            openDefault={!openedWith.hadFilters}
            ready={colPrefsLoaded && sortLoaded && colFiltersLoaded}
          />
        )}
      </div>

      {/* Search + Filters */}
      <Card className="bg-muted/30 border-dashed">
        <CardContent className="pt-4 space-y-3">
          <div className="relative">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              className="ps-9 pe-8"
              placeholder={tr("filters.searchPlaceholder")}
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
            />
            {searchInput && (
              <button onClick={() => { setSearchInput(""); setFilters({ ...filters, search: "" }); setPage(0); }} className="absolute end-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-muted transition-colors">
                <X className="h-3.5 w-3.5 text-muted-foreground" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            {/* In calendar view the calendar sets the dates (see listFilters). */}
            {view !== "calendar" && (
              <>
                <Input type="date" className="w-36 h-8 text-xs" value={filters.startDate} onChange={(e) => { setFilters({ ...filters, startDate: e.target.value }); setPage(0); }} />
                <span className="text-xs text-muted-foreground">{tr("filters.to")}</span>
                <Input type="date" className="w-36 h-8 text-xs" value={filters.endDate} onChange={(e) => { setFilters({ ...filters, endDate: e.target.value }); setPage(0); }} />
              </>
            )}
            {/* Account picker is hidden on the account-scoped embed — the view
                is already locked to a single account (keep the other filters). */}
            {!locked && (
              <Combobox
                value={filters.accountId}
                onValueChange={(v) => { setFilters({ ...filters, accountId: v === "all" ? "" : v }); setPage(0); }}
                items={[
                  { value: "all", label: tr("filters.allAccounts") } satisfies ComboboxItemShape,
                  // Archived accounts ARE offered here — their transactions are
                  // in the list, so you must be able to filter to them. Tagged
                  // the same way the reports account filter tags them.
                  ...sortAccount(
                    accounts.map((a): ComboboxItemShape => ({
                      value: String(a.id),
                      label: a.archived ? tr("filters.archivedAccount", { name: formatAccountLabel(a) }) : formatAccountLabel(a),
                    })),
                    (a) => Number(a.value),
                    (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                  ),
                ]}
                placeholder={tr("filters.allAccounts")}
                searchPlaceholder={tr("filters.searchAccounts")}
                emptyMessage={tr("filters.noMatches")}
                size="sm"
                className="h-8 w-40 text-xs"
              />
            )}
            <Combobox
              value={filters.categoryId}
              onValueChange={(v) => { setFilters({ ...filters, categoryId: v === "all" ? "" : v }); setPage(0); }}
              items={[
                { value: "all", label: tr("filters.allCategories") } satisfies ComboboxItemShape,
                { value: NO_CATEGORY_FILTER_VALUE, label: NO_CATEGORY_FILTER_LABEL } satisfies ComboboxItemShape,
                ...sortCategory(
                  categories.map((c): ComboboxItemShape => ({ value: String(c.id), label: c.name })),
                  (c) => Number(c.value),
                  (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                ),
              ]}
              placeholder={tr("filters.allCategories")}
              searchPlaceholder={tr("filters.searchCategories")}
              emptyMessage={tr("filters.noMatches")}
              size="sm"
              className="h-8 w-44 text-xs"
            />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5">
                    <Columns3 className="h-3.5 w-3.5" />
                    {tr("filters.columns")}
                  </Button>
                }
              />
              <DropdownMenuContent align="start" className="min-w-56 max-h-96 overflow-y-auto">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{tr("filters.visibleColumns")}</DropdownMenuLabel>
                  {columnPrefs
                    .filter((c) => TOGGLEABLE_COLUMNS.has(c.id))
                    .map((c) => (
                      <DropdownMenuCheckboxItem
                        key={c.id}
                        checked={c.visible}
                        onCheckedChange={(v) => toggleCol(c.id, !!v)}
                        closeOnClick={false}
                      >
                        {colLabel(c.id)}
                      </DropdownMenuCheckboxItem>
                    ))}
                  <button
                    type="button"
                    onClick={resetColPrefs}
                    className="w-full text-start px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted/50 transition-colors mt-1 border-t"
                  >
                    {tr("filters.resetToDefault")}
                  </button>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {(filters.id || filters.startDate || filters.endDate || (!locked && filters.accountId) || filters.categoryId || filters.search || filters.portfolioHolding || filters.tag || colFilters.length > 0 || sortPref.columnId) && (
              <button onClick={clearFilters} className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors ms-1">
                <X className="h-3 w-3" /> {tr("filters.clearAll")}
              </button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1.5 ms-auto"
              onClick={handleExport}
              disabled={exporting || total === 0}
            >
              <Download className="h-3.5 w-3.5" />
              {exporting ? tr("filters.exporting") : tr("filters.exportCsv")}
            </Button>
          </div>
          {/* Issue #59 — per-column filter chips. Each chip drops just its
              own filter when clicked; "Clear all" above wipes the lot. */}
          {(colFilters.length > 0 || sortPref.columnId) && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{tr("filters.columnFilters")}</span>
              {sortPref.columnId && sortPref.direction && (
                <Badge variant="outline" className="h-7 gap-1.5 pe-1 border-primary/30 bg-primary/5 text-primary">
                  <span className="font-medium text-xs">
                    {tr("filters.sortChip", { column: colLabel(sortPref.columnId), arrow: sortPref.direction === "asc" ? "↑" : "↓" })}
                  </span>
                  <button
                    onClick={() => setSortPref({ columnId: null, direction: null })}
                    className="p-0.5 rounded hover:bg-primary/10 transition-colors"
                    aria-label={tr("filters.clearSort")}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              )}
              {colFilters.map((f) => {
                const label = colLabel(f.columnId);
                let summary: string;
                if (f.type === "date") {
                  summary = `${ltrIsolate(f.from ?? "…")} ${flowArrow()} ${ltrIsolate(f.to ?? "…")}`;
                } else if (f.type === "text") {
                  summary = `“${f.value}”`;
                } else if (f.type === "numeric") {
                  if (f.op === "between") summary = `${f.value} – ${f.value2 ?? "?"}`;
                  else summary = `${f.op === "eq" ? "=" : f.op === "gt" ? ">" : "<"} ${f.value}`;
                } else {
                  // enum — render labelled values where we can
                  const labels = f.values.map((v) => {
                    if (f.columnId === "source") return tr(`sources.${v as TransactionSource}`);
                    if (f.columnId === "category") {
                      if (v === NO_CATEGORY_FILTER_VALUE) return NO_CATEGORY_FILTER_LABEL;
                      const cat = categories.find((c) => String(c.id) === v);
                      return cat?.name ?? v;
                    }
                    if (f.columnId === "account") {
                      const a = accounts.find((aa) => String(aa.id) === v);
                      return a?.name ?? v;
                    }
                    return v;
                  });
                  summary = labels.length <= 2 ? labels.join(tr("filters.listSeparator")) : tr("filters.andMore", { first: labels[0], count: labels.length - 1 });
                  if (f.exclude) summary = tr("filters.notValue", { value: summary });
                }
                return (
                  <Badge key={f.columnId} variant="outline" className="h-7 gap-1.5 pe-1">
                    <span className="font-medium text-xs">{tr("filters.chip", { label, summary })}</span>
                    <button
                      onClick={() => setColFilter(null, f.columnId)}
                      className="p-0.5 rounded hover:bg-muted transition-colors"
                      aria-label={tr("filters.clearColumnFilter", { label })}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                );
              })}
            </div>
          )}
          {filters.portfolioHolding && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{tr("filters.holding")}</span>
              <Badge variant="outline" className="h-7 gap-1.5 pe-1 border-primary/30 bg-primary/5 text-primary">
                <bdi className="font-medium">{filters.portfolioHolding}</bdi>
                <button
                  onClick={() => { setFilters({ ...filters, portfolioHolding: "" }); setPage(0); }}
                  className="p-0.5 rounded hover:bg-primary/10 transition-colors"
                  aria-label={tr("filters.clearHolding")}
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            </div>
          )}
          {filters.tag && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{tr("filters.tag")}</span>
              <Badge variant="outline" className="h-7 gap-1.5 pe-1 border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300">
                <bdi className="font-medium font-mono">{filters.tag}</bdi>
                <button
                  onClick={() => { setFilters({ ...filters, tag: "" }); setPage(0); }}
                  className="p-0.5 rounded hover:bg-sky-100 dark:hover:bg-sky-900 transition-colors"
                  aria-label={tr("filters.clearTag")}
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            </div>
          )}
          {/* FINLYNQ-177 — single-transaction id deep link chip. Clearing it
              drops the filter so the user can step back to the full list. */}
          {filters.id && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{tr("filters.transaction")}</span>
              <Badge variant="outline" className="h-7 gap-1.5 pe-1 border-primary/30 bg-primary/5 text-primary">
                <span className="font-medium font-mono">#{filters.id}</span>
                <button
                  onClick={() => { setFilters({ ...filters, id: "" }); setPage(0); }}
                  className="p-0.5 rounded hover:bg-primary/10 transition-colors"
                  aria-label={tr("filters.clearSingle")}
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            </div>
          )}
        </CardContent>
      </Card>

      {view === "calendar" && (
        <>
          <TransactionsCalendar
            mode={calMode}
            anchor={calAnchor}
            selectedDay={calDay}
            accountId={filters.accountId}
            categoryId={filters.categoryId}
            onModeChange={changeCalMode}
            onSelectDay={(day) => {
              setCalDay(day);
              setPage(0);
            }}
            onShift={shiftCal}
            onToday={calToday}
            onOpenMonth={openCalMonth}
          />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{describeCalendarSelection(calMode, calAnchor, calDay, tr)}</span>
            {calDay != null && (
              <button
                type="button"
                onClick={() => { setCalDay(null); setPage(0); }}
                className="text-xs text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
              >
                {tr("calendar.showWhole", { period: calMode === "week" ? "week" : "month" })}
              </button>
            )}
          </div>
        </>
      )}

      {/* Bulk action bar */}
      {someSelected && (
        <div className="flex items-center gap-3 px-4 py-2.5 bg-primary/5 border border-primary/20 rounded-lg text-sm">
          <span className="font-medium text-primary">{tr("bulk.selected", { count: selected.size })}</span>
          <div className="flex items-center gap-2 flex-1 flex-wrap">
            <Select value={bulkAction} onValueChange={(v) => { setBulkAction(v ?? ""); resetBulkFields(); }}>
              <SelectTrigger className="w-44 h-7 text-xs"><SelectValue placeholder={tr("bulk.chooseAction")} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="update_category">{tr("bulk.changeCategory")}</SelectItem>
                <SelectItem value="update_account">{tr("bulk.changeAccount")}</SelectItem>
                <SelectItem value="update_date">{tr("bulk.changeDate")}</SelectItem>
                <SelectItem value="update_payee">{tr("bulk.changePayee")}</SelectItem>
                <SelectItem value="update_note">{tr("bulk.changeNote")}</SelectItem>
                <SelectItem value="update_tags">{tr("bulk.changeTags")}</SelectItem>
                <SelectItem value="delete">{tr("bulk.deleteSelected")}</SelectItem>
              </SelectContent>
            </Select>
            {bulkAction === "update_category" && (
              <Combobox
                value={bulkCategoryId}
                onValueChange={(v) => setBulkCategoryId(v)}
                items={sortCategory(
                  categories.map((c): ComboboxItemShape => ({ value: String(c.id), label: `${c.group} — ${c.name}` })),
                  (c) => Number(c.value),
                  (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                )}
                placeholder={tr("bulk.selectCategory")}
                searchPlaceholder={tr("filters.searchCategories")}
                emptyMessage={tr("filters.noMatches")}
                size="sm"
                className="h-7 w-44 text-xs"
              />
            )}
            {bulkAction === "update_account" && (
              <Combobox
                value={bulkAccountId}
                onValueChange={(v) => setBulkAccountId(v)}
                // Bulk "move to account" DESTINATION — archived accounts are
                // excluded: this writes new rows into whatever you pick, and an
                // archived account is one you've said you're done using.
                items={sortAccount(
                  accounts
                    .filter((a) => a.archived !== true)
                    .map((a): ComboboxItemShape => ({ value: String(a.id), label: a.name })),
                  (a) => Number(a.value),
                  (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
                )}
                placeholder={tr("bulk.selectAccount")}
                searchPlaceholder={tr("filters.searchAccounts")}
                emptyMessage={tr("filters.noMatches")}
                size="sm"
                className="h-7 w-44 text-xs"
              />
            )}
            {bulkAction === "update_date" && (
              <Input type="date" className="h-7 text-xs w-36" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} />
            )}
            {bulkAction === "update_payee" && (
              <Input className="h-7 text-xs w-44" placeholder={tr("bulk.newPayee")} value={bulkPayee} onChange={(e) => setBulkPayee(e.target.value)} />
            )}
            {bulkAction === "update_note" && (
              <Input className="h-7 text-xs w-44" placeholder={tr("bulk.newNote")} value={bulkNote} onChange={(e) => setBulkNote(e.target.value)} />
            )}
            {bulkAction === "update_tags" && (
              <TagInput className="min-h-7 w-56 py-0.5 text-xs md:text-xs" placeholder={tr("bulk.newTags")} value={bulkTags} onValueChange={setBulkTags} hideNearDuplicateNote />
            )}
            <Button
              size="sm"
              className="h-7 text-xs"
              onClick={executeBulkAction}
              disabled={isBulkApplyDisabled}
              variant={bulkAction === "delete" ? "destructive" : "default"}
            >
              {bulkProcessing ? tr("bulk.processing") : tr("bulk.apply")}
            </Button>
          </div>
          <button onClick={() => setSelected(new Set())} aria-label={tr("bulk.clearSelection")} className="text-muted-foreground hover:text-foreground transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {view === "day" ? (
        <TransactionsByDay
          loading={loading}
          txns={txns}
          dayTotals={dayTotals}
          sortAscending={dayView.sort.columnId === "date" && dayView.sort.direction === "asc"}
          sortOverridden={dayView.overridden}
          onEdit={startEdit}
          showTags={columnPrefs.some((c) => c.id === "tags" && c.visible)}
          onTagClick={(tag) => {
            setFilters({ ...filters, tag });
            setPage(0);
          }}
        />
      ) : (
      /* Table — extracted to <TransactionTable> (FINLYNQ-111 Phase 2). */
      <>
      {view === "new" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-4 py-2.5 text-sm">
          {txns.length > 0 ? (
            <span className="text-muted-foreground">
              {/* `total` can arrive as a string from the route. */}
              {tr("review.summary", { count: Number(total), mcp: reviewInbox.includeMcp ? "yes" : "no" })}
            </span>
          ) : null}
          {/* GH #533: `ms-auto` pins this group to the end of its line, even when
              it wraps onto a line of its own, so ticking the box never moves it. */}
          <div className="ms-auto flex flex-wrap items-center gap-3">
            {/* GH #519: rows an assistant recorded over MCP; on by default. */}
            <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={reviewInbox.includeMcp}
                disabled={savingReviewMcp}
                onChange={async (e) => {
                  if (savingReviewMcp) return;
                  setSavingReviewMcp(true);
                  setReviewMcpError("");
                  try {
                    const ok = await reviewInbox.setIncludeMcp(e.target.checked);
                    if (!ok) setReviewMcpError(tr("review.saveSettingError"));
                    setPage(0);
                    loadTxns();
                  } catch {
                    setReviewMcpError(tr("review.saveSettingError"));
                  } finally {
                    setSavingReviewMcp(false);
                  }
                }}
              />
              {tr("review.includeMcp")}
              {/* GH #533: say assistant rows are waiting, above all while they're hidden. */}
              {reviewInbox.assistantCount > 0 && (
                <Badge variant="secondary" className="font-normal">
                  {tr("review.assistantCount", { count: reviewInbox.assistantCount })}
                </Badge>
              )}
            </label>
            {reviewMcpError && <span className="text-destructive">{reviewMcpError}</span>}
            {/* Always rendered (disabled when empty) so the toolbar keeps its shape. */}
            <Button
              size="sm"
              variant="outline"
              disabled={txns.length === 0}
              onClick={async () => {
                // The newest arrival on screen: rows that arrive after the click stay new.
                const upTo = txns.reduce<string | null>(
                  (m, t) => (t.createdAt && (!m || t.createdAt > m) ? t.createdAt : m),
                  null,
                );
                await reviewInbox.markAllReviewed(upTo);
                setPage(0);
                loadTxns();
              }}
            >
              <CheckCheck className="h-4 w-4" /> {tr("review.markAllReviewed")}
            </Button>
          </div>
        </div>
      )}
      <Card>
        <CardContent className="p-0">
          <TransactionTable
            loading={loading}
            txns={txns}
            columnPrefs={columnPrefs}
            accounts={accounts}
            categories={categories}
            selected={selected}
            allSelected={allSelected}
            draggingCol={draggingCol}
            sortPref={view === "new" ? listSort : sortPref}
            filters={filters}
            setFilters={(f) => setFilters(f as typeof filters)}
            setPage={setPage}
            toggleAll={toggleAll}
            toggleOne={toggleOne}
            cycleSort={cycleSort}
            findColFilter={findColFilter}
            setColFilter={setColFilter}
            onColDragStart={onColDragStart}
            onColDragOver={onColDragOver}
            onColDragEnd={onColDragEnd}
            startEdit={startEdit}
            duplicateTransaction={duplicateTransaction}
            openSplitDialog={openSplitDialog}
            confirmDelete={confirmDelete}
            review={
              view === "new"
                ? {
                    // GH #513 — take the row out in place instead of a full
                    // reload, so the reader keeps their scroll position.
                    onReviewed: async (t) => {
                      const ok = await reviewInbox.markReviewed([t.id]);
                      if (!ok) {
                        loadTxns();
                        return;
                      }
                      // The last row on a later page: step back a page.
                      if (txns.length === 1 && page > 0) {
                        setPage(page - 1);
                        return;
                      }
                      await removeRows([t.id]);
                    },
                  }
                : undefined
            }
          />
        </CardContent>
      </Card>
      </>
      )}

      {/* Pagination */}
      <Pagination page={page} limit={limit} total={total} onPageChange={setPage} />

      {/* Single delete confirmation dialog */}
      <Dialog open={deleteConfirmId !== null} onOpenChange={(open) => {
        if (!open && !deleting) {
          setDeleteConfirmId(null);
          setDeleteBlockedError(null);
          setReallocPreview(null);
        }
      }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-4 w-4" />
              {tr("deleteDialog.title")}
            </DialogTitle>
          </DialogHeader>
          {deleteBlockedError ? (
            <div className="space-y-3">
              <p className="text-sm text-amber-900 dark:text-amber-200">
                {tr("deleteDialog.lotBlocked")}
              </p>
              {/* FINLYNQ-176 — reallocation preview (affected years + shorts). */}
              <LotReallocationNotice preview={reallocPreview} loading={reallocLoading} />
              {deleteBlockedError.blockingIds.length > 0 && (
                <div className="rounded-md border border-border bg-muted/40 p-3 text-xs">
                  <p className="font-medium mb-1.5">{tr("deleteDialog.dependentRows")}</p>
                  <ul className="space-y-1">
                    {deleteBlockedError.blockingIds.map((id) => (
                      <li key={id}>
                        <Link
                          href={buildTxDrillUrl({ id: String(id) })}
                          className="text-primary underline hover:no-underline"
                          onClick={() => {
                            setDeleteConfirmId(null);
                            setDeleteBlockedError(null);
                            setReallocPreview(null);
                          }}
                        >
                          {tr("page.transactionNumber", { id })}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex gap-2 mt-2">
                <Button
                  variant="outline"
                  className="flex-1"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteConfirmId(null);
                    setDeleteBlockedError(null);
                    setReallocPreview(null);
                  }}
                >
                  {tr("deleteDialog.cancel")}
                </Button>
                <Button
                  variant="destructive"
                  className="flex-1"
                  disabled={deleting || reallocLoading}
                  onClick={handleReallocateDelete}
                >
                  {deleting ? tr("deleteDialog.deleting") : tr("deleteDialog.reallocateDelete")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {tr.rich("deleteDialog.confirm", { name: deleteConfirmPayee, strong: (c) => <strong><bdi>{c}</bdi></strong> })}
              </p>
              <div className="flex gap-2 mt-2">
                <Button variant="outline" className="flex-1" onClick={() => setDeleteConfirmId(null)}>{tr("deleteDialog.cancel")}</Button>
                <Button variant="destructive" className="flex-1" disabled={deleting} onClick={handleDelete}>
                  {deleting ? tr("deleteDialog.deleting") : tr("deleteDialog.delete")}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Bulk delete confirmation dialog */}
      <Dialog open={bulkDeleteConfirm} onOpenChange={(open) => { if (!open) setBulkDeleteConfirm(false); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-4 w-4" />
              {tr("bulk.deleteTitle", { count: selected.size })}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {tr.rich("bulk.deleteBody", { count: selected.size, strong: (c) => <strong>{c}</strong> })}
          </p>
          <div className="flex gap-2 mt-2">
            <Button variant="outline" className="flex-1" onClick={() => setBulkDeleteConfirm(false)}>{tr("deleteDialog.cancel")}</Button>
            <Button variant="destructive" className="flex-1" disabled={bulkProcessing} onClick={confirmBulkDelete}>
              {bulkProcessing ? tr("deleteDialog.deleting") : tr("bulk.deleteCount", { count: selected.size })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Split dialog (for existing transactions) */}
      {splitTxn && (
        <SplitDialog
          open={splitDialogOpen}
          onOpenChange={(open) => { setSplitDialogOpen(open); if (!open) setSplitTxn(null); }}
          transactionId={splitTxn.id}
          totalAmount={splitTxn.amount}
          currency={splitTxn.currency}
          categories={categories}
          onSaved={afterMutate}
        />
      )}
    </div>
  );
}
