// SimpleFIN API client. Protocol: https://www.simplefin.org/protocol.html
//
// Flow:
//   1. exchangeSetupToken(setupToken) — the setup token is base64 of a one-time
//      CLAIM URL. Decode it, POST (empty body), and the response body IS the
//      ACCESS URL (with HTTP Basic credentials embedded in the userinfo). The
//      claim is one-time: the claim URL is invalid after this call.
//   2. new SimpleFINClient(accessUrl).fetchAccounts() — GET {base}/accounts,
//      splitting the userinfo out of the access URL into an Authorization
//      header (never send credentials in the URL path/query).
//
// This module uses only globals (fetch, Buffer, URL) — no new deps, matching
// the wealthposition client's use of node built-ins.

import type { SimpleFinAccountsResponse } from "./transform";

export class SimpleFinApiError extends Error {
  constructor(
    message: string,
    public httpStatus: number,
  ) {
    super(message);
    this.name = "SimpleFinApiError";
  }
}

/** Thrown when a setup token can't be decoded/exchanged (bad or expired). */
export class SimpleFinSetupTokenError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SimpleFinSetupTokenError";
  }
}

/**
 * Called once per request, redirects included, with `redirect: "manual"`. The
 * app passes a fetch that only reaches public https addresses (the URLs here
 * come from the user); the default is the global fetch.
 */
type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

// A real SimpleFIN `/accounts` pull aggregates from the user's banks (MX behind
// the scenes) and can take well over 30s when it triggers a fresh refresh —
// especially across several linked accounts. A subsequent call returns the
// cached result quickly. 120s tolerates the cold pull; the caller can retry.
const DEFAULT_TIMEOUT_MS = 120_000;

// While the Bridge gathers a large answer it redirects, often back to the very
// same URL, and expects the client to keep following. Node's fetch gives up
// after 20 redirects, so we follow them ourselves (GH #549). The request
// timeout stays the overall time limit.
const MAX_REDIRECTS = 100;
/** Pause before asking the same URL again, so waiting is not a tight loop. */
const SAME_URL_PAUSE_MS = 1_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

interface RequestOptions {
  fetchImpl?: FetchImpl;
  timeoutMs?: number;
  /** For tests. */
  redirectPauseMs?: number;
}

/**
 * Exchange a one-time SimpleFIN setup token for a long-lived access URL.
 * The setup token is base64 of the claim URL; POSTing to it returns the
 * access URL (which embeds Basic-auth credentials in its userinfo).
 */
export async function exchangeSetupToken(
  setupToken: string,
  opts: RequestOptions = {},
): Promise<string> {
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchImpl);
  const token = (setupToken || "").trim();
  if (!token) throw new SimpleFinSetupTokenError("Setup token is empty");

  let claimUrl: string;
  try {
    claimUrl = Buffer.from(token, "base64").toString("utf8").trim();
  } catch {
    throw new SimpleFinSetupTokenError("Setup token is not valid base64");
  }
  if (!/^https?:\/\//i.test(claimUrl)) {
    throw new SimpleFinSetupTokenError(
      "Setup token did not decode to a claim URL",
    );
  }

  let res: Response;
  try {
    res = await withTimeout(
      (signal) =>
        fetchFollowingRedirects(
          fetchImpl,
          claimUrl,
          { method: "POST", headers: { "Content-Length": "0" }, signal },
          opts.redirectPauseMs,
        ),
      opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
  } catch (err) {
    if (err instanceof SimpleFinApiError) throw new SimpleFinSetupTokenError(err.message);
    if (err instanceof Error && err.name === "AbortError") {
      throw new SimpleFinSetupTokenError("SimpleFIN took too long to respond. Try again in a moment.");
    }
    // One answer for every reason the address can't be reached.
    throw new SimpleFinSetupTokenError(
      "Couldn't reach the SimpleFIN address in this setup token. Check the token and try again.",
      { cause: err },
    );
  }

  // The answer's text never goes into a message: only its status does.
  if (!res.ok) {
    throw new SimpleFinSetupTokenError(
      `SimpleFIN did not accept this setup token (HTTP ${res.status}). Setup tokens work once; create a new one and try again.`,
    );
  }
  const body = (await res.text()).trim();
  if (!/^https?:\/\//i.test(body)) {
    throw new SimpleFinSetupTokenError(
      "Claim did not return a valid access URL",
    );
  }
  return body;
}

export interface FetchAccountsOptions {
  /** Epoch seconds — only return transactions on/after this. */
  startDate?: number;
  /** Epoch seconds — only return transactions on/before this. */
  endDate?: number;
  /** Include still-pending transactions (default false). */
  pending?: boolean;
}

export class SimpleFINClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly fetchImpl: FetchImpl;
  private readonly timeoutMs: number;
  private readonly redirectPauseMs: number | undefined;

  constructor(accessUrl: string, opts: RequestOptions = {}) {
    let parsed: URL;
    try {
      parsed = new URL(accessUrl);
    } catch {
      throw new SimpleFinApiError("Invalid SimpleFIN access URL", 0);
    }
    const user = decodeURIComponent(parsed.username);
    const pass = decodeURIComponent(parsed.password);
    this.authHeader = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
    // Strip credentials from the URL we actually hit — creds go in the header.
    parsed.username = "";
    parsed.password = "";
    // Drop any trailing slash so `${base}/accounts` is well-formed.
    this.baseUrl = parsed.toString().replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchImpl);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.redirectPauseMs = opts.redirectPauseMs;
  }

  async fetchAccounts(
    opts: FetchAccountsOptions = {},
  ): Promise<SimpleFinAccountsResponse> {
    const params = new URLSearchParams();
    if (opts.startDate != null) params.set("start-date", String(Math.floor(opts.startDate)));
    if (opts.endDate != null) params.set("end-date", String(Math.floor(opts.endDate)));
    if (opts.pending) params.set("pending", "1");
    const qs = params.toString();
    const url = `${this.baseUrl}/accounts${qs ? `?${qs}` : ""}`;

    let res: Response;
    try {
      res = await withTimeout(
        (signal) =>
          fetchFollowingRedirects(
            this.fetchImpl,
            url,
            {
              method: "GET",
              headers: { Authorization: this.authHeader, Accept: "application/json" },
              signal,
            },
            this.redirectPauseMs,
          ),
        this.timeoutMs,
      );
    } catch (err) {
      // The timeout aborts the fetch → AbortError. Surface a clear, retryable
      // message rather than a raw abort (the aggregator is often mid-refresh).
      if (err instanceof Error && err.name === "AbortError") {
        throw new SimpleFinApiError(
          "SimpleFIN took too long to respond — your bank may be mid-sync. Try again in a moment.",
          504,
        );
      }
      throw err;
    }

    if (!res.ok) {
      throw new SimpleFinApiError(`SimpleFIN /accounts failed (HTTP ${res.status})`, res.status);
    }

    let body: SimpleFinAccountsResponse;
    try {
      body = (await res.json()) as SimpleFinAccountsResponse;
    } catch {
      throw new SimpleFinApiError("SimpleFIN /accounts returned non-JSON", res.status);
    }
    if (!body || !Array.isArray(body.accounts)) {
      throw new SimpleFinApiError("SimpleFIN /accounts response missing accounts[]", res.status);
    }
    return body;
  }
}

type RedirectableInit = {
  method: "GET" | "POST";
  headers: Record<string, string>;
  signal: AbortSignal;
};

/**
 * `fetch` that follows up to MAX_REDIRECTS redirects itself. The Authorization
 * header goes only to the origin of the first request, and a redirect may not
 * leave https. Running out of redirects is a 504, the same "try again in a
 * moment" as a timeout.
 */
async function fetchFollowingRedirects(
  fetchImpl: FetchImpl,
  startUrl: string,
  init: RedirectableInit,
  pauseMs: number = SAME_URL_PAUSE_MS,
): Promise<Response> {
  const origin = new URL(startUrl).origin;
  let url = startUrl;
  let method = init.method;
  for (let hops = 0; ; hops++) {
    const headers = { ...init.headers };
    if (new URL(url).origin !== origin) delete headers.Authorization;
    if (method === "GET") delete headers["Content-Length"];
    const res = await fetchImpl(url, {
      method,
      headers,
      signal: init.signal,
      redirect: "manual",
      cache: "no-store",
    });
    const location = REDIRECT_STATUSES.has(res.status) ? res.headers.get("location") : null;
    if (!location) return res;
    // Free the connection; the body of a redirect is never read.
    await res.body?.cancel().catch(() => {});
    if (hops >= MAX_REDIRECTS) {
      throw new SimpleFinApiError(
        "SimpleFIN is still preparing your data. Try again in a moment.",
        504,
      );
    }
    const next = redirectTarget(location, url);
    // As browsers and fetch do: 303 always becomes a GET, 301/302 when it was a POST.
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
    }
    if (next === new URL(url).toString()) await pause(pauseMs, init.signal);
    url = next;
  }
}

function redirectTarget(location: string, from: string): string {
  let next: URL;
  try {
    next = new URL(location, from);
  } catch {
    throw new SimpleFinApiError("SimpleFIN sent a redirect that can't be followed", 502);
  }
  const allowed =
    next.protocol === "https:" || (next.protocol === "http:" && new URL(from).protocol === "http:");
  if (!allowed) throw new SimpleFinApiError("SimpleFIN sent a redirect that can't be followed", 502);
  // fetch refuses a URL with credentials in it; ours travel in the header.
  next.username = "";
  next.password = "";
  next.hash = "";
  return next.toString();
}

/** Wait, unless the overall timeout ends first (then reject like fetch does). */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Run a fetch with an AbortSignal timeout. */
async function withTimeout(
  run: (signal: AbortSignal) => Promise<Response>,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
