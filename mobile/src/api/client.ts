// Typed API client for connecting to the Finlynq Next.js backend.
//
// IMPORTANT — envelope mismatch (fixed 2026-05-29): the Finlynq REST API
// returns **bare JSON** (`[...]` or `{...}`), NOT the `{ success, data }`
// envelope. That envelope is an MCP-tool convention only (CLAUDE.md). Every
// mobile screen, however, gates rendering on `res.success`. The result was
// every screen rendering empty (success === undefined → falsy). `request()`
// below normalizes a bare REST payload into the `ApiResponse<T>` shape the
// screens expect, using the HTTP status as the success signal. A route that
// already returns an envelope is passed through unchanged (defensive).
import type { ApiResponse, SessionInfo } from "../../../shared/types";
import { logger, describeShape } from "../lib/logger";
import { DEFAULT_DISPLAY_CURRENCY, pickReferenceMonth } from "../lib/dashboard";

let _serverUrl = "https://finlynq.com";
let _authToken: string | null = null;

// FINLYNQ-135 + session-locked recovery — central auth-failure interceptor seam.
// `request()` invokes this when an AUTHED endpoint returns a RECOVERABLE auth
// failure:
//   • 401            — the JWT is dead (expired / deploy-rotated DEPLOY_GENERATION).
//   • 423 session_locked — the JWT is still valid but the server lost the in-memory
//     DEK session (it restarted since login), so reads come back as ciphertext and
//     writes are refused. A 401-only interceptor never caught this state.
// The handler attempts FINLYNQ-134 silent biometric re-login — a full login
// re-derives BOTH a fresh JWT and the DEK, healing either case IN PLACE — and
// returns `true` when the session was restored. On `true`, `request()` retries the
// original call ONCE (safe: a 401/423 is refused BEFORE any mutation, so no
// double-write). On `false` the handler has already flipped state to logged-out
// (RootNavigator → LoginScreen). It PRESERVES the stored credentials either way.
// Requests to /api/auth/* are EXEMPT (a failed sign-in must not loop the redirect).
let _onAuthFailure: (() => Promise<boolean>) | null = null;

// Collapses a burst of concurrent recoverable failures into ONE recovery attempt
// (a single biometric prompt) — every caller awaits the same in-flight promise.
let _recoveryInFlight: Promise<boolean> | null = null;

/**
 * Register (or clear, with `null`) the central auth-failure handler. Called once
 * from useAuth. The handler fires on a 401 OR a 423 `session_locked` from any
 * authed (non-/api/auth/) request routed through `request()`, and resolves to
 * whether the session was recovered in place.
 */
export function setAuthFailureHandler(fn: (() => Promise<boolean>) | null) {
  _onAuthFailure = fn;
  _recoveryInFlight = null;
}

// Told when a change was saved, so the home-screen widgets can refresh (sign-in
// and other /api/auth/* calls don't count).
let _onMutation: (() => void) | null = null;

export function setMutationListener(fn: (() => void) | null) {
  _onMutation = fn;
}

/** Run the registered recovery handler, de-duped so concurrent failures share a
 *  single attempt. Never throws — a throwing handler resolves to `false`. */
function runRecovery(): Promise<boolean> {
  const handler = _onAuthFailure;
  if (!handler) return Promise.resolve(false);
  if (!_recoveryInFlight) {
    _recoveryInFlight = (async () => {
      try {
        return await handler();
      } catch (e) {
        const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        logger.error("api", "auth recovery handler threw", { detail });
        return false;
      } finally {
        _recoveryInFlight = null;
      }
    })();
  }
  return _recoveryInFlight;
}

export function setServerUrl(url: string) {
  _serverUrl = url.replace(/\/$/, "");
}

export function getServerUrl(): string {
  return _serverUrl;
}

/** Store a JWT token for managed (cloud) mode requests */
export function setAuthToken(token: string | null) {
  _authToken = token;
}

export function getAuthToken(): string | null {
  return _authToken;
}

async function safeParseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function extractError(body: unknown, status: number): string {
  if (body && typeof body === "object" && "error" in body) {
    const e = (body as { error?: unknown }).error;
    if (typeof e === "string" && e.length > 0) return e;
  }
  return `HTTP ${status}`;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  _retried = false
): Promise<ApiResponse<T>> {
  const url = `${_serverUrl}${path}`;
  const method = (options.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  // Attach Bearer token for cloud/managed mode (best-effort; the primary auth
  // path is RN's native cookie jar carrying the httpOnly pf_session cookie).
  if (_authToken) {
    headers["Authorization"] = `Bearer ${_authToken}`;
  }

  const start = Date.now();
  let res: Response;
  try {
    res = await fetch(url, { ...options, headers });
  } catch (e) {
    const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    logger.error("api", `${method} ${path} — network error`, { detail });
    return { success: false, error: `Network error: ${detail}` };
  }
  const ms = Date.now() - start;
  const body = await safeParseJson(res);

  if (!res.ok) {
    const error = extractError(body, res.status);
    // 401/403 here means the cookie jar did not carry pf_session — the single
    // most useful signal for the empty-data class of bugs, so log it loudly.
    logger.warn("api", `${method} ${path} → ${res.status} (${ms}ms)`, {
      error,
      authToken: _authToken ? "present" : "absent",
    });
    // FINLYNQ-135 + session-locked recovery — a 401 (dead JWT) OR a 423
    // `session_locked` (valid JWT but the server lost the DEK session, e.g. it
    // restarted since login) on an AUTHED endpoint is recoverable. Run the
    // central recovery handler (silent biometric re-login → re-derives JWT+DEK);
    // if it restores the session, retry THIS request once (a 401/423 is refused
    // before any mutation, so the retry can't double-write). EXEMPT /api/auth/*
    // so a failed sign-in surfaces its own error without looping. `_retried`
    // guards against an infinite loop if the retry fails again.
    const recoverable =
      !path.startsWith("/api/auth/") &&
      (res.status === 401 || (res.status === 423 && error === "session_locked"));
    if (recoverable && _onAuthFailure && !_retried) {
      const recovered = await runRecovery();
      if (recovered) {
        logger.info("api", `${method} ${path} — retrying after auth recovery`);
        return request<T>(path, options, true);
      }
    }
    // Keep the server's machine-readable `code` (e.g. a 409
    // `fx-currency-needs-override`) so a screen can branch on it.
    const code =
      body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string"
        ? (body as { code: string }).code
        : undefined;
    return code ? { success: false, error, code } : { success: false, error };
  }

  if (method !== "GET" && !path.startsWith("/api/auth/")) _onMutation?.();

  // Already enveloped? (no REST route does this today, but be defensive.)
  if (body && typeof body === "object" && "success" in body) {
    logger.debug("api", `${method} ${path} → ${res.status} (${ms}ms, enveloped)`);
    return body as ApiResponse<T>;
  }

  logger.debug("api", `${method} ${path} → ${res.status} (${ms}ms)`, {
    shape: describeShape(body),
  });
  return { success: true, data: body as T };
}

/** Raw fetch for auth endpoints that need to extract tokens from response */
export async function authRequest(
  path: string,
  body: unknown
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; token?: string }> {
  const url = `${_serverUrl}${path}`;
  const start = Date.now();
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    logger.error("auth", `POST ${path} — network error`, { detail, serverUrl: _serverUrl });
    throw e; // useAuth surfaces this as "Cannot connect"
  }
  const ms = Date.now() - start;
  const data = ((await safeParseJson(res)) as Record<string, unknown> | null) ?? {};

  // Extract session token from Set-Cookie header for mobile storage. RN's fetch
  // usually cannot read the httpOnly Set-Cookie (the native cookie jar consumes
  // it), so this is best-effort. Fall back to a token in the response body if a
  // future backend revision returns one there.
  let token: string | undefined;
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) {
    const match = setCookie.match(/pf_session=([^;]+)/);
    if (match) token = match[1];
  }
  if (!token && typeof data.token === "string") token = data.token as string;

  logger.info("auth", `POST ${path} → ${res.status} (${ms}ms)`, {
    ok: res.ok,
    tokenRecovered: token ? "yes" : "no",
    keys: Object.keys(data),
  });

  return { ok: res.ok, status: res.status, data, token };
}

/**
 * GET /api/auth/session — the single identity source of truth on the backend.
 * Returns a bare `{ authenticated, userId, ... }` shape (NOT the `{ success,
 * data }` envelope), so it bypasses the typed `api.get` helper. The stored
 * session JWT rides along as a Bearer token.
 */
export async function getSession(): Promise<SessionInfo> {
  const url = `${_serverUrl}/api/auth/session`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (_authToken) {
    headers["Authorization"] = `Bearer ${_authToken}`;
  }
  const start = Date.now();
  const res = await fetch(url, { headers });
  const ms = Date.now() - start;
  const data = ((await safeParseJson(res)) as SessionInfo | null) ?? {
    authenticated: false,
    method: null,
    userId: null,
  };
  logger.info("auth", `GET /api/auth/session → ${res.status} (${ms}ms)`, {
    authenticated: data.authenticated,
    method: data.method,
  });
  return data;
}

/**
 * Structured-error-aware POST for /api/portfolio/operations/* + cash-sleeve.
 *
 * Those routes return a BARE `{ id, ... }` on 2xx but a BARE structured error
 * `{ error, code?, currency?, blockingClosureTxIds?, ... }` on 4xx. The generic
 * `request()` helper collapses errors to a plain string (dropping `code` /
 * `currency` / `blockingClosureTxIds`), which the op forms need to drive the
 * cash-sleeve gate + the edit-blocked notice. This keeps the full error body.
 */
async function postPortfolioOperationRaw<T>(
  path: string,
  body: unknown
): Promise<OpResult<T>> {
  const url = `${_serverUrl}${path}`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (_authToken) headers["Authorization"] = `Bearer ${_authToken}`;

  const start = Date.now();
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    logger.error("api", `POST ${path} — network error`, { detail });
    return { ok: false, status: 0, error: { error: `Network error: ${detail}` } };
  }
  const ms = Date.now() - start;
  const parsed = await safeParseJson(res);

  if (!res.ok) {
    const errBody: OpErrorInfo =
      parsed && typeof parsed === "object"
        ? (parsed as OpErrorInfo)
        : { error: `HTTP ${res.status}` };
    if (typeof errBody.error !== "string") errBody.error = `HTTP ${res.status}`;
    logger.warn("api", `POST ${path} → ${res.status} (${ms}ms)`, {
      code: errBody.code,
    });
    return { ok: false, status: res.status, error: errBody };
  }

  logger.debug("api", `POST ${path} → ${res.status} (${ms}ms)`, {
    shape: describeShape(parsed),
  });
  return { ok: true, status: res.status, data: parsed as T };
}

export const api = {
  get<T>(path: string): Promise<ApiResponse<T>> {
    return request<T>(path);
  },

  post<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    return request<T>(path, {
      method: "POST",
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  put<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
    return request<T>(path, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  patch<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
    return request<T>(path, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },

  delete<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    return request<T>(path, { method: "DELETE", body: body ? JSON.stringify(body) : undefined });
  },
};

// Typed endpoint helpers
import type { GuideModule, NoteFull, NoteRevision, NoteSummary } from "../lib/guidance";
import type { TagOption } from "../lib/tag-suggest";
import type { PayeeOption } from "../lib/payee-suggest";
import type { NameUsage } from "../lib/names-cleanup";
import type {
  BudgetFillRequest,
  BudgetFillResult,
  BudgetMonth,
  BudgetRuleInput,
  BudgetSettingsChange,
  LineRulesView,
} from "../lib/budgets";
import type {
  Account,
  AccountBalance,
  Transaction,
  TransactionFormData,
  Category,
  DashboardData,
  HealthScoreData,
  GoalWithProgress,
  LoanSummary,
  LoanFormData,
  LoanScheduleState,
  LoanScheduleChange,
  LoanInterestState,
  HoldingLot,
  LotClosure,
  LotReassignPreview,
  LotAllocationStatus,
  PortfolioOverview,
  PortfolioHoldingRow,
  PortfolioPerformance,
  RealizedGainsResult,
  DividendIncomeResult,
  LotRow,
  OperationLoadData,
  PortfolioOpKey,
  PortfolioOpBody,
  HoldingFormData,
  CashSleevePayload,
  OpResult,
  OpErrorInfo,
  TransferPayload,
  RegisterPayload,
  AccountFormData,
  CategoryFormData,
  GoalFormData,
  Announcement,
  FeedbackFormData,
  FeedbackMessage,
  FeedbackThread,
  FeedbackThreadSummary,
  Split,
  SplitInput,
  IncomeStatement,
  BalanceSheet,
  ReportTrends,
  YoYReport,
  ReportPeriod,
  ReportGroupBy,
  InboxAccount,
  AccountMode,
  ReconcileSuggestions,
  AutoRuleRecent,
  BankRowCommitBody,
  EmailInboxItem,
  EmailInboxDetail,
  EmailRecordBody,
  EmailRecordResult,
  StagedImportSummary,
  StagedImportDetail,
  StagedApproveResult,
  SimplefinStatus,
  SimplefinSyncResult,
  Goal,
  GoalEditData,
  CategoryEditData,
  AccountEditData,
  AccountDetailRow,
  ReconcileThresholds,
  Subscription,
  SubscriptionFormData,
  RecurringResponse,
  CategoryOverviewResponse,
  CategoryDetailResponse,
  TransactionsCalendarResponse,
  FxPreview,
  LinkedTransaction,
  TransferUpdatePayload,
} from "../../../shared/types";

// Shared report query params. The date range + business + display currency are
// common to the income-statement, trends and sankey surfaces; trends adds
// granularity + group-by.
export interface ReportRangeParams {
  startDate: string;
  endDate: string;
  isBusiness?: boolean;
  currency?: string;
}
export interface ReportTrendsParams extends ReportRangeParams {
  period: ReportPeriod;
  groupBy: ReportGroupBy;
}

function reportRangeQuery(p: ReportRangeParams): string {
  const parts = [`startDate=${p.startDate}`, `endDate=${p.endDate}`];
  if (p.isBusiness) parts.push("business=true");
  if (p.currency) parts.push(`currency=${encodeURIComponent(p.currency)}`);
  return parts.join("&");
}

// --- Raw shape of GET /api/dashboard (server-computed, pre-aggregation) ---
// The mobile DashboardScreen wants a flattened `DashboardData`; the backend
// returns the raw pieces the web dashboard composes client-side. We mirror that
// composition in `composeDashboard()` below.
interface RawIncomeExpenseRow {
  month: string;
  type: "I" | "E";
  total: number;
}
interface RawDashboardResponse {
  displayCurrency?: string;
  balances?: AccountBalance[];
  incomeVsExpenses?: RawIncomeExpenseRow[];
  spendingByCategory?: Array<{ categoryId: number; categoryName?: string; total: number }>;
  netWorthOverTime?: Array<{ month: string; cumulative: number; currency?: string }>;
}

/**
 * Compose the flattened `DashboardData` the mobile screen renders from the raw
 * `/api/dashboard` payload + a small recent-transactions fetch. Mirrors the web
 * dashboard's client-side math (src/app/(app)/dashboard/page.tsx): net worth =
 * sum of converted asset balances + (negative) converted liability balances;
 * monthly income/expenses = the latest month in incomeVsExpenses.
 */
async function composeDashboard(): Promise<ApiResponse<DashboardData>> {
  const rawRes = await api.get<RawDashboardResponse>("/api/dashboard");
  if (!rawRes.success) return rawRes;
  const raw = rawRes.data ?? {};

  // Recent transactions are a separate endpoint; a failure here must not blank
  // the whole dashboard — degrade to an empty list and log it.
  let recentTransactions: Transaction[] = [];
  // Use the unwrapping helper, NOT a raw api.get — the REST route returns the
  // paginated `{ data, total }` envelope (issue #59), so a bare api.get would
  // see a non-array and log a spurious "fetch failed" WARN on every 200.
  const txRes = await endpoints.getTransactions("limit=5&sort=date&sortDir=desc");
  if (txRes.success && Array.isArray(txRes.data)) {
    recentTransactions = txRes.data;
  } else {
    logger.warn("dashboard", "recent-transactions fetch failed", {
      error: txRes.success ? "not-an-array" : txRes.error,
    });
  }

  // Archived accounts are INCLUDED here on purpose — archiving hides an account
  // from lists/pickers, it never removes its money from net worth.
  const balances = raw.balances ?? [];
  // Every aggregate below is in the server-resolved display currency. Fallback
  // is USD (FINLYNQ-183), never CAD.
  const displayCurrency =
    raw.displayCurrency || balances[0]?.displayCurrency || DEFAULT_DISPLAY_CURRENCY;
  const balVal = (b: AccountBalance) => b.convertedBalance ?? b.balance ?? 0;
  const totalAssets = balances
    .filter((b) => b.accountType === "A")
    .reduce((s, b) => s + balVal(b), 0);
  const totalLiabilitiesSigned = balances
    .filter((b) => b.accountType === "L")
    .reduce((s, b) => s + balVal(b), 0);
  const netWorth = totalAssets + totalLiabilitiesSigned;

  // Last COMPLETE month when the newest one is the current partial month
  // (mirrors web dashboard FINLYNQ-291 C1).
  const ref = pickReferenceMonth(raw.incomeVsExpenses ?? []);
  const monthlyIncome = ref?.income ?? 0;
  const monthlyExpenses = ref?.expenses ?? 0;
  const savingsRate =
    monthlyIncome > 0 ? ((monthlyIncome - monthlyExpenses) / monthlyIncome) * 100 : 0;

  const data: DashboardData = {
    displayCurrency,
    netWorth,
    totalAssets,
    // Liabilities are stored as negative balances; surface the magnitude for display.
    totalLiabilities: Math.abs(totalLiabilitiesSigned),
    referenceMonth: ref?.month ?? null,
    monthlyIncome,
    monthlyExpenses,
    savingsRate,
    recentTransactions,
    accountBalances: balances.map((b) => ({
      name: b.accountName ?? "Account",
      balance: balVal(b),
      type: b.accountType,
      currency: displayCurrency,
    })),
  };

  logger.info("dashboard", "composed", {
    balances: balances.length,
    recent: recentTransactions.length,
    referenceMonth: ref?.month ?? null,
  });
  return { success: true, data };
}

/** Per-account balances (archived INCLUDED) + the resolved display currency. */
async function fetchAccountsOverview(): Promise<
  ApiResponse<{ balances: AccountBalance[]; displayCurrency: string }>
> {
  const res = await api.get<RawDashboardResponse>("/api/dashboard");
  if (!res.success) return res;
  const balances = res.data?.balances ?? [];
  return {
    success: true,
    data: {
      balances,
      displayCurrency:
        res.data?.displayCurrency || balances[0]?.displayCurrency || DEFAULT_DISPLAY_CURRENCY,
    },
  };
}

export const endpoints = {
  // Auth — account login. `identifier` accepts username OR email; the backend
  // login route resolves either via getUserByIdentifier. There is no longer a
  // self-hosted passphrase/unlock path (the /api/auth/unlock endpoint was
  // removed — GET /api/auth/session is the single identity source).
  login: (identifier: string, password: string) =>
    authRequest("/api/auth/login", { identifier, password }),
  // GH #506 — finish a two-factor sign-in: the pending token from login plus
  // an authenticator code or a recovery code. Issues the session like login.
  mfaVerify: (mfaPendingToken: string, code: string) =>
    authRequest("/api/auth/mfa/verify", { mfaPendingToken, code }),
  register: (payload: RegisterPayload) =>
    authRequest("/api/auth/register", payload),

  // Dashboard — composed client-side from /api/dashboard + recent transactions.
  getDashboard: () => composeDashboard(),

  // Health Score — /api/health-score returns { score, grade, components } (bare).
  getHealthScore: () => api.get<HealthScoreData>("/api/health-score"),

  // Accounts (no balances — name/type/group/currency only)
  getAccounts: () => api.get<Account[]>("/api/accounts"),
  createAccount: (d: AccountFormData) => api.post<Account>("/api/accounts", d),
  // Full decrypted account rows (incl. type/group/note/alias/archived/mode) for
  // the account-detail edit prefill + reconciliation-mode picker. Same route as
  // getAccounts; the richer AccountDetailRow type just stops narrowing fields.
  // `includeArchived=1` so the detail screen can still load an ARCHIVED account
  // (reached via the Accounts list's "Show archived" toggle) — without it the
  // route drops archived rows and the screen could never find its own account.
  getAccountsDetailed: () => api.get<AccountDetailRow[]>("/api/accounts?includeArchived=1"),
  // Edit goes through the COLLECTION route with `id` in the body (PUT). Names
  // are sent plaintext; the server re-encrypts via buildNameFields.
  updateAccount: (d: AccountEditData) => api.put<Account>("/api/accounts", d),
  // Per-financial-account delete (NOT the destructive whole-account deletion —
  // that's `deleteAccount(password)` below). 409 with an "archive it instead"
  // message when the account still has linked transactions/records.
  deleteAccountById: (id: number) =>
    api.delete<{ ok?: boolean }>(`/api/accounts?id=${id}`),

  // Per-account balances live in the dashboard payload (computed + FX-converted).
  // Rows INCLUDE archived accounts (each carries `archived`): totals keep them,
  // list screens / create-mode pickers filter them out client-side.
  getAccountBalances: async (): Promise<ApiResponse<AccountBalance[]>> => {
    const res = await fetchAccountsOverview();
    if (!res.success) return res;
    return { success: true, data: res.data.balances };
  },
  // Same payload plus the server-resolved display currency, so a list total is
  // labelled correctly even when the user has no accounts yet (USD fallback,
  // never CAD).
  getAccountsOverview: () => fetchAccountsOverview(),
  // Which accounts have a logo (set on the website). `{ versions: { [id]: ms } }`;
  // the image itself is GET /api/accounts/<id>/logo?v=<ms> (see lib/account-logos).
  getAccountLogoVersions: () => api.get<{ versions: Record<string, number> }>("/api/accounts/logos"),

  // Transactions. The REST route returns a paginated envelope
  // `{ data: Transaction[], total }` (issue #59), NOT a bare array — so unwrap
  // to Transaction[] here so every caller (list, account detail, dashboard
  // recents) gets an array. Defensive: also accept a bare array.
  getTransactions: async (params?: string): Promise<ApiResponse<Transaction[]>> => {
    const res = await api.get<unknown>(`/api/transactions${params ? `?${params}` : ""}`);
    if (!res.success) return res;
    const body = res.data as Transaction[] | { data?: Transaction[] } | null;
    const rows: Transaction[] = Array.isArray(body)
      ? body
      : Array.isArray(body?.data)
        ? (body!.data as Transaction[])
        : [];
    return { success: true, data: rows };
  },
  createTransaction: (data: TransactionFormData) =>
    api.post<Transaction>("/api/transactions", data),
  updateTransaction: (data: Partial<TransactionFormData> & { id: number }) =>
    api.put<Transaction>("/api/transactions", data),
  deleteTransaction: (id: number) =>
    api.delete<void>(`/api/transactions?id=${id}`),
  // Per-day income / spending / count for one `YYYY-MM` month — the Calendar
  // view of the Transactions tab. ENVELOPED `{ success, data }` (apiHandler);
  // request() passes it through, so res.data is the payload. 404 on a server
  // older than the 2026-10 web release.
  getTransactionsCalendar: (month: string, opts?: { accountId?: number; categoryId?: number }) => {
    const q = new URLSearchParams({ month });
    if (opts?.accountId != null) q.set("accountId", String(opts.accountId));
    if (opts?.categoryId != null) q.set("categoryId", String(opts.categoryId));
    return api.get<TransactionsCalendarResponse>(`/api/transactions/calendar?${q.toString()}`);
  },
  // Same totals for any inclusive range up to 366 days (the week and year
  // views). Servers that only know `month=` answer 400 "month must be YYYY-MM".
  getTransactionsCalendarRange: (
    start: string,
    end: string,
    opts?: { accountId?: number; categoryId?: number },
  ) => {
    const q = new URLSearchParams({ start, end });
    if (opts?.accountId != null) q.set("accountId", String(opts.accountId));
    if (opts?.categoryId != null) q.set("categoryId", String(opts.categoryId));
    return api.get<TransactionsCalendarResponse>(`/api/transactions/calendar?${q.toString()}`);
  },

  // Transaction splits — view metadata that divides a parent across rows. All
  // three return bare JSON: GET → Split[] (decrypted), POST → Split[] (201,
  // atomic delete-then-insert), DELETE → { success: true }. request() wraps the
  // GET/POST arrays into the { success, data } shape; the DELETE body already
  // looks enveloped so request() passes it through (res.success === true).
  getSplits: (transactionId: number) =>
    api.get<Split[]>(`/api/transactions/splits?transactionId=${transactionId}`),
  // Atomic replace — always send the FULL array. Server encrypts note/tags +
  // derives entered_* from the parent, so the client sends only plaintext +
  // the account-currency amount.
  saveSplits: (transactionId: number, splits: SplitInput[]) =>
    api.post<Split[]>("/api/transactions/splits", { transactionId, splits }),
  deleteSplits: (transactionId: number) =>
    api.delete<{ success: boolean }>(`/api/transactions/splits?transactionId=${transactionId}`),

  // Categories
  getCategories: () => api.get<Category[]>("/api/categories"),
  createCategory: (d: CategoryFormData) => api.post<Category>("/api/categories", d),
  // PUT with `id` in body; DELETE refuses with 409 + a message when the
  // category is still referenced by transactions (mobile surfaces the message).
  updateCategory: (d: CategoryEditData) => api.put<Category>("/api/categories", d),
  deleteCategory: (id: number) =>
    api.delete<{ success?: boolean }>(`/api/categories?id=${id}`),

  // Subscriptions — bare array; every row also carries the server's
  // current-rate `displayAmount` / `displayCurrency` (FINLYNQ-123) so totals
  // never raw-sum mixed currencies. PUT takes `id` in the body; DELETE by `?id=`
  // returns `{ success: true }` (passed through by request() as an envelope).
  // Dev-mode-gated (404) on servers older than the 2026-10 merge.
  getSubscriptions: () => api.get<Subscription[]>("/api/subscriptions"),
  createSubscription: (d: SubscriptionFormData) =>
    api.post<Subscription>("/api/subscriptions", d),
  updateSubscription: (d: Partial<SubscriptionFormData> & { id: number }) =>
    api.put<Subscription>("/api/subscriptions", d),
  deleteSubscription: (id: number) =>
    api.delete<{ success?: boolean }>(`/api/subscriptions?id=${id}`),
  // Repeating series detected in the user's transactions — feeds the
  // "found in your transactions" suggestions and the calendar's projections.
  getRecurring: () => api.get<RecurringResponse>("/api/recurring"),
  // The user's active currency set — the picker source for a record's currency.
  getActiveCurrencies: () =>
    api.get<{ active: string[] }>("/api/settings/active-currencies"),

  // Category reports (2026-10). ENVELOPED `{ success, data }` (apiHandler);
  // request() passes the envelope through, so res.data is the payload. Both
  // 404 on a server older than the 2026-10 web release.
  getCategoryOverview: (p: { month?: string; type?: "E" | "I"; months?: number }) => {
    const q = new URLSearchParams();
    if (p.month) q.set("month", p.month);
    if (p.type) q.set("type", p.type);
    q.set("months", String(p.months ?? 12));
    return api.get<CategoryOverviewResponse>(`/api/reports/categories?${q.toString()}`);
  },
  getCategoryDetail: (categoryId: number, months = 12) =>
    api.get<CategoryDetailResponse>(`/api/reports/category?categoryId=${categoryId}&months=${months}`),

  // Loans — the list is a bare array.
  // The month's cash-flow budget (Budget v2): the Budgets screen, Home's Budget
  // Progress card and the widgets read it. Every amount is in `currency`, the
  // display currency.
  getBudgetMonth: (month: string) => api.get<BudgetMonth>(`/api/budgets/month?month=${month}`),
  // One budget cell. `key` is a line key (`c:<categoryId>` or `g:<group>`), the
  // amount is in the display currency, and null clears the month's budget.
  setBudgetLine: (key: string, month: string, amount: number | null) =>
    api.put<unknown>("/api/budgets/line", { key, month, amount }),
  setBudgetSettings: (change: BudgetSettingsChange) => api.put<unknown>("/api/budgets/settings", change),
  // Pins what a rollover line carries into `month`: 0 resets it.
  setBudgetCarryover: (key: string, month: string, amount: number) =>
    api.put<unknown>("/api/budgets/carryover", { key, month, amount }),
  // `preview: true` returns the rows without saving.
  fillBudgets: (request: BudgetFillRequest) => api.post<BudgetFillResult>("/api/budgets/fill", request),
  // Budget rules (web plan/budget-rules.md). They fill the current month and
  // later; a server without them answers 404 (`isMissingRoute`).
  // The cell of an open month a rule covers: an adjustment on top of the rules
  // (negative takes off), or `override` = use only this amount (null stops it).
  adjustBudget: (key: string, month: string, change: { adjustment?: number | null; override?: number | null }) =>
    api.put<unknown>("/api/budgets/adjust", { key, month, ...change }),
  getBudgetRules: (key: string, month: string) =>
    api.get<LineRulesView>(`/api/budgets/rules?key=${encodeURIComponent(key)}&month=${month}`),
  createBudgetRule: (key: string, rule: BudgetRuleInput) => api.post<{ id: number }>("/api/budgets/rules", { key, ...rule }),
  // Every field is sent: PUT replaces the rule.
  updateBudgetRule: (id: number, rule: BudgetRuleInput) => api.put<{ id: number }>("/api/budgets/rules", { id, ...rule }),
  deleteBudgetRule: (id: number) => api.delete<{ id: number }>(`/api/budgets/rules?id=${id}`),

  getLoans: () => api.get<LoanSummary[]>("/api/loans"),
  // Create / edit / delete. POST and PUT answer bare JSON and refuse a loan
  // that cannot be scheduled with a 400 and a message; DELETE is by `?id=`.
  createLoan: (d: LoanFormData) => api.post<{ id: number }>("/api/loans", d),
  // Any subset of the fields: the server merges them onto the stored loan.
  updateLoan: (d: Partial<LoanFormData> & { id: number }) => api.put<{ id: number }>("/api/loans", d),
  deleteLoan: (id: number) => api.delete<{ success?: boolean }>(`/api/loans?id=${id}`),
  // A loan's schedule as the server computes it from the stored loan, with the
  // loan's own manual schedule, edited interest and interest method applied
  // (enveloped). The PUT applies one change and answers the same shape.
  getLoanSchedule: (loanId: number) => api.get<LoanScheduleState>(`/api/loans/schedule?loanId=${loanId}`),
  saveLoanSchedule: (change: LoanScheduleChange) => api.put<LoanScheduleState>("/api/loans/schedule", change),
  // Interest entries on the loan's linked account (enveloped). GET reads the
  // ledger under the loan's interest category; PUT remembers the category; POST
  // books entries and refuses a payment already booked.
  getLoanInterest: (loanId: number) => api.get<LoanInterestState>(`/api/loans/interest?loanId=${loanId}`),
  setLoanInterestCategory: (loanId: number, categoryId: number) =>
    api.put<{ interestCategoryId: number }>("/api/loans/interest", { loanId, categoryId }),
  postLoanInterest: (loanId: number, categoryId: number, entries: { periodDate: string; amount: number }[]) =>
    api.post<{ created: { periodDate: string; transactionId: number; amount: number; date: string }[] }>(
      "/api/loans/interest",
      { loanId, categoryId, entries },
    ),

  // Goals — bare array of Goal + server-computed progress fields.
  getGoals: () => api.get<GoalWithProgress[]>("/api/goals"),
  createGoal: (d: GoalFormData) => api.post<GoalWithProgress>("/api/goals", d),
  // PUT with `id` in body (collection route); DELETE by `?id=`.
  updateGoal: (d: GoalEditData) => api.put<Goal>("/api/goals", d),
  deleteGoal: (id: number) =>
    api.delete<{ success?: boolean }>(`/api/goals?id=${id}`),


  // Portfolio — consolidated holdings + summary (bare JSON → request() wraps).
  getPortfolioOverview: () => api.get<PortfolioOverview>("/api/portfolio/overview"),

  // GET /api/portfolio — bare array of holdings (decrypted name/symbol +
  // currentShares + isCash). Powers the op-form pickers + holding selectors.
  getPortfolioHoldings: () => api.get<PortfolioHoldingRow[]>("/api/portfolio"),

  // Reporting — these routes DO return the { success, data } envelope, which
  // request() passes through unchanged, so res.data is the inner payload.
  getPortfolioPerformance: (period: string, accountId?: number | null) =>
    api.get<PortfolioPerformance>(
      `/api/portfolio/performance?period=${encodeURIComponent(period)}${
        accountId != null ? `&accountId=${accountId}` : ""
      }`
    ),
  getRealizedGains: (params?: string) =>
    api.get<RealizedGainsResult>(
      `/api/portfolio/realized-gains${params ? `?${params}` : ""}`
    ),
  getDividends: (params?: string) =>
    api.get<DividendIncomeResult>(
      `/api/portfolio/dividends${params ? `?${params}` : ""}`
    ),
  // Cost-basis method (simple average or advanced lot allocation) — enveloped.
  // A server older than 2026-10-13 has no such route and answers 404.
  getLotAllocation: () => api.get<LotAllocationStatus>("/api/settings/lot-allocation"),
  setLotAllocation: (enabled: boolean) =>
    api.put<LotAllocationStatus>("/api/settings/lot-allocation", { enabled }),
  // Every lot of one position and every sale that used them (bare JSON).
  getHoldingLots: (holdingId: number, accountId?: number | null) =>
    api.get<{ lots: HoldingLot[]; closures: LotClosure[] }>(
      `/api/portfolio/holdings/${holdingId}/lots${accountId != null ? `?accountId=${accountId}` : ""}`
    ),
  // Re-point ONE sale onto chosen lots. `preview: true` writes nothing and
  // answers what would change; `false` commits, all or nothing.
  reassignLots: (
    holdingId: number,
    body: { closeTxId: number; perLotQty: { lotId: number; qty: number }[]; preview: boolean },
  ) =>
    api.post<{ preview: LotReassignPreview; committed: boolean }>(
      `/api/portfolio/holdings/${holdingId}/lots/reassign`,
      body,
    ),
  getPortfolioLots: (holdingId: number, accountId?: number | null) =>
    api.get<{ lots: LotRow[] }>(
      `/api/portfolio/lots?holdingId=${holdingId}&openOnly=1${
        accountId != null ? `&accountId=${accountId}` : ""
      }`
    ),
  // Edit-prefill load for a portfolio op (either leg id) — enveloped.
  loadPortfolioOperation: (id: number) =>
    api.get<OperationLoadData>(`/api/portfolio/operations/load?id=${id}`),

  // Operation POSTs — structured-error aware (see postPortfolioOperationRaw).
  postPortfolioOperation: <T = { id: number }>(
    op: PortfolioOpKey,
    body: PortfolioOpBody
  ): Promise<OpResult<T>> =>
    postPortfolioOperationRaw<T>(`/api/portfolio/operations/${op}`, body),

  // Cash sleeve — 201 on create, 409 (code "duplicate_cash_sleeve") when one
  // already exists. Callers treat the dup as success (the sleeve is present).
  createCashSleeve: (payload: CashSleevePayload) =>
    postPortfolioOperationRaw<{ id: number; currency: string }>(
      "/api/portfolio/holdings/cash-sleeve",
      payload
    ),

  // Create a new (non-cash) holding before a Buy when the symbol isn't yet in
  // the account. Names sent plaintext; the server encrypts via buildNameFields.
  createPortfolioHolding: (payload: HoldingFormData) =>
    api.post<{ id: number }>("/api/portfolio", payload),

  // Transfer — an atomic two-leg pair. Cross-currency transfers are supported:
  // `receivedAmount` (To account's currency) books the rate the bank actually
  // gave; without it the server converts at the market rate for the date, or
  // answers 409 with `code: "fx-currency-needs-override"` (surfaced on
  // res.code) when it has no rate and the user must enter the amount received.
  recordTransfer: (payload: TransferPayload) =>
    api.post<unknown>("/api/transactions/transfer", payload),
  // Edit a transfer PAIR: rewrites both legs atomically (same 409 contract).
  updateTransfer: (payload: TransferUpdatePayload) =>
    api.put<unknown>("/api/transactions/transfer", payload),
  // The other legs sharing a link id (a transfer has exactly one). The route
  // returns bare `{ data: [...] }`, so unwrap to the array like getTransactions.
  getLinkedTransactions: async (linkId: string, excludeId: number): Promise<ApiResponse<LinkedTransaction[]>> => {
    const q = new URLSearchParams({ linkId, excludeId: String(excludeId) });
    const res = await api.get<{ data?: LinkedTransaction[] }>(`/api/transactions/linked?${q.toString()}`);
    if (!res.success) return res;
    return { success: true, data: Array.isArray(res.data?.data) ? res.data.data : [] };
  },

  // FX conversion preview (read-only; plain JSON, request() wraps it).
  getFxPreview: (p: { from: string; to: string; date?: string; amount?: number }) => {
    const q = new URLSearchParams({ from: p.from, to: p.to });
    if (p.date) q.set("date", p.date);
    if (p.amount != null) q.set("amount", String(p.amount));
    return api.get<FxPreview>(`/api/fx/preview?${q.toString()}`);
  },

  // Reports — all bare JSON (request() wraps). Every report route converts to
  // the display currency server-side and echoes the resolved `displayCurrency`;
  // screens prefer that field and fall back to the hub's route param only for
  // an older server that omits it. The balance-sheet route ignores endDate and
  // always returns today's balances.
  getIncomeStatement: (p: ReportRangeParams) =>
    api.get<IncomeStatement>(
      `/api/reports?type=income-statement&${reportRangeQuery(p)}`
    ),
  getBalanceSheet: (p: { endDate: string; currency?: string }) =>
    api.get<BalanceSheet>(
      `/api/reports?type=balance-sheet&endDate=${p.endDate}${
        p.currency ? `&currency=${encodeURIComponent(p.currency)}` : ""
      }`
    ),
  getReportTrends: (p: ReportTrendsParams) =>
    api.get<ReportTrends>(
      `/api/reports/trends?${reportRangeQuery(p)}&period=${p.period}&groupBy=${p.groupBy}`
    ),
  getYoY: (p: { year1: number; year2: number; currency?: string }) =>
    api.get<YoYReport>(
      `/api/reports/yoy?year1=${p.year1}&year2=${p.year2}${
        p.currency ? `&currency=${encodeURIComponent(p.currency)}` : ""
      }`
    ),

  // Announcements — active broadcast items + per-user read flag (bare array).
  getAnnouncements: () => api.get<Announcement[]>("/api/announcements"),
  // Mark an announcement read/dismissed (idempotent server-side).
  markAnnouncementRead: (id: number) =>
    api.post<{ ok: boolean }>(`/api/announcements/${id}/read`),

  // Feedback — submit a bug report / idea. Server stores it + emails the
  // maintainer. `appVersion: "mobile"` distinguishes mobile submissions.
  submitFeedback: (payload: FeedbackFormData) =>
    api.post<{ ok: boolean; id: number }>("/api/feedback", {
      ...payload,
      appVersion: payload.appVersion ?? "mobile",
    }),
  // Your feedback — the user's own threads, same routes as the web /feedback
  // page. Bare JSON; the original submission is `seed`, not a message.
  getFeedbackThreads: () => api.get<FeedbackThreadSummary[]>("/api/feedback"),
  getFeedbackThread: (id: number) => api.get<FeedbackThread>(`/api/feedback/${id}`),
  // Text only: the route also takes one file over multipart, which only the web offers.
  replyToFeedback: (id: number, body: string) =>
    api.post<FeedbackMessage>(`/api/feedback/${id}/reply`, { body }),
  markFeedbackRead: (id: number) =>
    api.post<{ ok: boolean }>(`/api/feedback/${id}/read`),

  // AI guidance (FINLYNQ-219): Finlynq's guides + the user's notes, the same
  // routes the web's Settings → AI guidance uses. All enveloped ({success,data}).
  getGuides: () => api.get<{ guides: GuideModule[] }>("/api/guidance/guides"),
  getGuidanceNotes: () => api.get<{ notes: NoteSummary[] | null; locked: boolean }>("/api/guidance/notes"),
  getGuidanceNote: (id: number) =>
    api.get<{ note: NoteFull; history: NoteRevision[] }>(`/api/guidance/notes/${id}`),
  // expectedVersion 0 creates; otherwise the current version (409 when someone
  // saved in between, with the error text saying so).
  saveGuidanceNote: (note: { path: string; title: string; summary: string | null; body: string; expectedVersion: number }) =>
    api.post<{ note: NoteFull }>("/api/guidance/notes", note),
  retireGuidanceNote: (id: number, expectedVersion: number) =>
    api.delete<{ retired: boolean; id: number }>(`/api/guidance/notes/${id}`, { expectedVersion }),

  // Tag + payee suggestions and the Payees & tags cleanup (2026-11-24), the
  // same routes as the web. All enveloped ({success,data}).
  getTagOptions: () => api.get<{ tags: TagOption[]; locked: boolean }>("/api/transactions/tags"),
  getPayeeOptions: () => api.get<{ payees: PayeeOption[]; locked: boolean }>("/api/payees"),
  forgetPayee: (id: number) => api.delete<{ removed: number }>("/api/payees", { id }),
  getPayeeUsage: () =>
    api.get<{ payees: NameUsage[]; groups: string[][]; locked: boolean }>("/api/payees/manage"),
  // A rename is a merge of one. Changes transactions only, never bank rows.
  mergePayees: (sources: string[], target: string, addImportRules = false) =>
    api.post<{ updated: number; rulesAdded: number }>("/api/payees/manage", {
      action: "merge",
      sources,
      target,
      addImportRules,
    }),
  movePayeesToNote: (sources: string[]) =>
    api.post<{ updated: number }>("/api/payees/manage", { action: "to_note", sources }),
  getTagUsage: () =>
    api.get<{ tags: NameUsage[]; groups: string[][]; locked: boolean }>("/api/transactions/tags/manage"),
  // target null removes the tags from every transaction.
  replaceTags: (sources: string[], target: string | null) =>
    api.post<{ updated: number }>("/api/transactions/tags/manage", { sources, target }),

  // ─── Reconcile inbox (account-anchored Approve-each / Auto-pilot cards) ───
  // Account list WITH the per-account reconciliation `mode` + investment flag +
  // decrypted name/alias. GET /api/accounts already returns these fields (the
  // base `getAccounts` types them away); the inbox needs them, hence a
  // dedicated helper with the richer InboxAccount shape.
  getInboxAccounts: () => api.get<InboxAccount[]>("/api/accounts"),

  // Three-layer reconcile snapshot for one account. ENVELOPED ({success,data})
  // — request() passes it through, so res.data is the inner payload. Needs the
  // DEK for fuzzy matching (423 without; mobile sessions carry it).
  getReconcileSuggestions: (
    accountId: number,
    dateMin?: string,
    dateMax?: string,
  ) => {
    const parts = [`accountId=${accountId}`];
    if (dateMin) parts.push(`dateMin=${encodeURIComponent(dateMin)}`);
    if (dateMax) parts.push(`dateMax=${encodeURIComponent(dateMax)}`);
    return api.get<ReconcileSuggestions>(
      `/api/reconcile/suggestions?${parts.join("&")}`,
    );
  },

  // Resolve a possible ledger duplicate by linking the bank row to the matched
  // existing transaction (no new tx created). POST /api/reconcile/links is
  // ENVELOPED ({success,data}) on 2xx — request() passes it through, so
  // res.success reflects the link. Cross-tenant / unknown id → bare 404
  // { error } (collapsed to res.error). linkType defaults to 'extra'
  // server-side (non-destructive; never touches the FK mirror).
  linkReconcile: (transactionId: number, bankTransactionId: string) =>
    api.post<{ linkId?: number }>("/api/reconcile/links", {
      transactionId,
      bankTransactionId,
    }),

  // Commit one bank row → ledger with a chosen category (Approve-each lens).
  // Bare structured error `{ error, code? }` on 4xx (investment-account and
  // ownership guards) — use the structured-error-aware helper so the message
  // survives instead of being collapsed to a string by request(). A sign that
  // is unusual for the category is booked and comes back as `data.warning`
  // (the server refused it until 2026-10-15).
  approveBankRow: (bankId: string, body: BankRowCommitBody) =>
    postPortfolioOperationRaw<{ success: boolean; data: { transactionId: number; warning?: string } }>(
      `/api/bank-transactions/${encodeURIComponent(bankId)}/approve`,
      body,
    ),

  // Auto-pilot companion — commit an unmatched bank row with a chosen category.
  categorizeBankRow: (bankId: string, body: BankRowCommitBody) =>
    postPortfolioOperationRaw<{ success: boolean; data: { transactionId: number; warning?: string } }>(
      `/api/bank-transactions/${encodeURIComponent(bankId)}/categorize`,
      body,
    ),

  // Recent rule-fired rows for the Auto-pilot "Reconciled" banner. Enveloped.
  getAutoRuleRecent: (accountId: number, days?: number) =>
    api.get<AutoRuleRecent>(
      `/api/reconcile/auto-rule-recent?accountId=${accountId}${
        days ? `&days=${days}` : ""
      }`,
    ),

  // Persist the per-account reconciliation policy. Enveloped; request() passes
  // the { success, data } through, so res.data is { id, mode }.
  setAccountMode: (accountId: number, mode: AccountMode) =>
    api.patch<{ id: number; mode: AccountMode }>(
      `/api/accounts/${accountId}/mode`,
      { mode },
    ),

  // Per-row bank-ledger delete. The inbox cards only ever surface UNLINKED bank
  // rows, which delete cleanly; a linked row would 409 (surfaced as an error).
  deleteBankRow: (bankId: string) =>
    api.delete<{ success?: boolean }>(
      `/api/bank-transactions/${encodeURIComponent(bankId)}`,
    ),

  // ─── Email imports (2026-10-15) ─────────────────────────────────────────
  // Same routes as the web's Email tab and /import/pending. All bare JSON
  // (request() wraps them → res.data), all need the DEK (423 → recovery).

  // The email inbox, newest first. Opening it also auto-records emails that
  // match an email rule, exactly as the web tab does.
  getEmailInbox: () => api.get<EmailInboxItem[]>("/api/import/email-inbox"),

  // One email in full (subject, sender, text / HTML body) plus what the parser
  // read from it and why it may need a closer look.
  getEmailInboxItem: (id: string) =>
    api.get<EmailInboxDetail>(`/api/import/email-inbox/${encodeURIComponent(id)}`),

  // Record one emailed transaction. A possible duplicate comes back as a 200
  // `{ ok: false, action: "possible_duplicate" }`: resend with `force` to book
  // it anyway. A refusal (investment account, unknown account) is a 400.
  recordEmail: (id: string, body: EmailRecordBody) =>
    api.patch<EmailRecordResult>(`/api/import/email-inbox/${encodeURIComponent(id)}`, body),

  // Record it with the email rule that matched it (the rule's account,
  // category or transfer, payee rename, sign, date). Same responses as
  // recordEmail; `force` books it over a possible-duplicate hold. A 400 with
  // `code` (no_matched_rule, no_category, ...) when the rule can't record it.
  recordEmailWithRule: (id: string, force = false) =>
    api.patch<EmailRecordResult>(`/api/import/email-inbox/${encodeURIComponent(id)}`, {
      action: "record_rule",
      force,
    }),

  discardEmail: (id: string) =>
    api.patch<{ ok: boolean }>(`/api/import/email-inbox/${encodeURIComponent(id)}`, {
      action: "discard",
    }),

  // Statement files waiting for review (emailed attachments, uploads, feeds).
  getStagedImports: () => api.get<StagedImportSummary[]>("/api/import/staged"),

  getStagedImport: (id: string) =>
    api.get<StagedImportDetail>(`/api/import/staged/${encodeURIComponent(id)}`),

  // Say which account an unbound file belongs to; its rows move onto it.
  bindStagedImport: (id: string, accountId: number) =>
    api.patch<{ ok: boolean; accountId: number; accountName: string | null; rowsRebound: number }>(
      `/api/import/staged/${encodeURIComponent(id)}/bind`,
      { accountId },
    ),

  // Send the file's rows to the account's bank ledger (duplicates skipped);
  // they are then categorised or matched in Reconcile. The route answers a
  // top-level `{ success: true, approved, ... }`, which request() passes
  // through untouched, so it is lifted into `data` here.
  approveStagedImport: async (id: string): Promise<ApiResponse<StagedApproveResult>> => {
    const res = await api.post<unknown>(`/api/import/staged/${encodeURIComponent(id)}/approve`, {});
    if (!res.success) return res;
    const top = res as unknown as Partial<StagedApproveResult>;
    return {
      success: true,
      data: {
        approved: top.approved ?? 0,
        skippedDuplicates: top.skippedDuplicates ?? 0,
        rowErrors: Array.isArray(top.rowErrors) ? top.rowErrors : [],
      },
    };
  },

  // Throw the file away (its rows go with it).
  rejectStagedImport: (id: string) =>
    api.delete<{ ok: boolean }>(`/api/import/staged/${encodeURIComponent(id)}`),

  // ─── Bank feed (SimpleFIN, 2026-10-30) ──────────────────────────────────
  // Same routes as the web's Settings → Bank feeds page, bare JSON. Status
  // needs no DEK; sync does (423 → recovery).

  // Connected?, when rows were last staged, and the last sync's outcome.
  getBankFeedStatus: () => api.get<SimplefinStatus>("/api/settings/bank-feeds/simplefin/status"),

  // Pull the last ~90 days for the accounts already linked on the web. No
  // choices are sent, so a bank account that is not linked yet is skipped and
  // listed in `skippedNoChoice`. A 400 means the feed is not connected.
  syncBankFeed: () => api.post<SimplefinSyncResult>("/api/settings/bank-feeds/simplefin/sync", {}),

  // ─── Settings (P4 expansion) ───────────────────────────────────────────
  // Display currency — bare `{ displayCurrency }` (request() wraps → res.data).
  // PUT returns the same bare shape on 2xx, or 400 `{ error, code }` for an
  // unsupported code (collapsed to res.error by request()).
  getDisplayCurrency: () =>
    api.get<{ displayCurrency: string }>("/api/settings/display-currency"),
  setDisplayCurrency: (displayCurrency: string) =>
    api.put<{ displayCurrency: string }>("/api/settings/display-currency", {
      displayCurrency,
    }),

  // Language — the account's `settings.locale`, shared with the web app.
  // ENVELOPED `{ success, data: { locale } }`; locale is null until chosen.
  getLocale: () => api.get<{ locale: string | null }>("/api/settings/locale"),
  setLocale: (locale: string) =>
    api.put<{ locale: string }>("/api/settings/locale", { locale }),

  // Reconcile thresholds — ENVELOPED `{ success, data: { thresholds, isDefault } }`.
  // request() passes the envelope through, so res.data is the inner object.
  getReconcileThresholds: () =>
    api.get<{ thresholds: ReconcileThresholds; isDefault: boolean }>(
      "/api/settings/reconcile-thresholds",
    ),
  setReconcileThresholds: (t: ReconcileThresholds) =>
    api.put<{ thresholds: ReconcileThresholds; isDefault: boolean }>(
      "/api/settings/reconcile-thresholds",
      t,
    ),

  // Dropdown order — per-user saved order for account / category / holding /
  // currency pickers. Returns bare `{ version: 1, lists: { ... } }` JSON;
  // request() wraps into ApiResponse. Used by AddTransactionScreen to apply
  // web-equivalent ordering to account + category pickers.
  getDropdownOrder: () => api.get<unknown>("/api/settings/dropdown-order"),

  // Account group order — per-user saved section order for the Accounts list.
  // Returns bare `{ A: string[], L: string[] }` JSON (per account type).
  // Used by AccountsScreen to order SectionList groups via the web-equivalent
  // orderGroups helper ("Other" always last, saved sequence leads).
  getAccountGroupOrder: () => api.get<unknown>("/api/settings/account-group-order"),

  // Destructive account actions. Both are account-session only (the backend
  // rejects API-key auth) and require the same confirmation phrase the web UI
  // sends. `wipeData` deletes all data but keeps the login (DEK re-wrapped);
  // `deleteAccount` removes the user row too. Either way the server evicts the
  // session DEK, so the caller must sign out afterwards. MFA-gated accounts
  // can't reach here (mobile login already blocks them) — the server returns a
  // 401 surfaced as the error string if it ever does.
  wipeData: (password: string) =>
    api.post<{ success?: boolean }>("/api/auth/wipe-account", {
      password,
      confirmation: "WIPE",
    }),
  deleteAccount: (password: string) =>
    api.post<{ success?: boolean }>("/api/auth/delete-account", {
      password,
      confirmation: "DELETE",
    }),
};
