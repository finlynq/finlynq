import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// next-intl without locale-prefixed routing: the locale comes from the user's
// setting / cookie / Accept-Language (src/i18n/request.ts, docs/localization.md).
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// Security headers applied to every route. CSP was shipped as Report-Only in
// `50a1742` (2026-04-22) for a watch window; flipped to enforced on
// 2026-04-23 after a clean week.
//
// NOTE (B10, 2026-05-07): the AUTHORITATIVE CSP is set by middleware on
// every HTML response — it carries a per-request nonce and the `script-src`
// directive built around `'nonce-...' 'strict-dynamic'`. The static CSP
// below is a fallback for the rare case where middleware doesn't run
// (matcher excludes `_next/static` etc., which don't render HTML anyway).
// Keep `'unsafe-inline'` here as a defensive fallback only; middleware will
// overwrite this header in practice.
const CSP_DIRECTIVES = [
  "default-src 'self'",
  // Fallback only — middleware overrides with a nonce-based directive on
  // every HTML response. See src/middleware.ts.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.googletagmanager.com",
  // Tailwind + shadcn emit inline styles at render time — unavoidable.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://assets.coingecko.com https://coin-images.coingecko.com https://www.google-analytics.com https://www.googletagmanager.com",
  "font-src 'self' data:",
  "connect-src 'self' https://query1.finance.yahoo.com https://api.coingecko.com https://www.google-analytics.com https://*.analytics.google.com https://*.google-analytics.com https://www.googletagmanager.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const SECURITY_HEADERS = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains; preload",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  { key: "Content-Security-Policy", value: CSP_DIRECTIVES },
];

const nextConfig: NextConfig = {
  // Drop the X-Powered-By: Next.js header (FINLYNQ-157 — tech-stack disclosure).
  // The Via: 1.1 Caddy header is stripped by the Caddy reverse proxy; see ops note.
  poweredByHeader: false,
  reactCompiler: true,
  // Standalone output for Docker deployments (produces .next/standalone)
  output: "standalone",
  experimental: {
    // Next cuts a request body at 10 MB before the route sees it, so a larger
    // backup or statement arrived as broken JSON. The upload routes cap
    // themselves at 20 MB; let that be the limit that answers.
    proxyClientMaxBodySize: "21mb",
  },
  typescript: {
    // Strict typecheck enforced on production build (FINLYNQ-11, 2026-05-17).
    // CI also runs `tsc --noEmit`; this is defense in depth.
    ignoreBuildErrors: false,
  },
  serverExternalPackages: ["pg", "pdf-parse", "@napi-rs/canvas"],
  // Keep runtime data out of the build output (2026-11-10). File tracing can't
  // resolve the dynamic paths built from getUploadsBaseDir() (feedback
  // attachments) or server-logger's pf-server.log, so it globbed the project
  // root and listed every user upload under uploads/feedback/** in the route
  // traces; the standalone step then copied real users' attachments into
  // .next/standalone/uploads on every build. The app never reads that copy
  // (it uses <root>/uploads, or PF_UPLOADS_DIR). Turbopack honours this key for
  // route traces (measured on 16.2.12); the instrumentation hook's trace is not
  // route-keyed and still lists pf-server.log. The turbopackIgnore hints in
  // uploads-dir.ts / feedback/attachment.ts stop the glob itself.
  // Pinned by tests/build-trace-excludes.test.ts.
  outputFileTracingExcludes: {
    "*": ["uploads/**", "pf-server.log"],
  },
  // Compile .ts workspace packages directly (they ship source, not dist).
  transpilePackages: ["@finlynq/import-connectors"],
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // When deployed behind Nginx as the managed instance, the app is served
  // under /app. Set NEXT_BASE_PATH=/app at build time to enable this.
  ...(process.env.NEXT_BASE_PATH ? { basePath: process.env.NEXT_BASE_PATH } : {}),
  // /mcp is a vanity shortcut for the MCP server. 308 preserves POST/SSE bodies,
  // so Claude's connector flow (MCP Streamable HTTP + OAuth .well-known discovery)
  // follows the redirect cleanly.
  async redirects() {
    return [
      { source: "/mcp", destination: "/api/mcp", permanent: true },
      { source: "/mcp/:path*", destination: "/api/mcp/:path*", permanent: true },
      // Money-in consolidation (2026-06-04): /import is the single
      // account-anchored surface. The legacy standalone routes fold into it
      // and their page files are deleted (Phase 6), so these redirects are now
      // the only thing serving those paths. Query strings (?account=, ?id=)
      // are preserved automatically. Not permanent yet — still soaking on dev;
      // flip to permanent at prod promotion. /import/pending is NOT matched
      // (it's a live route — the standalone staged-review surface).
      { source: "/inbox", destination: "/import", permanent: false },
      { source: "/reconcile", destination: "/import", permanent: false },
      { source: "/import/reconcile", destination: "/import", permanent: false },
      // /import/classic was the temporary legacy-hub backup (Phase 3b → 6);
      // deleted after validation. Redirect so old bookmarks don't 404.
      { source: "/import/classic", destination: "/import", permanent: false },
      // Subscriptions + Bill Calendar merged into one page (2026-10); the
      // calendar is now a view of /subscriptions.
      { source: "/calendar", destination: "/subscriptions?view=calendar", permanent: false },
      // The Alderfi comparison was removed (2026-12): it has not released
      // anything to compare with. Old links land on the comparison index.
      { source: "/vs/alderfi", destination: "/vs", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS,
      },
    ];
  },
};

export default withNextIntl(nextConfig);
