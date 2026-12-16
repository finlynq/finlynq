import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { ThemeProvider } from "@/components/theme-provider";
import { JsonLd, organizationSchema } from "@/components/seo/json-ld";
import { SITE_URL } from "@/lib/seo/site";
import { fontVariables } from "@/fonts/fonts";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { getLocaleDef, localeFontFamily } from "@/lib/i18n/locales";
import { LocaleSync } from "@/components/locale-sync";
import "./globals.css";

/** Inline script run before first paint to apply the stored font preference.
 *  Mirrors next-themes FOUC pattern — nonce carried by the <script> tag.
 *  storageKey must match FONT_STORAGE_KEY in font-provider.tsx. */
const FONT_FOUC_SCRIPT = `(function(){try{var k=localStorage.getItem("pf-font");var v=["geist","inter","ibm-plex-sans","atkinson","system"];if(k&&v.indexOf(k)!==-1&&k!=="geist"){document.documentElement.setAttribute("data-font",k)}}catch(e){}})();`;
// GH #478: the dark style (src/components/dark-style.ts), set before first paint like the font.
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
  // and a script without glyphs in the picker fonts swaps in its own font.
  const locale = await getLocale();
  const messages = await getMessages();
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
      data-locale-font={localeFont ? "" : undefined}
    >
      {/* FOUC-prevention for font preference (FINLYNQ-225).
          Runs before paint, sets data-font on <html> from localStorage.
          nonce required by strict-dynamic CSP (mirrors next-themes pattern). */}
      <head>
        <script
          suppressHydrationWarning
          nonce={typeof window === "undefined" ? nonce : ""}
          dangerouslySetInnerHTML={{ __html: FONT_FOUC_SCRIPT + THEME_FOUC_SCRIPT }}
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
          <NextIntlClientProvider locale={locale} messages={messages}>
            <LocaleSync />
            {children}
          </NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
