import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "YNAB MCP server & Linux alternative: Finlynq vs YNAB",
  description:
    "YNAB has its own MCP server and runs on Linux in a browser. Finlynq is the open-source, self-hostable alternative with investments and multi-currency.",
  alternates: { canonical: "/vs/ynab" },
  openGraph: {
    title: "YNAB MCP server & Linux alternative: Finlynq vs YNAB",
    description:
      "Open-source self-hostable PFM with investments, multi-currency, and per-user encryption, compared with YNAB's zero-based budgeting SaaS. Both have their own MCP server.",
    url: "/vs/ynab",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Finlynq vs YNAB",
    description:
      "Open-source, self-hostable, investments + multi-currency + per-user encryption, compared with YNAB.",
  },
};

const content: VsPageContent = {
  competitorName: "YNAB",
  slug: "ynab",
  tagline:
    "YNAB (You Need A Budget) is the gold-standard closed-source budgeting SaaS, built on a strict zero-based, give-every-dollar-a-job method. Finlynq is the open-source, self-hostable alternative for people who also want investment tracking, multi-currency, and encryption of names, payees, and notes, all with no subscription. Both have their own MCP server.",
  whenCompetitor: [
    "You want a proven, opinionated budgeting method with 20 years of content, books, and a strong community behind it. YNAB owns zero-based and envelope budgeting as a category; Finlynq doesn't push any one method.",
    "You want wider bank coverage out of the box: YNAB's Direct Import supports select US, Canadian, UK, and EU banks. Finlynq now offers direct bank connections too, but with narrower institution coverage.",
    "You want a polished native iOS / Android app with best-in-class quick-entry at the register. YNAB's mobile apps are mature and battle-tested.",
    "You want shared household budgeting baked right in, with up to six people on one subscription. Finlynq is single-user.",
    "You want a long-stable, well-documented public REST API that a whole community of tools already builds on.",
  ],
  whenFinlynq: [
    "You want the source code (AGPL v3, on GitHub) and the option to self-host. YNAB is closed-source, SaaS-only, with no self-host path at all.",
    "You want to stop paying a subscription. YNAB is $14.99/mo or $109/yr; Finlynq is donation-funded, with the same features on self-host and managed cloud.",
    "You want native investment and portfolio tracking: holdings, lot-tracked cost basis, dividends, performance. YNAB tracks investment account balances for net worth only, by design.",
    "You want multi-currency in one place. YNAB is single-currency per budget, so international and expat users end up running separate budgets and tracking FX on the side.",
    "You want per-user encryption where even the operator can't read your payees, notes, or names from the database. (Amounts and dates are not encrypted.) YNAB is a hosted SaaS that holds your data in a form it can read.",
    "You want an MCP server you can read, self-host, and connect to any client. YNAB runs its own official server too, with OAuth and a read-only option, but it is closed source and supports only Claude, ChatGPT, and Gemini today.",
  ],
  comparisonRows: [
    { label: "License", finlynq: "AGPL v3", competitor: "Closed source" },
    {
      label: "Hosting",
      finlynq: "Self-host (Docker + PostgreSQL) or managed cloud",
      competitor: "Hosted SaaS only (no self-host)",
    },
    {
      label: "First-party MCP",
      finlynq: `Yes, ${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio tools`,
      competitor:
        "Yes, an official server for Claude, ChatGPT, and Gemini",
    },
    {
      label: "MCP auth",
      finlynq: "OAuth 2.1 + DCR, Bearer API key, or stdio",
      competitor: "OAuth 2.0; you choose read-only or read and write",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, full surface mirrored from MCP",
      competitor: "Yes: official, documented, personal access token + OAuth 2.0",
    },
    {
      label: "Bank sync",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX / QFX import and a connector framework. Narrower institution coverage.",
      competitor:
        "Direct Import for select US, Canadian, UK, and EU banks; file import elsewhere",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption (AES-256-GCM, scrypt-derived KEK). Names, payees, notes, and tags are encrypted; amounts and dates are not.",
      competitor: "Operator-held (hosted SaaS); no per-user / zero-knowledge model",
    },
    {
      label: "Multi-currency",
      finlynq: "Native, per-currency cost basis, FX locked at trade date",
      competitor: "No: one budget is one currency",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Lot-tracked cost basis, dividends, FX-aware aggregation",
      competitor: "Balance-only for net worth; no holdings/cost-basis/dividends",
    },
    {
      label: "Native mobile app",
      finlynq: "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor: "Yes: iOS, Android, Apple Watch (best-in-class quick-entry)",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor: "Yes: up to six people on one subscription",
    },
    {
      label: "Pricing",
      finlynq: "Donation-based; same features on self-host and managed cloud",
      competitor: "$14.99/mo or $109/yr, plus tax; 34-day trial; free year for college students",
    },
    {
      label: "Funding / revenue model",
      finlynq: "Bootstrapped, donations",
      competitor: "Subscription revenue; describes itself as bootstrapped",
    },
  ],
  migrationSteps: [
    "Export your YNAB data. Use the CSV export from the web app, or pull transactions via the YNAB REST API with a personal access token.",
    "Import into Finlynq via the staging-review pipeline at /import/reconcile. Review and edit each row; multi-currency, transfer-pair detection, and dedup are all built in.",
    "Connect your AI client. In Claude, open Customize, then Connectors, and pick Finlynq from the list; other MCP clients take the URL https://finlynq.com/mcp (or your self-host /mcp URL). OAuth handles the rest.",
  ],
  faq: [
    {
      q: "Does Finlynq enforce zero-based budgeting like YNAB?",
      a: "No. Finlynq supports category budgets, but it isn't built around one opinionated method. If the give-every-dollar-a-job discipline is the whole reason you'd use YNAB, YNAB does that better.",
    },
    {
      q: "Can Finlynq sync my bank like YNAB does?",
      a: "Yes. Finlynq now offers direct bank connections, so transactions can flow in automatically, in addition to importing via CSV/OFX/QFX/PDF/email and a connector framework. YNAB's institution coverage is still broader, but Finlynq gives you the choice: connect a bank, or stay fully manual with CSV/OFX import, and either way your bank login stays with the aggregator, never Finlynq's servers. Brokerage sync (SnapTrade) is still on the roadmap.",
    },
    {
      q: "Why compare a free app to a paid one?",
      a: "The comparison isn't really about price. It's about source availability, self-hosting, who can read your data, and whether you get investments and multi-currency at all. Finlynq's argument is structural.",
    },
    {
      q: "Does Finlynq track investments? YNAB does not.",
      a: "Yes: holdings, lot-tracked cost basis, dividends, and FX-aware aggregation across accounts. This is one of the clearest gaps in YNAB.",
    },
    {
      q: "Can my household share a Finlynq budget like YNAB's family plan?",
      a: "Not yet. Finlynq is single-user today. YNAB's shared-budget pricing is genuinely strong for households.",
    },
    {
      q: "Does YNAB have an MCP server?",
      a: `Yes. YNAB runs an official MCP server for Claude, ChatGPT, and Gemini. You sign in with OAuth and choose read-only or read and write access, so you no longer need a community server and a personal access token. Finlynq's MCP server is first-party too: ${MCP_TOOL_COUNTS.http} HTTP tools with OAuth 2.1, open source, in the same repo as the app, and you can host it yourself.`,
    },
    {
      q: "Does YNAB run on Linux?",
      a: "In a browser, yes: today's YNAB is a web app, so it works fine on Linux. There is no native Linux desktop app, and the old YNAB 4 desktop era is long gone. What you cannot do is host YNAB yourself. If what you actually want is a budgeting app that lives on your own Linux box, Finlynq self-hosts with Docker and PostgreSQL.",
    },
  ],
  sources: [
    {
      label: "YNAB pricing",
      href: "https://www.ynab.com/pricing",
      note: "prices, trial, sharing, supported regions, one currency per plan, fetched 2026-12-31",
    },
    {
      label: "YNAB API documentation",
      href: "https://api.ynab.com/",
      note: "official PAT + OAuth 2.0 surface, fetched 2026-12-31",
    },
    {
      label: "YNAB help: YNAB's MCP Server",
      href: "https://support.ynab.com/en_us/mcp-S1wvNaXAMe",
      note: "official MCP server, fetched 2026-12-31",
    },
    {
      label: "Finlynq on GitHub",
      href: "https://github.com/finlynq/finlynq",
      note: "AGPL v3 source",
    },
  ],
  lastUpdated: "2026-12-31",
};

export default function VsYnabPage() {
  return <VsPage content={content} />;
}
