"use client";

/**
 * Pick the accounts that count toward the emergency fund (GH #477). Opened by
 * clicking "Emergency Fund" in the Financial Health card. Edits the same
 * per-account setting as the account's Edit dialog (`accounts.emergency_fund`),
 * through PUT /api/accounts/emergency-fund.
 *
 * Balances, what counts now and what "automatic" would do come from the
 * health payload (`emergencyFund.accounts`); names come from /api/accounts,
 * since the payload carries none (they are encrypted).
 */

import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/currency";
import { settingForTick } from "@/lib/accounts/emergency-fund";
import { parseSaveError } from "@/lib/save-error";
import { useTranslations } from "next-intl";
import type { EmergencyFundData } from "./types";

type AccountName = { id: number; name: string; group?: string | null; isInvestment?: boolean };

export function EmergencyFundDialog({
  open,
  onOpenChange,
  data,
  currency,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: EmergencyFundData;
  currency: string;
  onSaved: () => void;
}) {
  const t = useTranslations("dashboard.emergencyFund");
  const tc = useTranslations("common");
  const [names, setNames] = useState<Map<number, AccountName>>(new Map());
  const [ticked, setTicked] = useState<Map<number, boolean>>(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setTicked(new Map(data.accounts.map((a) => [a.accountId, a.counted])));
    fetch("/api/accounts?includeArchived=1")
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: AccountName[]) => setNames(new Map((Array.isArray(rows) ? rows : []).map((r) => [r.id, r]))))
      .catch(() => {});
  }, [open, data]);

  // Open accounts first, biggest balance first; archived ones last.
  const rows = useMemo(
    () => [...data.accounts].sort((a, b) => Number(a.archived) - Number(b.archived) || b.balance - a.balance),
    [data.accounts],
  );
  const total = rows.reduce((s, a) => s + (ticked.get(a.accountId) ? a.balance : 0), 0);
  const months = data.monthlyExpenses > 0 ? total / data.monthlyExpenses : null;
  const changed = rows.filter((a) => (ticked.get(a.accountId) ?? a.counted) !== a.counted);

  async function save() {
    setSaving(true);
    setError("");
    try {
      const settings = changed.map((a) => ({ accountId: a.accountId, value: settingForTick(ticked.get(a.accountId) === true, a.automatic) }));
      if (settings.length > 0) {
        const res = await fetch("/api/accounts/emergency-fund", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ settings }),
        });
        if (!res.ok) {
          setError(await parseSaveError(res, t("saveFailed")));
          return;
        }
      }
      onSaved();
      onOpenChange(false);
    } catch {
      setError(t("networkError"));
    } finally {
      setSaving(false);
    }
  }

  const money = (v: number) => formatCurrency(v, currency);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("description")}
          </DialogDescription>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noAccounts")}</p>
        ) : (
          <ul className="max-h-[50vh] space-y-1 overflow-y-auto pe-1" aria-label={t("accounts")}>
            {rows.map((a) => {
              const n = names.get(a.accountId);
              const id = `ef-${a.accountId}`;
              return (
                <li key={a.accountId} className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted/50">
                  <input
                    id={id}
                    type="checkbox"
                    className="h-4 w-4 rounded border-input"
                    checked={ticked.get(a.accountId) ?? a.counted}
                    onChange={(e) => setTicked((m) => new Map(m).set(a.accountId, e.target.checked))}
                  />
                  <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                    <span className="block truncate text-sm">
                      <bdi>{n?.name ?? t("accountFallback", { id: String(a.accountId) })}</bdi>
                      {a.archived && <span className="text-muted-foreground"> {t("archived")}</span>}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {[n?.group, n?.isInvestment ? t("investment") : null, a.setting === null ? t("automatic") : null].filter(Boolean).join(" · ")}
                    </span>
                  </label>
                  <span className="shrink-0 text-sm tabular-nums">{money(a.balance)}</span>
                </li>
              );
            })}
          </ul>
        )}

        <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
          {months != null
            ? t.rich("covers", { b: (c) => <span className="font-medium">{c}</span>, total: money(total), months: months.toFixed(1), perMonth: money(data.monthlyExpenses) })
            : t.rich("countedNoSpending", { b: (c) => <span className="font-medium">{c}</span>, total: money(total) })}
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={saving} onClick={() => onOpenChange(false)}>
            {tc("cancel")}
          </Button>
          <Button className="flex-1" disabled={saving} onClick={save}>
            {saving ? tc("saving") : tc("save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
