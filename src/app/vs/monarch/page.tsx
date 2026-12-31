import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS, MCP_SERVER_VERSION } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "Monarch Money MCP & open-source alternative: Finlynq vs Monarch",
  description: `Does Monarch Money have an MCP server or public API? Not an official one. Finlynq is the open-source Monarch alternative with a first-party MCP server (${MCP_TOOL_COUNTS.http} tools).`,
  alternates: {
    canonical: "/vs/monarch",
  },
  openGraph: {
    title: "Monarch Money MCP & open-source alternative: Finlynq vs Monarch",
    description: `Two AI-native PFMs, compared. Monarch: closed-source SaaS, $99/yr, Plaid bank sync, household plan. Finlynq: AGPL v3, self-hostable, ${MCP_TOOL_COUNTS.http} MCP tools, per-user envelope encryption, direct bank connections (auto-sync) plus file/CSV/OFX import, RRSP/TFSA tracking.`,
    url: "/vs/monarch",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Monarch Money MCP & open-source alternative: Finlynq vs Monarch",
    description: `Open-source self-hostable PFM with ${MCP_TOOL_COUNTS.http} MCP tools and per-user envelope encryption, compared with Monarch Money's closed SaaS.`,
  },
};

const content: VsPageContent = {
  competitorName: "Monarch Money",
  slug: "monarch",
  tagline: (
    <>
      Monarch is the polished hosted SaaS that picked up most of Mint&apos;s
      audience after the 2024 shutdown. Finlynq is the open-source,
      self-hostable, AI-native alternative. You get the same MCP-driven
      workflows Monarch is now building, but with your data on your own
      hardware and your encryption keys derived from your password.
    </>
  ),
  whenCompetitor: [
    <>
      <strong className="text-foreground">
        You want zero-config bank sync across thousands of US institutions.
      </strong>{" "}
      Monarch&apos;s Plaid + MX + Finicity aggregator coverage is the category
      benchmark. Finlynq now supports direct bank connections (auto-sync) in
      addition to file / email / CSV / OFX import, but with narrower institution
      coverage than Plaid, and with SnapTrade brokerage integration on the
      roadmap.
    </>,
    <>
      <strong className="text-foreground">
        You want a polished native iOS and Android app.
      </strong>{" "}
      Monarch&apos;s mobile apps are mature with receipt scanning, push
      notifications, and quick add. Finlynq ships native iOS and Android
      apps (App Store and Google Play) for Dashboard, Transactions, Import,
      Budgets, and Settings.
    </>,
    <>
      <strong className="text-foreground">
        You want shared household / couples finances built in.
      </strong>{" "}
      Monarch&apos;s two-person household plan with collaborative budgets,
      shared net worth, and partner-level visibility is a category-leading
      feature. Finlynq is single-user today.
    </>,
    <>
      <strong className="text-foreground">
        You want a fully-staffed support team.
      </strong>{" "}
      Monarch has live chat and a dedicated customer-success org. Finlynq is
      community-supported via GitHub issues and a Discord.
    </>,
    <>
      <strong className="text-foreground">
        You don&apos;t want to think about Postgres, Docker, encryption keys, or
        password recovery.
      </strong>{" "}
      Monarch is hosted; that&apos;s the whole pitch. Finlynq also has a hosted
      option at <code>finlynq.com/cloud</code>, but the project&apos;s center of
      gravity is self-host.
    </>,
  ],
  whenFinlynq: [
    <>
      <strong className="text-foreground">You want the source code.</strong>{" "}
      Finlynq is AGPL v3 and it&apos;s all on GitHub. Monarch is closed-source,
      so you can&apos;t audit the categorization rules, the AI features, the
      encryption claims, or what data leaves your account.
    </>,
    <>
      <strong className="text-foreground">You want to self-host.</strong>{" "}
      Finlynq runs on your hardware via Docker + PostgreSQL with the same
      feature set as the managed cloud. Monarch cannot be self-hosted at any
      price.
    </>,
    <>
      <strong className="text-foreground">
        You want per-user encryption with keys derived from your password.
      </strong>{" "}
      Finlynq&apos;s envelope encryption (AES-256-GCM with scrypt-derived KEK)
      means even the operator cannot read your transaction notes, payees, tags,
      or display names on the 6 in-scope tables. Monarch&apos;s {`"`}AES-256 at
      rest{`"`} is a blanket infrastructure claim; the operator holds the keys.
    </>,
    <>
      <strong className="text-foreground">
        You want a first-party MCP server with {MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio} stdio tools.
      </strong>{" "}
      Finlynq ships MCP as a core feature, not a bolt-on: OAuth 2.1 + DCR,
      Bearer API keys, stdio, all the transports. Monarch did add an MCP server
      in 2026, but Finlynq&apos;s surface is 3× larger and was built from day one
      for AI assistants instead of retrofitted onto a consumer SaaS.
    </>,
    <>
      <strong className="text-foreground">
        You want Canadian tax accounts done right.
      </strong>{" "}
      Finlynq&apos;s <code>tax-optimizer.ts</code> ships RRSP / TFSA / RESP
      contribution-room tracking with CRA-published limits and asset-location
      advice (bonds in RRSP, stocks in TFSA). Monarch is US-tax-account-centric.
    </>,
    <>
      <strong className="text-foreground">
        You&apos;re paying ~$100/year and would rather not.
      </strong>{" "}
      Monarch is $14.99/month or $99.99/year. Finlynq is donation-based, and
      you get the same features whether you self-host for free or use the hosted
      cloud.
    </>,
    <>
      <strong className="text-foreground">
        You want to own your data on the day Monarch raises a new round, pivots,
        or shuts down.
      </strong>{" "}
      With Finlynq, you do.
    </>,
  ],
  comparisonRows: [
    {
      label: "License",
      finlynq: "AGPL v3",
      competitor: "Closed source",
    },
    {
      label: "Hosting",
      finlynq: "Self-host (Docker + PostgreSQL) or managed cloud",
      competitor: "Hosted SaaS only",
    },
    {
      label: "Pricing",
      finlynq: "Donation-based; same features either way",
      competitor: "$14.99/mo or $99.99/yr (after 7-day trial)",
    },
    {
      label: "First-party MCP",
      finlynq: (
        <>
          Yes,{" "}
          <strong className="text-foreground">{MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio} stdio</strong> tools,
          v{MCP_SERVER_VERSION}
        </>
      ),
      competitor: "Yes, Monarch MCP server (added 2026, smaller surface)",
    },
    {
      label: "MCP auth",
      finlynq: "OAuth 2.1 + DCR, Bearer API key, or stdio",
      competitor: "OAuth-scoped permissions",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, the full surface is mirrored from MCP",
      competitor: "Limited public API",
    },
    {
      label: "Bank sync (US)",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX import. Narrower institution coverage than Plaid.",
      competitor: "Plaid + MX + Finicity, full aggregator coverage",
    },
    {
      label: "Bank sync (Canada)",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX import. Narrower institution coverage than Plaid; SnapTrade brokerage on roadmap.",
      competitor: "Limited; Plaid Canada coverage is partial",
    },
    {
      label: "Native mobile app",
      finlynq:
        "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor: "iOS + Android (mature)",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor:
        "Yes, two-person household plan with shared budgets + net worth",
    },
    {
      label: "In-app AI chat",
      finlynq: "Yes, built into the UI, no MCP client setup required",
      competitor: "Yes, AI assistant added in 2025",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption: AES-256-GCM with scrypt-derived KEK. Operator cannot decrypt user-scoped fields.",
      competitor: `"AES-256 at rest", but Monarch holds the keys`,
    },
    {
      label: "Cash-flow forecasting",
      finlynq: "Yes, projects 30/60/90 days from recurring transactions",
      competitor: "Yes, a flagship feature",
    },
    {
      label: "Spending anomaly detection",
      finlynq: "Yes, flags categories 30%+ above the 3-month average",
      competitor: "Yes, weekly recap",
    },
    {
      label: "Net-worth tracking",
      finlynq: "Yes",
      competitor: "Yes",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Cost basis (lot-tracked), dividends, FX-aware aggregation, RRSP/TFSA/RESP contribution-room tracking",
      competitor:
        "Holdings + performance via aggregators; US-centric tax accounts",
    },
    {
      label: "Canadian tax accounts",
      finlynq:
        "RRSP, TFSA, RESP via contribution_room table + tax-optimizer.ts with CRA limits",
      competitor: "Limited; US-centric",
    },
    {
      label: "Multi-currency",
      finlynq:
        "Native, with per-currency cost-basis bucketing and historical FX lookups",
      competitor: "Limited multi-currency support",
    },
    {
      label: "Funding",
      finlynq: "Bootstrapped, donations",
      competitor: "$9.4M Series A (Accel, ~2023)",
    },
    {
      label: "Revenue model",
      finlynq: "Donations",
      competitor: "Subscriptions",
    },
  ],
  migrationSteps: [
    <>
      <strong className="text-foreground">
        Export your Monarch transactions.
      </strong>{" "}
      Monarch supports CSV export from the web app (Settings → Data → Export).
      Multi-account exports are one CSV per account.
    </>,
    <>
      <strong className="text-foreground">Import into Finlynq.</strong> Upload
      each CSV at <code>/import/reconcile</code>. The staging-review pipeline
      handles multi-currency, transfer-pair detection, and dedup. Approve once
      you&apos;ve reviewed.
    </>,
    <>
      <strong className="text-foreground">Re-create your budgets.</strong>{" "}
      Monarch&apos;s budget categories don&apos;t auto-import. Use
      Finlynq&apos;s budget UI (or the <code>set_budget</code> MCP tool) to
      re-author your most-used categories.
    </>,
    <>
      <strong className="text-foreground">
        Re-create your auto-categorize rules.
      </strong>{" "}
      Same story here: re-author them via the rules UI at{" "}
      <code>/settings/rules</code> or via the <code>create_rule</code> MCP tool.
    </>,
    <>
      <strong className="text-foreground">Hook up your AI client.</strong> Open
      Claude → Customize → Connectors and pick Finlynq from the list. OAuth
      handles the rest. Other MCP clients take the URL{" "}
      <code>https://finlynq.com/mcp</code>. For self-host, add your own
      deployment&apos;s <code>/mcp</code> URL as a custom connector.
    </>,
  ],
  faq: [
    {
      q: "Isn't Monarch obviously better? It has broader bank sync and household features Finlynq doesn't.",
      a: (
        <>
          Finlynq now has direct bank connections with auto-sync (plus native
          mobile apps), but Monarch&apos;s Plaid-based coverage is still broader
          across US institutions, and its two-person household plan has no
          Finlynq equivalent yet. If those are your top priorities, Monarch is
          the better default. Finlynq&apos;s audience is the people who
          specifically want open source, self-hosting, per-user encryption that
          excludes the operator, and a deeper MCP surface. Either way, when you
          connect a bank the login and credentials stay with a third-party
          aggregator, never Finlynq&apos;s servers, and manual import is always
          available.
        </>
      ),
    },
    {
      q: "Does Monarch Money have an MCP server?",
      a: (
        <>
          Not an official one. As of mid-2026 Monarch has shipped no
          first-party MCP server and no official developer API to build one
          on. What exists is a handful of community-built MCP servers layered
          on an unofficial, reverse-engineered client library; they work, but
          they need your actual Monarch email, password, and MFA secret, and
          the unofficial path can break without notice. Finlynq&apos;s MCP is
          first-party: {MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio}{" "}
          stdio tools at v{MCP_SERVER_VERSION}, with OAuth 2.1 + DCR instead
          of handing an AI tool your login credentials.
        </>
      ),
    },
    {
      q: "Does Monarch Money have a public API?",
      a: (
        <>
          No. Monarch publishes no official public API; the community
          libraries that exist reverse-engineer the private one, which is why
          every unofficial integration wants your real credentials and can
          break when Monarch changes something. Finlynq&apos;s full surface is
          available over REST with a Bearer API key, and mirrored over MCP.
        </>
      ),
    },
    {
      q: "Why would I trust an open-source PFM over a funded SaaS?",
      a: (
        <>
          That&apos;s the right question. Finlynq&apos;s answer: structural
          (AGPL means you can leave with all your code and data; encryption
          means even we can&apos;t read your transactions if you self-host;
          donation model means we can&apos;t be acquired and pivoted) rather
          than reputational. Monarch&apos;s answer is brand and capital. Pick
          the one whose argument you trust more.
        </>
      ),
    },
    {
      q: "Does Finlynq have couples / household support?",
      a: (
        <>
          Not yet. It&apos;s a tracked design item. The envelope-encryption
          model assumed a single user, so adding shared accounts is a real
          cryptographic design problem, not a quick toggle. If household is a
          hard requirement, Monarch is ahead until Finlynq ships it.
        </>
      ),
    },
    {
      q: "How does the AI experience compare?",
      a: (
        <>
          Both have in-app AI chat. The differentiation: Finlynq&apos;s MCP is
          exposed to <em>any</em> MCP-compatible client (Claude, Cursor,
          Windsurf, custom agents), so you can run the same queries from your
          preferred AI workflow. Monarch&apos;s AI is in-app only.
        </>
      ),
    },
    {
      q: "Can I run both?",
      a: (
        <>
          Yes, plenty of people do: Monarch for its broader bank sync and
          household features, Finlynq as a parallel system with encryption and
          MCP. Export from Monarch to CSV, then import into Finlynq for the data
          you want under your own control.
        </>
      ),
    },
  ],
  sources: [
    {
      label: "Monarch Money homepage",
      href: "https://www.monarchmoney.com/",
      note: "fetched 2026-05-27",
    },
    {
      label: "Monarch pricing",
      href: "https://www.monarchmoney.com/pricing",
      note: "$14.99/mo or $99.99/yr",
    },
    {
      label: "Finlynq on GitHub",
      href: "https://github.com/finlynq/finlynq",
      note: "AGPL v3 source",
    },
    {
      label: "Finlynq MCP guide",
      href: "/mcp-guide",
      note: "current tool counts + connect-to-Claude instructions",
    },
  ],
  lastUpdated: "2026-07-29",
};

export default function VsMonarchPage() {
  return <VsPage content={content} />;
}
