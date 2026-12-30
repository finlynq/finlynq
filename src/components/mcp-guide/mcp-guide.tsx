"use client";

import { useState, useEffect, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, XCircle, Copy, Terminal, Zap, Bot, Globe, Shield, Upload, Wand2, Radar, Landmark, Globe2, Scissors, Scale, Lightbulb, Briefcase, LifeBuoy } from "lucide-react";
import { AnalyticsConsent } from "@/components/analytics-consent";
import { SiteLink } from "@/components/site/site-link";
import { SiteTopBar } from "@/components/site/site-top-bar";
import { claudeListConnectsHere } from "@/lib/mcp/claude-directory";
import { ClaudeWebSteps } from "./claude-web-steps";
import { CopyButton } from "./copy-button";
import { Callout, ConfigBlock, Connected, Faq, Field, FieldList, Note, Step, guideTags } from "./guide-parts";

type ClientTab =
  | "claude-web"
  | "claude-desktop"
  | "chatgpt"
  | "gemini"
  | "cursor"
  | "cline"
  | "windsurf"
  | "custom";
type StatusState = "checking" | "connected" | "disconnected";

/** Sample questions: message keys under `site.guide.prompts`. */
const examplePrompts = [
  { category: "spending", prompt: "groceries" },
  { category: "spending", prompt: "topCategories" },
  { category: "budget", prompt: "budgetTrack" },
  { category: "budget", prompt: "budgetOver" },
  { category: "netWorth", prompt: "netWorthNow" },
  { category: "netWorth", prompt: "netWorthChange" },
  { category: "goals", prompt: "emergencyFund" },
  { category: "goals", prompt: "goalsFirst" },
  { category: "investments", prompt: "return" },
  { category: "insights", prompt: "unusual" },
  { category: "insights", prompt: "subscriptions" },
  { category: "cashFlow", prompt: "bills" },
] as const;

/** Capability groups: `key` = the texts under `site.guide.groups`. */
const toolGroups = [
  {
    key: "import",
    icon: Upload,
    tools: ["list_pending_uploads", "preview_import", "execute_import", "cancel_import"],
  },
  {
    key: "bulk",
    icon: Wand2,
    tools: [
      "preview_bulk_update",
      "execute_bulk_update",
      "preview_bulk_delete",
      "execute_bulk_delete",
      "preview_bulk_categorize",
      "execute_bulk_categorize",
    ],
  },
  {
    key: "subscriptions",
    icon: Radar,
    tools: [
      "list_subscriptions",
      "detect_subscriptions",
      "bulk_add_subscriptions",
      "add_subscription",
      "update_subscription",
      "delete_subscription",
      "get_subscription_summary",
    ],
  },
  {
    key: "loans",
    icon: Landmark,
    tools: [
      "list_loans",
      "add_loan",
      "update_loan",
      "delete_loan",
      "get_loan_amortization",
      "get_debt_payoff_plan",
    ],
  },
  {
    key: "fx",
    icon: Globe2,
    tools: [
      "get_fx_rate",
      "convert_amount",
      "list_fx_overrides",
      "set_fx_override",
      "delete_fx_override",
    ],
  },
  {
    key: "splits",
    icon: Scissors,
    tools: ["list_splits", "add_split", "update_split", "delete_split", "replace_splits"],
  },
  {
    key: "rules",
    icon: Scale,
    tools: [
      "list_rules",
      "create_rule",
      "update_rule",
      "delete_rule",
      "test_rule",
      "reorder_rules",
      "apply_rules_to_uncategorized",
    ],
  },
  {
    key: "portfolio",
    icon: Briefcase,
    tools: [
      "add_portfolio_holding",
      "update_portfolio_holding",
      "delete_portfolio_holding",
      "get_portfolio_analysis",
      "get_portfolio_performance",
      "analyze_holding",
      "trace_holding_quantity",
      "get_investment_insights",
    ],
  },
  {
    key: "accounts",
    icon: Landmark,
    tools: ["add_account", "update_account", "delete_account", "get_account_balances"],
  },
  {
    key: "suggest",
    icon: Lightbulb,
    tools: ["suggest_transaction_details"],
  },
  {
    key: "reads",
    icon: Bot,
    tools: [
      "get_account_balances",
      "get_net_worth",
      "search_transactions",
      "get_budget_summary",
      "get_spending_trends",
      "get_income_statement",
      "get_goals",
      "get_cash_flow_forecast",
      "get_recurring_transactions",
      "get_spotlight_items",
      "get_weekly_recap",
      "get_spending_anomalies",
      "get_financial_health_score",
      "get_categories",
      "finlynq_help",
    ],
  },
] as const;

/** Multi-step prompts: texts under `site.guide.flows`; the tool chain shows where the user confirms. */
const workedExamples = [
  { key: "import", flow: (you: string) => `list_pending_uploads → preview_import → ${you} → execute_import` },
  { key: "subscriptions", flow: (you: string) => `detect_subscriptions → ${you} → bulk_add_subscriptions` },
  { key: "refinance", flow: (_: string, each: string) => `list_loans → get_debt_payoff_plan × 2 ${each}` },
  { key: "uber", flow: (you: string) => `preview_bulk_categorize → ${you} → execute_bulk_categorize` },
] as const;

/** A plain underlined link inside a sentence. */
function textLink(href: string) {
  const external = href.startsWith("https:");
  return function TextLink(chunks: ReactNode) {
    return (
      <a
        href={href}
        className="underline underline-offset-2 hover:text-foreground"
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {chunks}
      </a>
    );
  };
}

/**
 * How to connect an AI assistant. One component for the public page in every
 * language and the in-app `/connect` page (`embedded`, no public chrome).
 */
export function McpGuide({ embedded = false }: { embedded?: boolean }) {
  const t = useTranslations("site.guide");
  const [activeTab, setActiveTab] = useState<ClientTab>("claude-web");
  const [status, setStatus] = useState<StatusState>("checking");
  const [serverUrl, setServerUrl] = useState("http://localhost:3000");
  // Before the browser says which site this is, show finlynq.com's steps.
  const [inClaudeList, setInClaudeList] = useState(true);

  useEffect(() => {
    setServerUrl(window.location.origin);
    setInClaudeList(claudeListConnectsHere(window.location.hostname));
    fetch("/api/healthz")
      .then((r) => setStatus(r.ok ? "connected" : "disconnected"))
      .catch(() => setStatus("disconnected"));
  }, []);

  const mcpUrl = `${serverUrl}/api/mcp`;

  // Config snippets always use a placeholder; users copy their actual key from the section above
  const httpConfig = JSON.stringify(
    {
      mcpServers: {
        "finlynq": {
          type: "streamable-http",
          url: mcpUrl,
          headers: {
            "Authorization": "Bearer YOUR_API_KEY",
          },
        },
      },
    },
    null,
    2
  );

  const cursorConfig = httpConfig;

  // Gemini CLI reads Streamable HTTP servers from `httpUrl` (its `url` key means
  // SSE), so it can't share httpConfig. OAuth is the default there: the CLI
  // discovers it and registers itself, then `/mcp auth finlynq` signs in.
  const geminiCliCommand = `gemini mcp add --transport http --scope user finlynq ${mcpUrl}`;
  const geminiConfig = JSON.stringify(
    {
      mcpServers: {
        finlynq: {
          httpUrl: mcpUrl,
          headers: { Authorization: "Bearer YOUR_API_KEY" },
        },
      },
    },
    null,
    2
  );
  const windsurfConfig = httpConfig;

  // Claude Desktop has no native remote-MCP support, so it shells out to
  // `mcp-remote`, which bridges stdio ↔ Streamable HTTP and drives the full
  // OAuth 2.1 flow in a browser window. No API key goes in this file — the
  // token is minted by the consent screen and cached under ~/.mcp-auth.
  //
  // `--allow-http` is ONLY needed for a plaintext http:// origin (a local
  // self-hosted instance). Against an https:// origin it must be omitted,
  // which is why the flag is appended conditionally below.
  const isPlainHttp = serverUrl.startsWith("http://");
  const desktopArgs = ["-y", "mcp-remote", mcpUrl, ...(isPlainHttp ? ["--allow-http"] : [])];
  const desktopConfig = JSON.stringify(
    { mcpServers: { "finlynq": { command: "npx", args: desktopArgs } } },
    null,
    2
  );

  const stdioConfig = JSON.stringify(
    {
      mcpServers: {
        "finlynq": {
          command: "node",
          args: ["/path/to/pf-app/mcp-server/dist/index.js"],
          env: {
            DATABASE_URL: "postgresql://user:pass@localhost:5432/pf",
            PF_USER_ID: "your-user-uuid-from-users-table",
          },
        },
      },
    },
    null,
    2
  );

  const tabs: { id: ClientTab; label: string; icon: string }[] = [
    { id: "claude-web", label: "Claude Web / Mobile", icon: "🌐" },
    { id: "claude-desktop", label: "Claude Desktop", icon: "🖥️" },
    { id: "chatgpt", label: "ChatGPT", icon: "💬" },
    { id: "gemini", label: "Gemini", icon: "✨" },
    { id: "cursor", label: "Cursor", icon: "⚡" },
    { id: "cline", label: "Cline (VS Code)", icon: "🔌" },
    { id: "windsurf", label: "Windsurf", icon: "🌊" },
    { id: "custom", label: t("customTab"), icon: "🛠️" },
  ];

  return (
    <div className={embedded ? "" : "min-h-screen bg-background"}>
      {!embedded && <AnalyticsConsent />}
      <div className={embedded ? "mx-auto max-w-4xl" : "mx-auto max-w-4xl px-6 py-10"}>
        {!embedded && <SiteTopBar page="guide" />}

        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/30">
              <Bot className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("title")}</h1>
              <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
            </div>
          </div>

          {/* Connection Status */}
          <div
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium border ${
              status === "connected"
                ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                : status === "disconnected"
                  ? "bg-rose-500/10 border-rose-500/20 text-rose-400"
                  : "bg-muted border-border text-muted-foreground"
            }`}
          >
            {status === "checking" && (
              <div className="h-2 w-2 rounded-full bg-muted-foreground animate-pulse" />
            )}
            {status === "connected" && <CheckCircle2 className="h-4 w-4 shrink-0" />}
            {status === "disconnected" && <XCircle className="h-4 w-4 shrink-0" />}
            {t(`status.${status}`)}
          </div>
        </div>

        {/* Setup Instructions */}
        <section className="mb-10">
          <h2 className="mb-4 text-lg font-semibold text-foreground">{t("setup")}</h2>

          {/* Tab bar */}
          <div className="flex gap-1 mb-4 rounded-xl border border-border bg-muted p-1 overflow-x-auto">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex-shrink-0 flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  activeTab === tab.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{tab.icon}</span>
                {tab.label}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-border bg-card p-6 space-y-4">
            {activeTab === "claude-web" && (
              <div className="space-y-5 text-sm text-foreground">
                <Callout icon={Globe} title={t("claude.easyTitle")}>{t("claude.easyText")}</Callout>

                <ol className="space-y-5">
                  <ClaudeWebSteps mcpUrl={mcpUrl} inClaudeList={inClaudeList} />
                  <Connected title={t("youreConnected")}>
                    <p className="mb-3">{t("claude.connectedText")}</p>
                    <div className="space-y-1.5">
                      {[
                        t("claude.tryNetWorth"),
                        t("prompts.groceries"),
                        t("claude.tryPerformance"),
                        t("claude.tryRecord"),
                      ].map((prompt) => (
                        <button
                          key={prompt}
                          onClick={() => navigator.clipboard.writeText(prompt)}
                          className="flex w-full items-center gap-2 rounded-lg border border-border/50 bg-card px-3 py-2 text-start text-xs text-muted-foreground hover:border-primary/30 hover:text-foreground transition-colors"
                          title={t("clickToCopy")}
                        >
                          <Copy className="h-3 w-3 shrink-0 opacity-40" />
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </Connected>
                </ol>

                <Note icon={Shield}>{t.rich("claude.privacy", guideTags)}</Note>
              </div>
            )}

            {activeTab === "claude-desktop" && (
              <div className="space-y-5 text-sm text-foreground">
                <Callout icon={Bot} title={t("desktop.introTitle")}>{t.rich("desktop.introText", guideTags)}</Callout>

                <ol className="space-y-5">
                  <Step n={1} title={t("desktop.openTitle")}>{t.rich("desktop.openText", guideTags)}</Step>
                  <Step n={2} title={t("desktop.addTitle")}>
                    <ConfigBlock text={desktopConfig} />
                    <p className="mt-2 text-xs">
                      {t.rich(isPlainHttp ? "desktop.httpNote" : "desktop.httpsNote", guideTags)}
                    </p>
                  </Step>
                  <Step n={3} title={t("desktop.restartTitle")}>{t.rich("desktop.restartText", guideTags)}</Step>
                  <Connected title={t("youreConnected")}>{t("desktop.connectedText")}</Connected>
                </ol>

                <Note icon={LifeBuoy}>{t.rich("desktop.reconnect", guideTags)}</Note>
              </div>
            )}

            {activeTab === "chatgpt" && (
              <div className="space-y-5 text-sm text-foreground">
                <Callout icon={Globe} title={t("chatgpt.introTitle")}>{t("chatgpt.introText")}</Callout>

                <ol className="space-y-5">
                  <Step n={1} title={t("chatgpt.openTitle")}>{t.rich("chatgpt.openText", guideTags)}</Step>
                  <Step n={2} title={t("chatgpt.addTitle")}>{t.rich("chatgpt.addText", guideTags)}</Step>
                  <Step n={3} title={t("chatgpt.detailsTitle")}>
                    <FieldList>
                      <Field label={t("fields.name")} code="Finlynq" />
                      <Field label={t("fields.connectionUrl")} code={mcpUrl} copy />
                      <Field label={t("fields.authentication")}>{t("fields.oauthNoKey")}</Field>
                    </FieldList>
                  </Step>
                  <Step n={4} title={t("chatgpt.createTitle")}>{t.rich("chatgpt.createText", guideTags)}</Step>
                </ol>

                <Note icon={Shield}>{t.rich("chatgpt.directory", guideTags)}</Note>
              </div>
            )}

            {activeTab === "gemini" && (
              <div className="space-y-6 text-sm text-foreground">
                <Callout icon={Globe} title={t("gemini.introTitle")}>{t("gemini.introText")}</Callout>

                <div className="space-y-4">
                  <h3 className="font-semibold">{t("gemini.appTitle")}</h3>
                  <p className="text-xs text-muted-foreground">{t("gemini.appText")}</p>
                  <ol className="space-y-5">
                    <Step n={1} title={t("gemini.openTitle")}>{t.rich("gemini.openText", guideTags)}</Step>
                    <Step n={2} title={t.rich("gemini.pasteTitle", guideTags)}>
                      <div className="relative flex items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2 pe-10 text-xs">
                        <code dir="ltr" className="flex-1 min-w-0 text-foreground font-mono break-all">{mcpUrl}</code>
                        <CopyButton text={mcpUrl} />
                      </div>
                      <p className="text-xs mt-2">{t.rich("gemini.pasteText", guideTags)}</p>
                    </Step>
                    <Step n={3} title={t.rich("gemini.nextTitle", guideTags)}>{t.rich("gemini.nextText", guideTags)}</Step>
                  </ol>
                </div>

                <div className="space-y-4">
                  <h3 className="font-semibold">{"Gemini CLI"}</h3>
                  <ol className="space-y-5">
                    <Step n={1} title={t("gemini.cliAddTitle")}>
                      <ConfigBlock text={geminiCliCommand} />
                    </Step>
                    <Step n={2} title={t("gemini.cliSignInTitle")}>{t.rich("gemini.cliSignInText", guideTags)}</Step>
                    <Step n={3} title={t.rich("gemini.cliKeyTitle", guideTags)}>
                      <ConfigBlock text={geminiConfig} />
                      <p className="text-xs mt-2">{t.rich("gemini.cliKeyText", guideTags)}</p>
                    </Step>
                  </ol>
                </div>
              </div>
            )}

            {activeTab === "cursor" && (
              <div className="space-y-5 text-sm text-foreground">
                <p className="text-muted-foreground">{t("cursor.intro")}</p>
                <ol className="space-y-5">
                  <Step n={1} title={t("cursor.openTitle")}>{t("cursor.openText")}</Step>
                  <Step n={2} title={t.rich("cursor.addTitle", guideTags)}>
                    <ConfigBlock text={cursorConfig} />
                  </Step>
                  <Step n={3} title={t("cursor.enableTitle")}>{t("cursor.enableText")}</Step>
                </ol>
              </div>
            )}

            {activeTab === "cline" && (
              <div className="space-y-5 text-sm text-foreground">
                <p className="text-muted-foreground">{t("cline.intro")}</p>
                <ol className="space-y-5">
                  <Step n={1} title={t("cline.installTitle")}>{t("cline.installText")}</Step>
                  <Step n={2} title={t("cline.openTitle")}>{t("cline.openText")}</Step>
                  <Step n={3} title={t("cline.urlTitle")}>
                    <ConfigBlock text={mcpUrl} />
                  </Step>
                </ol>
              </div>
            )}

            {activeTab === "windsurf" && (
              <div className="space-y-5 text-sm text-foreground">
                <p className="text-muted-foreground">{t("windsurf.intro")}</p>
                <ol className="space-y-5">
                  <Step n={1} title={t("windsurf.openTitle")}>
                    <code dir="ltr" className="mt-1 block text-start text-xs leading-relaxed">
                      {"Mac/Linux: ~/.codeium/windsurf/mcp_config.json"}
                      <br />
                      {"Windows: %USERPROFILE%\\.codeium\\windsurf\\mcp_config.json"}
                    </code>
                  </Step>
                  <Step n={2} title={t("desktop.addTitle")}>
                    <ConfigBlock text={windsurfConfig} />
                    <p className="mt-2 text-xs">
                      {t.rich("windsurf.keyNote", { ...guideTags, a: textLink("/settings/account") })}
                    </p>
                  </Step>
                  <Step n={3} title={t("windsurf.reloadTitle")}>{t.rich("windsurf.reloadText", guideTags)}</Step>
                </ol>
              </div>
            )}

            {activeTab === "custom" && (
              <div className="space-y-6 text-sm text-foreground">
                <p className="text-muted-foreground">{t("custom.intro")}</p>

                <div>
                  <h3 className="font-semibold mb-2 flex items-center gap-2">
                    <Zap className="h-4 w-4 text-amber-400" />
                    {t("custom.httpTitle")}
                  </h3>
                  <p className="text-xs text-muted-foreground mb-2">{t("custom.httpText")}</p>
                  <ConfigBlock text={mcpUrl} />
                </div>

                <div>
                  <h3 className="font-semibold mb-2 flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-slate-400" />
                    {t("custom.stdioTitle")}
                  </h3>
                  <p className="text-xs text-muted-foreground mb-2">{t("custom.stdioText")}</p>
                  <div className="mb-2">
                    <ConfigBlock text={stdioConfig} />
                  </div>
                  <p className="text-xs text-muted-foreground">{t.rich("custom.build", guideTags)}</p>
                </div>

                <div className="rounded-lg bg-amber-500/5 border border-amber-500/20 p-4">
                  <p className="text-xs text-muted-foreground">
                    {t.rich("custom.windsurf", {
                      ...guideTags,
                      tab: (chunks: ReactNode) => (
                        <button
                          onClick={() => setActiveTab("windsurf")}
                          className="underline underline-offset-2 text-foreground hover:text-primary transition-colors"
                        >
                          {chunks}
                        </button>
                      ),
                    })}
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Example Prompts */}
        <section className="mb-10">
          <h2 className="mb-1 text-lg font-semibold text-foreground">{t("prompts.title")}</h2>
          <p className="mb-4 text-sm text-muted-foreground">{t("prompts.text")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {examplePrompts.map((item) => (
              <button
                key={item.prompt}
                className="group flex items-start gap-3 rounded-lg border border-border/50 bg-card p-3 hover:border-primary/30 hover:bg-card/80 transition-colors text-start"
                onClick={() => navigator.clipboard.writeText(t(`prompts.${item.prompt}`))}
                title={t("clickToCopy")}
              >
                <span className="mt-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-primary/10 text-primary shrink-0">
                  {t(`prompts.categories.${item.category}`)}
                </span>
                <p className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">
                  {t(`prompts.${item.prompt}`)}
                </p>
              </button>
            ))}
          </div>
        </section>

        {/* Worked examples: copy-paste prompts that trigger multi-tool flows */}
        <section className="mb-10">
          <h2 className="mb-1 text-lg font-semibold text-foreground">{t("flows.title")}</h2>
          <p className="mb-4 text-sm text-muted-foreground">{t("flows.text")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {workedExamples.map((ex) => (
              <button
                key={ex.key}
                onClick={() => navigator.clipboard.writeText(t(`flows.${ex.key}.prompt`))}
                className="group flex flex-col gap-2 rounded-xl border border-border/50 bg-card p-4 text-start hover:border-primary/30 transition-colors"
                title={t("clickToCopyPrompt")}
              >
                <div className="flex items-center gap-2">
                  <Copy className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0 group-hover:text-foreground transition-colors" />
                  <p className="text-sm font-semibold text-foreground">{t(`flows.${ex.key}.title`)}</p>
                </div>
                <p className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">
                  {t(`flows.${ex.key}.prompt`)}
                </p>
                <p dir="ltr" className="mt-auto w-full pt-1 text-[11px] font-mono text-muted-foreground/70">
                  {ex.flow(t("flows.youConfirm"), t("flows.onePerStrategy"))}
                </p>
              </button>
            ))}
          </div>
        </section>

        {/* What Claude can do: capability groups, not tool-by-tool */}
        <section>
          <h2 className="mb-1 text-lg font-semibold text-foreground">{t("groups.title")}</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            {t.rich("groups.text", {
              ...guideTags,
              a: (chunks: ReactNode) => (
                <SiteLink
                  href="/mcp-guide/tools"
                  className="underline underline-offset-2 text-foreground hover:text-primary transition-colors"
                >
                  {chunks}
                </SiteLink>
              ),
            })}
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            {toolGroups.map((group) => {
              const Icon = group.icon;
              return (
                <div
                  key={group.key}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                      <Icon className="h-4 w-4 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-semibold text-foreground">{t(`groups.${group.key}.title`)}</h3>
                      <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{t(`groups.${group.key}.blurb`)}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => navigator.clipboard.writeText(t(`groups.${group.key}.example`))}
                    className="flex items-start gap-2 rounded-lg border border-border/50 bg-muted/40 px-3 py-2 text-start text-xs text-muted-foreground hover:border-primary/30 hover:text-foreground transition-colors"
                    title={t("clickToCopyPrompt")}
                  >
                    <Copy className="mt-0.5 h-3 w-3 shrink-0 opacity-50" />
                    <span className="italic">{`"${t(`groups.${group.key}.example`)}"`}</span>
                  </button>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {group.tools.map((tool) => (
                      <code
                        key={tool}
                        className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground"
                      >
                        {tool}
                      </code>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 rounded-lg bg-muted/30 border border-border/50 px-4 py-3">
            <p className="text-xs text-muted-foreground">{t.rich("groups.safety", guideTags)}</p>
          </div>
        </section>

        {/* Troubleshooting */}
        <section className="mt-10 mb-10">
          <h2 className="mb-4 text-lg font-semibold text-foreground flex items-center gap-2">
            <LifeBuoy className="h-5 w-5 text-primary" />
            {t("help.title")}
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">{t("help.text")}</p>
          <div className="rounded-xl border border-border bg-card divide-y divide-border">
            <Faq q={t("help.stuckQ")}>{t.rich("help.stuckA", guideTags)}</Faq>
            <Faq q={t.rich("help.e401Q", guideTags)}>
              {t.rich("help.e401A", { ...guideTags, a: textLink("/settings/account") })}
            </Faq>
            <Faq q={t("help.loopQ")}>
              <p>{t.rich("help.loopA1", guideTags)}</p>
              <p>
                {t.rich("help.loopA2", {
                  ...guideTags,
                  a: textLink("https://github.com/finlynq/finlynq/issues/318"),
                })}
              </p>
              <p>{t.rich("help.loopA3", guideTags)}</p>
            </Faq>
            <Faq q={t.rich("help.localhostQ", guideTags)}>{t.rich("help.localhostA", guideTags)}</Faq>
            <Faq q={t("help.scopesQ")}>
              <p>{t.rich("help.scopesA1", guideTags)}</p>
              <p>{t.rich("help.scopesA2", guideTags)}</p>
            </Faq>
            <Faq q={guideTags.q("HTTP 403 Forbidden")}>{t.rich("help.e403A", guideTags)}</Faq>
            <Faq q={guideTags.q("HTTP 423 Locked")}>{t("help.e423A")}</Faq>
            <Faq q={t("help.holdingsQ")}>{t.rich("help.holdingsA", guideTags)}</Faq>
            <Faq q={t("help.staleQ")}>{t("help.staleA")}</Faq>
            <Faq q={t("help.stdioQ")}>{t.rich("help.stdioA", guideTags)}</Faq>
            <Faq q={t("help.refusesQ")}>{t("help.refusesA")}</Faq>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            {t.rich("help.notListed", { a: textLink("https://github.com/finlynq/finlynq/issues") })}
          </p>
        </section>
      </div>
    </div>
  );
}
