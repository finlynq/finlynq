"use client";

/**
 * /settings/bank-feeds — SimpleFIN bank feed (on-demand sync).
 *
 * Paste a SimpleFIN setup token to connect, then "Sync now" DETECTS the bank's
 * accounts. For each new account the user chooses to Create a Finlynq account or
 * Link to an existing one; already-linked accounts sync silently. Confirming
 * STAGES the transactions into /import/pending for review + approval (which
 * promotes them to the bank ledger / reconciliation). On-demand only — the
 * access URL is encrypted under your DEK, available only while logged in.
 *
 * Settings-page convention: bespoke fetch/useState/useEffect (no SWR), shared
 * ConfirmDialog for disconnect, parseSaveError for failed mutations.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { parseSaveError } from "@/lib/save-error";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/currency";
import { fetchPendingCharges, PendingChargesList, type PendingCharge } from "@/components/pending-charges";
import { Landmark, Loader2, RefreshCw, CheckCircle2, ExternalLink, Link2, Plus, Clock, AlertTriangle } from "lucide-react";
import { intlTag } from "@/lib/i18n/format-locale";
import { localizedServerText } from "@/lib/i18n/server-message";

/** Mirrors SimplefinSyncStatus (src/lib/external-import/simplefin-sync-status.ts). */
interface SyncStatus {
  ok: boolean;
  partial: boolean;
  trigger: "auto" | "manual";
  at: string;
  message?: string;
  code?: string;
  count?: number;
}

interface SimplefinStatus {
  connected: boolean;
  lastSyncAt: string | null;
  lastSync: SyncStatus | null;
}

type AccountStatus = "mapped" | "suggested" | "new";
interface AccountPlan {
  externalId: string;
  name: string;
  currency: string;
  txCount: number;
  status: AccountStatus;
  accountId: number | null;
  accountName: string | null;
}
interface ExistingAccount {
  id: number;
  name: string;
  currency: string;
}
interface Preview {
  accounts: AccountPlan[];
  existingAccounts: ExistingAccount[];
  errors: string[];
}

type Choice = { mode: "create" } | { mode: "existing"; accountId: number };

interface StagedResult {
  stagedImportId: string;
  accountId: number;
  accountName: string;
  rowCount: number;
  newCount: number;
  duplicateCount: number;
}
interface SyncResult {
  staged: StagedResult[];
  accountsCreated: number;
  skippedNoChoice: Array<{ externalId: string; name: string }>;
  skippedPending: number;
  errors: string[];
}

const SIMPLEFIN_BRIDGE_URL = "https://beta-bridge.simplefin.org/";

/**
 * The problems a sync reported, as SimpleFIN or the import worded them. The
 * stored status only keeps a count (it is plaintext and the texts can name a
 * bank or an account), so these come from the live preview/sync response.
 */
function SyncProblems({ problems }: { problems: string[] }) {
  const t = useTranslations("settingsTools.bankFeeds.problems");
  if (!problems?.length) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-amber-600/30 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-700 dark:text-amber-400 space-y-1.5"
    >
      <p className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        {t("reported", { count: problems.length })}
      </p>
      <ul className="list-disc ps-5 space-y-0.5 break-words">
        {problems.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
      <p>
        {t.rich("help", {
          link: (c) => (
            <a
              href={SIMPLEFIN_BRIDGE_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="underline underline-offset-2 hover:text-amber-900 dark:hover:text-amber-300"
            >
              {c}
            </a>
          ),
        })}
      </p>
    </div>
  );
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(intlTag(null), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function BankFeedsSettingsPage() {
  const t = useTranslations("settingsTools.bankFeeds");
  const tc = useTranslations("common");
  const tsm = useTranslations("serverMessages");
  const english = useLocale() === "en";
  // The stored status keeps a code + count next to its English message:
  // English shows the message as stored, other languages rebuild it.
  const syncMessage = (s: SyncStatus): string | undefined =>
    s.message &&
    localizedServerText(tsm, english, s.message, s.code && `simplefinSync.${s.code}`, {
      count: s.count ?? 0,
    });
  const [status, setStatus] = useState<SimplefinStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [token, setToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState("");

  const [detecting, setDetecting] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [detectError, setDetectError] = useState("");

  const [staging, setStaging] = useState(false);
  const [stageError, setStageError] = useState("");
  const [stageResult, setStageResult] = useState<SyncResult | null>(null);

  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [pending, setPending] = useState<PendingCharge[]>([]);
  const [pendingLoading, setPendingLoading] = useState(true);

  const loadPending = useCallback(async () => {
    setPendingLoading(true);
    setPending(await fetchPendingCharges());
    setPendingLoading(false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const res = await fetch("/api/settings/bank-feeds/simplefin/status");
      if (!res.ok) {
        setLoadError(await parseSaveError(res, t("errors.load")));
        setStatus(null);
        return;
      }
      setStatus(await res.json());
    } catch {
      setLoadError(t("errors.load"));
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
    loadPending();
  }, [load, loadPending]);

  async function handleConnect() {
    if (!token.trim()) return;
    setConnecting(true);
    setConnectError("");
    try {
      const res = await fetch("/api/settings/bank-feeds/simplefin/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setupToken: token.trim() }),
      });
      if (!res.ok) {
        setConnectError(await parseSaveError(res, t("errors.connect")));
        return;
      }
      setToken("");
      await load();
    } catch {
      setConnectError(t("errors.connect"));
    } finally {
      setConnecting(false);
    }
  }

  async function handleDetect() {
    setDetecting(true);
    setDetectError("");
    setStageResult(null);
    setPreview(null);
    try {
      const res = await fetch("/api/settings/bank-feeds/simplefin/preview", { method: "POST" });
      if (!res.ok) {
        setDetectError(await parseSaveError(res, t("errors.detect")));
        return;
      }
      const data: Preview = await res.json();
      setPreview(data);
      // Seed default choices: suggested → link to the suggestion, new → create.
      const seeded: Record<string, Choice> = {};
      for (const a of data.accounts) {
        if (a.status === "suggested" && a.accountId != null) {
          seeded[a.externalId] = { mode: "existing", accountId: a.accountId };
        } else if (a.status === "new") {
          seeded[a.externalId] = { mode: "create" };
        }
      }
      setChoices(seeded);
    } catch {
      setDetectError(t("errors.detect"));
    } finally {
      setDetecting(false);
    }
  }

  async function handleStage() {
    if (!preview) return;
    setStaging(true);
    setStageError("");
    try {
      const res = await fetch("/api/settings/bank-feeds/simplefin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choices }),
      });
      if (!res.ok) {
        setStageError(await parseSaveError(res, t("errors.import")));
        return;
      }
      setStageResult(await res.json());
      setPreview(null);
      await Promise.all([load(), loadPending()]);
    } catch {
      setStageError(t("errors.import"));
    } finally {
      setStaging(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      const res = await fetch("/api/settings/bank-feeds/simplefin/disconnect", {
        method: "DELETE",
      });
      if (!res.ok) return;
      setConfirmDisconnect(false);
      setPreview(null);
      setStageResult(null);
      await load();
    } finally {
      setDisconnecting(false);
    }
  }

  const setChoice = (externalId: string, choice: Choice) =>
    setChoices((prev) => ({ ...prev, [externalId]: choice }));

  const newTotal = stageResult ? stageResult.staged.reduce((n, s) => n + s.newCount, 0) : 0;
  const duplicateTotal = stageResult
    ? stageResult.staged.reduce((n, s) => n + s.duplicateCount, 0)
    : 0;

  const totalToStage = preview
    ? preview.accounts.reduce(
        (n, a) => (a.status === "mapped" || choices[a.externalId] ? n + a.txCount : n),
        0,
      )
    : 0;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t("subtitle")}
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
              <Landmark className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <CardTitle className="text-base flex items-center gap-2">
                SimpleFIN
                {status?.connected && (
                  <Badge variant="outline" className="text-xs text-emerald-600 border-emerald-600/40">
                    <CheckCircle2 className="h-3 w-3 me-1" /> {t("connected")}
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                {t("description")}
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {tc("loading")}
            </div>
          ) : loadError ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={load}>
                {t("retry")}
              </Button>
            </div>
          ) : status?.connected ? (
            <div className="space-y-4">
              {/* ── Header row: last sync + actions ── */}
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  {status.lastSyncAt
                    ? t("lastSynced", { date: formatDateTime(status.lastSyncAt) })
                    : t("notSynced")}
                </p>
                <div className="flex items-center gap-2">
                  {!preview && (
                    <Button size="sm" onClick={handleDetect} disabled={detecting}>
                      {detecting ? (
                        <>
                          <Loader2 className="h-4 w-4 me-1.5 animate-spin" /> {t("detecting")}
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-4 w-4 me-1.5" /> {t("syncNow")}
                        </>
                      )}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    {t("disconnect")}
                  </Button>
                </div>
              </div>

              {/* ── Last sync (automatic or manual) failed or reported problems ──
                  Hidden while a detect or import result is on screen: that
                  result lists the problems themselves, which this cannot. */}
              {status.lastSync && !status.lastSync.ok && !preview && !stageResult && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-amber-600/30 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-700 dark:text-amber-400"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>
                    {t(
                      status.lastSync.trigger === "auto"
                        ? status.lastSync.partial
                          ? "lastSyncProblem.autoPartial"
                          : "lastSyncProblem.autoFailed"
                        : status.lastSync.partial
                          ? "lastSyncProblem.manualPartial"
                          : "lastSyncProblem.manualFailed",
                      { date: formatDateTime(status.lastSync.at) },
                    )}
                    {syncMessage(status.lastSync) ? ` ${syncMessage(status.lastSync)}` : ""}{" "}
                    {t.rich(
                      status.lastSync.partial
                        ? "lastSyncProblem.seeWhat"
                        : "lastSyncProblem.tryAgain",
                      {
                        link: (c) => (
                          <button
                            type="button"
                            onClick={handleDetect}
                            disabled={detecting}
                            className="underline underline-offset-2 hover:text-amber-900 dark:hover:text-amber-300 disabled:opacity-50"
                          >
                            {c}
                          </button>
                        ),
                      },
                    )}
                  </span>
                </div>
              )}

              {detectError && <p className="text-sm text-destructive">{detectError}</p>}
              {stageError && <p className="text-sm text-destructive">{stageError}</p>}

              {preview && <SyncProblems problems={preview.errors} />}

              {/* ── Detected accounts: create/link mapping ── */}
              {preview && (
                <div className="rounded-xl border divide-y">
                  <div className="px-4 py-2.5 text-sm font-medium bg-muted/30">
                    {t("detected.title")}
                  </div>
                  {preview.accounts.map((a) => (
                    <div key={a.externalId} className="px-4 py-3 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate"><bdi>{a.name}</bdi></p>
                          <p className="text-xs text-muted-foreground">
                            {t("detected.meta", { currency: a.currency, count: a.txCount })}
                          </p>
                        </div>
                        {a.status === "mapped" && (
                          <Badge variant="outline" className="text-xs shrink-0">
                            <Link2 className="h-3 w-3 me-1" />{" "}
                            {t.rich("detected.linkedTo", {
                              name: a.accountName ?? "",
                              b: (c) => <bdi>{c}</bdi>,
                            })}
                          </Badge>
                        )}
                      </div>

                      {a.status !== "mapped" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={choices[a.externalId]?.mode === "create" ? "default" : "outline"}
                            onClick={() => setChoice(a.externalId, { mode: "create" })}
                          >
                            <Plus className="h-3.5 w-3.5 me-1" /> {t("detected.createNew")}
                          </Button>
                          {preview.existingAccounts.length > 0 && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  choices[a.externalId]?.mode === "existing" ? "default" : "outline"
                                }
                                onClick={() =>
                                  setChoice(a.externalId, {
                                    mode: "existing",
                                    accountId:
                                      a.accountId ?? preview.existingAccounts[0].id,
                                  })
                                }
                              >
                                <Link2 className="h-3.5 w-3.5 me-1" /> {t("detected.linkExisting")}
                              </Button>
                              {choices[a.externalId]?.mode === "existing" && (
                                <select
                                  value={
                                    (choices[a.externalId] as { accountId: number }).accountId
                                  }
                                  onChange={(e) =>
                                    setChoice(a.externalId, {
                                      mode: "existing",
                                      accountId: Number(e.target.value),
                                    })
                                  }
                                  className={cn(
                                    "h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none",
                                    "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30",
                                  )}
                                >
                                  {preview.existingAccounts.map((ea) => (
                                    <option key={ea.id} value={ea.id}>
                                      {ea.name} ({ea.currency})
                                    </option>
                                  ))}
                                </select>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <Button variant="ghost" size="sm" onClick={() => setPreview(null)} disabled={staging}>
                      {tc("cancel")}
                    </Button>
                    <Button size="sm" onClick={handleStage} disabled={staging}>
                      {staging ? (
                        <>
                          <Loader2 className="h-4 w-4 me-1.5 animate-spin" /> {t("importing")}
                        </>
                      ) : (
                        t("importToReview", { count: totalToStage })
                      )}
                    </Button>
                  </div>
                </div>
              )}

              {/* ── Result after staging ── */}
              {stageResult && <SyncProblems problems={stageResult.errors} />}
              {stageResult && (
                <div className="rounded-xl border bg-muted/30 p-4 space-y-2">
                  <p className="text-sm font-medium">
                    {newTotal > 0 ? t("result.ready") : t("result.nothingNew")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {tsm("bankFeeds.syncSummary", {
                      newCount: newTotal,
                      duplicates: duplicateTotal,
                      accounts: stageResult.staged.length,
                      created: stageResult.accountsCreated,
                      pending: stageResult.skippedPending,
                    })}
                  </p>
                  {stageResult.skippedNoChoice.length > 0 && (
                    <p className="text-xs text-amber-600">
                      {t("result.skippedNoChoice")}{" "}
                      <bdi>{stageResult.skippedNoChoice.map((s) => s.name).join(", ")}</bdi>
                    </p>
                  )}
                  <Link
                    href="/import/pending"
                    className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                  >
                    {t("result.reviewLink")} <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </div>
          ) : (
            /* ── Not connected: paste setup token ── */
            <div className="space-y-3">
              <label htmlFor="simplefin-token" className="block text-sm font-medium">
                {t("setupToken")}
              </label>
              <textarea
                id="simplefin-token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                rows={3}
                placeholder={t("setupTokenPlaceholder")}
                className={cn(
                  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm font-mono transition-colors outline-none",
                  "placeholder:text-muted-foreground placeholder:font-sans focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                  "disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30",
                )}
                disabled={connecting}
              />
              {connectError && <p className="text-sm text-destructive">{connectError}</p>}
              <div className="flex items-center justify-between gap-3">
                <a
                  href={SIMPLEFIN_BRIDGE_URL}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
                >
                  {t("whereToken")} <ExternalLink className="h-3 w-3" />
                </a>
                <Button size="sm" onClick={handleConnect} disabled={connecting || !token.trim()}>
                  {connecting ? (
                    <>
                      <Loader2 className="h-4 w-4 me-1.5 animate-spin" /> {t("connecting")}
                    </>
                  ) : (
                    t("connect")
                  )}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Pending charges (holds / not-yet-posted) ── */}
      {status?.connected && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <Clock className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <CardTitle className="text-base">{t("pending.title")}</CardTitle>
                <CardDescription>
                  {t("pending.description")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent>
            {pendingLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> {tc("loading")}
              </div>
            ) : pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("pending.empty")}</p>
            ) : (
              <PendingChargesList rows={pending} />
            )}
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("disconnectDialog.title")}
        description={t("disconnectDialog.description")}
        confirmLabel={t("disconnect")}
        busyLabel={t("disconnectDialog.busy")}
        busy={disconnecting}
        onConfirm={handleDisconnect}
      />
    </div>
  );
}
