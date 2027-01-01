import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS, MCP_SERVER_VERSION } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "Firefly III MCP server & alternative: Finlynq vs Firefly III",
  description: `Finlynq vs Firefly III: two AGPL v3 PFMs. Firefly is double-entry accounting; Finlynq adds a first-party MCP server (${MCP_TOOL_COUNTS.http} tools) and envelope encryption.`,
  alternates: {
    canonical: "/vs/firefly-iii",
  },
  openGraph: {
    title:
      "Finlynq vs Firefly III: open-source personal finance with first-party MCP",
    description: `Two AGPL v3 self-hostable PFMs, compared. Firefly III: long-running double-entry, bank sync through outside providers, no first-party MCP. Finlynq: first-party MCP server with ${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio tools, per-user envelope encryption, native investment tracking, direct bank connections, and native iOS + Android apps.`,
    url: "/vs/firefly-iii",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title:
      "Finlynq vs Firefly III: open-source personal finance with first-party MCP",
    description: `AGPL v3 self-hostable PFMs compared. Firefly III's double-entry model and rule engine vs Finlynq's first-party MCP (${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio), per-user envelope encryption, direct bank connections, and native iOS + Android apps.`,
  },
};

const content: VsPageContent = {
  competitorName: "Firefly III",
  slug: "firefly-iii",
  tagline: (
    <>
      Firefly III is the canonical open-source self-hosted PFM: on
      GitHub since 2014, AGPL v3, 25k+ stars, 34M+ Docker pulls, and a deep double-entry
      accounting model. Finlynq is also AGPL v3 and self-hostable, but it&apos;s
      built around a first-party MCP server and per-user encryption rather than a
      double-entry ledger. They serve overlapping but distinct audiences.
    </>
  ),
  whenCompetitor: [
    <>
      <strong className="text-foreground">
        You want a double-entry model.
      </strong>{" "}
      Every Firefly III transaction is a transfer between two accounts (asset /
      expense / revenue / liability), so money always comes from somewhere and goes
      somewhere. Its own docs warn that it doesn&apos;t follow every accounting
      convention. Finlynq is
      single-entry with derived transfer pairs (<code>link_id</code>), which is
      lighter but doesn&apos;t enforce balance.
    </>,
    <>
      <strong className="text-foreground">
        You want a battle-tested rule engine.
      </strong>{" "}
      Firefly III&apos;s rule groups, triggers, actions, and {`"`}replay over
      historical transactions{`"`} UX are more mature than Finlynq&apos;s
      auto-categorize rules.
    </>,
    <>
      <strong className="text-foreground">
        You&apos;re in Europe and want open-banking sync.
      </strong>{" "}
      Firefly III&apos;s Data Importer works with Enable Banking, which covers
      2,500+ banks in 29 European countries and has a free mode for your own
      accounts. It also supports SimpleFIN and Lunch Flow. GoCardless still
      works for people who already have an account there. Finlynq now offers
      direct bank connections (auto-sync) too, but its institution coverage in
      Europe is narrower.
    </>,
    <>
      <strong className="text-foreground">
        You want the largest, longest-running OSS PFM community.
      </strong>{" "}
      25k+ GitHub stars, 34M+ Docker pulls, and more than 180 code
      contributors. Finlynq is brand new by comparison.
    </>,
    <>
      <strong className="text-foreground">
        You want multi-user on one instance.
      </strong>{" "}
      Firefly III supports any number of users on one deployment, each with
      fully separate books. Finlynq is built for one person per account, with
      nothing shared between them.
    </>,
    <>
      <strong className="text-foreground">
        You prefer PHP/Laravel + LAMP hosting.
      </strong>{" "}
      Firefly III runs on a regular PHP server (PHP 8.5 or later). Finlynq&apos;s Node +
      PostgreSQL stack is heavier.
    </>,
  ],
  whenFinlynq: [
    <>
      <strong className="text-foreground">
        You want a first-party MCP server.
      </strong>{" "}
      Finlynq ships <strong className="text-foreground">{MCP_TOOL_COUNTS.http} HTTP and {MCP_TOOL_COUNTS.stdio} stdio</strong>{" "}
      MCP tools built and maintained by the project, with OAuth 2.1 + Dynamic
      Client Registration, Bearer API keys, and stdio transports. Firefly III
      has <strong className="text-foreground">no first-party MCP server</strong>:{" "}
      its maintainer closed{" "}
      <a
        href="https://github.com/firefly-iii/firefly-iii/issues/9753"
        target="_blank"
        rel="noreferrer noopener"
        className="underline underline-offset-2 hover:text-primary"
      >
        issue #9753
      </a>{" "}
      ({`"`}LLM integration for auto-categorization & advanced reporting{`"`})
      with no plan to add one, and the project&apos;s FAQ answers {`"`}Will you
      add AI to Firefly III?{`"`} with a short no. Several community-built MCP
      servers call Firefly III&apos;s REST API, and its docs list some of them.
      They are third-party projects and aren&apos;t part of the app.
    </>,
    <>
      <strong className="text-foreground">
        You want per-user envelope encryption of names, payees, notes, and
        tags.
      </strong>{" "}
      Finlynq wraps a per-user DEK with a scrypt-derived KEK keyed off your
      password (AES-256-GCM with a <code>v1:</code> envelope). Even the operator
      can&apos;t read your transaction notes, payees, tags, or display names.
      Firefly III&apos;s docs say its database is not encrypted and suggest
      disk encryption instead.
    </>,
    <>
      <strong className="text-foreground">
        You want native investment / portfolio tracking.
      </strong>{" "}
      Finlynq has cost basis, dividends, FX-aware aggregation across accounts,
      and per-currency cost-basis bucketing. Firefly III&apos;s docs say you can&apos;t manage stocks or a portfolio
      with it, and point to Portfolio Performance.
    </>,
    <>
      <strong className="text-foreground">
        You want a managed cloud option.
      </strong>{" "}
      Finlynq has both a free Docker self-host path and{" "}
      <code>finlynq.com/cloud</code> (same features). The Firefly III project
      runs no hosted version, though its docs list companies that will host it
      for you.
    </>,
    <>
      <strong className="text-foreground">
        You want a modern App Router UI.
      </strong>{" "}
      Finlynq is Next.js 16 + Tailwind + shadcn/ui v4. Firefly III is
      server-rendered Laravel Blade with progressively enhanced JS:
      boring-stable, but visibly older.
    </>,
    <>
      <strong className="text-foreground">
        You want phone apps from the project itself.
      </strong>{" "}
      Finlynq ships its own iOS and Android apps. Firefly III has no official
      app, but its docs list several made by other people, for both iPhone and
      Android.
    </>,
  ],
  comparisonRows: [
    {
      label: "License",
      finlynq: "AGPL v3",
      competitor: "AGPL v3",
    },
    {
      label: "Started",
      finlynq: "2026",
      competitor: "On GitHub since 2014",
    },
    {
      label: "GitHub stars",
      finlynq: "New project",
      competitor: "25k+",
    },
    {
      label: "Docker pulls",
      finlynq: "New project",
      competitor: (
        <>
          34M+ on <code>fireflyiii/core</code>
        </>
      ),
    },
    {
      label: "Hosting",
      finlynq: "Self-host (Docker + PostgreSQL) or managed cloud",
      competitor: "Self-host (Docker or a PHP server); third-party hosting available, none run by the project",
    },
    {
      label: "Pricing",
      finlynq: "Donation-based; same features on self-host and managed cloud",
      competitor: "Donation-based (GitHub Sponsors, Patreon)",
    },
    {
      label: "First-party MCP server",
      finlynq: (
        <>
          Yes,{" "}
          <strong className="text-foreground">{MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio} stdio</strong> tools,
          v{MCP_SERVER_VERSION}
        </>
      ),
      competitor: (
        <>
          No, maintainer-declined (
          <a
            href="https://github.com/firefly-iii/firefly-iii/issues/9753"
            target="_blank"
            rel="noreferrer noopener"
            className="underline underline-offset-2 hover:text-primary"
          >
            #9753
          </a>
          )
        </>
      ),
    },
    {
      label: "Community MCP wrappers",
      finlynq: "n/a (first-party)",
      competitor: (
        <>
          Several, all unofficial, including{" "}
          <code>etnperlong/firefly-iii-mcp</code> and{" "}
          <code>daften/fireflyiii-mcp</code>
        </>
      ),
    },
    {
      label: "MCP auth",
      finlynq: (
        <>
          OAuth 2.1 + DCR, Bearer API key (<code>pf_*</code>), or stdio
        </>
      ),
      competitor: "Community servers use a Firefly Personal Access Token; some support OAuth 2.0",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, full surface mirrored from MCP",
      competitor: "Yes: covers almost the whole app; OAuth 2 + PAT",
    },
    {
      label: "Accounting model",
      finlynq: (
        <>
          Single-entry with server-minted transfer-pair <code>link_id</code>s
        </>
      ),
      competitor:
        "Double-entry (every txn is asset↔expense / asset↔asset etc.)",
    },
    {
      label: "Multi-currency",
      finlynq: "Native, with per-currency cost-basis bucketing",
      competitor: "Native; per-account currency + stored FX rate per txn",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Cost basis, dividends, FX-aware aggregation across accounts",
      competitor:
        "Not natively supported; community workaround via asset accounts",
    },
    {
      label: "Bank sync",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX / QFX import and a connector framework. Narrower institution coverage in Europe.",
      competitor:
        "Data Importer: CSV and CAMT.052/053 files, Enable Banking (Europe), SimpleFIN, Lunch Flow; GoCardless for existing accounts only",
    },
    {
      label: "Rule engine",
      finlynq: "Auto-categorize rules (match field / type / value)",
      competitor:
        "Rule groups, triggers, actions, replay over history; deeper",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption (AES-256-GCM, scrypt-derived KEK from password). Names, payees, notes, and tags are encrypted; amounts and dates are not.",
      competitor:
        "None in the app; its docs recommend disk encryption",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor: "Yes: unlimited users with separate books; sharing one set of books is not supported yet",
    },
    {
      label: "Native mobile app",
      finlynq: "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor: "No official app; third-party iPhone and Android apps exist",
    },
    {
      label: "Localization",
      finlynq: "19 languages (18 of them in beta)",
      competitor: "Widely translated; strong i18n (EU origin)",
    },
    {
      label: "Stack",
      finlynq: "Next.js 16, TypeScript, Drizzle, PostgreSQL",
      competitor:
        "Laravel (PHP 8.5), Blade + Vue 3, MySQL/MariaDB/PostgreSQL/SQLite",
    },
    {
      label: "Anthropic Connectors Directory",
      finlynq: "Listed since 2026-12-17",
      competitor: "Not listed",
    },
  ],
  migrationSteps: [
    <>
      <strong className="text-foreground">Export transactions.</strong> Open{" "}
      <code>/export</code> in your Firefly III and download the CSV of all your
      transactions, or hit the{" "}
      <code>/api/v1/transactions</code> endpoint with a Personal Access Token
      and a paginated date range.
    </>,
    <>
      <strong className="text-foreground">
        Flatten double-entry pairs into single-entry.
      </strong>{" "}
      Each Firefly III double-entry transaction becomes one row in Finlynq with
      a signed amount. Transfers between two of your asset accounts will land
      in Finlynq&apos;s staging UI; mark them as transfer pairs on{" "}
      <code>/import/pending</code> and Finlynq mints a server-side{" "}
      <code>link_id</code>.
    </>,
    <>
      <strong className="text-foreground">Import into Finlynq.</strong> Upload
      the CSV at <code>/import/reconcile</code>. The unified staging pipeline
      lets you review, edit, and approve every row; multi-currency,
      transfer-pair detection, and dedup are built in.
    </>,
    <>
      <strong className="text-foreground">Re-create your rules.</strong>{" "}
      Firefly III&apos;s rule groups don&apos;t auto-import. Use Finlynq&apos;s{" "}
      rules page or the <code>manage_rules</code> MCP tool to re-author your
      most-used rules. Conditions and actions map well to Firefly III&apos;s
      simpler triggers and actions.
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
      q: "Does Firefly III have an MCP server?",
      a: `Not a first-party one. The feature request was closed without plans to ship, so AI access comes from community wrappers (etnperlong/firefly-iii-mcp, daften/fireflyiii-mcp, and others) that sit on Firefly's REST API as third-party projects. Finlynq's MCP server is first-party: ${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio tools maintained in the same repo as the app.`,
    },
    {
      q: "Isn't Firefly III strictly better since it's older and more popular?",
      a: (
        <>
          For double-entry budgeting with European banks, often yes. Firefly III
          has more than a decade of polish, a deep rule engine, bank sync
          through several providers, and multi-user support.
          Finlynq is built for a different slot: AI-native users who want a
          first-party MCP server, encrypted names, payees, and notes, and
          native investment tracking. We pick different fights.
        </>
      ),
    },
    {
      q: "Why doesn't Firefly III just add MCP?",
      a: (
        <>
          The maintainer (JC5) closed the LLM-integration request without plans
          to ship it (
          <a
            href="https://github.com/firefly-iii/firefly-iii/issues/9753"
            target="_blank"
            rel="noreferrer noopener"
            className="underline underline-offset-2 hover:text-primary"
          >
            issue #9753
          </a>
          ). That&apos;s a legitimate product call. Firefly III&apos;s identity
          is opinionated double-entry accounting, not AI. The REST API is open to anyone, so several community MCP servers exist.
          They are separate projects that you install and run yourself.
        </>
      ),
    },
    {
      q: "Are the community MCP wrappers for Firefly III as good as Finlynq's MCP?",
      a: (
        <>
          Some are thorough. One listed in Firefly III&apos;s docs has more than
          130 tools, and another can preview every write before it runs. The difference is who maintains them: they are external
          programs calling Firefly III&apos;s REST API, not part of the project,
          and they can&apos;t add encryption that Firefly III doesn&apos;t have. Finlynq&apos;s MCP is
          part of the project ({MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio} stdio tools at v{MCP_SERVER_VERSION}, the canonical{" "}
          <code>{`{ success: true, data: <T> }`}</code> envelope, tool
          annotations for the Anthropic Connectors Directory, per-user
          encryption all the way through).
        </>
      ),
    },
    {
      q: "Does Firefly III have better bank-sync than Finlynq?",
      a: (
        <>
          In Europe, yes: its Data Importer works with Enable Banking, which
          covers 2,500+ banks in 29 countries. It also supports SimpleFIN and
          Lunch Flow. GoCardless, long the usual choice, now works only for
          people who already have an account. Finlynq now offers direct bank connections (auto-sync) of
          its own, in addition to file / CSV / OFX / QFX and email import, so
          transactions can flow in automatically, but its
          institution coverage in Europe is narrower. Connecting a bank keeps your
          credentials with a third-party aggregator, never Finlynq&apos;s
          servers, and manual import is always available.
        </>
      ),
    },
    {
      q: "Does Finlynq do double-entry?",
      a: (
        <>
          No. Finlynq is single-entry: every transaction has one signed amount
          on one account. Transfer pairs are modelled as two rows linked by a
          server-minted <code>link_id</code> with a four-check invariant
          (link_id present, sole sibling, both <code>type=&apos;R&apos;</code>,
          different accounts). That&apos;s enough for the workflows Finlynq
          targets, but it&apos;s not accountant-grade. If you want a
          balance-enforcing ledger, hledger or Beancount is the better tool, and
          Firefly III gets you closer than Finlynq does.
        </>
      ),
    },
    {
      q: "How do the encryption stories compare?",
      a: (
        <>
          Firefly III stores names, payees, notes, and tags as plaintext
          columns and relies on the operator&apos;s database-at-rest encryption
          (whatever the operator configured). Finlynq encrypts those fields at
          the application layer with a per-user DEK that&apos;s wrapped by a
          scrypt-derived KEK keyed off the user&apos;s password (peppered with{" "}
          <code>PF_PEPPER</code>). Even with full DB access, the operator
          can&apos;t read those fields. Amounts and dates are not encrypted.
          The trade-off: lose your Finlynq
          password without a backup → those fields are unrecoverable. Firefly
          III is simpler operationally, Finlynq is stronger structurally.
        </>
      ),
    },
    {
      q: "Can I run both?",
      a: (
        <>
          Yes, plenty of people do. Firefly III is a great primary ledger;
          Finlynq can be a parallel system for users who want an MCP-driven
          copy of their data in a Postgres they control, with envelope
          encryption and native investment tracking. Finlynq now has direct
          bank connections of its own, though Firefly III&apos;s coverage is
          broader in Europe, so this remains a reasonable hybrid.
        </>
      ),
    },
  ],
  sources: [
    {
      label: "Firefly III on GitHub",
      href: "https://github.com/firefly-iii/firefly-iii",
      note: "25.6k stars, AGPL v3, checked 2026-12-31",
    },
    {
      label: "Firefly III Docker image",
      href: "https://hub.docker.com/r/fireflyiii/core",
      note: "34M+ pulls, checked 2026-12-31",
    },
    {
      label: "Firefly III docs: data providers",
      href: "https://docs.firefly-iii.org/how-to/data-importer/import/third-party-providers/",
      note: "bank sync options and GoCardless status, fetched 2026-12-31",
    },
    {
      label: "Firefly III docs: security",
      href: "https://docs.firefly-iii.org/explanation/more-information/security/",
      note: "no encryption at rest, fetched 2026-12-31",
    },
    {
      label: "Firefly III docs: what Firefly III isn't",
      href: "https://docs.firefly-iii.org/explanation/more-information/what-its-not/",
      note: "no portfolio management, fetched 2026-12-31",
    },
    {
      label: "Firefly III docs: general FAQ",
      href: "https://docs.firefly-iii.org/references/faq/firefly-iii/general/",
      note: "AI and double-entry answers, fetched 2026-12-31",
    },
    {
      label: "Firefly III docs: third-party apps",
      href: "https://docs.firefly-iii.org/references/firefly-iii/third-parties/apps/",
      note: "community mobile apps and MCP servers, fetched 2026-12-31",
    },
    {
      label: "Firefly III #9753: LLM integration request",
      href: "https://github.com/firefly-iii/firefly-iii/issues/9753",
      note: "closed without plans to ship",
    },
    {
      label: "etnperlong/firefly-iii-mcp",
      href: "https://github.com/etnperlong/firefly-iii-mcp",
      note: "community MCP wrapper (TypeScript)",
    },
    {
      label: "daften/fireflyiii-mcp",
      href: "https://github.com/daften/fireflyiii-mcp",
      note: "community MCP server (TypeScript)",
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
  lastUpdated: "2026-12-31",
};

export default function VsFireflyIiiPage() {
  return <VsPage content={content} />;
}
