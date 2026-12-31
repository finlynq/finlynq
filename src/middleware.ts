import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getRequestOrigins } from "@/lib/request-origins";
import { PATHNAME_HEADER } from "@/lib/i18n/scope";
import { splitSitePath } from "@/lib/i18n/site";

/**
 * Allowed origins for managed (hosted) mode.
 * In self-hosted mode, CORS is not needed (same-origin).
 *
 * Each entry MUST be a full origin (scheme + host + optional port).
 * Wildcards or path components are rejected at module load.
 */
const RAW_ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/**
 * Validate every entry of ALLOWED_ORIGINS at module load. The check rejects
 * `*`, paths, missing schemes, etc. — Cross-Origin-Resource-Sharing wildcards
 * + cookie-auth would be a confused-deputy bug. Throw at boot rather than
 * silently allow a misconfigured production deploy.
 */
function validateAllowedOrigins(entries: string[]): string[] {
  const httpsOriginRe = /^https:\/\/[^\s/]+$/;
  const localhostRe = /^http:\/\/localhost(:\d+)?$/;
  const loopbackRe = /^http:\/\/127\.0\.0\.1(:\d+)?$/;
  for (const entry of entries) {
    if (
      entry === "*" ||
      entry === "null" ||
      !(
        httpsOriginRe.test(entry) ||
        localhostRe.test(entry) ||
        loopbackRe.test(entry)
      )
    ) {
      throw new Error(
        `[middleware] Invalid ALLOWED_ORIGINS entry: ${JSON.stringify(
          entry
        )}. Each entry must be a full origin like "https://app.finlynq.com" or "http://localhost:3000". Wildcards and paths are not allowed.`
      );
    }
  }
  return entries;
}

const MANAGED_ALLOWED_ORIGINS = validateAllowedOrigins(RAW_ALLOWED_ORIGINS);

function getCorsHeaders(request: NextRequest): Record<string, string> {
  const origin = request.headers.get("origin");

  // If no allowed origins configured (self-hosted), skip CORS
  if (MANAGED_ALLOWED_ORIGINS.length === 0) {
    return {};
  }

  // Check if the origin is allowed
  if (origin && MANAGED_ALLOWED_ORIGINS.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Max-Age": "86400",
    };
  }

  return {};
}

/**
 * Resolve the origins that count as "us" for this request. Combines the
 * URL-derived fallback with a Host-header + X-Forwarded-Proto-derived
 * origin when the request came in via a reverse proxy. See
 * [src/lib/request-origins.ts] for the full threat-model rationale and
 * why `nextUrl.host` alone is unreliable (it reflects HOSTNAME=0.0.0.0
 * from the systemd unit, not the public hostname). Issue #176.
 */
function getOwnOriginsFor(request: NextRequest): string[] {
  return getRequestOrigins({
    fallbackOrigin: request.nextUrl.origin,
    fallbackProtocol: request.nextUrl.protocol,
    hostHeader: request.headers.get("host"),
    getHeader: (name) => request.headers.get(name),
  });
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const AUTH_COOKIE = "pf_session";

/**
 * Pre-auth state-changing routes that authenticate via a request-bound
 * credential (password, reset token, email-verification token), NOT the
 * `pf_session` cookie. These must bypass the CSRF gate even when a stale
 * session cookie is attached, otherwise users with leftover cookies from
 * a previous session 403 when they try to log in or recover their account.
 *
 * Login CSRF is mitigated by SameSite=Lax on the freshly-issued session
 * cookie (an attacker-cross-site POST can't read it back) and by the user
 * having to supply correct credentials in the first place — there is no
 * server-state mutation an attacker can drive without those credentials.
 *
 * Confirm/verify routes are URL-token authenticated; the token itself is
 * the unguessable CSRF nonce.
 */
const CSRF_BYPASS_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/password-reset/request",
  "/api/auth/password-reset/confirm",
  "/api/auth/verify-email",
  // GH #506 — the second step of a two-factor sign-in. It authenticates with
  // the pending token in the BODY (issued only after a correct password), not
  // the session cookie, exactly like login. Without this the phone app, which
  // sends no Origin, was refused whenever its cookie jar still held an old
  // session cookie.
  "/api/auth/mfa/verify",
  // GH #501 — passkey sign-in. Authenticates with the signed WebAuthn
  // assertion in the body (challenge-bound, origin-checked), not the cookie.
  "/api/auth/passkey/login",
]);

/**
 * Origin/Referer CSRF check for state-changing requests that authenticate via
 * the `pf_session` cookie.
 *
 * Bearer-authenticated requests (Authorization header) carry their own bound
 * credential and are not vulnerable to confused-deputy CSRF — those are
 * skipped here so MCP HTTP, OAuth, and API-key clients keep working.
 *
 * The allowlist is the request's own origin (as derived from
 * `request.nextUrl.origin`) plus anything explicitly listed in
 * `ALLOWED_ORIGINS`. This means same-site requests always succeed and
 * cross-origin POSTs from a phishing page are rejected before any handler
 * runs.
 *
 * Returns null when the request passes the gate, or a 403 NextResponse when
 * it should be blocked.
 */
function csrfCheck(request: NextRequest): NextResponse | null {
  if (!STATE_CHANGING_METHODS.has(request.method)) return null;

  // Pre-auth state-changing routes (login, register, password-reset, email
  // verification) bypass the gate. They authenticate via password / reset
  // token / email token rather than the session cookie, and a stale cookie
  // from a previous session would otherwise 403 a fresh login attempt.
  if (CSRF_BYPASS_PATHS.has(request.nextUrl.pathname)) return null;

  // Bearer / API-key flows authenticate per-request via a bound credential
  // that a foreign origin can't read or replay via cookie-CSRF. Skip them.
  // Mirrors the strategy selection in `selectStrategy()` in
  // `src/lib/auth/require-auth.ts`.
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    return null;
  }
  if (request.headers.get("x-api-key")) return null;
  try {
    const urlToken = request.nextUrl.searchParams.get("token");
    if (urlToken && urlToken.startsWith("pf_")) return null;
  } catch {
    /* ignore — fall through to cookie check */
  }

  // Only enforce on requests that are actually riding the session cookie.
  const sessionCookie = request.cookies.get(AUTH_COOKIE);
  if (!sessionCookie) return null;

  // Includes both the URL-derived origin AND the proxy-reported origin
  // when behind Caddy/nginx (X-Forwarded-Proto). See issue #176 — without
  // the proxy-derived entry, every same-origin POST 403s because Next.js
  // sees the binding as `http://localhost:<port>` while the browser sends
  // `Origin: https://...`.
  const allowed = new Set<string>([
    ...getOwnOriginsFor(request),
    ...MANAGED_ALLOWED_ORIGINS,
  ]);

  const origin = request.headers.get("origin");
  if (origin) {
    if (!allowed.has(origin)) {
      return NextResponse.json(
        { error: "csrf-rejected" },
        { status: 403 }
      );
    }
    return null;
  }

  // No Origin header — fall back to Referer. Browsers send Referer on
  // top-level form-POST navigations under SameSite=Lax. Compare its origin
  // against the allowlist.
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!allowed.has(refOrigin)) {
        return NextResponse.json(
          { error: "csrf-rejected" },
          { status: 403 }
        );
      }
      return null;
    } catch {
      // Malformed Referer
      return NextResponse.json(
        { error: "csrf-rejected" },
        { status: 403 }
      );
    }
  }

  // Cookie-auth state-changing request with NO Origin and NO Referer header
  // is pathological — modern browsers always send at least one. Block.
  return NextResponse.json(
    { error: "csrf-rejected" },
    { status: 403 }
  );
}

/**
 * SHA-256 hashes of framework-injected inline <style> blocks (FINLYNQ-83 phase 3).
 *
 * These are the inline CSS blocks emitted into the SSR HTML by Next.js itself
 * — today there's exactly one, the 222-byte stylesheet Next.js bakes into its
 * default `_global-error.html` (the 500 page) and the equivalent `<style>` that
 * the in-bundle error / not-found React boundary injects at runtime. Both
 * render the identical CSS string, so a single hash covers both surfaces.
 *
 * Extraction: `node` walked `.next/server/app/_global-error.html` plus the
 * SSR chunks under `.next/server/chunks/ssr/`, regex-matched every
 * `<style>...</style>` block, and hashed the inner text with SHA-256.
 *
 * The hash is appended to BOTH the enforcing `style-src` (after phase 5 flips
 * `'unsafe-inline'` out) AND the Report-Only `style-src` today (so the
 * Report-Only sink stops logging the not-found / 500 pages as violations).
 *
 * Re-snapshotting: any Next.js minor bump that touches the error-page CSS
 * (rare — the string hasn't changed since Next 12) will surface as
 * `[csp-report]` lines on /not-found / /error after deploy. Re-run the
 * extraction and update this const.
 *
 * Hash for the current Next.js (^16, app router): the 222-byte error CSS.
 */
const FRAMEWORK_STYLE_HASHES = [
  "'sha256-ybR9Y4T3awQNBE4FheACcusKsc8nree1t2vQRl3tP7w='",
] as const;

/**
 * SHA-256 hashes of library-injected inline styles — Recharts SVG attrs,
 * framer-motion runtime <style> blocks, etc. (FINLYNQ-83 phase 4).
 *
 * Currently empty: phase 4 lands AFTER ≥7 days of Report-Only telemetry from
 * prod, at which point we journalctl-grep `[csp-report]` lines, extract every
 * distinct `style-sample` from the violations, and populate this list. Keeping
 * the const here so phase 4 is a one-file edit.
 *
 * HASH SNAPSHOT FOR <recharts@TBD, framer-motion@TBD> — when populated, name
 * the exact versions in this comment so dep bumps surface as drift.
 */
const LIBRARY_STYLE_HASHES: readonly string[] = [];

/**
 * Generate a cryptographically random nonce for per-request CSP.
 * 16 random bytes encoded as base64 — meets the CSP spec's recommendation
 * (≥128 bits of entropy). `crypto.randomUUID` would also work but base64
 * keeps the header shorter.
 */
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  // Base64-encode without using Buffer (Edge runtime compat).
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function middleware(request: NextRequest) {
  // Handle CORS preflight requests
  if (request.method === "OPTIONS") {
    const corsHeaders = getCorsHeaders(request);
    if (Object.keys(corsHeaders).length > 0) {
      return new NextResponse(null, { status: 204, headers: corsHeaders });
    }
    return new NextResponse(null, { status: 204 });
  }

  // CSRF Origin/Referer gate for cookie-auth'd state-changing requests.
  const csrfBlock = csrfCheck(request);
  if (csrfBlock) return csrfBlock;

  // Per-request CSP nonce (B10 / finding C-8). Server components read this
  // via `headers().get('x-nonce')` and pass it to <ThemeProvider> + <Script>
  // so framework-injected and app-injected inline scripts can be tagged.
  // We propagate it BOTH on the inbound request headers (for `headers()`
  // RSC reads) AND in the outbound CSP `script-src` directive.
  const nonce = generateNonce();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // The request path, for the root layout's locale resolution (pages outside
  // the app always render English; see src/lib/i18n/scope.ts). Always
  // overwritten here, so a client can't supply its own.
  requestHeaders.set(PATHNAME_HEADER, request.nextUrl.pathname);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  // CORS headers for managed mode
  const corsHeaders = getCorsHeaders(request);
  for (const [key, value] of Object.entries(corsHeaders)) {
    response.headers.set(key, value);
  }

  // GA loads only on public marketing pages (/, /cloud, /self-hosted, /vs/*),
  // so its hosts are added to script-src/img-src/connect-src for those routes
  // only. The /vs/<competitor> comparison pages are public research-mode reads
  // and need analytics to measure which comparisons drive signups.
  // A translated page (`/es/cloud`) gets the policy of its English original.
  const pathname = splitSitePath(request.nextUrl.pathname).path;
  const isWebsite =
    pathname === "/" ||
    pathname === "/cloud" ||
    pathname === "/self-hosted" ||
    pathname === "/about" ||
    pathname === "/blog" ||
    pathname === "/releases" ||
    pathname === "/roadmap" ||
    pathname === "/vs" ||
    pathname === "/glossary" ||
    pathname === "/mcp-guide" ||
    pathname.startsWith("/cloud/") ||
    pathname.startsWith("/self-hosted/") ||
    pathname.startsWith("/vs/") ||
    pathname.startsWith("/blog/") ||
    pathname.startsWith("/releases/") ||
    pathname.startsWith("/glossary/") ||
    pathname.startsWith("/mcp-guide/") ||
    pathname.startsWith("/docs");

  // CSP `script-src` policy — per-request nonce + 'strict-dynamic'
  // (B10 / finding C-8).
  //
  // 'strict-dynamic' propagates trust transitively: a script loaded with a
  // valid nonce can in turn load other scripts (covers Next.js HMR + the GA
  // gtag loader). When 'strict-dynamic' is present, host-source allowlists
  // (e.g. `https://www.googletagmanager.com`) are IGNORED by modern browsers
  // — the nonce'd loader brings the trust with it.
  //
  // 'unsafe-eval' is dev-only — Next.js's HMR / React Refresh runtimes
  // evaluate code via `eval`/`new Function` in dev mode. Production builds
  // do not need it.
  const isDev = process.env.NODE_ENV !== "production";

  const scriptSrcParts = [
    "script-src",
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    // Legacy browser fallback. CSP3-compliant browsers ignore these when
    // 'strict-dynamic' is present; older ones (which would otherwise block
    // every script) accept them.
    "https:",
    "http:",
  ];
  if (isDev) {
    scriptSrcParts.push("'unsafe-eval'");
  }
  const scriptSrc = scriptSrcParts.join(" ");

  const imgSrc = isWebsite
    ? "img-src 'self' data: blob: https://coin-images.coingecko.com https://assets.coingecko.com https://www.google-analytics.com https://www.googletagmanager.com"
    : "img-src 'self' data: blob: https://coin-images.coingecko.com https://assets.coingecko.com";

  const connectSrc = isWebsite
    ? "connect-src 'self' https://www.google-analytics.com https://*.analytics.google.com https://*.google-analytics.com https://www.googletagmanager.com"
    : "connect-src 'self'";

  // Content Security Policy — script-src is now nonce-based with
  // 'strict-dynamic'. 'unsafe-inline' has been removed from script-src
  // entirely; 'object-src none' blocks Flash/`<object>`/`<embed>`.
  //
  // ── style-src 'unsafe-inline' — known gap, deferred ─────────────────────
  //
  // Removing 'unsafe-inline' from style-src is documented as Open #9 in
  // SECURITY_HANDOVER_2026-05-07.md, with the disposition: "Real work —
  // needs hashing inline styles or migrating to CSS modules. Scope it
  // before starting."
  //
  // Every React `style={{ ... }}` prop renders as an HTML
  // `style="..."` attribute. HTML attributes can't carry CSP nonces
  // (only `<style>` and `<script>` tags can), so removing 'unsafe-inline'
  // from style-src would break every component that uses the `style`
  // prop. CSP 3 also lacks a 'strict-dynamic' equivalent for styles.
  // Adding a nonce alongside 'unsafe-inline' DOES NOT help — browsers
  // disable 'unsafe-inline' as soon as a nonce or hash appears, breaking
  // the same callsites.
  //
  // The migration path is:
  //   1. Audit every `style={{ ... }}` in the codebase. Most can be
  //      replaced with Tailwind atomic classes (statically compiled, no
  //      inline output).
  //   2. The remaining handful that need dynamic values (e.g. percent
  //      widths in progress bars, computed colors) should move to CSS
  //      custom properties set via className + a `--var` declaration.
  //   3. Next.js's built-in not-found / error pages ship inline <style>
  //      blocks; can't change those without forking the framework. Hash
  //      them with `'sha256-...'` once they're stable.
  //
  // Threat model: an XSS that escapes script-src (which it can't, post B10)
  // could set inline styles to exfiltrate via background-image: url(attacker)
  // or @import — the same exfil vector pixel-tracker abuse uses. The
  // 'object-src none' + 'frame-ancestors none' + nonce-based script-src
  // already block the more direct exfiltration paths; style-based exfil is
  // narrow but real. Worth eventually closing.
  // Reporting endpoints (FINLYNQ-83 phase 1) — wired into BOTH the enforcing
  // and Report-Only CSP directives below. `report-uri` is the legacy CSP-L2
  // directive still required by older browsers; `report-to` is the modern
  // Reporting-API channel, named via the matching `Report-To` response
  // header set further down.
  const cspReportDirectives = "report-uri /api/csp-report; report-to csp-endpoint";

  const cspDirectives = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    imgSrc,
    "font-src 'self'",
    connectSrc,
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    cspReportDirectives,
  ];
  response.headers.set("Content-Security-Policy", cspDirectives.join("; "));

  // Sibling Content-Security-Policy-Report-Only header — identical to the
  // enforcing CSP above EXCEPT `style-src` omits `'unsafe-inline'`. The
  // browser evaluates this policy in parallel with the enforcing one and
  // emits `Refused to apply inline style` reports for every violation,
  // without actually blocking the style (the enforcing policy still allows
  // it). This gives us the inventory of inline-style callsites we need
  // before we can remove `'unsafe-inline'` from the enforcing policy.
  //
  // Reports flow into `/api/csp-report` (Phase 1) via both `report-uri`
  // (legacy) and `report-to` (Reporting API). The endpoint logs structured
  // JSON to stdout → journalctl, which the Phase 3/4 hash-extraction step
  // greps to build the framework + library style-hash snapshot.
  //
  // Route-aware in the same way as the enforcing CSP: `scriptSrc`,
  // `imgSrc`, and `connectSrc` are already computed per-request based on
  // `isWebsite`, so reusing them here keeps the two policies in sync.
  // Report-Only style-src includes the framework + library hash sets (phase
  // 3 + 4 deliverables). Each hash drops a known framework / library inline
  // <style> block from the violation log. Today phase 3 covers the Next.js
  // error-page hash; phase 4 will append the Recharts / framer-motion set
  // after ≥7 days of prod telemetry.
  const reportOnlyStyleSrc = [
    "style-src 'self'",
    ...FRAMEWORK_STYLE_HASHES,
    ...LIBRARY_STYLE_HASHES,
  ].join(" ");

  const reportOnlyDirectives = [
    "default-src 'self'",
    scriptSrc,
    reportOnlyStyleSrc,
    imgSrc,
    "font-src 'self'",
    connectSrc,
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    cspReportDirectives,
  ];
  response.headers.set(
    "Content-Security-Policy-Report-Only",
    reportOnlyDirectives.join("; ")
  );

  // Report-To response header — names the `csp-endpoint` group referenced
  // by the `report-to csp-endpoint` CSP directives above. Modern browsers
  // use this Reporting API channel; older browsers fall back to the
  // `report-uri /api/csp-report` directive. Both target the same handler.
  response.headers.set(
    "Report-To",
    JSON.stringify({
      group: "csp-endpoint",
      max_age: 86400,
      endpoints: [{ url: "/api/csp-report" }],
    })
  );

  // Expose the nonce on the response so route handlers / debugging tools
  // can read it. Server components read it via `headers().get('x-nonce')`
  // (set on the inbound request above).
  response.headers.set("x-nonce", nonce);

  // Prevent clickjacking
  response.headers.set("X-Frame-Options", "DENY");

  // Prevent MIME type sniffing
  response.headers.set("X-Content-Type-Options", "nosniff");

  // Referrer policy
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");

  // Permissions policy — disable unnecessary browser features
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=()"
  );

  return response;
}

export const config = {
  matcher: [
    // Apply to all routes except static files and Next.js internals
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
