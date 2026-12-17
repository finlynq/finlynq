"use client";

/**
 * /settings/backfill — wizard that creates a backfill run.
 *
 * Step 1: pick mode (refuse_orphans vs synthesize_orphans, the S8 preflight).
 * Step 2: pick scope (all accounts vs specific accounts vs date range).
 * Step 3: POST /api/settings/backfill, redirect to /settings/backfill/<runId>.
 *
 * Live feature doc: pf-app/docs/architecture/backfill.md.
 */

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, ArrowRight, Loader2 } from "lucide-react";

type Mode = "refuse_orphans" | "synthesize_orphans";
type ScopeChoice = "all" | "accounts" | "date_range";

interface AccountOption {
  accountId: number;
  name: string;
  isInvestment: boolean;
}

export default function BackfillWizardPage() {
  const t = useTranslations("settingsTools.backfill");
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [scopeChoice, setScopeChoice] = useState<ScopeChoice>("all");
  const [accountIds, setAccountIds] = useState<number[]>([]);
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    // /api/accounts returns raw Drizzle rows passed through decryptNamedRows
    // — the PK field is `id`, not `accountId`. The wizard normalizes to
    // `accountId` locally because the planner POST body expects
    // `scope.accountIds[]`.
    fetch("/api/accounts")
      .then((r) => r.json())
      .then((data: unknown) => {
        const arr = Array.isArray(data) ? data : [];
        const list = arr
          .filter((a: { isInvestment?: boolean; id?: unknown }) =>
            a.isInvestment === true && typeof a.id === "number" && Number.isFinite(a.id),
          )
          .map((a: { id: number; name?: string }) => ({
            accountId: a.id,
            name: a.name ?? t("accountFallback", { id: String(a.id) }),
            isInvestment: true,
          }));
        setAccounts(list);
      })
      .catch(() => setAccounts([]));
  }, [t]);

  async function handleSubmit() {
    if (!mode) {
      setError(t("errors.pickMode"));
      return;
    }
    if (scopeChoice === "accounts") {
      if (accountIds.length === 0) {
        setError(t("errors.selectAccount"));
        return;
      }
    }
    setSubmitting(true);
    setError("");
    const scope: { accountIds?: number[]; dateFrom?: string; dateTo?: string } = {};
    if (scopeChoice === "accounts") {
      // Defensive: filter out any null/undefined ids that might have crept in
      // from a malformed account list (the API guards against this but the
      // UI shouldn't trust it blindly).
      const cleanIds = accountIds.filter((id): id is number => typeof id === "number" && Number.isFinite(id));
      if (cleanIds.length === 0) {
        setError(t("errors.invalidIds"));
        return;
      }
      scope.accountIds = cleanIds;
    }
    if (scopeChoice === "date_range") {
      if (dateFrom) scope.dateFrom = dateFrom;
      if (dateTo) scope.dateTo = dateTo;
    }
    try {
      const res = await fetch("/api/settings/backfill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, scope }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setError(err?.error ?? `HTTP ${res.status}`);
        setSubmitting(false);
        return;
      }
      const data = await res.json();
      router.push(`/settings/backfill/${data.runId}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t("errors.requestFailed"));
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t("intro")}
        </p>
      </div>

      <CashSleeveSymbolFix />

      <Card>
        <CardHeader>
          <CardTitle>{t("step1.title")}</CardTitle>
          <CardDescription>
            {t("step1.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ModeCard
            label={t("step1.refuseLabel")}
            description={t("step1.refuseDescription")}
            selected={mode === "refuse_orphans"}
            onSelect={() => setMode("refuse_orphans")}
          />
          <ModeCard
            label={t("step1.synthesizeLabel")}
            description={t("step1.synthesizeDescription")}
            warning
            selected={mode === "synthesize_orphans"}
            onSelect={() => setMode("synthesize_orphans")}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("step2.title")}</CardTitle>
          <CardDescription>{t("step2.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2 flex-wrap">
            <ScopeChip label={t("step2.all")} selected={scopeChoice === "all"} onSelect={() => setScopeChoice("all")} />
            <ScopeChip label={t("step2.accounts")} selected={scopeChoice === "accounts"} onSelect={() => setScopeChoice("accounts")} />
            <ScopeChip label={t("step2.dateRange")} selected={scopeChoice === "date_range"} onSelect={() => setScopeChoice("date_range")} />
          </div>

          {scopeChoice === "accounts" && (
            <div className="space-y-1">
              {accounts.length === 0 && <p className="text-sm text-muted-foreground">{t("step2.noAccounts")}</p>}
              {accounts.map((a) => (
                <label key={a.accountId} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={accountIds.includes(a.accountId)}
                    onChange={(e) => {
                      setAccountIds((prev) =>
                        e.target.checked ? [...prev, a.accountId] : prev.filter((id) => id !== a.accountId),
                      );
                    }}
                  />
                  <span><bdi>{a.name}</bdi></span>
                </label>
              ))}
            </div>
          )}

          {scopeChoice === "date_range" && (
            <div className="flex gap-3 items-center">
              <label className="text-sm">{t("step2.from")} <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border rounded px-2 py-1 ms-1" /></label>
              <label className="text-sm">{t("step2.to")} <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border rounded px-2 py-1 ms-1" /></label>
            </div>
          )}
        </CardContent>
      </Card>

      {error && (
        <div className="border border-destructive bg-destructive/10 text-destructive rounded p-3 text-sm">
          {error}
        </div>
      )}

      <div className="flex justify-end">
        <Button onClick={handleSubmit} disabled={!mode || submitting}>
          {submitting ? (<><Loader2 className="size-4 animate-spin me-2" /> {t("computing")}</>) : (<>{t("compute")} <ArrowRight className="size-4 ms-2" /></>)}
        </Button>
      </div>
    </div>
  );
}

function ModeCard({
  label,
  description,
  selected,
  warning,
  onSelect,
}: {
  label: string;
  description: string;
  selected: boolean;
  warning?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full text-start rounded-lg border p-3 transition-colors ${
        selected ? "border-primary bg-primary/5" : "border-border hover:border-primary/50"
      }`}
    >
      <div className="flex items-start gap-2">
        <div className={`mt-1 size-3 rounded-full ${selected ? "bg-primary" : "border border-border"}`} />
        <div className="flex-1">
          <div className="font-medium text-sm">{label}</div>
          <div className="text-xs text-muted-foreground mt-1 flex items-start gap-1">
            {warning && <AlertTriangle className="size-3 text-amber-500 mt-0.5 shrink-0" />}
            <span>{description}</span>
          </div>
        </div>
      </div>
    </button>
  );
}

function ScopeChip({ label, selected, onSelect }: { label: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`rounded-full px-3 py-1 text-sm border ${
        selected ? "bg-primary text-primary-foreground border-primary" : "border-border hover:border-primary/50"
      }`}
    >
      {label}
    </button>
  );
}

/**
 * Phase 4a — Cash-sleeve symbol fix.
 *
 * Cash sleeves (portfolio_holdings.is_cash=true) commonly ship with the
 * Symbol field blank because users name them like "CL - CAD" or
 * "Fidelity - CAD" without filling the separate symbol field. This card
 * surfaces a one-click fix: POST to the server-side endpoint which sets
 * symbol = currency for every cash sleeve missing one (using the user's
 * DEK to encrypt the symbol value).
 *
 * Idempotent — clicking again after a successful fix returns 0.
 */
function CashSleeveSymbolFix() {
  const t = useTranslations("settingsTools.backfill");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ fixed: number; total: number } | null>(null);
  const [error, setError] = useState<string>("");

  async function handleFix() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch("/api/settings/backfill/fix-cash-sleeve-symbols", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? `HTTP ${res.status}`);
      } else {
        setResult({ fixed: data.fixed ?? 0, total: data.total ?? 0 });
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t("errors.requestFailed"));
    }
    setBusy(false);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("step0.title")}</CardTitle>
        <CardDescription>
          {t("step0.description")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={handleFix} disabled={busy}>
          {busy ? <><Loader2 className="size-4 animate-spin me-2" /> {t("step0.fixing")}</> : t("step0.fix")}
        </Button>
        {result && (
          <div className="text-xs text-muted-foreground mt-2">
            {t("step0.result", { fixed: result.fixed, total: result.total })}
            {result.fixed === 0 && result.total > 0 && t("step0.allSet")}
          </div>
        )}
        {error && (
          <div className="text-xs text-destructive mt-2">{error}</div>
        )}
      </CardContent>
    </Card>
  );
}
