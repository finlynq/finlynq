"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { useTranslations, type Messages } from "next-intl";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  LayoutDashboard,
  Wallet,
  ArrowLeftRight,
  PiggyBank,
  TrendingUp,
  Landmark,
  Target,
  FileText,
  Calculator,
  Upload,
  Settings,
  CreditCard,
  ChartPie,
  FlameKindling,
  GitBranch,
  MessageSquare,
  Bot,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  X,
  MoreHorizontal,
  ShieldCheck,
  LogOut,
  Inbox,
  Mailbox,
  Megaphone,
  MessageCircle,
  Database,
  Activity,
  Server,
  ScrollText,
  LineChart as LineChartIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { FinlynqLogo } from "@/components/FinlynqLogo";
import { FeedbackDialog } from "@/components/feedback-dialog";

type NavItemKey = keyof Messages["nav"]["items"];
type NavGroupKey = keyof Messages["nav"]["groups"];

type NavItem = { href: string; label: NavItemKey; icon: LucideIcon; color: string; mode?: "prod" | "dev" };

// Single-accent system: active items glow amber (`text-primary`) to match the
// landing's restraint. Inactive icons use the sidebar-foreground muted tones.
const ACTIVE_ACCENT = "text-primary";

const navGroups: { label: NavGroupKey | ""; items: NavItem[] }[] = [
  {
    label: "",
    items: [
      { href: "/dashboard", label: "dashboard", icon: LayoutDashboard, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/whats-new", label: "whatsNew", icon: Megaphone, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/connect", label: "mcpGuide", icon: Bot, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/chat", label: "aiChat", icon: MessageSquare, color: ACTIVE_ACCENT, mode: "dev" },
    ],
  },
  {
    label: "tracking",
    items: [
      { href: "/transactions", label: "transactions", icon: ArrowLeftRight, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/budgets", label: "budgets", icon: PiggyBank, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/goals", label: "goals", icon: Target, color: ACTIVE_ACCENT, mode: "prod" },
      // Subscriptions + Bill Calendar merged (2026-10): the calendar is a view
      // of this page (/calendar redirects to ?view=calendar). Out of dev mode.
      { href: "/subscriptions", label: "subscriptions", icon: CreditCard, color: ACTIVE_ACCENT, mode: "prod" },
    ],
  },
  {
    label: "wealth",
    items: [
      { href: "/accounts", label: "accounts", icon: Wallet, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/portfolio", label: "portfolio", icon: TrendingUp, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/loans", label: "loans", icon: Landmark, color: ACTIVE_ACCENT, mode: "prod" },
    ],
  },
  {
    label: "analysis",
    items: [
      { href: "/reports", label: "reports", icon: FileText, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/categories", label: "categories", icon: ChartPie, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/tax", label: "tax", icon: Calculator, color: ACTIVE_ACCENT, mode: "dev" },
    ],
  },
  {
    label: "planning",
    items: [
      // Forecast (plan/forecast-scenarios.md): budget + loans projected over years. Out of dev mode.
      { href: "/forecast", label: "forecast", icon: LineChartIcon, color: ACTIVE_ACCENT, mode: "prod" },
      { href: "/scenarios", label: "scenarios", icon: GitBranch, color: ACTIVE_ACCENT, mode: "dev" },
      { href: "/fire", label: "fire", icon: FlameKindling, color: ACTIVE_ACCENT, mode: "dev" },
    ],
  },
];

const toolLinks: NavItem[] = [
  // Consolidation Phase 3 (2026-06-04): /import is now the single
  // account-anchored money-in surface (upload + staging + reconcile tabs).
  // The standalone /reconcile link was folded in (it's the Reconcile tab);
  // /reconcile + /inbox + /import/reconcile redirect here (next.config.ts).
  { href: "/import", label: "import", icon: Upload, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/api-docs", label: "apiDocs", icon: FileText, color: ACTIVE_ACCENT, mode: "dev" },
  { href: "/admin", label: "admin", icon: ShieldCheck, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/inbox", label: "adminInbox", icon: Inbox, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/email-inbox", label: "emailOversight", icon: Mailbox, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/price-cache", label: "rateCache", icon: Database, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/api-log", label: "apiLog", icon: Activity, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/system", label: "serverHealth", icon: Server, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/diagnostics", label: "diagnostics", icon: ScrollText, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/announcements", label: "announcements", icon: Megaphone, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/admin/feedback", label: "feedback", icon: MessageCircle, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/feedback", label: "yourFeedback", icon: MessageCircle, color: ACTIVE_ACCENT, mode: "prod" },
  { href: "/settings", label: "settings", icon: Settings, color: ACTIVE_ACCENT, mode: "prod" },
];

const mobileBarItems: NavItem[] = [
  { href: "/dashboard", label: "home", icon: LayoutDashboard, color: ACTIVE_ACCENT },
  { href: "/transactions", label: "txns", icon: ArrowLeftRight, color: ACTIVE_ACCENT },
  { href: "/import", label: "import", icon: Upload, color: ACTIVE_ACCENT },
  { href: "/budgets", label: "budgets", icon: PiggyBank, color: ACTIVE_ACCENT },
];

const allFlatItems = navGroups.flatMap((g) => g.items).concat(toolLinks);

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [devMode, setDevMode] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [unread, setUnread] = useState(0);
  const [feedbackUnread, setFeedbackUnread] = useState(0);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const t = useTranslations("nav");

  const handleSignOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  };

  useEffect(() => {
    const saved = localStorage.getItem("pf-sidebar-collapsed");
    if (saved === "true") setCollapsed(true);
    const groups: Record<string, boolean> = {};
    navGroups.forEach((g) => { if (g.label) groups[g.label] = true; });
    setOpenGroups(groups);
    fetch("/api/auth/session")
      .then((r) => r.json())
      .then((data) => {
        setIsAdmin(data.isAdmin === true);
      })
      .catch(() => {});
    fetch("/api/settings/dev-mode")
      .then((r) => r.json())
      .then((data) => { if (data.devMode) setDevMode(true); })
      .catch(() => {});
  }, []);

  // Unread announcement count for the "What's New" badge. Refetched on every
  // navigation so the badge clears after the user visits /whats-new (which
  // marks items read server-side).
  useEffect(() => {
    fetch("/api/announcements")
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (Array.isArray(list)) {
          setUnread(list.filter((a: { read?: boolean }) => !a.read).length);
        }
      })
      .catch(() => {});
  }, [pathname]);

  // Unread feedback-reply count for the "Your feedback" badge. Same
  // refetch-on-navigation pattern as the announcements badge above — clears
  // after the user opens a thread (which marks it read server-side).
  useEffect(() => {
    fetch("/api/feedback")
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (Array.isArray(list)) {
          setFeedbackUnread(list.filter((t: { unread?: boolean }) => t.unread).length);
        }
      })
      .catch(() => {});
  }, [pathname]);

  // Unread count to badge a given nav link (0 = no badge).
  const unreadFor = (href: string) =>
    href === "/whats-new" ? unread : href === "/feedback" ? feedbackUnread : 0;

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem("pf-sidebar-collapsed", String(next));
  };

  const toggleGroup = (label: string) => {
    setOpenGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  };

  const renderLink = (item: NavItem, showLabel: boolean) => {
    const isActive = pathname.startsWith(item.href);
    const badge = unreadFor(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        title={!showLabel ? t(`items.${item.label}`) : undefined}
        aria-current={isActive ? "page" : undefined}
        onClick={() => setMobileOpen(false)}
        className={cn(
          "group/link relative flex items-center gap-3 rounded-lg text-[13px] font-medium transition-all duration-200",
          showLabel ? "px-3 py-2" : "px-0 py-2 justify-center",
          isActive
            ? "bg-white/[0.08] text-sidebar-accent-foreground"
            : "text-sidebar-foreground/50 hover:bg-white/[0.05] hover:text-sidebar-foreground"
        )}
      >
        {isActive && (
          <div className="absolute start-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-full bg-sidebar-primary shadow-[0_0_8px_2px] shadow-sidebar-primary/30" />
        )}
        <item.icon className={cn(
          "h-[18px] w-[18px] shrink-0 transition-all duration-200",
          isActive ? item.color : "text-sidebar-foreground/40 group-hover/link:text-sidebar-foreground/70 group-hover/link:scale-110"
        )} />
        {/* Collapsed-sidebar unread dot (What's New + Your feedback) */}
        {!showLabel && badge > 0 && (
          <span className="absolute end-1 top-1 h-2 w-2 rounded-full bg-primary" />
        )}
        {showLabel && <span className="truncate">{t(`items.${item.label}`)}</span>}
        {showLabel && badge > 0 ? (
          <span className="ms-auto rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground">
            {badge}
          </span>
        ) : (
          showLabel && isActive && <div className="ms-auto h-1.5 w-1.5 rounded-full bg-sidebar-primary animate-pulse" />
        )}
      </Link>
    );
  };

  const sidebar = (
    <nav
      aria-label={t("mainNavigation")}
      className={cn(
        "hidden md:flex flex-col bg-sidebar h-screen sticky top-0 border-e border-sidebar-border/50 transition-[width] duration-200 ease-in-out overflow-hidden",
        collapsed ? "w-14" : "w-60"
      )}
    >
      {/* Logo */}
      <Link href="/dashboard" className={cn("flex items-center gap-3 py-5 mb-2 group/logo", collapsed ? "px-3 justify-center" : "px-5")}>
        <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-card/50 shrink-0 transition-transform duration-300 group-hover/logo:scale-110">
          <FinlynqLogo size={28} />
        </div>
        {!collapsed && (
          <div className="overflow-hidden">
            <span className="text-base font-semibold text-sidebar-foreground whitespace-nowrap tracking-tight">Finlynq</span>
            <p className="text-[10px] text-sidebar-foreground/50 leading-none whitespace-nowrap">{t("tagline")}</p>
          </div>
        )}
      </Link>

      {/* Nav groups */}
      <div className="flex-1 px-2 space-y-1 overflow-y-auto">
        {navGroups.map((group) => {
          const visibleItems = group.items.filter((item) => devMode || item.mode !== "dev");
          if (visibleItems.length === 0) return null;
          return (
          <div key={group.label || "top"}>
            {group.label && !collapsed && (
              <button
                onClick={() => toggleGroup(group.label)}
                className="flex items-center w-full px-3 mb-1 mt-5 text-[10px] font-semibold uppercase tracking-widest text-sidebar-foreground/30 hover:text-sidebar-foreground/50 transition-colors"
              >
                <ChevronDown
                  className={cn(
                    "h-3 w-3 me-1 transition-transform duration-200",
                    !openGroups[group.label] && "-rotate-90"
                  )}
                />
                {t(`groups.${group.label}`)}
              </button>
            )}
            {collapsed && group.label && (
              <div className="mx-auto my-2 w-6 border-t border-sidebar-border" />
            )}
            {(collapsed || !group.label || openGroups[group.label]) &&
              visibleItems.map((item) => renderLink(item, !collapsed))}
          </div>
          );
        })}
      </div>

      {/* Bottom section */}
      <div className="px-2 pb-3 pt-2 border-t border-sidebar-border/50 space-y-0.5">
        {toolLinks.filter((item) => (devMode || item.mode !== "dev") && (!item.href.startsWith("/admin") || isAdmin)).map((item) => renderLink(item, !collapsed))}
        <button
          onClick={() => setFeedbackOpen(true)}
          title={collapsed ? t("sendFeedback") : undefined}
          className={cn(
            "group/link relative flex items-center gap-3 rounded-lg text-[13px] font-medium transition-all duration-200 w-full",
            collapsed ? "px-0 py-2 justify-center" : "px-3 py-2",
            "text-sidebar-foreground/50 hover:bg-white/[0.05] hover:text-sidebar-foreground"
          )}
        >
          <MessageCircle className="h-[18px] w-[18px] shrink-0 text-sidebar-foreground/40 group-hover/link:text-sidebar-foreground/70 group-hover/link:scale-110 transition-all duration-200" />
          {!collapsed && <span className="truncate">{t("sendFeedback")}</span>}
        </button>
        <button
          onClick={handleSignOut}
          title={collapsed ? t("signOut") : undefined}
          className={cn(
            "group/link relative flex items-center gap-3 rounded-lg text-[13px] font-medium transition-all duration-200 w-full",
            collapsed ? "px-0 py-2 justify-center" : "px-3 py-2",
            "text-sidebar-foreground/50 hover:bg-white/[0.05] hover:text-sidebar-foreground"
          )}
        >
          <LogOut className="h-[18px] w-[18px] shrink-0 text-sidebar-foreground/40 group-hover/link:text-sidebar-foreground/70 group-hover/link:scale-110 transition-all duration-200" />
          {!collapsed && <span className="truncate">{t("signOut")}</span>}
        </button>
        <div className={cn("flex items-center mt-2", collapsed ? "justify-center" : "justify-between px-1")}>
          <ThemeToggle />
          <button
            onClick={toggleCollapsed}
            className="p-1.5 rounded-lg text-sidebar-foreground/40 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 transition-all duration-200 hover:scale-110"
            aria-label={collapsed ? t("expandSidebar") : t("collapseSidebar")}
            title={collapsed ? t("expandSidebar") : t("collapseSidebar")}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </nav>
  );

  // Mobile bottom bar
  const mobileBar = (
    <nav aria-label={t("mobileNavigation")} className="md:hidden fixed bottom-0 start-0 end-0 z-50 bg-sidebar border-t border-sidebar-border">
      <div className="flex items-center justify-around h-14">
        {mobileBarItems.map((item) => {
          const isActive = pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center gap-0.5 py-1 px-3 text-[10px] font-medium transition-colors",
                isActive ? "text-sidebar-primary" : "text-sidebar-foreground/50"
              )}
            >
              <item.icon className={cn("h-5 w-5", isActive && item.color)} />
              {t(`items.${item.label}`)}
            </Link>
          );
        })}
        <button
          onClick={() => setMobileOpen(!mobileOpen)}
          aria-expanded={mobileOpen}
          aria-label={t("showAllPages")}
          className={cn(
            "flex flex-col items-center gap-0.5 py-1 px-3 text-[10px] font-medium transition-colors",
            mobileOpen ? "text-sidebar-primary" : "text-sidebar-foreground/50"
          )}
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <MoreHorizontal className="h-5 w-5" />}
          {t("more")}
        </button>
      </div>
    </nav>
  );

  // Mobile slide-up panel (all pages + sign out)
  const mobilePanel = mobileOpen && (
    <div className="md:hidden fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      <div className="absolute bottom-14 start-0 end-0 bg-sidebar border-t border-sidebar-border rounded-t-xl max-h-[70vh] overflow-y-auto p-4 space-y-1 animate-in slide-in-from-bottom duration-200">
        <div className="flex items-center justify-between mb-3">
          <span className="text-sm font-semibold text-sidebar-foreground">{t("allPages")}</span>
          <ThemeToggle />
        </div>
        {allFlatItems
          .filter((item) => !mobileBarItems.some((m) => m.href === item.href))
          .filter((item) => devMode || item.mode !== "dev")
          .filter((item) => !item.href.startsWith("/admin") || isAdmin)
          .map((item) => renderLink(item, true))}
        <button
          onClick={() => { setMobileOpen(false); setFeedbackOpen(true); }}
          className="group/link relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-sidebar-foreground/50 hover:bg-white/[0.05] hover:text-sidebar-foreground transition-all duration-200 w-full"
        >
          <MessageCircle className="h-[18px] w-[18px] shrink-0 text-sidebar-foreground/40 group-hover/link:text-sidebar-foreground/70 transition-all duration-200" />
          <span className="truncate">{t("sendFeedback")}</span>
        </button>
        <button
          onClick={() => { setMobileOpen(false); handleSignOut(); }}
          className="group/link relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-sidebar-foreground/50 hover:bg-white/[0.05] hover:text-sidebar-foreground transition-all duration-200 w-full"
        >
          <LogOut className="h-[18px] w-[18px] shrink-0 text-sidebar-foreground/40 group-hover/link:text-sidebar-foreground/70 transition-all duration-200" />
          <span className="truncate">{t("signOut")}</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {sidebar}
      {mobileBar}
      {mobilePanel}
      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    </>
  );
}
