// Multi-currency FX engine — canonical USD model with triangulation.
//
// Storage: every rate is stored as `rate_to_usd` (1 unit of currency = N USD).
// Cross-rates are derived: getRate(EUR, CAD) = rate_to_usd[EUR] / rate_to_usd[CAD].
//
// Lookup priority inside getRateToUsd:
//   1. USD itself → 1.0 (short-circuit)
//   2. Most-specific user override (fx_overrides) for (currency, date)
//   3. fx_rates row for (currency, date)
//   4. Yahoo Finance fetch for `<CCY>USD=X` at that date — INSERT into fx_rates on success
//   5. Most-recent fx_rates row for `currency` (last effective rate; weekends/holidays/future)
//   6. Hardcoded fallback constants (only USD pairs we ship out of the box)
//   7. Return 1 with source='fallback' so the caller decides 503 vs write
//
// Crypto (BTC, ETH, USDC, USDT) routes through CoinGecko via crypto-service.ts.

import { db, schema } from "@/db";
import { and, eq, desc, gte, lte, isNull, or } from "drizzle-orm";
import { todayISO } from "@/lib/utils/date";
import { round2 } from "@/lib/currency-conversion";
import { marketFetch } from "@/lib/market-fetch";
import {
  SUPPORTED_CURRENCIES,
  isCryptoCurrency,
  isKnownCurrencyCode,
  isMetalCurrency,
  isReportableCurrency,
} from "@/lib/fx/supported-currencies";

export type RateSource = "yahoo" | "coingecko" | "stooq" | "override" | "stale" | "fallback";
export type RateLookup = { rate: number; source: RateSource; effectiveDate: string };

// Issue #231: per-leg source collapse for triangulated pairs. When `get_fx_rate`
// or `convert_amount` resolves a cross-rate it queries two legs (from→USD and
// to→USD); we want the top-level `source` to surface the worst leg so a caller
// inspecting a "yahoo" response isn't unknowingly using a stale fallback under
// the hood. Ranking (lower = better, higher = surfaced):
//   live (yahoo / coingecko / stooq)  <  override (positive label)  <  stale  <  fallback
// `override` is the *positive* label only when EVERY leg is overridden — one
// override + one stale degrades to "stale". When every leg is the same live
// provider, that provider's name is preserved.
const SOURCE_RANK: Record<RateSource, number> = {
  yahoo: 0,
  coingecko: 0,
  stooq: 0,
  override: 1,
  stale: 2,
  fallback: 3,
};

export function collapseLegSources(
  legs: ReadonlyArray<{ source: RateSource }>
): RateSource {
  if (legs.length === 0) return "fallback";
  // Pick the worst-ranked source.
  let worst: RateSource = legs[0].source;
  for (let i = 1; i < legs.length; i++) {
    if (SOURCE_RANK[legs[i].source] > SOURCE_RANK[worst]) worst = legs[i].source;
  }
  // Special case: keep a positive provider label ("yahoo"/"coingecko"/"stooq")
  // only when every leg uses that exact provider. Mixed live providers collapse
  // to the first leg's label arbitrarily; if any leg is degraded the worst-rank
  // pick already wins.
  if (SOURCE_RANK[worst] === 0) {
    const first = legs[0].source;
    return legs.every((l) => l.source === first) ? first : worst;
  }
  return worst;
}

// Currency + date validation helpers for the MCP tool boundary.
// IMPORTANT: do NOT call validateDate from inside getRateToUsdDetailed/getRate.
// `convertToAccountCurrency` (write paths) legitimately resolves rates for
// future-dated transactions and the `settleFutureFxRates` cron re-locks them
// when the date arrives. Future-date hard-rejects belong on the public MCP
// tool wrappers (`get_fx_rate`, `set_fx_override`, `convert_amount`), not in
// the engine. (Issue #206 — historical rates + cache poisoning.)
const SUPPORTED_CURRENCY_SET = new Set<string>(SUPPORTED_CURRENCIES);
const FALLBACK_CURRENCY_SET = new Set<string>(); // populated below after FALLBACK_RATE_TO_USD definition

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FX_MIN_DATE = "1970-01-01";

// Accepts the FX-engine set (SUPPORTED_CURRENCIES: fiat + crypto + metals) AND
// every currency a user can report in (REPORTABLE_FIAT_CURRENCIES, 146). Before
// GH #397 only the first, so the MCP FX tools (get_fx_rate, convert_amount,
// manage_fx_overrides) refused UZS while the app let users report in it, and
// the override tool could not repair a bad UZS rate. This is a CURRENCY
// check, not the ticker-vs-cash classification, so the reportable list is
// safe here (the two lists stay separate everywhere else).
export function validateCurrencyCode(code: string): string {
  const c = (code ?? "").trim().toUpperCase();
  if (!c) throw new Error("currency required");
  if (!SUPPORTED_CURRENCY_SET.has(c) && !FALLBACK_CURRENCY_SET.has(c) && !isReportableCurrency(c)) {
    throw new Error(`unknown currency: ${c}`);
  }
  return c;
}

export function validateFxDate(date: string): string {
  if (!date || !ISO_DATE_RE.test(date)) throw new Error("date must be YYYY-MM-DD");
  if (date < FX_MIN_DATE) throw new Error("date out of range (pre-1970)");
  // Use `todayISO()` declared below — function declarations are hoisted-equivalent
  // for `const` arrow assigned at module top-level via `function` form below; this
  // file uses an arrow `const`, so we inline the calculation to avoid TDZ.
  const today = new Date().toISOString().split("T")[0];
  if (date > today) throw new Error("future-dated FX rate not supported");
  return date;
}

// Hardcoded fallbacks — only used when we can't reach Yahoo and have nothing
// cached for this currency. Stored as <CCY> → USD.
const FALLBACK_RATE_TO_USD: Record<string, number> = {
  USD: 1,
  CAD: 0.735,   // 1 CAD ≈ 0.735 USD (USD/CAD ≈ 1.36)
  EUR: 1.08,
  GBP: 1.27,
  JPY: 0.0067,  // 1 JPY ≈ 0.0067 USD
  AUD: 0.66,
  CHF: 1.13,
  NZD: 0.61,
  CNY: 0.14,
  HKD: 0.128,
  SGD: 0.74,
  // Precious metals (USD per troy oz) — LAST-RESORT fallback, used only when
  // Yahoo futures are unreachable AND nothing is cached AND no override exists.
  // Refreshed to ~2026-06 spot when the dead stooq source was replaced by Yahoo
  // futures (see fetchYahooMetalRateToUsd / METAL_YAHOO_TICKER).
  XAU: 4150,
  XAG: 62,
  XPT: 1660,
  XPD: 1240,
};

// Pull the hardcoded codes into the validator's allowlist too, so users on a
// self-hosted instance whose `SUPPORTED_CURRENCIES` happens to be missing one
// (rare — every fallback code is also in the supported list today) still hit
// the fallback path rather than `unknown currency`.
for (const k of Object.keys(FALLBACK_RATE_TO_USD)) FALLBACK_CURRENCY_SET.add(k);


/**
 * Resolve the display currency for an API request.
 *
 * FINLYNQ-183: this is the app's SINGLE user-facing currency. There is no
 * separate "base currency" any more — display currency IS the reporting and
 * lot-level realized-gain accounting basis. (The old `users.base_currency`
 * orphan + `getBaseCurrency()` were dropped; everything resolves here.)
 *
 * Priority: explicit `?currency=` query param → user's `settings.display_currency` → "USD".
 * The param counts only when it is a real currency code (`isKnownCurrencyCode`):
 * any three letters used to pass, so a typo ("EGY") went to the FX provider.
 */
export async function getDisplayCurrency(
  userId: string,
  queryParam?: string | null
): Promise<string> {
  if (queryParam) {
    const trimmed = queryParam.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(trimmed) && isKnownCurrencyCode(trimmed)) return trimmed;
  }
  const row = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(
      and(
        eq(schema.settings.key, "display_currency"),
        eq(schema.settings.userId, userId)
      )
    )
    .limit(1);
  return row[0]?.value ?? "USD";
}

// ── External FX-fetch timeout + negative cache ──────────────────────────────
// fetchYahooRateToUsd / fetchStooqMetalRateToUsd had NO timeout. When an
// upstream hangs (observed: stooq.com for metals returning no response for 10s+
// after the snapshot rebuild hammered it with ~1,250 days of history), every
// holdings valuation re-hung on it — a single XAU/gold holding froze the whole
// dashboard for ~10.5s on EVERY load, because a failed fetch returns null and is
// therefore never cached for `today`. Two guards mirror price-service.ts:
//   1. AbortSignal.timeout caps any single upstream call.
//   2. A per-process negative cache skips a recently-failed source so we fall
//      back to the most-recent cached rate (findNearestCached) instead of
//      re-hanging. Entries expire so a transient outage self-heals.
const FX_FETCH_TIMEOUT_MS = 4000;
const FX_NEGATIVE_TTL_MS = 10 * 60 * 1000; // 10 min
const fxNegativeCache = new Map<string, number>(); // currency -> expiry epoch ms

function isFxNegativelyCached(code: string): boolean {
  const exp = fxNegativeCache.get(code);
  if (exp == null) return false;
  if (Date.now() > exp) {
    fxNegativeCache.delete(code);
    return false;
  }
  return true;
}

function markFxFetchMiss(code: string): void {
  fxNegativeCache.set(code, Date.now() + FX_NEGATIVE_TTL_MS);

  console.warn(
    `[fx-service] live rate fetch for "${code}" failed/timed out — falling back to nearest cached rate, skipping live fetch for ${FX_NEGATIVE_TTL_MS / 60000}m`,
  );
}

// Historical misses get their own key (2026-11-07). Sharing the live one meant
// a refused lookup for an old date (a half-typed Reports date like 0002-01-01)
// stopped TODAY's rate for that currency for 10 minutes, which prod's journal
// showed for HKD and CNY. A historical lookup still honours a live miss (the
// upstream is down for both).
const fxHistoryMissKey = (code: string): string => `${code}@history`;

// The historical window reaches 7 days back (see fetchYahooChartRateToUsd), and
// Yahoo answers 400 to one that starts before 1970, so the first date worth
// asking about is 1970-01-08. The Reports "All Time" preset asks for 1970-01-01.
const FX_FIRST_FETCHABLE_DATE = "1970-01-08";

function markFxHistoryMiss(code: string, date: string): void {
  fxNegativeCache.set(fxHistoryMissKey(code), Date.now() + FX_NEGATIVE_TTL_MS);

  console.warn(
    `[fx-service] historical rate fetch for "${code}" on ${date} failed/timed out — falling back to nearest cached rate, skipping historical fetches for ${FX_NEGATIVE_TTL_MS / 60000}m`,
  );
}

// ─── Yahoo Finance fetch ────────────────────────────────────────────────

// Yahoo front-month metal-futures tickers. stooq.com retired its free CSV
// endpoints (2026-06: /q/l/ now 404s for EVERY symbol, incl. equities; /q/d/l/
// sits behind a JS proof-of-work bot-challenge a server fetch can't pass), so
// XAU/XAG/XPT/XPD now price off Yahoo futures — the same reliable source as
// fiat. A front-month future tracks spot within ~1%, and Yahoo's chart endpoint
// serves full daily history for the snapshot rebuild. ISO 4217 metal code →
// Yahoo ticker.
const METAL_YAHOO_TICKER: Record<string, string> = {
  XAU: "GC=F", // gold
  XAG: "SI=F", // silver
  XPT: "PL=F", // platinum
  XPD: "PA=F", // palladium
};

// Shared Yahoo chart fetch → price of one unit in USD. `symbol` is any Yahoo
// chart symbol: "<CCY>USD=X" for fiat (1 unit → USD) or a futures ticker like
// "GC=F" for a metal (1 troy oz → USD). For a past date, picks the latest close
// on/before the requested date.
/**
 * Latest positive close from a Yahoo chart payload, optionally capped at
 * `cutoffMs` (inclusive). Full precision, unlike `meta.regularMarketPrice`
 * which Yahoo rounds to 4dp — so for an ultra-low-value currency (VND ≈
 * 0.000038 USD) the meta field arrives as a literal `0.0` while close[] still
 * carries `3.79e-05`. Returns null when no usable close exists.
 */
function latestPositiveClose(
  result: { timestamp?: unknown; indicators?: { quote?: Array<{ close?: unknown }> } },
  cutoffMs?: number,
): number | null {
  const timestamps: unknown = result.timestamp;
  const closes: unknown = result.indicators?.quote?.[0]?.close;
  if (!Array.isArray(timestamps) || !Array.isArray(closes)) return null;
  let best: { ts: number; close: number } | null = null;
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const close = closes[i];
    if (typeof ts !== "number" || typeof close !== "number" || close <= 0) continue;
    const tsMs = ts * 1000;
    if (cutoffMs != null && tsMs > cutoffMs) continue;
    if (!best || tsMs > best.ts) best = { ts: tsMs, close };
  }
  return best ? best.close : null;
}

async function fetchYahooChartRateToUsd(symbol: string, date: string): Promise<number | null> {
  try {
    const today = todayISO();
    const enc = encodeURIComponent(symbol);
    let url: string;
    let isHistorical = false;
    if (date >= today) {
      url = `https://query1.finance.yahoo.com/v8/finance/chart/${enc}?interval=1d&range=1d`;
    } else {
      // Issue #231: window is biased BACKWARDS from the requested date so a
      // weekend / exchange-holiday lookup resolves to the prior trading day's
      // close rather than missing the window entirely (which would fall
      // through to findNearestCached and serve today's spot as "stale").
      // 7d back covers the worst-case Christmas–New Year cluster (4 closed
      // days) plus a weekend; +1d forward absorbs a UTC timezone seam where
      // Yahoo's bar timestamp could land on the next calendar day.
      const reqMs = new Date(`${date}T00:00:00Z`).getTime();
      const start = Math.floor((reqMs - 86400_000 * 7) / 1000);
      const end = Math.floor((reqMs + 86400_000) / 1000);
      url = `https://query1.finance.yahoo.com/v8/finance/chart/${enc}?interval=1d&period1=${start}&period2=${end}`;
      isHistorical = true;
    }
    const res = await marketFetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      // No `next: { revalidate }` — see the long note in price-service.ts's
      // fetchQuoteLive. The argument is even stronger here: `findCached` is an
      // exact (currency, date) lookup with NO staleness check, so today's rate
      // is fetched ONCE and reused all day. Calls therefore arrived ~24h apart,
      // far past any revalidate window — it never once saved a request, it only
      // guaranteed that the rate we stored for today was actually yesterday's.
      cache: "no-store",
      signal: AbortSignal.timeout(FX_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const result = data.chart?.result?.[0];
    if (!result) return null;
    if (isHistorical) {
      // Issue #206: meta.regularMarketPrice is TODAY's price even on a historical
      // chart payload; the actual historical close lives at indicators.quote[0].close[]
      // indexed by the timestamp[] array. Pick the latest close <= the requested date.
      return latestPositiveClose(result, new Date(`${date}T23:59:59Z`).getTime());
    }
    // Latest branch — read the full-precision close[] FIRST. Yahoo rounds
    // meta.regularMarketPrice to 4 decimal places for every currency quote, and
    // has since the first live rate we stored (May 2026): IDR (≈0.0000554 USD)
    // and UZS (≈0.0000834) came back as 0.0001, i.e. 80% and 20% too high, and
    // VND (≈0.000038) as a literal 0.0. close[] carries the same quote unrounded
    // and is what the historical branch above has always read. meta is kept only
    // as a fallback for a payload whose close[] is empty.
    const close = latestPositiveClose(result);
    if (close != null) return close;
    const rate = result.meta?.regularMarketPrice;
    // close[] is empty on a day with no bar yet (seen for UZS on a Monday just
    // after 00:00 UTC, 2026-11-23). For a small currency meta is then the
    // rounded 0.0001, never the real rate: refuse it, so the lookup falls back
    // to the last good stored rate instead of serving and storing a 20% error
    // (and asking Yahoo again on every lookup, since findCached skips the row).
    if (typeof rate === "number" && isRoundedSmallRate(rate)) return null;
    return typeof rate === "number" && rate > 0 ? rate : null;
  } catch {
    return null;
  }
}

// 1 unit of `currency` in USD via Yahoo's `<CCY>USD=X` chart.
async function fetchYahooRateToUsd(currency: string, date: string): Promise<number | null> {
  if (currency === "USD") return 1;
  return fetchYahooChartRateToUsd(`${currency}USD=X`, date);
}

// 1 troy oz of a precious metal (XAU/XAG/XPT/XPD) in USD via Yahoo futures.
// Replaces the retired stooq CSV source. Returns null for a non-metal code.
async function fetchYahooMetalRateToUsd(currency: string, date: string): Promise<number | null> {
  const ticker = METAL_YAHOO_TICKER[currency.toUpperCase()];
  if (!ticker) return null;
  return fetchYahooChartRateToUsd(ticker, date);
}

async function fetchCryptoRateToUsd(currency: string): Promise<number | null> {
  if (currency === "USDC" || currency === "USDT") return 1;
  try {
    const { getCryptoSpotPrices, symbolToCoinGeckoId } = await import("@/lib/crypto-service");
    const id = symbolToCoinGeckoId(currency);
    if (!id) return null;
    // Cache-first: getCryptoSpotPrices reads today's price_cache before any
    // CoinGecko call. Crypto prices are now USD-based, so the coin's USD price IS
    // its rate-to-USD (this also corrects the prior behavior, which returned a
    // CAD price here as if it were a USD rate). A transient legacy CAD today-row
    // self-heals on the next 30-min refresh.
    const prices = await getCryptoSpotPrices([{ coinId: id, symbol: currency }]);
    const match = prices.find((p) => p.id === id);
    return match && match.price > 0 ? match.price : null;
  } catch {
    return null;
  }
}

// ─── Override lookup ────────────────────────────────────────────────────

async function findOverride(
  currency: string,
  date: string,
  userId: string
): Promise<{ rate: number; effectiveDate: string } | null> {
  // Most-specific (smallest range) wins. Bounded rows beat open-ended.
  const rows = await db
    .select({
      rateToUsd: schema.fxOverrides.rateToUsd,
      dateFrom: schema.fxOverrides.dateFrom,
      dateTo: schema.fxOverrides.dateTo,
    })
    .from(schema.fxOverrides)
    .where(
      and(
        eq(schema.fxOverrides.userId, userId),
        eq(schema.fxOverrides.currency, currency),
        lte(schema.fxOverrides.dateFrom, date),
        or(
          isNull(schema.fxOverrides.dateTo),
          gte(schema.fxOverrides.dateTo, date)
        )
      )
    );
  if (rows.length === 0) return null;
  // Pick the most-specific: bounded > open-ended; smaller range > larger.
  rows.sort((a, b) => {
    const aBounded = a.dateTo != null;
    const bBounded = b.dateTo != null;
    if (aBounded !== bBounded) return aBounded ? -1 : 1;
    return a.dateFrom.localeCompare(b.dateFrom) * -1; // newer date_from first
  });
  return { rate: rows[0].rateToUsd, effectiveDate: rows[0].dateFrom };
}

// ─── Cache lookup + write ───────────────────────────────────────────────

/**
 * A cached rate under 0.001 USD that sits exactly on 4 decimal places is
 * Yahoo's rounded `meta.regularMarketPrice` (0.0001 for IDR/UZS, 0.0003 for
 * COP…), never a real close — those carry full float precision. Such a row was
 * written by the live branch before it read close[] (GH #397); treat it as a
 * miss so it is refetched and overwritten. This also heals a row the OLD code
 * wrote between the cleanup migration and the restart in a deploy.
 */
export function isRoundedSmallRate(rate: number): boolean {
  if (!(rate > 0 && rate < 0.001)) return false;
  const scaled = rate * 10_000;
  return Math.abs(scaled - Math.round(scaled)) < 1e-9;
}

async function findCached(
  currency: string,
  date: string
): Promise<{ rate: number; effectiveDate: string } | null> {
  const exact = await db
    .select({ rateToUsd: schema.fxRates.rateToUsd, date: schema.fxRates.date })
    .from(schema.fxRates)
    .where(and(eq(schema.fxRates.currency, currency), eq(schema.fxRates.date, date)))
    .limit(1);
  if (exact[0] && !isRoundedSmallRate(exact[0].rateToUsd)) {
    return { rate: exact[0].rateToUsd, effectiveDate: exact[0].date };
  }
  return null;
}

async function findNearestCached(
  currency: string
): Promise<{ rate: number; effectiveDate: string } | null> {
  // Issue #206: restrict to date <= today so a poisoned future-dated row
  // (left over before the deploy or written through a path that bypasses
  // the gate below) can't outrank legitimate historical rows.
  const row = await db
    .select({ rateToUsd: schema.fxRates.rateToUsd, date: schema.fxRates.date })
    .from(schema.fxRates)
    .where(
      and(
        eq(schema.fxRates.currency, currency),
        lte(schema.fxRates.date, todayISO())
      )
    )
    .orderBy(desc(schema.fxRates.date))
    .limit(10);
  return pickNearestUsable(row);
}

/**
 * The newest row that is not a rounded Yahoo rate (see isRoundedSmallRate).
 * Rows arrive newest first. A rounded row for today must not become the
 * "last good rate" the fallback serves.
 */
export function pickNearestUsable(
  rows: Array<{ rateToUsd: number; date: string }>,
): { rate: number; effectiveDate: string } | null {
  const usable = rows.find((r) => !isRoundedSmallRate(r.rateToUsd));
  return usable ? { rate: usable.rateToUsd, effectiveDate: usable.date } : null;
}

async function writeCached(
  currency: string,
  date: string,
  rate: number,
  source: "yahoo" | "coingecko" | "stooq" | "manual" | "fallback"
): Promise<void> {
  await db
    .insert(schema.fxRates)
    .values({ currency, date, rateToUsd: rate, source })
    .onConflictDoUpdate({
      target: [schema.fxRates.currency, schema.fxRates.date],
      set: { rateToUsd: rate, source, fetchedAt: new Date() },
    })
    .catch(() => {});
}

// ─── Core API ───────────────────────────────────────────────────────────

/**
 * Resolve the rate of 1 unit of `currency` in USD on `date`.
 * Returns the rate plus metadata about the source.
 */
export async function getRateToUsdDetailed(
  currency: string,
  date: string,
  userId: string
): Promise<RateLookup> {
  const code = currency.trim().toUpperCase();
  if (code === "USD") return { rate: 1, source: "yahoo", effectiveDate: date };

  // 1. User override
  const override = await findOverride(code, date, userId);
  if (override) {
    return { rate: override.rate, source: "override", effectiveDate: override.effectiveDate };
  }

  // 2. Cached exact match
  const cached = await findCached(code, date);
  if (cached) return { rate: cached.rate, source: "yahoo", effectiveDate: cached.effectiveDate };

  // 3. Live fetch — Yahoo for fiat + metals (futures), CoinGecko for crypto.
  //    Skip the live call entirely if this currency's source recently failed or
  //    timed out (negative cache), so a hung/throttled upstream can't re-stall
  //    every request — we fall through to the most-recent cached rate (step 4).
  let fetched: number | null = null;
  let liveSource: "yahoo" | "coingecko" | "stooq" = "yahoo";
  const historical = date < todayISO();
  // No provider has rates before 1970 (Yahoo answers 400), so don't ask.
  const tooOld = historical && date < FX_FIRST_FETCHABLE_DATE;
  const skipFetch =
    tooOld ||
    isFxNegativelyCached(code) ||
    (historical && isFxNegativelyCached(fxHistoryMissKey(code)));
  if (!skipFetch) {
    if (isCryptoCurrency(code)) {
      fetched = await fetchCryptoRateToUsd(code);
      liveSource = "coingecko";
    } else if (isMetalCurrency(code)) {
      fetched = await fetchYahooMetalRateToUsd(code, date);
      liveSource = "yahoo";
    } else {
      fetched = await fetchYahooRateToUsd(code, date);
      liveSource = "yahoo";
    }
    // A null result means the upstream is down/timed out (NOT a clean "no data"
    // for a real symbol — those still null but are rare). Negative-cache so the
    // next lookup skips the slow path and serves the nearest cached rate.
    if (fetched == null) {
      if (historical) markFxHistoryMiss(code, date);
      else markFxFetchMiss(code);
    }
  }
  if (fetched != null) {
    // Issue #206: never persist future-dated rates. They would outrank
    // legitimate historical rows in findNearestCached and serve as a stale
    // fallback for every subsequent historical lookup that misses an exact
    // match. The future-date branch above (date >= today) returns the
    // current spot price; the cron at src/lib/cron/settle-future-fx.ts
    // re-locks future-dated transaction rows when their date arrives.
    if (date <= todayISO()) {
      await writeCached(code, date, fetched, liveSource);
    }
    return { rate: fetched, source: liveSource, effectiveDate: date };
  }

  // 4. Nearest cached row for this currency (last effective rate — handles
  //    weekends/holidays AND future-dated entries until the date arrives).
  const nearest = await findNearestCached(code);
  if (nearest) return { rate: nearest.rate, source: "stale", effectiveDate: nearest.effectiveDate };

  // 5. Hardcoded fallback
  if (FALLBACK_RATE_TO_USD[code] != null) {
    return { rate: FALLBACK_RATE_TO_USD[code], source: "fallback", effectiveDate: date };
  }

  // 6. Total miss — caller decides whether to 409 / prompt for an override
  return { rate: 1, source: "fallback", effectiveDate: date };
}

export async function getRateToUsd(
  currency: string,
  date: string,
  userId: string
): Promise<number> {
  const lookup = await getRateToUsdDetailed(currency, date, userId);
  return lookup.rate;
}

/**
 * Cross-rate via triangulation. 1 unit of `from` in `to` on `date`.
 */
export async function getRate(
  from: string,
  to: string,
  date: string,
  userId: string
): Promise<number> {
  const fromCode = from.trim().toUpperCase();
  const toCode = to.trim().toUpperCase();
  if (fromCode === toCode) return 1;
  const [fromUsd, toUsd] = await Promise.all([
    getRateToUsd(fromCode, date, userId),
    getRateToUsd(toCode, date, userId),
  ]);
  if (toUsd === 0) return 0;
  return fromUsd / toUsd;
}

export async function getRateAtDate(
  from: string,
  to: string,
  date: string,
  userId: string
): Promise<number> {
  return getRate(from, to, date, userId);
}

/**
 * Bulk prewarm — populate the cache for all (currency, date) pairs needed
 * by an upcoming workload. Each unique currency is fetched at most once
 * per date. Used by import + dashboard prewarm so a 6,000-row CSV import
 * doesn't issue thousands of FX queries serially.
 */
export async function prewarmRates(
  currencies: string[],
  dates: string[],
  userId: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const work: Array<{ currency: string; date: string }> = [];
  const dedup = new Set<string>();
  for (const c of currencies) {
    const cc = c.trim().toUpperCase();
    if (cc === "USD") continue;
    for (const d of dates) {
      const key = `${cc}:${d}`;
      if (dedup.has(key)) continue;
      dedup.add(key);
      work.push({ currency: cc, date: d });
    }
  }
  // Concurrency limit so we don't hammer Yahoo
  const CONCURRENCY = 6;
  for (let i = 0; i < work.length; i += CONCURRENCY) {
    const slice = work.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async ({ currency, date }) => {
        const rate = await getRateToUsd(currency, date, userId);
        out.set(`${currency}:${date}`, rate);
      })
    );
  }
  out.set(`USD:${dates[0] ?? todayISO()}`, 1);
  return out;
}

// ─── Legacy exports (callers that haven't been migrated yet) ────────────

/**
 * @deprecated Use `getRate` instead. This wrapper keeps the older
 * pair-based callers compiling.
 */
export async function getLatestFxRate(
  from: string,
  to: string,
  userId?: string
): Promise<number> {
  if (!userId) {
    // No userId = no overrides. Use a synthetic ID; the global cache + fallbacks
    // still resolve. This path is unusual — most callers do pass userId.
    return getRate(from, to, todayISO(), "00000000-0000-0000-0000-000000000000");
  }
  return getRate(from, to, todayISO(), userId);
}

export async function fetchFxRate(from: string, to: string): Promise<number | null> {
  if (from === to) return 1;
  const fromUsd = await fetchYahooRateToUsd(from.trim().toUpperCase(), todayISO());
  const toUsd = await fetchYahooRateToUsd(to.trim().toUpperCase(), todayISO());
  if (fromUsd == null || toUsd == null || toUsd === 0) return null;
  return fromUsd / toUsd;
}

export function convertCurrency(amount: number, rate: number): number {
  return round2(amount * rate);
}

export async function getConsolidatedBalances(
  balances: { currency: string; balance: number }[],
  targetCurrency: string,
  userId?: string
): Promise<{ original: number; converted: number; currency: string; rate: number }[]> {
  const uid = userId ?? "00000000-0000-0000-0000-000000000000";
  const today = todayISO();
  const results: Array<{ original: number; converted: number; currency: string; rate: number }> = [];
  for (const b of balances) {
    const rate = await getRate(b.currency, targetCurrency, today, uid);
    results.push({
      original: b.balance,
      converted: convertCurrency(b.balance, rate),
      currency: b.currency,
      rate,
    });
  }
  return results;
}

/**
 * Discover all distinct currencies used across accounts and transactions.
 */
export async function getActiveCurrencies(): Promise<string[]> {
  const accountCurrencyRows = await db
    .select({ currency: schema.accounts.currency })
    .from(schema.accounts)
    .groupBy(schema.accounts.currency);
  const accountCurrencies = accountCurrencyRows.map((r) => r.currency);

  const txnCurrencyRows = await db
    .select({ currency: schema.transactions.currency })
    .from(schema.transactions)
    .groupBy(schema.transactions.currency);
  const txnCurrencies = txnCurrencyRows.map((r) => r.currency);

  // Records that carry their OWN currency must be here too (2026-08-05).
  // This set is what `getRateMap` iterates, and `convertWithRateMap` falls back
  // to `rate ?? 1` for anything missing — so a currency absent from this list
  // converts SILENTLY 1:1 rather than failing. A RUB loan for a user with no
  // RUB account therefore totalled at ~80x its real value, which is the same
  // rate=1 trap called out for retired currencies. loans/goals/subscriptions/
  // budgets are all converted through this map (loans page, spotlight,
  // dashboard), and none of them were represented.
  const recordCurrencies: string[] = [];
  for (const table of [schema.loans, schema.goals, schema.subscriptions, schema.budgets]) {
    const rows = await db
      .select({ currency: table.currency })
      .from(table)
      .groupBy(table.currency);
    recordCurrencies.push(...rows.map((r) => r.currency));
  }

  return Array.from(
    new Set(
      [...accountCurrencies, ...txnCurrencies, ...recordCurrencies]
        .filter((c): c is string => typeof c === "string" && c.trim() !== "")
        .map((c) => c.trim().toUpperCase()),
    ),
  );
}

export async function getActiveCurrencyPairs(displayCurrency: string): Promise<Array<{ from: string; to: string }>> {
  const currencies = await getActiveCurrencies();
  const pairs: Array<{ from: string; to: string }> = [];
  for (const c of currencies) {
    if (c !== displayCurrency) pairs.push({ from: c, to: displayCurrency });
  }
  return pairs;
}

/**
 * Refresh / build a rate map for converting any active currency to the target.
 * The rate map is keyed by source currency; values are pre-computed
 * `from → target` cross-rates via triangulation through USD.
 */
export async function refreshAllRates(
  displayCurrency: string,
  userId?: string
): Promise<Map<string, number>> {
  return getRateMap(displayCurrency, userId);
}

export async function getRateMap(
  targetCurrency: string,
  userId?: string
): Promise<Map<string, number>> {
  const uid = userId ?? "00000000-0000-0000-0000-000000000000";
  const today = todayISO();
  const target = targetCurrency.trim().toUpperCase();
  const currencies = await getActiveCurrencies();
  const map = new Map<string, number>();
  map.set(target, 1);
  for (const c of currencies) {
    const code = c.trim().toUpperCase();
    if (code === target) continue;
    const rate = await getRate(code, target, today, uid);
    map.set(code, rate);
  }
  return map;
}

export function convertWithRateMap(
  amount: number,
  fromCurrency: string,
  rateMap: Map<string, number>
): number {
  const code = fromCurrency.trim().toUpperCase();
  const rate = rateMap.get(code) ?? 1;
  return convertCurrency(amount, rate);
}
