"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import "@/app/landing.css";
import { AnalyticsConsent } from "@/components/analytics-consent";
import { LogoMark } from "@/components/logo-mark";
import { LanguageMenu } from "@/components/site/language-menu";
import { SiteLink } from "@/components/site/site-link";
import { StoreBadges } from "@/components/store-badges";
import { LOCALES } from "@/lib/i18n/locales";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";
import { VS_META, VS_SLUGS } from "@/lib/seo/site";

const FEATURES = [
  { n: "F.01", key: "ai", viz: "bars" },
  { n: "F.02", key: "import", viz: "import" },
  { n: "F.03", key: "budgets", viz: "budgets" },
  { n: "F.04", key: "portfolio", viz: "portfolio" },
  { n: "F.05", key: "fire", viz: "fire" },
  { n: "F.06", key: "privacy", viz: "pips" },
] as const;

const STEPS = [
  { n: "01", key: "one" },
  { n: "02", key: "two" },
  { n: "03", key: "three" },
] as const;

const MCP_TOOLS = [
  { key: "tool1", access: "read" },
  { key: "tool2", access: "write" },
  { key: "tool3", access: "read" },
  { key: "tool4", access: "write" },
  { key: "tool5", access: "read" },
  { key: "tool6", access: "read" },
  { key: "tool7", access: "proto" },
  { key: "tool8", access: "format" },
] as const;

const PLAN_FEATS = [
  "feat1", "feat2", "feat3", "feat4", "feat5", "feat6", "feat7", "feat8", "feat9", "feat10", "feat11",
] as const;

const ROADMAP_POINTS = ["live", "building", "next", "exploring"] as const;

const COUNTS = { http: MCP_TOOL_COUNTS.http, stdio: MCP_TOOL_COUNTS.stdio };

/** Product names, the same in every language. */
const COMPARISONS = VS_SLUGS.map((slug) => ({ slug, name: VS_META[slug].name }));

/** The two tags headlines use: a line break and the emphasised word. */
const headline = {
  br: () => <br />,
  em: (chunks: ReactNode) => <em>{chunks}</em>,
};

/** The sample answers: a figure, muted words, and a good-news figure. */
const answer = {
  n: (chunks: ReactNode) => <span className="num">{chunks}</span>,
  m: (chunks: ReactNode) => <span className="mute">{chunks}</span>,
  p: (chunks: ReactNode) => <span className="num pos">{chunks}</span>,
};

/** "→" after a button label; points the other way in right-to-left languages. */
function Arrow() {
  return <span aria-hidden="true" className="arr">→</span>;
}

function FeatureViz({ kind }: { kind: (typeof FEATURES)[number]["viz"] }) {
  const t = useTranslations("site.landing.features");
  switch (kind) {
    case "bars":
      // Bar heights pulled into landing.css classes (.bars i.hNN) to keep
      // CSP style-src free of 'unsafe-inline' (FINLYNQ-83).
      return (
        <div className="viz bars" dir="ltr">
          <i className="h22" />
          <i className="h38" />
          <i className="h30" />
          <i className="h58" />
          <i className="h44" />
          <i className="hl h70" />
          <i className="h60" />
          <i className="hl h82" />
          <i className="h50" />
          <i className="hl h76" />
          <i className="hl h90" />
        </div>
      );
    case "import":
      return (
        <div className="viz" dir="ltr">
          <svg viewBox="0 0 200 56" width="100%" height="100%" preserveAspectRatio="none">
            <g fontFamily="var(--fl-mono)" fontSize="9" fill="#6b737d">
              <text x="0" y="12">{"chase.csv"}</text>
              <text x="0" y="30">{"amex.ofx"}</text>
              <text x="0" y="48">{"vanguard.qfx"}</text>
            </g>
            <g stroke="#2a3139" strokeWidth="1">
              <line x1="70" y1="9" x2="120" y2="9" />
              <line x1="70" y1="27" x2="120" y2="27" />
              <line x1="78" y1="45" x2="120" y2="45" />
            </g>
            <g fill="#f5a623" fontFamily="var(--fl-mono)" fontSize="9">
              <text x="124" y="12">✓ {t("import.mapped")}</text>
              <text x="124" y="30">✓ {t("import.mapped")}</text>
              <text x="124" y="48">✓ {t("import.mapped")}</text>
            </g>
          </svg>
        </div>
      );
    case "budgets":
      return (
        <div className="viz" dir="ltr">
          <svg viewBox="0 0 200 56" width="100%" height="100%" preserveAspectRatio="none">
            <g fontFamily="var(--fl-mono)" fontSize="9">
              <text x="0" y="10" fill="#9aa3ad">{t("budgets.groceries")}</text>
              <text x="200" y="10" textAnchor="end" fill="#e8eaed">$412 / $600</text>
              <text x="0" y="34" fill="#9aa3ad">{t("budgets.dining")}</text>
              <text x="200" y="34" textAnchor="end" fill="#e8eaed">$188 / $250</text>
            </g>
            <rect x="0" y="14" width="200" height="4" fill="#1e242b" />
            <rect x="0" y="14" width="138" height="4" fill="#f5a623" />
            <rect x="0" y="38" width="200" height="4" fill="#1e242b" />
            <rect x="0" y="38" width="152" height="4" fill="#5ac8a8" />
          </svg>
        </div>
      );
    case "portfolio":
      return (
        <div className="viz" dir="ltr">
          <svg viewBox="0 0 200 56" width="100%" height="100%" preserveAspectRatio="none">
            <polyline
              points="0,40 20,36 40,30 60,32 80,22 100,24 120,16 140,14 160,10 180,6 200,4"
              fill="none"
              stroke="#f5a623"
              strokeWidth="1.5"
            />
            <polyline
              points="0,44 20,42 40,40 60,38 80,36 100,34 120,32 140,30 160,28 180,26 200,24"
              fill="none"
              stroke="#6b737d"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
            <g fontFamily="var(--fl-mono)" fontSize="9" fill="#9aa3ad">
              <text x="0" y="56">XIRR</text>
              <text x="200" y="56" textAnchor="end" fill="#5ac8a8">+14.2%</text>
            </g>
          </svg>
        </div>
      );
    case "fire":
      return (
        <div className="viz" dir="ltr">
          <svg viewBox="0 0 200 56" width="100%" height="100%" preserveAspectRatio="none">
            <g strokeWidth="1" fill="none">
              <path d="M0,40 C40,35 80,25 120,18 S160,12 200,8" stroke="#2a3139" />
              <path d="M0,44 C40,40 80,32 120,24 S160,18 200,14" stroke="#2a3139" />
              <path d="M0,48 C40,45 80,40 120,32 S160,26 200,20" stroke="#2a3139" />
              <path d="M0,42 C40,36 80,26 120,18 S160,12 200,6" stroke="#f5a623" strokeWidth="1.8" />
            </g>
            <circle cx="200" cy="6" r="3" fill="#f5a623" />
            <g fontFamily="var(--fl-mono)" fontSize="9" fill="#9aa3ad">
              <text x="0" y="56">{t("fire.year")}</text>
              <text x="200" y="56" textAnchor="end" fill="#f5a623">2034</text>
            </g>
          </svg>
        </div>
      );
    case "pips":
      return (
        <div className="viz pips" dir="ltr">
          <span>DOCKER</span>·<b>00.02.14</b>·<span>AES-256-GCM</span>·<b>✓</b>·<span>POSTGRES</span>
        </div>
      );
  }
}

/** `suggestion` = the server-rendered "also available in ..." bar, above the header. */
export function LandingClient({ suggestion }: { suggestion?: ReactNode }) {
  const t = useTranslations("site.landing");
  const heroChartRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -10% 0px" }
    );
    document.querySelectorAll(".fl-landing .reveal").forEach((el) => io.observe(el));

    const hc = heroChartRef.current;
    if (hc) {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => hc.classList.add("in"))
      );
    }

    return () => io.disconnect();
  }, []);

  return (
    <div className="fl-landing">
      <AnalyticsConsent />
      {suggestion}
      {/* NAV */}
      <header className="fl-nav">
        <div className="fl-container nav-inner">
          <SiteLink href="/" className="fl-logo" aria-label={t("nav.home")}>
            <LogoMark />
            <span className="logo-word">Finlynq</span>
          </SiteLink>
          <nav className="nav-links" aria-label={t("nav.primary")}>
            <a href="#features">{t("nav.features")}</a>
            <a href="#flow">{t("nav.how")}</a>
            <a href="#mcp">MCP</a>
            <a href="#privacy">{t("nav.privacy")}</a>
            <a href="#roadmap">{t("nav.roadmap")}</a>
            <a href="#pricing">{t("nav.pricing")}</a>
            <SiteLink href="/vs">{t("nav.compare")}</SiteLink>
            <SiteLink href="/mcp-guide">{t("nav.guide")}</SiteLink>
          </nav>
          <div className="nav-cta">
            <LanguageMenu page="landing" />
            <SiteLink href="/cloud" className="btn btn-ghost nav-login">{t("nav.login")}</SiteLink>
            <SiteLink href="/cloud?tab=register" className="btn btn-primary">
              {t("nav.signup")} <Arrow />
            </SiteLink>
          </div>
        </div>
      </header>

      {/* HERO */}
      <section className="hero">
        <div className="fl-container hero-grid">
          <div className="hero-copy reveal">
            <div className="hero-bar">
              <span className="tag">MCP</span>
              <span>{t("hero.tools", COUNTS)}</span>
            </div>

            <SiteLink href="/blog/finlynq-mobile-app" className="hero-bar hero-bar-mobile hero-bar-link">
              <span className="tag">{t("hero.mobileTag")}</span>
              <span>{t("hero.mobile")} <Arrow /></span>
            </SiteLink>

            <h1 className="display-xl">
              {t.rich("hero.title", headline)}
            </h1>

            <p className="lede lede-mt-28">
              {t("hero.lede")}
            </p>

            <p className="lede lede-tagline">
              {t("hero.tagline")}
            </p>

            <div className="hero-cta">
              <SiteLink href="/cloud?tab=register" className="btn btn-primary">
                {t("hero.ctaCloud")} <Arrow />
              </SiteLink>
              <SiteLink href="/try-demo?next=/dashboard" prefetch={false} className="btn btn-ghost">
                {t("hero.ctaDemo")}
              </SiteLink>
              <SiteLink href="/self-hosted" className="btn btn-ghost">
                {t("hero.ctaSelfHost")}
              </SiteLink>
            </div>

            <StoreBadges className="mt-7" />

            <div className="hero-meta">
              <div className="cell">
                <div className="v num">{MCP_TOOL_COUNTS.http}</div>
                <div className="k">{t("hero.metaTools")}</div>
              </div>
              <div className="cell">
                <div className="v num">AES-256-GCM</div>
                <div className="k">{t("hero.metaEncryption")}</div>
              </div>
              <div className="cell">
                <div className="v num">6</div>
                <div className="k">{t("hero.metaFormats")}</div>
              </div>
              <div className="cell">
                <div className="v num">100%</div>
                <div className="k">{t("hero.metaOpenSource")}</div>
              </div>
            </div>
          </div>

          {/* Hero chart card */}
          <div className="chart-card reveal d2" ref={heroChartRef}>
            <div className="ticker" aria-hidden="true" dir="ltr">
              <div className="ticker-track">
                {Array.from({ length: 2 }).flatMap((_, i) => [
                  <span key={`n-${i}`}>
                    <bdi>{t("chart.netWorth")}</bdi> <span className="num">$84,210</span>{" "}
                    <span className="up">▲ 1.48%</span>
                  </span>,
                  <span key={`p-${i}`}>
                    <bdi>{t("chart.portfolio")}</bdi> <span className="num">$42,118</span>{" "}
                    <span className="up">▲ 0.62%</span>
                  </span>,
                  <span key={`s-${i}`}>
                    <bdi>{t("chart.spendMtd")}</bdi> <span className="num">$2,184</span>{" "}
                    <span className="down">▼ 12.4%</span>
                  </span>,
                  <span key={`r-${i}`}>
                    <bdi>{t("chart.savingsRate")}</bdi> <span className="num">28.4%</span>{" "}
                    <span className="up">▲ 3.1%</span>
                  </span>,
                  <span key={`f-${i}`}>
                    <bdi>{t("chart.fireTarget")}</bdi> <span className="num">2034</span>
                  </span>,
                ])}
              </div>
            </div>

            <div className="chart-head chart-head-mt-28">
              <div>
                <div className="chart-title">{t("chart.title")}</div>
                <div className="chart-val num" dir="ltr">
                  $84,210<span className="dim">.48</span>
                </div>
                <div className="chart-delta" dir="ltr">
                  <span>▲</span> <span className="num">+$12,460 · +17.4%</span>
                </div>
              </div>
              <div className="chart-controls" role="tablist" dir="ltr">
                <span>1M</span>
                <span>3M</span>
                <span>6M</span>
                <span className="active">1Y</span>
                <span>{t("chart.all")}</span>
              </div>
            </div>

            <svg className="chart-svg" direction="ltr" viewBox="0 0 520 220" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="flGArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f5a623" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#f5a623" stopOpacity="0" />
                </linearGradient>
                <pattern id="flGridPat" x="0" y="0" width="52" height="44" patternUnits="userSpaceOnUse">
                  <path d="M 52 0 L 0 0 0 44" fill="none" stroke="#1e242b" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="520" height="220" fill="url(#flGridPat)" />

              <g fontFamily="var(--fl-mono)" fontSize="9" fill="#6b737d" textAnchor="end">
                <text x="516" y="18">$90k</text>
                <text x="516" y="62">$75k</text>
                <text x="516" y="106">$60k</text>
                <text x="516" y="150">$45k</text>
                <text x="516" y="194">$30k</text>
              </g>

              <path
                className="chart-area"
                d="M0,168 L40,155 L75,162 L112,140 L148,130 L185,112 L220,118 L258,95 L295,88 L330,76 L365,80 L398,58 L432,48 L465,40 L495,30 L495,220 L0,220 Z"
                fill="url(#flGArea)"
              />
              <path
                className="chart-line"
                d="M0,168 L40,155 L75,162 L112,140 L148,130 L185,112 L220,118 L258,95 L295,88 L330,76 L365,80 L398,58 L432,48 L465,40 L495,30"
                fill="none"
                stroke="#f5a623"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              <circle cx="495" cy="30" r="4" fill="#f5a623" />
              <circle cx="495" cy="30" r="9" fill="none" stroke="#f5a623" strokeOpacity=".25" strokeWidth="2">
                <animate attributeName="r" values="4;14;4" dur="2.6s" repeatCount="indefinite" />
                <animate attributeName="stroke-opacity" values=".4;0;.4" dur="2.6s" repeatCount="indefinite" />
              </circle>

              <g fontFamily="var(--fl-mono)" fontSize="10" fill="#9aa3ad">
                <line x1="295" y1="88" x2="295" y2="40" stroke="#2a3139" strokeDasharray="2 3" />
                <text x="298" y="34">{`${t("chart.paycheck")}\u200e · +$4,820`}</text>
              </g>
            </svg>

            <div className="chart-foot">
              <div>
                <div className="k">{t("chart.cash")}</div>
                <div className="v num">$18,402</div>
              </div>
              <div>
                <div className="k">{t("chart.investments")}</div>
                <div className="v num pos">$42,118</div>
              </div>
              <div>
                <div className="k">{t("chart.liabilities")}</div>
                <div className="v num neg" dir="ltr">−$3,690</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURES */}
      <section className="fl-section" id="features">
        <div className="fl-container">
          <div className="section-head">
            <div className="reveal">
              <div className="tag">{t("features.tag")}</div>
              <h2 className="display-l">
                {t.rich("features.title", headline)}
              </h2>
            </div>
            <p className="lede reveal d2">
              {t("features.lede")}
            </p>
          </div>

          <div className="features">
            {FEATURES.map((f, i) => (
              <article key={f.key} className={`feature reveal ${i === 1 || i === 4 ? "d1" : i === 2 || i === 5 ? "d2" : ""}`}>
                <div className="idx">{f.n} · {t(`features.${f.key}.idx`)}</div>
                <h3>{t(`features.${f.key}.title`)}</h3>
                <p>{f.key === "ai" ? t("features.ai.desc", COUNTS) : t(`features.${f.key}.desc`)}</p>
                <FeatureViz kind={f.viz} />
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="fl-section" id="flow">
        <div className="fl-container">
          <div className="section-head">
            <div className="reveal">
              <div className="tag">{t("steps.tag")}</div>
              <h2 className="display-l">
                {t.rich("steps.title", headline)}
              </h2>
            </div>
            <p className="lede reveal d2">
              {t("steps.lede")}
            </p>
          </div>

          <div className="steps reveal">
            {STEPS.map((s) => (
              <div key={s.n} className="step">
                <div className="step-tag">{t("steps.step", { n: s.n })}</div>
                <div className="step-n">{s.n}</div>
                <h4>{t(`steps.${s.key}.title`)}</h4>
                <p>{t(`steps.${s.key}.desc`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* MCP */}
      <section className="fl-section" id="mcp">
        <div className="fl-container">
          <div className="section-head">
            <div className="reveal">
              <div className="tag">{t("mcp.tag")}</div>
              <h2 className="display-l">
                {t.rich("mcp.title", headline)}
              </h2>
            </div>
            <p className="lede reveal d2">
              {t("mcp.lede", COUNTS)}
            </p>
          </div>

          <div className="mcp-grid">
            <div className="query-demo reveal">
              <div className="query-head">
                <div className="dots">
                  <i />
                  <i />
                  <i />
                </div>
                <div dir="ltr">{"claude · finlynq-mcp · "}{t("mcp.connected")}</div>
              </div>
              <div className="query-body">
                <div className="q-item">
                  <div className="q-ask">{t("mcp.askGroceries")}</div>
                  <div className="q-ans">
                    <div className="text">
                      {t.rich("mcp.ansGroceries", answer)}
                    </div>
                    <svg className="sparkline" viewBox="0 0 96 28" preserveAspectRatio="none">
                      <polyline
                        points="0,22 14,18 28,20 42,14 56,16 70,10 84,8 96,6"
                        fill="none"
                        stroke="#f5a623"
                        strokeWidth="1.5"
                      />
                    </svg>
                  </div>
                </div>
                <div className="q-item">
                  <div className="q-ask">{t("mcp.askBudgets")}</div>
                  <div className="q-ans">
                    <div className="text">
                      {t.rich("mcp.ansBudgets", answer)}
                    </div>
                    <svg className="sparkline" viewBox="0 0 96 28" preserveAspectRatio="none">
                      <g>
                        <rect x="2" y="8" width="8" height="16" fill="#5ac8a8" />
                        <rect x="14" y="12" width="8" height="12" fill="#5ac8a8" />
                        <rect x="26" y="4" width="8" height="20" fill="#5ac8a8" />
                        <rect x="38" y="2" width="8" height="22" fill="#e5624b" />
                        <rect x="50" y="6" width="8" height="18" fill="#e5624b" />
                        <rect x="62" y="10" width="8" height="14" fill="#e5624b" />
                        <rect x="74" y="4" width="8" height="20" fill="#e5624b" />
                        <rect x="86" y="8" width="8" height="16" fill="#e5624b" />
                      </g>
                    </svg>
                  </div>
                </div>
                <div className="q-item">
                  <div className="q-ask">{t("mcp.askNetWorth")}</div>
                  <div className="q-ans">
                    <div className="text">
                      {t.rich("mcp.ansNetWorth", answer)}
                    </div>
                    <svg className="sparkline" viewBox="0 0 96 28" preserveAspectRatio="none">
                      <polyline
                        points="0,20 14,18 28,16 42,15 56,11 70,9 84,6 96,3"
                        fill="none"
                        stroke="#f5a623"
                        strokeWidth="1.5"
                      />
                    </svg>
                  </div>
                </div>
                <div className="q-item">
                  <div className="q-ask">{t("mcp.askUnusual")}</div>
                  <div className="q-ans">
                    <div className="text">
                      {t.rich("mcp.ansUnusual", answer)}
                    </div>
                    <svg className="sparkline" viewBox="0 0 96 28" preserveAspectRatio="none">
                      <polyline
                        points="0,18 12,16 24,17 36,15 48,6 60,15 72,16 84,4 96,15"
                        fill="none"
                        stroke="#e5624b"
                        strokeWidth="1.5"
                      />
                      <circle cx="48" cy="6" r="2" fill="#e5624b" />
                      <circle cx="84" cy="4" r="2" fill="#e5624b" />
                    </svg>
                  </div>
                </div>
              </div>
            </div>

            <div className="reveal d2">
              <ul className="mcp-list">
                {MCP_TOOLS.map((m, i) => (
                  <li key={m.key}>
                    <span className="n">{String(i + 1).padStart(2, "0")}</span>
                    <span className="t">{t(`mcp.${m.key}`)}</span>
                    <span className="a">{t(`mcp.${m.access}`)}</span>
                  </li>
                ))}
              </ul>
              <div className="mcp-cta-row">
                <SiteLink href="/cloud?tab=register" className="btn btn-primary">
                  {t("mcp.ctaStart")}
                </SiteLink>
                <SiteLink href="/try-demo?next=/dashboard" prefetch={false} className="btn btn-ghost">
                  {t("mcp.ctaDemo")} <Arrow />
                </SiteLink>
                <SiteLink href="/mcp-guide" className="btn btn-ghost">
                  {t("mcp.ctaGuide")} <Arrow />
                </SiteLink>
                <SiteLink href="/mcp-guide/tools" className="btn btn-ghost">
                  {t("mcp.ctaCatalog")} <Arrow />
                </SiteLink>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PRIVACY */}
      <section className="fl-section" id="privacy">
        <div className="fl-container">
          <div className="section-head">
            <div className="reveal">
              <div className="tag">{t("privacy.tag")}</div>
              <h2 className="display-l">
                {t.rich("privacy.title", headline)}
              </h2>
            </div>
            <p className="lede reveal d2">
              {t("privacy.lede")}
            </p>
          </div>

          <div className="privacy-diagram reveal">
            {(["node1", "node2", "node3", "node4"] as const).map((node, i, arr) => (
              <div key={node} className="priv-node">
                <div className="k">{t("steps.step", { n: `0${i + 1}` })}</div>
                <div className="t">{t(`privacy.${node}`)}</div>
                {i < arr.length - 1 && <div className="arrow"><span className="arr">→</span></div>}
              </div>
            ))}
          </div>

          <div className="privacy-grid">
            {(["tile1", "tile2", "tile3", "tile4"] as const).map((tile, i) => (
              <div key={tile} className={`priv-tile reveal ${i === 1 ? "d1" : i === 2 ? "d2" : i === 3 ? "d3" : ""}`}>
                <h4>
                  <span className="ic">◆</span> {t(`privacy.${tile}.title`)}
                </h4>
                <p>{t(`privacy.${tile}.desc`)}</p>
              </div>
            ))}
          </div>

          <p className="reveal privacy-disclaimer">
            <span className="asterisk">*</span> {t.rich("privacy.disclaimer", {
              writeup: (chunks) => (
                <SiteLink href="/blog/how-finlynq-encrypts-your-money" className="amber-link">{chunks}</SiteLink>
              ),
              design: (chunks) => (
                <a
                  href="https://github.com/finlynq/finlynq/blob/main/pf-app/docs/architecture/encryption.md"
                  target="_blank"
                  rel="noreferrer"
                  className="amber-link"
                >
                  {chunks}
                </a>
              ),
            })}
          </p>
        </div>
      </section>

      {/* ROADMAP */}
      <section className="fl-section" id="roadmap">
        <div className="fl-container">
          <div className="section-head">
            <div className="reveal">
              <div className="tag">{t("roadmap.tag")}</div>
              <h2 className="display-l">
                {t.rich("roadmap.title", headline)}
              </h2>
            </div>
            <p className="lede reveal d2">{t("roadmap.lede")}</p>
          </div>

          <ol className="roadmap-timeline reveal">
            {ROADMAP_POINTS.map((p) => (
              <li key={p} className="rm-node">
                <span className="rm-dot" aria-hidden="true" />
                <div className="rm-label">{t(`roadmap.${p}.label`)}</div>
                <p className="rm-desc">{p === "live" ? t("roadmap.live.desc", { languages: LOCALES.length }) : t(`roadmap.${p}.desc`)}</p>
              </li>
            ))}
          </ol>

          <div className="roadmap-cta reveal">
            <SiteLink href="/roadmap" className="btn btn-ghost">
              {t("roadmap.cta")} <Arrow />
            </SiteLink>
          </div>
        </div>
      </section>

      {/* PRICING */}
      <section className="fl-section" id="pricing">
        <div className="fl-container">
          <div className="section-head">
            <div className="reveal">
              <div className="tag">{t("pricing.tag")}</div>
              <h2 className="display-l">
                {t.rich("pricing.title", headline)}
              </h2>
            </div>
            <p className="lede reveal d2">
              {t("pricing.lede")}
            </p>
          </div>

          <div className="plan reveal">
            <div className="plan-head">
              <div>
                <div className="eyebrow">
                  <span className="dot" />
                  {t("pricing.eyebrow")}
                </div>
                <div className="plan-head-title">
                  {t("pricing.included")}
                </div>
              </div>
              <div className="plan-price">
                $0<span className="u">{t("pricing.perMonth")}</span>
              </div>
            </div>
            <ul className="plan-feats">
              {PLAN_FEATS.map((f) => (
                <li key={f}>
                  <span className="check">✓</span>
                  {f === "feat1" ? t("pricing.feat1", COUNTS) : t(`pricing.${f}`)}
                </li>
              ))}
            </ul>
            <div className="plan-cta-row">
              <SiteLink href="/cloud?tab=register" className="btn btn-primary">
                {t("pricing.ctaStart")}
              </SiteLink>
              <SiteLink href="/self-hosted" className="btn btn-ghost">
                {t("pricing.ctaSelfHost")} <Arrow />
              </SiteLink>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="fl-cta">
        <div className="fl-container cta-grid">
          <div className="reveal">
            <div className="eyebrow cta-eyebrow-mb-24">
              <span className="dot" />
              {t("cta.eyebrow")}
            </div>
            <h2 className="display-xl cta-display-xl">
              {t.rich("cta.title", headline)}
            </h2>
            <div className="cta-actions">
              <SiteLink href="/cloud?tab=register" className="btn btn-primary">
                {t("pricing.ctaStart")} <Arrow />
              </SiteLink>
              <SiteLink href="/try-demo?next=/dashboard" prefetch={false} className="btn btn-ghost">
                {t("mcp.ctaDemo")}
              </SiteLink>
              <a
                href="https://github.com/finlynq/finlynq"
                className="btn btn-ghost"
                target="_blank"
                rel="noreferrer"
              >
                {t("cta.github")}
              </a>
            </div>
          </div>
          <div className="reveal d2">
            <div className="cta-facts">
              <div className="cta-fact">
                <div className="eyebrow">{t("cta.fact1.title")}</div>
                <div>{t("cta.fact1.desc")}</div>
              </div>
              <div className="cta-fact">
                <div className="eyebrow">{t("cta.fact2.title")}</div>
                <div>{t("cta.fact2.desc")}</div>
              </div>
              <div className="cta-fact">
                <div className="eyebrow">{t("cta.fact3.title")}</div>
                <div>{t("cta.fact3.desc")}</div>
              </div>
              <div className="cta-fact">
                <div className="eyebrow">{t("cta.fact4.title")}</div>
                <div>{t("cta.fact4.desc")}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="fl-footer">
        <div className="fl-container">
          <div className="footer-grid">
            <div>
              <SiteLink href="/" className="fl-logo footer-logo-link">
                <LogoMark />
                Finlynq
              </SiteLink>
              <p className="footer-blurb">
                {t("footer.blurb")}
              </p>
            </div>
            <div>
              <h5>{t("footer.product")}</h5>
              <ul>
                <li><SiteLink href="/about">{t("footer.about")}</SiteLink></li>
                <li><a href="#features">{t("nav.features")}</a></li>
                <li><a href="#flow">{t("nav.how")}</a></li>
                <li><SiteLink href="/mcp-guide">{t("footer.apiGuide")}</SiteLink></li>
                <li><SiteLink href="/roadmap">{t("nav.roadmap")}</SiteLink></li>
                <li><SiteLink href="/releases">{t("footer.releases")}</SiteLink></li>
                <li><SiteLink href="/glossary">{t("footer.glossary")}</SiteLink></li>
                <li><SiteLink href="/blog">{t("footer.blog")}</SiteLink></li>
                <li>
                  <a href="https://github.com/finlynq/finlynq" target="_blank" rel="noreferrer">
                    GitHub
                  </a>
                </li>
              </ul>
            </div>
            <div>
              <h5>{t("footer.hosting")}</h5>
              <ul>
                <li><SiteLink href="/cloud?tab=register">{t("footer.cloud")}</SiteLink></li>
                <li><SiteLink href="/self-hosted">{t("footer.selfHosted")}</SiteLink></li>
                <li>
                  <a href="https://github.com/finlynq/finlynq" target="_blank" rel="noreferrer">
                    {t("footer.docker")}
                  </a>
                </li>
              </ul>
            </div>
            <div>
              <h5>{t("nav.compare")}</h5>
              <ul>
                <li><SiteLink href="/vs">{t("footer.allComparisons")}</SiteLink></li>
                {COMPARISONS.map((c) => (
                  <li key={c.slug}>
                    <SiteLink href={`/vs/${c.slug}`}>{t("footer.vs", { name: c.name })}</SiteLink>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h5>{t("footer.community")}</h5>
              <ul>
                <li>
                  <a href="https://github.com/sponsors/finlynq" target="_blank" rel="noreferrer">
                    {"GitHub Sponsors"}
                  </a>
                </li>
                <li>
                  <a href="https://ko-fi.com/finlynq" target="_blank" rel="noreferrer">
                    Ko-fi
                  </a>
                </li>
                <li>
                  <a href="https://github.com/finlynq/finlynq/discussions" target="_blank" rel="noreferrer">
                    {t("footer.discussions")}
                  </a>
                </li>
                <li>
                  <SiteLink href="/privacy">{t("nav.privacy")}</SiteLink>
                </li>
                <li>
                  <SiteLink href="/terms">{t("footer.terms")}</SiteLink>
                </li>
              </ul>
            </div>
          </div>
          <div className="footer-meta">
            <div>{t("footer.rights", { year: String(new Date().getFullYear()) })}</div>
            <div className="badges">
              <span>{"AGPL v3"}</span>
              <span>AES-256</span>
              <span>{t("footer.mcpPowered")}</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
