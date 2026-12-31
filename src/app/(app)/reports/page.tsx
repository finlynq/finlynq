"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { isEnglishFormat, intlTag, ltrIsolate } from "@/lib/i18n/format-locale";
import { monthNames } from "@/lib/i18n/format";
import { useDisplayCurrency } from "@/components/currency-provider";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { formatCurrency, formatPercent } from "@/lib/currency";
import { formatCompactNumber } from "@/lib/utils/number";
import { exportCsv } from "@/lib/csv-export";
import { buildTxDrillUrl } from "@/lib/transactions/drill-url";
import { CHART_COLORS } from "@/lib/chart-colors";
import { todayISO } from "@/lib/utils/date";
import { AccountFilter } from "./_components/account-filter";
import { ReportDateInput } from "./_components/report-date-input";
import { REPORT_ROW, STICKY_NAME, STICKY_NAME_AFTER_TOGGLE, STICKY_TINT, STICKY_TOGGLE } from "./_components/sticky-name";
import { BalanceSheetGroupRows, type BalanceSheetRow } from "./_components/balance-sheet-group-rows";
import { parseGroupOrder, type AccountGroupOrder } from "@/lib/accounts/groups";
import { serializeAccountIds } from "@/lib/reports/account-filter";
import {
  MULTI_YEAR_PRESETS,
  REPORT_PERIODS,
  type ReportPeriod as Period,
} from "@/lib/reports/period";
import { getPresetRange, isReportDatePreset, REPORT_DATE_PRESETS } from "@/lib/reports/presets";
import {
  REPORT_TABS,
  resolveSavedDateRange,
  type ReportTab,
  type ReportViewConfig,
} from "@/lib/saved-views/config";
import { SavedViewsMenu } from "@/components/saved-views/saved-views-menu";
import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { PageSkeleton } from "@/components/page-skeleton";
import { SankeyChart } from "@/components/sankey-chart";
import {
  assignmentsFor,
  groupItemsByAttribute,
  parseAttributeGroupKey,
  topLevelValueName,
  NOT_SET_LABEL,
  type Assignment,
  type Attribute,
  type AttributeGroupNode,
} from "@/lib/category-attributes/tree";
import {
  Download,
  FileText,
  BarChart3,
  ArrowUpRight,
  ArrowDownRight,
  GitCompareArrows,
  Workflow,
  TrendingUp,
  TrendingDown,
  DollarSign,
  PiggyBank,
  ChevronRight,
  ChevronDown,
  Calendar,
  Layers, Wallet, ChartColumn, Tag, ChevronsUpDown, ChevronsDownUp } from "lucide-react";
import {
  BarChart,
  Bar,
  AreaChart,
  LineChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

// ── Types ──

type GroupByOption = "category" | "group" | `attr:${number}`;
type AttrChartType = "stacked" | "columns" | "line";
const ATTR_CHART_KEY = "pf-reports-attribute-chart";
// Labels: `reports.breakdown.chartTypes.<value>`.
const ATTR_CHART_TYPES: AttrChartType[] = ["stacked", "columns", "line"];

type TimeseriesPoint = {
  period: string;
  label: string;
  income: number;
  expenses: number;
  net: number;
};

type BreakdownItem = {
  name: string;
  group: string;
  // FINLYNQ-130 — present only in category-mode (groupBy="category"); null in
  // group-mode where one label aggregates several categories. Drives the
  // drill-through link into /transactions.
  categoryId?: number | null;
  total: number;
  /** Signed sum (income +, spending -; refunds net out). GH #496. */
  net?: number;
  /** Signed per-period amounts (GH #496). */
  netPeriods?: Record<string, number>;
  count: number;
  periods: Record<string, number>;
};

type TrendsData = {
  period: Period;
  groupBy: GroupByOption;
  startDate: string;
  endDate: string;
  timeseries: TimeseriesPoint[];
  income: BreakdownItem[];
  expenses: BreakdownItem[];
  totalIncome: number;
  totalExpenses: number;
  netSavings: number;
  savingsRate: number;
};

type BalanceSheet = {
  date: string;
  assets: BalanceSheetRow[];
  liabilities: BalanceSheetRow[];
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
};

type YoYData = {
  year1: number;
  year2: number;
  categories: { name: string; year1Amount: number; year2Amount: number; change: number }[];
  monthly: { month: string; year1Income: number; year1Expenses: number; year2Income: number; year2Expenses: number }[];
};

type UnrealizedAccountRow = {
  accountId: number;
  accountName: string;
  accountCurrency: string;
  costBasis: number;
  marketValue: number;
  valuationGL: number;
  fxGL: number;
  totalGL: number;
  hasHoldings: boolean;
  costBasisMissing: boolean;
};

type UnrealizedData = {
  totals: {
    costBasis: number;
    marketValue: number;
    valuationGL: number;
    fxGL: number;
    totalGL: number;
  };
  accounts: UnrealizedAccountRow[];
};

// ── Helpers ──

// The preset math moved to src/lib/reports/presets.ts (GH #427: saved reports
// and the MCP tool resolve the same presets). Re-exported for existing imports.
export { getPresetRange };

// ── Component ──

export default function ReportsPage() {
  const t = useTranslations("reports");
  const currentYear = new Date().getFullYear();
  const { displayCurrency } = useDisplayCurrency();

  // Shared filters
  const [startDate, setStartDate] = useState(`${currentYear}-01-01`);
  const [endDate, setEndDate] = useState(todayISO());
  const [isBusiness, setIsBusiness] = useState(false);
  const [period, setPeriod] = useState<Period>("monthly");
  const [groupBy, setGroupBy] = useState<GroupByOption>("category");
  const [datePreset, setDatePreset] = useState<string>("ytd");
  // Account scoping — empty = every account (see lib/reports/account-filter.ts).
  const [accountIds, setAccountIds] = useState<number[]>([]);
  // GH #427: one tag (exact match), "" = no tag filter. Applies to the summary,
  // trend chart, Income Statement, Cash Flow and Year over Year (all built from
  // transactions); the Balance Sheet is balances on a date, so it ignores it.
  const [tag, setTag] = useState("");
  const [tagOptions, setTagOptions] = useState<{ tag: string; count: number }[]>([]);

  // Data states
  const [trendsData, setTrendsData] = useState<TrendsData | null>(null);
  const [balanceSheet, setBalanceSheet] = useState<BalanceSheet | null>(null);
  // GH #440: Balance Sheet groups follow the order saved on the Accounts page.
  const [groupOrder, setGroupOrder] = useState<AccountGroupOrder>({ A: [], L: [] });
  useEffect(() => {
    let cancelled = false;
    fetch("/api/settings/account-group-order")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.order) setGroupOrder(parseGroupOrder(JSON.stringify(d.order)));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const [yoyData, setYoyData] = useState<YoYData | null>(null);
  const [unrealizedData, setUnrealizedData] = useState<UnrealizedData | null>(null);
  // First-paint gate: the page is full of charts that render blank axes against
  // null data. Show a skeleton until the primary (trends) fetch resolves once.
  const [loading, setLoading] = useState(true);
  const [yoyYear1, setYoyYear1] = useState(currentYear - 1);
  const [yoyYear2, setYoyYear2] = useState(currentYear);

  // Expand/collapse groups
  const [expandedIncomeGroups, setExpandedIncomeGroups] = useState<Set<string>>(new Set());
  const [expandedExpenseGroups, setExpandedExpenseGroups] = useState<Set<string>>(new Set());

  // One serialization for all four endpoints. Omitted entirely when empty,
  // so an unfiltered report sends no param at all rather than `accountIds=`.
  const acctParam = useMemo(() => {
    const v = serializeAccountIds(accountIds);
    return v ? `&accountIds=${encodeURIComponent(v)}` : "";
  }, [accountIds]);
  const tagParam = tag ? `&tag=${encodeURIComponent(tag)}` : "";

  // The user's tags for the tag filter (decrypted server-side).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/transactions/tags")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setTagOptions(Array.isArray(d?.data?.tags) ? d.data.tags : []);
      })
      .catch(() => {
        if (!cancelled) setTagOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Breakdown chart style when grouped by an attribute, remembered per browser.
  const [attrChartType, setAttrChartType] = useState<AttrChartType>("stacked");
  useEffect(() => {
    try {
      const v = localStorage.getItem(ATTR_CHART_KEY);
      if (v === "stacked" || v === "columns" || v === "line") setAttrChartType(v);
    } catch {}
  }, []);
  const chooseAttrChartType = useCallback((type: AttrChartType) => {
    setAttrChartType(type);
    try { localStorage.setItem(ATTR_CHART_KEY, type); } catch {}
  }, []);

  // GH #496 category attributes: extra Group by choices, reports only.
  const [attributeData, setAttributeData] = useState<{ attributes: Attribute[]; assignments: Assignment[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/category-attributes")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.data) setAttributeData({ attributes: d.data.attributes ?? [], assignments: d.data.assignments ?? [] });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const groupAttributeId = parseAttributeGroupKey(groupBy);
  const groupAttribute = useMemo(
    () => (groupAttributeId != null ? attributeData?.attributes.find((a) => a.id === groupAttributeId) ?? null : null),
    [groupAttributeId, attributeData],
  );
  // The API only knows category / group; an attribute view rolls up the
  // category breakdown client-side.
  const apiGroupBy: "category" | "group" = groupBy === "group" ? "group" : "category";

  // A saved report linked as /reports?savedView=<id> opens on load.
  // undefined until the URL has been read (it isn't available on the server).
  const [linkedViewId, setLinkedViewId] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("savedView");
    const id = raw ? Number(raw) : NaN;
    setLinkedViewId(Number.isInteger(id) && id > 0 ? id : null);
  }, []);


  // Active tab
  const [activeTab, setActiveTab] = useState<ReportTab>("income");

  // Preset handler
  const handlePreset = useCallback((preset: string) => {
    setDatePreset(preset);
    const { start, end } = getPresetRange(preset);
    setStartDate(start);
    setEndDate(end);
    // A multi-year range broken down monthly is 60+ columns; default it to
    // yearly. The Period select stays free to change afterwards.
    if (MULTI_YEAR_PRESETS.includes(preset)) setPeriod("yearly");
  }, []);

  // GH #427 saved reports: the page's settings as a config, and back.
  // A preset is saved by its key so it stays relative; "custom" saves dates.
  const buildReportConfig = useCallback((): ReportViewConfig => ({
    tab: activeTab,
    date: isReportDatePreset(datePreset)
      ? { kind: "preset", preset: datePreset }
      : { kind: "custom", start: startDate, end: endDate },
    period,
    groupBy,
    accountIds,
    tag: tag || null,
    business: isBusiness,
    yoy: yoyYear1 === currentYear - 1 && yoyYear2 === currentYear ? null : { year1: yoyYear1, year2: yoyYear2 },
  }), [activeTab, datePreset, startDate, endDate, period, groupBy, accountIds, tag, isBusiness, yoyYear1, yoyYear2, currentYear]);

  const applyReportConfig = useCallback((c: ReportViewConfig) => {
    const { start, end } = resolveSavedDateRange(c.date);
    setDatePreset(c.date.kind === "preset" ? c.date.preset : "custom");
    setStartDate(start);
    setEndDate(end);
    setPeriod(c.period);
    setGroupBy(c.groupBy);
    setAccountIds(c.accountIds);
    setTag(c.tag ?? "");
    setIsBusiness(c.business);
    setYoyYear1(c.yoy?.year1 ?? currentYear - 1);
    setYoyYear2(c.yoy?.year2 ?? currentYear);
    setActiveTab(c.tab);
  }, [currentYear]);

  // Fetch trends data
  useEffect(() => {
    let cancelled = false;
    const biz = isBusiness ? "&business=true" : "";
    fetch(`/api/reports/trends?startDate=${startDate}&endDate=${endDate}&period=${period}&groupBy=${apiGroupBy}${biz}${acctParam}${tagParam}&currency=${encodeURIComponent(displayCurrency)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setTrendsData(d && typeof d === "object" ? (d as TrendsData) : null);
      })
      .catch(() => {
        if (!cancelled) setTrendsData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [startDate, endDate, period, apiGroupBy, isBusiness, displayCurrency, acctParam, tagParam]);

  // Fetch balance sheet
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/reports?type=balance-sheet&endDate=${endDate}${acctParam}&currency=${encodeURIComponent(displayCurrency)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setBalanceSheet(d && typeof d === "object" ? (d as BalanceSheet) : null);
      })
      .catch(() => {
        if (!cancelled) setBalanceSheet(null);
      });
    return () => {
      cancelled = true;
    };
  }, [endDate, displayCurrency, acctParam]);

  // Fetch unrealized P&L (computed inside the income-statement endpoint).
  // Same period as the rest of the income tab.
  useEffect(() => {
    const biz = isBusiness ? "&business=true" : "";
    fetch(`/api/reports?type=income-statement&startDate=${startDate}&endDate=${endDate}${biz}${acctParam}&currency=${encodeURIComponent(displayCurrency)}`)
      .then((r) => r.json())
      .then((d) => setUnrealizedData(d?.unrealized ?? null))
      .catch(() => setUnrealizedData(null));
  }, [startDate, endDate, isBusiness, displayCurrency, acctParam]);

  // Fetch YoY
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/reports/yoy?year1=${yoyYear1}&year2=${yoyYear2}${acctParam}${tagParam}&currency=${encodeURIComponent(displayCurrency)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setYoyData(d && typeof d === "object" ? (d as YoYData) : null);
      })
      .catch(() => {
        if (!cancelled) setYoyData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [yoyYear1, yoyYear2, displayCurrency, acctParam, tagParam]);

  // Sankey data: every CATEGORY goes in, each with its group, so the chart can
  // show groups and open one into its categories. When the page is grouped by
  // category group, trendsData only holds group totals, so the cash flow tab
  // fetches the category-level breakdown itself. The chart folds small items
  // into "Other" (buildCashFlowColumns), so totals and the surplus stay true;
  // it used to keep only the 10 largest expenses and drop the rest.
  const [cashflowCategories, setCashflowCategories] = useState<TrendsData | null>(null);
  useEffect(() => {
    if (apiGroupBy === "category") {
      setCashflowCategories(null);
      return;
    }
    let cancelled = false;
    const biz = isBusiness ? "&business=true" : "";
    fetch(`/api/reports/trends?startDate=${startDate}&endDate=${endDate}&period=${period}&groupBy=category${biz}${acctParam}${tagParam}&currency=${encodeURIComponent(displayCurrency)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setCashflowCategories(d && typeof d === "object" ? (d as TrendsData) : null);
      })
      .catch(() => {
        if (!cancelled) setCashflowCategories(null);
      });
    return () => {
      cancelled = true;
    };
  }, [apiGroupBy, startDate, endDate, period, isBusiness, displayCurrency, acctParam, tagParam]);

  const sankeySource = apiGroupBy === "category" ? trendsData : cashflowCategories;
  // In attribute mode the Cash Flow groups are the attribute's top-level values.
  // Categories set to "Hide from reports" in the chosen attribute.
  const hiddenCategoryIds = useMemo(
    () => (groupAttribute ? assignmentsFor(attributeData?.assignments ?? [], groupAttribute.id).hidden : new Set<number>()),
    [groupAttribute, attributeData],
  );
  const sankeyGroupOf = useMemo(() => {
    if (!groupAttribute) return (r: BreakdownItem) => r.group;
    const { byCategory } = assignmentsFor(attributeData?.assignments ?? [], groupAttribute.id);
    return (r: BreakdownItem) => {
      const name = topLevelValueName(groupAttribute.values, byCategory, r.categoryId);
      return name === NOT_SET_LABEL ? t("breakdown.notSet") : name;
    };
  }, [groupAttribute, attributeData, t]);
  const shownInSankey = useCallback(
    (r: BreakdownItem) => r.total > 0 && !(r.categoryId != null && hiddenCategoryIds.has(r.categoryId)),
    [hiddenCategoryIds],
  );

  // Period labels from the API are English ("Jan 2026", "Mar 5"); in another
  // language the daily and monthly ones are re-made from their keys. English
  // keeps the server's own text.
  const timeseries = useMemo(() => {
    const ts = trendsData?.timeseries ?? [];
    if (isEnglishFormat()) return ts;
    return ts.map((pt) => {
      if (period === "daily") {
        const d = new Date(`${pt.period}T00:00:00`);
        return Number.isNaN(d.getTime()) ? pt : { ...pt, label: d.toLocaleDateString(intlTag("en-CA"), { month: "short", day: "numeric" }) };
      }
      if (period === "monthly") {
        const [y, m] = pt.period.split("-");
        const d = new Date(parseInt(y), parseInt(m) - 1);
        return Number.isNaN(d.getTime()) ? pt : { ...pt, label: d.toLocaleDateString(intlTag("en-CA"), { year: "numeric", month: "short" }) };
      }
      return pt;
    });
  }, [trendsData, period]);
  const attributeNodes = useMemo(
    () => (groupAttribute && trendsData ? signedAttributeNodes(groupAttribute, attributeData?.assignments ?? [], trendsData) : []),
    [groupAttribute, attributeData, trendsData],
  );
  // Breakdown chart in attribute mode: one stacked bar per top-level value.
  const attributeChartData = useMemo(
    () =>
      timeseries.map((pt) => ({
        label: pt.label,
        ...Object.fromEntries(attributeNodes.map((n) => [n.key, n.periods[pt.period] ?? 0])),
      })),
    [timeseries, attributeNodes],
  );

  const sankeyIncome = useMemo(() => {
    if (!sankeySource) return [];
    // A flow diagram can't draw a negative flow (a category whose refunds beat
    // its spending), so those are left out of it.
    return sankeySource.income.filter(shownInSankey).map((r) => ({ name: r.name, value: r.total, group: sankeyGroupOf(r) }));
  }, [sankeySource, sankeyGroupOf, shownInSankey]);

  const sankeyExpenses = useMemo(() => {
    if (!sankeySource) return [];
    return sankeySource.expenses.filter(shownInSankey).map((r) => ({ name: r.name, value: r.total, group: sankeyGroupOf(r) }));
  }, [sankeySource, sankeyGroupOf, shownInSankey]);

  // Group items by category group for collapsible view
  const groupItems = useCallback((items: BreakdownItem[]) => {
    const groups = new Map<string, { items: BreakdownItem[]; total: number }>();
    for (const item of items) {
      const g = item.group || OTHER_BUCKET;
      if (!groups.has(g)) groups.set(g, { items: [], total: 0 });
      const entry = groups.get(g)!;
      entry.items.push(item);
      entry.total += item.total;
    }
    return Array.from(groups.entries())
      .map(([name, data]) => ({ name, ...data }))
      .sort((a, b) => b.total - a.total);
  }, []);

  // GH #515 — the group names of each Income Statement table, for its
  // Expand all / Collapse all toggle.
  const incomeGroupNames = useMemo(
    () => (trendsData ? groupItems(trendsData.income).map((g) => g.name) : []),
    [trendsData, groupItems],
  );
  const expenseGroupNames = useMemo(
    () => (trendsData ? groupItems(trendsData.expenses).map((g) => g.name) : []),
    [trendsData, groupItems],
  );

  const toggleGroup = useCallback((type: "income" | "expense", group: string) => {
    const setter = type === "income" ? setExpandedIncomeGroups : setExpandedExpenseGroups;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }, []);

  // Balance Sheet export (retains simple key-value shape, no period columns)
  function exportCSV(data: Record<string, unknown>[], filename: string) {
    if (!data.length) return;
    const headers = Object.keys(data[0]);
    exportCsv(data, headers.map((h) => ({ header: h, accessor: (row: Record<string, unknown>) => row[h] })), filename);
  }

  // Income/Expenses breakdown export — full period set (uncapped, CSV has no width limit)
  function exportBreakdownCSV(items: BreakdownItem[], filename: string) {
    if (!items.length || !trendsData) return;
    const ts = trendsData.timeseries;
    exportCsv(
      items,
      [
        { header: "Group", accessor: (i) => i.group },
        { header: "Name", accessor: (i) => i.name },
        ...ts.map((pt) => ({
          header: pt.label,
          accessor: (i: BreakdownItem) => {
            const v = i.periods[pt.period];
            return v != null && v !== 0 ? v : "";
          },
        })),
        { header: "Total", accessor: (i) => i.total },
        { header: "Transactions", accessor: (i) => i.count },
      ],
      filename,
    );
  }

  // YoY month names come from the API in English, Jan..Dec in order.
  const yoyMonthly = useMemo(() => {
    const rows = yoyData?.monthly ?? [];
    if (isEnglishFormat()) return rows;
    const names = monthNames("short");
    return rows.map((r, i) => ({ ...r, month: names[i] ?? r.month }));
  }, [yoyData]);
  // "Not set" is the attribute tree's English label for uncategorised values.
  const attrName = (name: string, valueId: number | null) => (valueId == null || name === NOT_SET_LABEL ? t("breakdown.notSet") : name);
  // The per-period unit word, as the page always chose it.
  const breakdownUnit = (withYear: boolean) =>
    period === "daily" ? "day" : period === "weekly" ? "week" : period === "monthly" ? "month" : withYear && period === "yearly" ? "year" : "quarter";

  // Hold the first paint until trends resolves so the charts never flash blank
  // axes against null data.
  if (loading && !trendsData) {
    return <PageSkeleton variant="cards" rows={6} />;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("header.title")}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("header.subtitle")}
          </p>
        </div>
        <SavedViewsMenu<ReportViewConfig>
          kind="report"
          title={t("header.savedReports")}
          noun="report"
          buildConfig={buildReportConfig}
          onApply={applyReportConfig}
          openViewId={linkedViewId ?? null}
          ready={linkedViewId !== undefined}
        />
      </div>

      {/* ── Filters Bar ── */}
      <Card className="bg-muted/30 border-dashed">
        <CardContent className="pt-4 pb-4">
          <div className="flex items-end gap-3 flex-wrap">
            {/* Date presets */}
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">{t("filters.range")}</Label>
              <Select value={datePreset} onValueChange={(v) => handlePreset(v ?? "ytd")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REPORT_DATE_PRESETS.map((p) => (
                    <SelectItem key={p} value={p}>{t(`presets.${p}`)}</SelectItem>
                  ))}
                  <SelectItem value="custom">{t("presets.custom")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Custom dates */}
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">{t("filters.start")}</Label>
              <ReportDateInput
                value={startDate}
                aria-label={t("filters.startDate")}
                onCommit={(date) => {
                  setStartDate(date);
                  setDatePreset("custom");
                }}
                className="w-36"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">{t("filters.end")}</Label>
              <ReportDateInput
                value={endDate}
                aria-label={t("filters.endDate")}
                onCommit={(date) => {
                  setEndDate(date);
                  setDatePreset("custom");
                }}
                className="w-36"
              />
            </div>

            <Separator orientation="vertical" className="h-8 mx-1" />

            {/* Period granularity */}
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">
                <Calendar className="inline h-3 w-3 me-1" />
                {t("filters.period")}
              </Label>
              <Select value={period} onValueChange={(v) => setPeriod((v ?? "monthly") as Period)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REPORT_PERIODS.map((p) => (
                    <SelectItem key={p} value={p}>{t(`periods.${p}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Group by */}
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">
                <Layers className="inline h-3 w-3 me-1" />
                {t("filters.groupBy")}
              </Label>
              <Select value={groupAttributeId != null && !groupAttribute && attributeData ? "category" : groupBy} onValueChange={(v) => setGroupBy((v ?? "category") as GroupByOption)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="category">{t("filters.groupByCategory")}</SelectItem>
                  <SelectItem value="group">{t("filters.groupByGroup")}</SelectItem>
                  {(attributeData?.attributes ?? []).map((a) => (
                    <SelectItem key={a.id} value={`attr:${a.id}`}>{a.name ?? t("filters.lockedAttribute")}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Separator orientation="vertical" className="h-8 mx-1" />

            {/* Account scoping — applies to every report on this page. */}
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">
                <Wallet className="inline h-3 w-3 me-1" />
                {t("filters.accounts")}
              </Label>
              <AccountFilter selected={accountIds} onChange={setAccountIds} />
            </div>

            {/* Tag scoping (GH #427): one tag, exact match. */}
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">
                <Tag className="inline h-3 w-3 me-1" />
                {t("filters.tag")}
              </Label>
              <Combobox
                value={tag}
                onValueChange={(v) => setTag(v === "__all__" ? "" : v)}
                items={[
                  { value: "__all__", label: t("filters.allTags") } satisfies ComboboxItemShape,
                  // A saved report's tag stays selectable even if no
                  // transaction carries it any more.
                  ...(tag && !tagOptions.some((o) => o.tag === tag) ? [{ value: tag, label: tag }] : []),
                  ...tagOptions.map((o): ComboboxItemShape => ({ value: o.tag, label: `${o.tag} (${o.count})` })),
                ]}
                placeholder={t("filters.allTags")}
                searchPlaceholder={t("filters.searchTags")}
                emptyMessage={t("filters.noTags")}
                size="sm"
                className="h-8 w-44 text-xs"
              />
            </div>

            <Separator orientation="vertical" className="h-8 mx-1" />

            <Button
              variant={isBusiness ? "default" : "outline"}
              size="sm"
              onClick={() => setIsBusiness(!isBusiness)}
              className="h-8"
            >
              {isBusiness ? t("filters.businessOnly") : t("filters.allTransactions")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* ── Summary Cards ── */}
      {trendsData && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card className="card-hover">
            <CardContent className="pt-4 pb-4">
              <div className="flex items-center gap-2 mb-1">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400">
                  <TrendingUp className="h-3.5 w-3.5" />
                </div>
                <span className="text-xs text-muted-foreground font-medium">{t("summary.totalIncome")}</span>
              </div>
              <p className="text-xl font-bold font-mono hero-number text-emerald-600 dark:text-emerald-400">
                {formatCurrency(trendsData.totalIncome, displayCurrency)}
              </p>
            </CardContent>
          </Card>
          <Card className="card-hover">
            <CardContent className="pt-4 pb-4">
              <div className="flex items-center gap-2 mb-1">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400">
                  <TrendingDown className="h-3.5 w-3.5" />
                </div>
                <span className="text-xs text-muted-foreground font-medium">{t("summary.totalExpenses")}</span>
              </div>
              <p className="text-xl font-bold font-mono hero-number text-rose-600 dark:text-rose-400">
                {formatCurrency(trendsData.totalExpenses, displayCurrency)}
              </p>
            </CardContent>
          </Card>
          <Card className="card-hover">
            <CardContent className="pt-4 pb-4">
              <div className="flex items-center gap-2 mb-1">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400">
                  <DollarSign className="h-3.5 w-3.5" />
                </div>
                <span className="text-xs text-muted-foreground font-medium">{t("summary.netSavings")}</span>
              </div>
              <p className={`text-xl font-bold font-mono hero-number ${trendsData.netSavings >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                {formatCurrency(trendsData.netSavings, displayCurrency)}
              </p>
            </CardContent>
          </Card>
          <Card className="card-hover">
            <CardContent className="pt-4 pb-4">
              <div className="flex items-center gap-2 mb-1">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-100 text-violet-600 dark:bg-violet-950 dark:text-violet-400">
                  <PiggyBank className="h-3.5 w-3.5" />
                </div>
                <span className="text-xs text-muted-foreground font-medium">{t("summary.savingsRate")}</span>
              </div>
              <p className={`text-xl font-bold font-mono hero-number ${trendsData.savingsRate >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                {formatPercent(trendsData.savingsRate)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── Trend Chart ── (hidden when grouping by an attribute, whose own
          Breakdown chart shows the same months by value; GH #496) */}
      {trendsData && trendsData.timeseries.length > 0 && !groupAttribute && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400">
                  <BarChart3 className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base">{t("trend.title")}</CardTitle>
                  <CardDescription>{t("trend.description", { period, start: ltrIsolate(startDate), end: ltrIsolate(endDate) })}</CardDescription>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={timeseries} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
                  <defs>
                    <linearGradient id="incomeGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={CHART_COLORS.positive} stopOpacity={0.3} />
                      <stop offset="95%" stopColor={CHART_COLORS.positive} stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="expenseGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={CHART_COLORS.negative} stopOpacity={0.3} />
                      <stop offset="95%" stopColor={CHART_COLORS.negative} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis
                    dataKey="label"
                    className="text-xs fill-muted-foreground"
                    tick={{ fontSize: 11 }}
                    interval={period === "daily" ? Math.max(0, Math.floor(trendsData.timeseries.length / 12)) : 0}
                    angle={period === "daily" ? -45 : 0}
                    textAnchor={period === "daily" ? "end" : "middle"}
                    height={period === "daily" ? 60 : 30}
                  />
                  <YAxis
                    className="text-xs fill-muted-foreground"
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => formatCompactNumber(Number(v))}
                    width={90}
                  />
                  <Tooltip
                    formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                    contentStyle={{ borderRadius: "8px", fontSize: "12px" }}
                    labelStyle={{ fontWeight: 600, marginBottom: 4 }}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Area
                    type="monotone"
                    dataKey="income"
                    name={t("series.income")}
                    stroke={CHART_COLORS.positive}
                    fill="url(#incomeGrad)"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="expenses"
                    name={t("series.expenses")}
                    stroke={CHART_COLORS.negative}
                    fill="url(#expenseGrad)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Tabs ── */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab((REPORT_TABS as readonly string[]).includes(v as string) ? (v as ReportTab) : "income")}
      >
        <TabsList>
          <TabsTrigger value="income">
            <BarChart3 className="h-3.5 w-3.5 me-1.5" /> {t("tabs.income")}
          </TabsTrigger>
          <TabsTrigger value="balance">
            <FileText className="h-3.5 w-3.5 me-1.5" /> {t("tabs.balance")}
          </TabsTrigger>
          <TabsTrigger value="cashflow">
            <Workflow className="h-3.5 w-3.5 me-1.5" /> {t("tabs.cashflow")}
          </TabsTrigger>
          <TabsTrigger value="yoy">
            <GitCompareArrows className="h-3.5 w-3.5 me-1.5" /> {t("tabs.yoy")}
          </TabsTrigger>
        </TabsList>

        {/* ============ Income Statement ============ */}
        <TabsContent value="income">
          {!trendsData && (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-muted/60 mb-4">
                <BarChart3 className="h-8 w-8 text-muted-foreground" />
              </div>
              <h3 className="text-lg font-semibold mb-1">{t("empty.title")}</h3>
              <p className="text-sm text-muted-foreground max-w-sm mb-4">
                {t("empty.description")}
              </p>
              <Link
                href="/import"
                className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700"
              >
                {t("empty.action")}
              </Link>
            </div>
          )}
          {trendsData && (
            <div className="space-y-6">
              {/* Expense breakdown bar chart */}
              {trendsData.timeseries.length > 1 && (
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle className="text-base">{t("breakdown.title", { period })}</CardTitle>
                        <CardDescription>
                          {groupAttribute
                            ? t("breakdown.attributeDescription", { name: groupAttribute.name ?? t("breakdown.attribute"), unit: breakdownUnit(true) })
                            : t("breakdown.stackedDescription", { unit: breakdownUnit(false) })}
                        </CardDescription>
                      </div>
                      {groupAttribute && (
                        <div className="flex gap-1" role="group" aria-label={t("breakdown.chartStyle")}>
                          {ATTR_CHART_TYPES.map((type) => (
                            <Button
                              key={type}
                              size="sm"
                              variant={attrChartType === type ? "secondary" : "ghost"}
                              aria-pressed={attrChartType === type}
                              onClick={() => chooseAttrChartType(type)}
                            >
                              {t(`breakdown.chartTypes.${type}`)}
                            </Button>
                          ))}
                        </div>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        {(() => {
                          // Axes, grid, tooltip and legend are the same for every style.
                          const frame = [
                            <CartesianGrid key="grid" strokeDasharray="3 3" className="stroke-border" />,
                            <XAxis
                              key="x"
                              dataKey="label"
                              className="text-xs fill-muted-foreground"
                              tick={{ fontSize: 11 }}
                              interval={period === "daily" ? Math.max(0, Math.floor(trendsData.timeseries.length / 12)) : 0}
                              angle={period === "daily" ? -45 : 0}
                              textAnchor={period === "daily" ? "end" : "middle"}
                              height={period === "daily" ? 60 : 30}
                            />,
                            <YAxis
                              key="y"
                              className="text-xs fill-muted-foreground"
                              tick={{ fontSize: 11 }}
                              tickFormatter={(v) => formatCompactNumber(Number(v))}
                              width={90}
                            />,
                            <Tooltip
                              key="tip"
                              formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                              contentStyle={{ borderRadius: "8px", fontSize: "12px" }}
                            />,
                            <Legend key="legend" wrapperStyle={{ fontSize: "12px" }} />,
                          ];
                          const margin = { top: 5, right: 10, left: 10, bottom: 5 };
                          const colorOf = (n: AttributeGroupNode<BreakdownItem>, i: number) =>
                            n.valueId == null ? "#9ca3af" : CHART_COLORS.categories[i % CHART_COLORS.categories.length];
                          if (!groupAttribute) {
                            return (
                              <BarChart data={timeseries} margin={margin}>
                                {frame}
                                <Bar dataKey="income" name={t("series.income")} fill={CHART_COLORS.positive} radius={[3, 3, 0, 0]} />
                                <Bar dataKey="expenses" name={t("series.expenses")} fill={CHART_COLORS.negative} radius={[3, 3, 0, 0]} />
                              </BarChart>
                            );
                          }
                          if (attrChartType === "line") {
                            return (
                              <LineChart data={attributeChartData} margin={margin}>
                                {frame}
                                {attributeNodes.map((n, i) => (
                                  <Line
                                    key={n.key}
                                    type="monotone"
                                    dataKey={n.key}
                                    name={attrName(n.name, n.valueId)}
                                    stroke={colorOf(n, i)}
                                    strokeWidth={2}
                                    dot={{ r: 2 }}
                                  />
                                ))}
                              </LineChart>
                            );
                          }
                          const stacked = attrChartType === "stacked";
                          return (
                            <BarChart data={attributeChartData} stackOffset={stacked ? "sign" : undefined} margin={margin}>
                              {frame}
                              {attributeNodes.map((n, i) => (
                                <Bar
                                  key={n.key}
                                  dataKey={n.key}
                                  name={attrName(n.name, n.valueId)}
                                  stackId={stacked ? "attr" : undefined}
                                  fill={colorOf(n, i)}
                                />
                              ))}
                            </BarChart>
                          );
                        })()}
                      </ResponsiveContainer>
                    </div>
                  </CardContent>
                </Card>
              )}

              {groupAttribute && (
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted">
                        <Layers className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base">{t("attributeTable.title", { name: groupAttribute.name ?? t("attributeTable.attribute") })}</CardTitle>
                        <CardDescription>
                          {t("attributeTable.signNote")}
                          {hiddenCategoryIds.size > 0 && t("attributeTable.hiddenNote", { count: hiddenCategoryIds.size })}{" "}
                          {t.rich("attributeTable.editLink", {
                            link: (c) => <Link href="/settings/category-attributes" className="underline">{c}</Link>,
                          })}
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <AttributeGroupedTable
                      nodes={attributeNodes}
                      expanded={expandedIncomeGroups}
                      onToggle={(g) => toggleGroup("income", g)}
                      currency={displayCurrency}
                      startDate={startDate}
                      endDate={endDate}
                      tag={tag}
                      timeseries={timeseries}
                      attrName={attrName}
                    />
                  </CardContent>
                </Card>
              )}
              {!groupAttribute && (<>
              {/* Income table with grouping */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400">
                        <ArrowUpRight className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base">{t("income.title")}</CardTitle>
                        <CardDescription>
                          {t(groupBy === "group" ? "income.groupCount" : "income.categoryCount", { count: trendsData.income.length, total: formatCurrency(trendsData.totalIncome, displayCurrency) })}
                        </CardDescription>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {groupBy === "category" && (
                        <ExpandAllToggle
                          groupNames={incomeGroupNames}
                          expanded={expandedIncomeGroups}
                          onChange={setExpandedIncomeGroups}
                        />
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => exportBreakdownCSV(trendsData.income, "income-breakdown.csv")}
                      >
                        <Download className="h-4 w-4 me-1" /> {t("export")}
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {groupBy === "category" ? (
                    <GroupedTable
                      groups={groupItems(trendsData.income)}
                      expanded={expandedIncomeGroups}
                      onToggle={(g) => toggleGroup("income", g)}
                      colorClass="text-emerald-600 dark:text-emerald-400"
                      total={trendsData.totalIncome}
                      currency={displayCurrency}
                      startDate={startDate}
                      endDate={endDate}
                      tag={tag}
                      timeseries={timeseries}
                    />
                  ) : (
                    <FlatTable items={trendsData.income} colorClass="text-emerald-600 dark:text-emerald-400" currency={displayCurrency} startDate={startDate} endDate={endDate} tag={tag} timeseries={timeseries} />
                  )}
                  <div className="flex justify-between items-center p-3 mt-3 rounded-xl bg-muted/50">
                    <span className="font-semibold text-sm">{t("summary.totalIncome")}</span>
                    <span className="font-bold font-mono text-emerald-600 dark:text-emerald-400">
                      {formatCurrency(trendsData.totalIncome, displayCurrency)}
                    </span>
                  </div>
                </CardContent>
              </Card>

              {/* Expenses table with grouping */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400">
                        <ArrowDownRight className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base">{t("expenses.title")}</CardTitle>
                        <CardDescription>
                          {t(groupBy === "group" ? "income.groupCount" : "income.categoryCount", { count: trendsData.expenses.length, total: formatCurrency(trendsData.totalExpenses, displayCurrency) })}
                        </CardDescription>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {groupBy === "category" && (
                        <ExpandAllToggle
                          groupNames={expenseGroupNames}
                          expanded={expandedExpenseGroups}
                          onChange={setExpandedExpenseGroups}
                        />
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => exportBreakdownCSV(trendsData.expenses, "expense-breakdown.csv")}
                      >
                        <Download className="h-4 w-4 me-1" /> {t("export")}
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {groupBy === "category" ? (
                    <GroupedTable
                      groups={groupItems(trendsData.expenses)}
                      expanded={expandedExpenseGroups}
                      onToggle={(g) => toggleGroup("expense", g)}
                      colorClass="text-rose-600 dark:text-rose-400"
                      total={trendsData.totalExpenses}
                      currency={displayCurrency}
                      startDate={startDate}
                      endDate={endDate}
                      tag={tag}
                      timeseries={timeseries}
                    />
                  ) : (
                    <FlatTable items={trendsData.expenses} colorClass="text-rose-600 dark:text-rose-400" currency={displayCurrency} startDate={startDate} endDate={endDate} tag={tag} timeseries={timeseries} />
                  )}
                  <div className="flex justify-between items-center p-3 mt-3 rounded-xl bg-muted/50">
                    <span className="font-semibold text-sm">{t("summary.totalExpenses")}</span>
                    <span className="font-bold font-mono text-rose-600 dark:text-rose-400">
                      {formatCurrency(trendsData.totalExpenses, displayCurrency)}
                    </span>
                  </div>
                </CardContent>
              </Card>

              </>)}

              {/* Net summary */}
              <Card className="bg-muted/30">
                <CardContent className="pt-5 pb-5">
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="text-lg font-bold">{t("summary.netSavings")}</p>
                      <p className="text-sm text-muted-foreground">
                        {t.rich("summary.savingsRateLine", { rate: formatPercent(trendsData.savingsRate, { maxDecimals: 3, grouping: true }), b: (c) => <span className="font-semibold">{c}</span> })}
                      </p>
                    </div>
                    <p
                      className={`text-2xl font-bold font-mono hero-number ${
                        trendsData.netSavings >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {formatCurrency(trendsData.netSavings, displayCurrency)}
                    </p>
                  </div>
                </CardContent>
              </Card>

              {/* ── Unrealized gains / losses (holdings, not tagged transactions: hidden under a tag filter) ── */}
              {!tag && unrealizedData && (unrealizedData.accounts.length > 0 || Math.abs(unrealizedData.totals.totalGL) > 0.005) && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t("unrealized.title")}</CardTitle>
                    <CardDescription>
                      {t("unrealized.description")}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {/* Totals row */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-lg border bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">{t("unrealized.valuationGL")}</p>
                        <p
                          className={`text-xl font-bold font-mono mt-1 ${
                            unrealizedData.totals.valuationGL >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatCurrency(unrealizedData.totals.valuationGL, displayCurrency)}
                        </p>
                      </div>
                      <div className="rounded-lg border bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">{t("unrealized.fxGL")}</p>
                        <p
                          className={`text-xl font-bold font-mono mt-1 ${
                            unrealizedData.totals.fxGL >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatCurrency(unrealizedData.totals.fxGL, displayCurrency)}
                        </p>
                      </div>
                      <div className="rounded-lg border bg-primary/5 border-primary/30 p-3">
                        <p className="text-xs text-muted-foreground">{t("unrealized.totalUnrealized")}</p>
                        <p
                          className={`text-xl font-bold font-mono mt-1 ${
                            unrealizedData.totals.totalGL >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatCurrency(unrealizedData.totals.totalGL, displayCurrency)}
                        </p>
                      </div>
                    </div>

                    {/* Per-account drilldown */}
                    {unrealizedData.accounts.length > 0 && (
                      <Table>
                        <TableHeader>
                          <TableRow className={REPORT_ROW}>
                            <TableHead className={`${STICKY_NAME} ${STICKY_TINT.plain}`}>{t("unrealized.account")}</TableHead>
                            <TableHead>{t("unrealized.currency")}</TableHead>
                            <TableHead className="text-end">{t("unrealized.costBasis")}</TableHead>
                            <TableHead className="text-end">{t("unrealized.marketValue")}</TableHead>
                            <TableHead className="text-end">{t("unrealized.valuationGL")}</TableHead>
                            <TableHead className="text-end">{t("unrealized.fxGL")}</TableHead>
                            <TableHead className="text-end">{t("table.total")}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {unrealizedData.accounts.map((a) => (
                            <TableRow key={a.accountId} className={REPORT_ROW}>
                              <TableCell className={`font-medium ${STICKY_NAME} ${STICKY_TINT.plain}`}>
                                <bdi>{a.accountName}</bdi>
                                {a.costBasisMissing && (
                                  <span className="ms-2 text-[10px] text-amber-600 dark:text-amber-400" title={t("unrealized.noCostBasisTitle")}>
                                    {t("unrealized.noCostBasis")}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className="text-[10px]">{a.accountCurrency}</Badge>
                              </TableCell>
                              <TableCell className="text-end font-mono text-xs">
                                {formatCurrency(a.costBasis, displayCurrency)}
                              </TableCell>
                              <TableCell className="text-end font-mono text-xs">
                                {formatCurrency(a.marketValue, displayCurrency)}
                              </TableCell>
                              <TableCell
                                className={`text-end font-mono text-xs ${
                                  a.valuationGL >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {formatCurrency(a.valuationGL, displayCurrency)}
                              </TableCell>
                              <TableCell
                                className={`text-end font-mono text-xs ${
                                  a.fxGL >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {formatCurrency(a.fxGL, displayCurrency)}
                              </TableCell>
                              <TableCell
                                className={`text-end font-mono text-xs font-semibold ${
                                  a.totalGL >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {formatCurrency(a.totalGL, displayCurrency)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </TabsContent>

        {/* ============ Balance Sheet ============ */}
        <TabsContent value="balance">
          {tag && (
            <p className="text-xs text-muted-foreground mb-3">
              {t("balanceSheet.tagNote")}
            </p>
          )}
          {balanceSheet && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-600 dark:bg-violet-950 dark:text-violet-400">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div>
                      <CardTitle className="text-base">{t("balanceSheet.title")}</CardTitle>
                      <p className="text-xs text-muted-foreground">{t("balanceSheet.asOf", { date: ltrIsolate(balanceSheet.date) })}</p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      exportCSV(
                        [
                          // CSV content stays English (a data file, like its column names).
                          ...balanceSheet.assets.map((a) => ({ ...a, type: "Asset" })), // i18n-ignore
                          ...balanceSheet.liabilities.map((l) => ({ ...l, type: "Liability" })), // i18n-ignore
                        ],
                        "balance-sheet.csv"
                      )
                    }
                  >
                    <Download className="h-4 w-4 me-1" /> {t("export")}
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-2 mb-3">
                  <ArrowUpRight className="h-4 w-4 text-emerald-600" />
                  <h3 className="font-semibold text-emerald-600 dark:text-emerald-400">{t("balanceSheet.assets")}</h3>
                </div>
                <Table>
                  <TableBody>
                    <BalanceSheetGroupRows
                      rows={balanceSheet.assets}
                      kind="asset"
                      savedOrder={groupOrder.A}
                      displayCurrency={displayCurrency}
                    />
                    <TableRow className="font-bold border-t-2">
                      <TableCell colSpan={3}>{t("balanceSheet.totalAssets")}</TableCell>
                      <TableCell className="text-end font-mono text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(balanceSheet.totalAssets, displayCurrency)}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                <Separator className="my-5" />
                <div className="flex items-center gap-2 mb-3">
                  <ArrowDownRight className="h-4 w-4 text-rose-600" />
                  <h3 className="font-semibold text-rose-600 dark:text-rose-400">{t("balanceSheet.liabilities")}</h3>
                </div>
                <Table>
                  <TableBody>
                    <BalanceSheetGroupRows
                      rows={balanceSheet.liabilities}
                      kind="liability"
                      savedOrder={groupOrder.L}
                      displayCurrency={displayCurrency}
                    />
                    <TableRow className="font-bold border-t-2">
                      <TableCell colSpan={3}>{t("balanceSheet.totalLiabilities")}</TableCell>
                      <TableCell className="text-end font-mono text-rose-600 dark:text-rose-400">
                        {formatCurrency(balanceSheet.totalLiabilities, displayCurrency)}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                <Separator className="my-5" />
                <div className="flex justify-between items-center p-4 rounded-xl bg-muted/50">
                  <p className="text-lg font-bold">{t("balanceSheet.netWorth")}</p>
                  <p
                    className={`text-2xl font-bold font-mono hero-number ${
                      balanceSheet.netWorth >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {formatCurrency(balanceSheet.netWorth, displayCurrency)}
                  </p>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ============ Cash Flow (Sankey) ============ */}
        <TabsContent value="cashflow">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-100 text-cyan-600 dark:bg-cyan-950 dark:text-cyan-400">
                  <Workflow className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base">{t("cashflow.title")}</CardTitle>
                  <CardDescription>
                    {t("cashflow.description", { start: ltrIsolate(startDate), end: ltrIsolate(endDate) })}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <SankeyChart
                key={groupBy}
                incomeData={sankeyIncome}
                expenseData={sankeyExpenses}
                currency={displayCurrency}
                initialLevel={groupBy === "category" ? "category" : "group"}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* ============ Year over Year ============ */}
        <TabsContent value="yoy">
          <div className="space-y-6">
            <Card className="bg-muted/30 border-dashed">
              <CardContent className="pt-4">
                <div className="flex items-end gap-4 flex-wrap">
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("yoy.year1")}</Label>
                    <Input
                      type="number"
                      value={yoyYear1}
                      onChange={(e) => setYoyYear1(parseInt(e.target.value, 10))}
                      className="mt-1 w-28"
                      min={2000}
                      max={currentYear}
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("yoy.year2")}</Label>
                    <Input
                      type="number"
                      value={yoyYear2}
                      onChange={(e) => setYoyYear2(parseInt(e.target.value, 10))}
                      className="mt-1 w-28"
                      min={2000}
                      max={currentYear}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {yoyData && (
              <>
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400">
                        <GitCompareArrows className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base">{t("yoy.spendingTitle")}</CardTitle>
                        <CardDescription>
                          {t("yoy.spendingDescription", { year1: String(yoyData.year1), year2: String(yoyData.year2) })}
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="h-80">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={yoyMonthly} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                          <XAxis dataKey="month" className="text-xs fill-muted-foreground" tick={{ fontSize: 12 }} />
                          <YAxis
                            className="text-xs fill-muted-foreground"
                            tick={{ fontSize: 12 }}
                            tickFormatter={(v) => formatCurrency(Number(v), displayCurrency)}
                          />
                          <Tooltip
                            formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                            contentStyle={{ borderRadius: "8px", fontSize: "12px" }}
                          />
                          <Legend wrapperStyle={{ fontSize: "12px" }} />
                          <Bar
                            dataKey="year1Expenses"
                            name={t("yoy.yearExpenses", { year: String(yoyData.year1) })}
                            fill={CHART_COLORS.categories[0]}
                            radius={[3, 3, 0, 0]}
                          />
                          <Bar
                            dataKey="year2Expenses"
                            name={t("yoy.yearExpenses", { year: String(yoyData.year2) })}
                            fill={CHART_COLORS.categories[1]}
                            radius={[3, 3, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">{t("yoy.incomeTitle")}</CardTitle>
                    <CardDescription>
                      {t("yoy.incomeDescription", { year1: String(yoyData.year1), year2: String(yoyData.year2) })}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="h-80">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={yoyMonthly} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                          <XAxis dataKey="month" className="text-xs fill-muted-foreground" tick={{ fontSize: 12 }} />
                          <YAxis
                            className="text-xs fill-muted-foreground"
                            tick={{ fontSize: 12 }}
                            tickFormatter={(v) => formatCurrency(Number(v), displayCurrency)}
                          />
                          <Tooltip
                            formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                            contentStyle={{ borderRadius: "8px", fontSize: "12px" }}
                          />
                          <Legend wrapperStyle={{ fontSize: "12px" }} />
                          <Bar
                            dataKey="year1Income"
                            name={t("yoy.yearIncome", { year: String(yoyData.year1) })}
                            fill={CHART_COLORS.positive}
                            radius={[3, 3, 0, 0]}
                          />
                          <Bar
                            dataKey="year2Income"
                            name={t("yoy.yearIncome", { year: String(yoyData.year2) })}
                            fill={CHART_COLORS.categories[3]}
                            radius={[3, 3, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">{t("yoy.categoryTitle")}</CardTitle>
                    <CardDescription>{t("yoy.categoryDescription")}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow className={REPORT_ROW}>
                          <TableHead className={`${STICKY_NAME} ${STICKY_TINT.plain}`}>{t("yoy.category")}</TableHead>
                          <TableHead className="text-end">{yoyData.year1}</TableHead>
                          <TableHead className="text-end">{yoyData.year2}</TableHead>
                          <TableHead className="text-end">{t("yoy.change")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {yoyData.categories.map((cat, i) => (
                          <TableRow key={i} className={`${REPORT_ROW} hover:bg-muted/30`}>
                            <TableCell className={`text-sm font-medium ${STICKY_NAME} ${STICKY_TINT.row}`}><bdi>{cat.name}</bdi></TableCell>
                            <TableCell className="text-end font-mono text-sm">
                              {formatCurrency(cat.year1Amount, displayCurrency)}
                            </TableCell>
                            <TableCell className="text-end font-mono text-sm">
                              {formatCurrency(cat.year2Amount, displayCurrency)}
                            </TableCell>
                            <TableCell className="text-end">
                              <Badge
                                variant="outline"
                                className={
                                  cat.change > 5
                                    ? "text-rose-600 border-rose-200 bg-rose-50 dark:bg-rose-950/50 dark:border-rose-800"
                                    : cat.change < -5
                                    ? "text-emerald-600 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 dark:border-emerald-800"
                                    : "text-muted-foreground"
                                }
                              >
                                {formatPercent(cat.change, { signed: "positive" })}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ── Period-pivot helpers ──

const MAX_PERIOD_COLUMNS = 30;

/** The bucket for items with no category group (data key; shown translated). */
const OTHER_BUCKET = "Other"; // i18n-ignore

/** Muted "--" cell for zero/missing period values (avoids $0.00 noise across 30 cols). */
/** Small chart icon next to a category name → the category view (/categories/[id]). */
function CategoryInsightsLink({ categoryId, name }: { categoryId: number; name: string }) {
  const t = useTranslations("reports.table");
  return (
    <Link
      href={`/categories/${categoryId}`}
      className="text-muted-foreground/60 hover:text-primary"
      title={t("insightsTitle", { name })}
      aria-label={t("insightsAria", { name })}
    >
      <ChartColumn className="h-3.5 w-3.5" />
    </Link>
  );
}

function PeriodCell({ value, currency, colorClass }: { value: number | undefined; currency: string; colorClass: string }) {
  if (value == null || value === 0) {
    return <TableCell className="text-end text-xs text-muted-foreground/50 font-mono">--</TableCell>;
  }
  return (
    <TableCell className={`text-end font-mono text-xs ${colorClass}`}>
      {formatCurrency(value, currency)}
    </TableCell>
  );
}

/** Bottom totals row: per-period column sums + grand total, aligned to the table columns. */
function TotalsRow({
  label,
  items,
  visibleTs,
  total,
  currency,
  colorClass,
  leadingCol,
}: {
  label: string;
  items: BreakdownItem[];
  visibleTs: TimeseriesPoint[];
  total: number;
  currency: string;
  colorClass: string;
  leadingCol: boolean;
}) {
  return (
    <TableRow className="border-t-2 bg-muted/40 font-semibold hover:bg-muted/40">
      {leadingCol && <TableCell className={`${STICKY_TOGGLE} ${STICKY_TINT.total}`}></TableCell>}
      <TableCell className={`text-sm font-semibold ${leadingCol ? STICKY_NAME_AFTER_TOGGLE : STICKY_NAME} ${STICKY_TINT.total}`}>{label}</TableCell>
      {visibleTs.map((pt) => {
        const periodSum = items.reduce((s, item) => s + (item.periods[pt.period] ?? 0), 0);
        return <PeriodCell key={pt.period} value={periodSum} currency={currency} colorClass={`${colorClass} font-semibold`} />;
      })}
      <TableCell className={`text-end font-mono text-sm font-bold ${colorClass}`}>
        {formatCurrency(total, currency)}
      </TableCell>
      <TableCell className="text-end text-xs text-muted-foreground">100%</TableCell>
    </TableRow>
  );
}

/** Truncation notice rendered above the table when the series was capped. */
function TruncationNotice({ visible, shown, total }: { visible: boolean; shown: number; total: number }) {
  const t = useTranslations("reports.table");
  if (!visible) return null;
  return (
    <p className="text-xs text-amber-600 dark:text-amber-400 mb-2">
      {t("truncated", { shown, total })}
    </p>
  );
}

// ── Grouped Table (collapsible category groups) ──

/** GH #515 — opens every group of a grouped table at once, or closes them all
 *  once every group is open. Hidden when there is nothing to open. */
function ExpandAllToggle({
  groupNames,
  expanded,
  onChange,
}: {
  groupNames: string[];
  expanded: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const t = useTranslations("reports.table");
  if (groupNames.length === 0) return null;
  const allOpen = groupNames.every((g) => expanded.has(g));
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => onChange(allOpen ? new Set() : new Set(groupNames))}
    >
      {allOpen ? <ChevronsDownUp className="h-4 w-4 me-1" /> : <ChevronsUpDown className="h-4 w-4 me-1" />}
      {allOpen ? t("collapseAll") : t("expandAll")}
    </Button>
  );
}

function GroupedTable({
  groups,
  expanded,
  onToggle,
  colorClass,
  total,
  currency,
  startDate,
  endDate,
  tag,
  timeseries,
}: {
  groups: { name: string; items: BreakdownItem[]; total: number }[];
  expanded: Set<string>;
  onToggle: (group: string) => void;
  colorClass: string;
  total: number;
  currency: string;
  startDate: string;
  endDate: string;
  /** Carried into the drill-through links (GH #427). */
  tag?: string;
  timeseries: TimeseriesPoint[];
}) {
  const t = useTranslations("reports.table");
  const allTs = timeseries;
  const truncated = allTs.length > MAX_PERIOD_COLUMNS;
  const visibleTs = truncated ? allTs.slice(-MAX_PERIOD_COLUMNS) : allTs;

  return (
    <>
      <TruncationNotice visible={truncated} shown={MAX_PERIOD_COLUMNS} total={allTs.length} />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className={REPORT_ROW}>
              <TableHead className={`${STICKY_TOGGLE} ${STICKY_TINT.plain}`}></TableHead>
              <TableHead className={`sm:min-w-[140px] ${STICKY_NAME_AFTER_TOGGLE} ${STICKY_TINT.plain}`}>{t("name")}</TableHead>
              {visibleTs.map((pt) => (
                <TableHead key={pt.period} className="text-end text-xs whitespace-nowrap min-w-[80px]">
                  {pt.label}
                </TableHead>
              ))}
              <TableHead className="text-end font-semibold min-w-[90px]">{t("total")}</TableHead>
              <TableHead className="text-end w-20">%</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map((group) => {
              const isOpen = expanded.has(group.name);
              return (
                <GroupRow
                  key={group.name}
                  group={group}
                  isOpen={isOpen}
                  onToggle={() => onToggle(group.name)}
                  colorClass={colorClass}
                  total={total}
                  currency={currency}
                  startDate={startDate}
                  endDate={endDate}
                  tag={tag}
                  visibleTs={visibleTs}
                />
              );
            })}
            <TotalsRow
              label={t("total")}
              items={groups.flatMap((g) => g.items)}
              visibleTs={visibleTs}
              total={total}
              currency={currency}
              colorClass={colorClass}
              leadingCol
            />
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function GroupRow({
  group,
  isOpen,
  onToggle,
  colorClass,
  total,
  currency,
  startDate,
  endDate,
  tag,
  visibleTs,
}: {
  group: { name: string; items: BreakdownItem[]; total: number };
  isOpen: boolean;
  onToggle: () => void;
  colorClass: string;
  total: number;
  currency: string;
  startDate: string;
  endDate: string;
  tag?: string;
  visibleTs: TimeseriesPoint[];
}) {
  const t = useTranslations("reports.table");
  const pct = total > 0 ? ((group.total / total) * 100).toFixed(1) : "0.0";

  return (
    <>
      <TableRow
        className={`${REPORT_ROW} hover:bg-muted/30 cursor-pointer font-medium`}
        onClick={onToggle}
      >
        <TableCell className={`${STICKY_TOGGLE} ${STICKY_TINT.row}`}>
          {isOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
          )}
        </TableCell>
        <TableCell className={`text-sm font-semibold ${STICKY_NAME_AFTER_TOGGLE} ${STICKY_TINT.row}`}><bdi>{group.name === OTHER_BUCKET ? t("otherGroup") : group.name}</bdi></TableCell>
        {visibleTs.map((pt) => {
          const periodSum = group.items.reduce((s, item) => s + (item.periods[pt.period] ?? 0), 0);
          return <PeriodCell key={pt.period} value={periodSum} currency={currency} colorClass={`${colorClass} font-semibold`} />;
        })}
        <TableCell className={`text-end font-mono text-sm font-semibold ${colorClass}`}>
          {formatCurrency(group.total, currency)}
        </TableCell>
        <TableCell className="text-end text-xs text-muted-foreground">{formatPercent(Number(pct), { decimals: 1 })}</TableCell>
      </TableRow>
      {isOpen &&
        group.items
          .sort((a, b) => b.total - a.total)
          .map((item, i) => {
            const itemPct = total > 0 ? ((item.total / total) * 100).toFixed(1) : "0.0";
            return (
              <TableRow key={i} className={`${REPORT_ROW} hover:bg-muted/20 bg-muted/10`}>
                <TableCell className={`${STICKY_TOGGLE} ${STICKY_TINT.nested}`}></TableCell>
                <TableCell className={`text-sm ps-6 text-muted-foreground ${STICKY_NAME_AFTER_TOGGLE} ${STICKY_TINT.nested}`}>
                  {item.categoryId != null ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Link
                        href={buildTxDrillUrl({ categoryId: String(item.categoryId), startDate, endDate, ...(tag ? { tag } : {}) })}
                        className="hover:underline hover:text-foreground"
                        title={t("viewTransactions", { name: item.name })}
                      >
                        <bdi>{item.name}</bdi>
                      </Link>
                      <CategoryInsightsLink categoryId={item.categoryId} name={item.name} />
                    </span>
                  ) : (
                    <bdi>{item.name}</bdi>
                  )}
                </TableCell>
                {visibleTs.map((pt) => (
                  <PeriodCell key={pt.period} value={item.periods[pt.period]} currency={currency} colorClass={colorClass} />
                ))}
                <TableCell className={`text-end font-mono text-sm ${colorClass}`}>
                  {formatCurrency(item.total, currency)}
                </TableCell>
                <TableCell className="text-end text-xs text-muted-foreground">{formatPercent(Number(itemPct), { decimals: 1 })}</TableCell>
              </TableRow>
            );
          })}
    </>
  );
}

// ── Attribute table (GH #496) ──

const signedClass = (v: number) =>
  v > 0 ? "text-emerald-600 dark:text-emerald-400" : v < 0 ? "text-rose-600 dark:text-rose-400" : "";

/**
 * The category table grouped by an attribute's values instead of category
 * groups: same period columns, one table, signed amounts (income +, spending
 * -, refunds net out). Values nest; a value's row includes its children.
 */
/** Category rows nested under an attribute's values, signed, largest first. */
function signedAttributeNodes(
  attribute: Attribute,
  assignments: Assignment[],
  data: { income: BreakdownItem[]; expenses: BreakdownItem[] },
): AttributeGroupNode<BreakdownItem>[] {
  const { byCategory: assigned, hidden } = assignmentsFor(assignments, attribute.id);
  // `net` / `netPeriods` from the API are signed; older responses only carry
  // absolute amounts, so spending is negated from those.
  const sign = (it: BreakdownItem, isExpense: boolean): BreakdownItem => ({
    ...it,
    total: it.net ?? (isExpense ? -it.total : it.total),
    periods: it.netPeriods ?? (isExpense
      ? Object.fromEntries(Object.entries(it.periods).map(([k, n]) => [k, -n]))
      : it.periods),
  });
  const signed = [...data.income.map((it) => sign(it, false)), ...data.expenses.map((it) => sign(it, true))];
  const byMagnitude = (list: AttributeGroupNode<BreakdownItem>[]): AttributeGroupNode<BreakdownItem>[] =>
    [...list]
      .sort((a, b) => (a.valueId == null ? 1 : b.valueId == null ? -1 : Math.abs(b.total) - Math.abs(a.total)))
      .map((n) => ({
        ...n,
        children: byMagnitude(n.children),
        items: [...n.items].sort((a, b) => Math.abs(b.total) - Math.abs(a.total)),
      }));
  return byMagnitude(groupItemsByAttribute(attribute.values, assigned, signed, hidden));
}

function AttributeGroupedTable({
  nodes,
  expanded,
  onToggle,
  currency,
  startDate,
  endDate,
  tag,
  timeseries,
  attrName,
}: {
  nodes: AttributeGroupNode<BreakdownItem>[];
  expanded: Set<string>;
  onToggle: (key: string) => void;
  currency: string;
  startDate: string;
  endDate: string;
  tag?: string;
  timeseries: TimeseriesPoint[];
  /** The value's display name ("Not set" translated). */
  attrName: (name: string, valueId: number | null) => string;
}) {
  const t = useTranslations("reports.table");
  const truncated = timeseries.length > MAX_PERIOD_COLUMNS;
  const visibleTs = truncated ? timeseries.slice(-MAX_PERIOD_COLUMNS) : timeseries;


  const grand = nodes.reduce((s, n) => s + n.total, 0);
  const grandPeriods = (period: string) => nodes.reduce((s, n) => s + (n.periods[period] ?? 0), 0);

  const rows: React.ReactNode[] = [];
  const walk = (list: AttributeGroupNode<BreakdownItem>[], depth: number) => {
    for (const n of list) {
      const isOpen = expanded.has(n.key);
      rows.push(
        <TableRow key={n.key} className={`${REPORT_ROW} hover:bg-muted/30 cursor-pointer font-medium`} onClick={() => onToggle(n.key)}>
          <TableCell className={`${STICKY_TOGGLE} ${STICKY_TINT.row}`}>
            {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
          </TableCell>
          <TableCell className={`text-sm font-semibold ${STICKY_NAME_AFTER_TOGGLE} ${STICKY_TINT.row} ${n.valueId == null ? "text-muted-foreground" : ""}`} style={{ paddingInlineStart: 8 + depth * 18 }}>
            <bdi>{attrName(n.name, n.valueId)}</bdi>
          </TableCell>
          {visibleTs.map((pt) => {
            const v = n.periods[pt.period] ?? 0;
            return <PeriodCell key={pt.period} value={v} currency={currency} colorClass={`${signedClass(v)} font-semibold`} />;
          })}
          <TableCell className={`text-end font-mono text-sm font-semibold ${signedClass(n.total)}`}>{formatCurrency(n.total, currency)}</TableCell>
        </TableRow>,
      );
      if (!isOpen) continue;
      walk(n.children, depth + 1);
      for (const item of n.items) {
        rows.push(
          <TableRow key={`${n.key}/c${item.categoryId ?? item.name}`} className={`${REPORT_ROW} hover:bg-muted/20 bg-muted/10`}>
            <TableCell className={`${STICKY_TOGGLE} ${STICKY_TINT.nested}`}></TableCell>
            <TableCell className={`text-sm text-muted-foreground ${STICKY_NAME_AFTER_TOGGLE} ${STICKY_TINT.nested}`} style={{ paddingInlineStart: 26 + depth * 18 }}>
              {item.categoryId != null ? (
                <span className="inline-flex items-center gap-1.5">
                  <Link
                    href={buildTxDrillUrl({ categoryId: String(item.categoryId), startDate, endDate, ...(tag ? { tag } : {}) })}
                    className="hover:underline hover:text-foreground"
                    title={t("viewTransactions", { name: item.name })}
                  >
                    <bdi>{item.name}</bdi>
                  </Link>
                  <CategoryInsightsLink categoryId={item.categoryId} name={item.name} />
                </span>
              ) : (
                <bdi>{item.name}</bdi>
              )}
            </TableCell>
            {visibleTs.map((pt) => {
              const v = item.periods[pt.period];
              return <PeriodCell key={pt.period} value={v} currency={currency} colorClass={signedClass(v ?? 0)} />;
            })}
            <TableCell className={`text-end font-mono text-sm ${signedClass(item.total)}`}>{formatCurrency(item.total, currency)}</TableCell>
          </TableRow>,
        );
      }
    }
  };
  walk(nodes, 0);

  if (nodes.length === 0) return <p className="text-sm text-muted-foreground">{t("noActivity")}</p>;

  return (
    <>
      <TruncationNotice visible={truncated} shown={MAX_PERIOD_COLUMNS} total={timeseries.length} />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className={REPORT_ROW}>
              <TableHead className={`${STICKY_TOGGLE} ${STICKY_TINT.plain}`}></TableHead>
              <TableHead className={`sm:min-w-[140px] ${STICKY_NAME_AFTER_TOGGLE} ${STICKY_TINT.plain}`}>{t("name")}</TableHead>
              {visibleTs.map((pt) => (
                <TableHead key={pt.period} className="text-end text-xs whitespace-nowrap min-w-[80px]">{pt.label}</TableHead>
              ))}
              <TableHead className="text-end font-semibold min-w-[90px]">{t("total")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows}
            <TableRow className={`${REPORT_ROW} border-t-2 font-semibold`}>
              <TableCell className={`${STICKY_TOGGLE} ${STICKY_TINT.plain}`}></TableCell>
              <TableCell className={`text-sm ${STICKY_NAME_AFTER_TOGGLE} ${STICKY_TINT.plain}`}>{t("net")}</TableCell>
              {visibleTs.map((pt) => {
                const v = Math.round(grandPeriods(pt.period) * 100) / 100;
                return <PeriodCell key={pt.period} value={v} currency={currency} colorClass={`${signedClass(v)} font-semibold`} />;
              })}
              <TableCell className={`text-end font-mono text-sm ${signedClass(grand)}`}>{formatCurrency(Math.round(grand * 100) / 100, currency)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </>
  );
}

// ── Flat Table ──

function FlatTable({
  items,
  colorClass,
  currency,
  startDate,
  endDate,
  tag,
  timeseries,
}: {
  items: BreakdownItem[];
  colorClass: string;
  currency: string;
  startDate: string;
  endDate: string;
  /** Carried into the drill-through links (GH #427). */
  tag?: string;
  timeseries: TimeseriesPoint[];
}) {
  const t = useTranslations("reports.table");
  const total = items.reduce((s, i) => s + i.total, 0);
  const allTs = timeseries;
  const truncated = allTs.length > MAX_PERIOD_COLUMNS;
  const visibleTs = truncated ? allTs.slice(-MAX_PERIOD_COLUMNS) : allTs;

  return (
    <>
      <TruncationNotice visible={truncated} shown={MAX_PERIOD_COLUMNS} total={allTs.length} />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className={REPORT_ROW}>
              <TableHead className={`sm:min-w-[140px] ${STICKY_NAME} ${STICKY_TINT.plain}`}>{t("name")}</TableHead>
              {visibleTs.map((pt) => (
                <TableHead key={pt.period} className="text-end text-xs whitespace-nowrap min-w-[80px]">
                  {pt.label}
                </TableHead>
              ))}
              <TableHead className="text-end font-semibold min-w-[90px]">{t("total")}</TableHead>
              <TableHead className="text-end w-20">%</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item, i) => {
              const pct = total > 0 ? ((item.total / total) * 100).toFixed(1) : "0.0";
              return (
                <TableRow key={i} className={`${REPORT_ROW} hover:bg-muted/30`}>
                  <TableCell className={`text-sm ${STICKY_NAME} ${STICKY_TINT.row}`}>
                    {item.categoryId != null ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Link
                          href={buildTxDrillUrl({ categoryId: String(item.categoryId), startDate, endDate, ...(tag ? { tag } : {}) })}
                          className="hover:underline"
                          title={t("viewTransactions", { name: item.name })}
                        >
                          <bdi>{item.name}</bdi>
                        </Link>
                        <CategoryInsightsLink categoryId={item.categoryId} name={item.name} />
                      </span>
                    ) : (
                      <bdi>{item.name}</bdi>
                    )}
                  </TableCell>
                  {visibleTs.map((pt) => (
                    <PeriodCell key={pt.period} value={item.periods[pt.period]} currency={currency} colorClass={colorClass} />
                  ))}
                  <TableCell className={`text-end font-mono text-sm font-semibold ${colorClass}`}>
                    {formatCurrency(item.total, currency)}
                  </TableCell>
                  <TableCell className="text-end text-xs text-muted-foreground">{formatPercent(Number(pct), { decimals: 1 })}</TableCell>
                </TableRow>
              );
            })}
            <TotalsRow
              label={t("total")}
              items={items}
              visibleTs={visibleTs}
              total={total}
              currency={currency}
              colorClass={colorClass}
              leadingCol={false}
            />
          </TableBody>
        </Table>
      </div>
    </>
  );
}
