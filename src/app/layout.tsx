import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { ThemeProvider } from "@/components/theme-provider";
import { JsonLd, organizationSchema } from "@/components/seo/json-ld";
import { SITE_URL } from "@/lib/seo/site";
import { fontVariables } from "@/fonts/fonts";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { getLocaleDef, localeFontFamily } from "@/lib/i18n/locales";
import { fontBootScript } from "@/lib/fonts/registry";
import { LocaleSync } from "@/components/locale-sync";
import type { Messages } from "@/i18n/messages";
import "./globals.css";

// GH #478: the dark style (src/components/dark-style.ts), set before first paint like the font
// (the font's script is per language: fontBootScript in src/lib/fonts/registry.ts).
const THEME_FOUC_SCRIPT = `(function(){try{var k=localStorage.getItem("pf-dark-style");if(k==="dim"||k==="midnight"){document.documentElement.setAttribute("data-dark-style",k)}}catch(e){}})();`;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Finlynq: open-source personal finance with a first-party MCP server",
  description:
    "Finlynq: open-source personal finance with a first-party MCP server. Free hosted at finlynq.com/cloud, or self-host with Docker. AGPL v3.",
  applicationName: "Finlynq",
  keywords: [
    "personal finance",
    "open source personal finance",
    "self-hosted personal finance",
    "MCP server",
    "Model Context Protocol",
    "budgeting app",
    "Claude personal finance",
    "AGPL personal finance",
  ],
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }],
  },
  openGraph: {
    type: "website",
    siteName: "Finlynq",
    locale: "en_US",
    url: "/",
    title: "Finlynq: track your money here, analyze it anywhere",
    description:
      "Open-source personal finance with a first-party MCP server. Connect Claude, Cursor, or any AI assistant. Per-user envelope encryption. Self-host or free cloud.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Finlynq: track your money here, analyze it anywhere",
    description:
      "Open-source personal finance with a first-party MCP server. Connect any AI assistant. Self-host or free cloud.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0e11" },
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Per-request CSP nonce set by middleware (B10 / finding C-8). Forwarded
  // to next-themes so its FOUC-prevention inline script carries the nonce.
  // Falls back to undefined if middleware didn't run (e.g. static export);
  // next-themes treats `undefined` as "no nonce".
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // Localization (docs/localization.md): the resolved locale sets lang + dir,
  // and the UI font is the language's default (data-font) until the inline
  // script swaps in the person's stored choice for that language's script.
  const locale = await getLocale();
  // The public pages' text (`site`) is large and only they need it: each brings
  // its own provider (SiteMessages), so the app doesn't carry it.
  const { site: _site, ...messages } = await getMessages();
  const localeDef = getLocaleDef(locale);
  const localeFont = localeFontFamily(localeDef);
  const localeFontStyle = localeFont
    ? ({ "--font-locale": localeFont } as React.CSSProperties)
    : undefined;

  return (
    // Font CSS variables (self-hosted via next/font/local, src/fonts/fonts.ts)
    // MUST live on <html> so they exist at :root —
    // globals.css consumes them via --font-sans + the [data-font] overrides, which
    // apply at :root/<html>. CSS custom properties inherit DOWN, not up; on <body>
    // they'd be invisible to :root and --font-sans would resolve to nothing
    // (FINLYNQ-225 cycle-2 fix).
    <html
      lang={localeDef.code}
      dir={localeDef.dir}
      suppressHydrationWarning
      className={fontVariables}
      style={localeFontStyle}
      data-font={localeDef.defaultFont}
      data-locale-font={localeFont ? "" : undefined}
    >
      {/* FOUC-prevention for font preference (FINLYNQ-225).
          Runs before paint, sets data-font on <html> from localStorage (the
          stored choice for this language's script, if it covers it).
          nonce required by strict-dynamic CSP (mirrors next-themes pattern). */}
      <head>
        <script
          suppressHydrationWarning
          nonce={typeof window === "undefined" ? nonce : ""}
          dangerouslySetInnerHTML={{ __html: fontBootScript(localeDef) + THEME_FOUC_SCRIPT }}
        />
      </head>
      <body className="antialiased noise-bg">
        <JsonLd data={organizationSchema()} />
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
          nonce={nonce}
        >
          <NextIntlClientProvider locale={locale} messages={messages as Messages}>
            <LocaleSync />
            {children}
          </NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
