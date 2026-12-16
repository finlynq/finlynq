"use client";

/**
 * The cost-basis method (2026-10-13): simple average, or advanced lot
 * allocation. One explanation, shown in two places:
 *
 *   <CostBasisSetting />  the choice itself, on Settings → Investments
 *   <CostBasisNote />     a one-line reference on the Portfolio page that
 *                         opens the same explanation and links to the setting
 *
 * Lots are recorded for everyone on every trade either way; the setting only
 * decides which figures are shown, so switching never changes a transaction
 * and switching back restores any matching the user chose.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { parseSaveError } from "@/lib/save-error";

type Status = { enabled: boolean; positions: number; withoutLots: number; mismatched: number };

export const COST_BASIS_SETTINGS_HREF = "/settings/investments#cost-basis";

// Name + summary text live in messages (portfolio.costBasis.methods.<key>.*).
const METHODS = [
  { enabled: false, key: "simple" },
  { enabled: true, key: "advanced" },
] as const;

/** Read the user's method. `null` while loading or if the request fails. */
function useCostBasisStatus(): [Status | null, (s: Status) => void] {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/settings/lot-allocation")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j?.data) setStatus(j.data as Status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return [status, setStatus];
}

/** What the two methods are, with one worked example. */
export function CostBasisExplainer() {
  const t = useTranslations("portfolio");
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="font-medium">{t("costBasis.simpleDefault")}</p>
        <p className="text-muted-foreground">
          {t("costBasis.simpleBody")}
        </p>
      </div>
      <div>
        <p className="font-medium">{t("costBasis.methods.advanced.name")}</p>
        <p className="text-muted-foreground">
          {t("costBasis.advancedBody")}
        </p>
      </div>
      <div className="rounded-lg border p-3">
        <p className="font-medium">{t("costBasis.example")}</p>
        <p className="text-muted-foreground">
          {t("costBasis.exampleBody")}
        </p>
        <table className="mt-2 w-full text-start">
          <tbody>
            <tr>
              <td className="py-1 pe-4 align-top">{t("costBasis.methods.simple.name")}</td>
              <td className="py-1 pe-4 align-top font-mono whitespace-nowrap">4,000</td>
              <td className="py-1 align-top text-muted-foreground">{t("costBasis.exampleSimple")}</td>
            </tr>
            <tr>
              <td className="py-1 pe-4 align-top">{t("costBasis.methods.advanced.name")}</td>
              <td className="py-1 pe-4 align-top font-mono whitespace-nowrap">5,000</td>
              <td className="py-1 align-top text-muted-foreground">{t("costBasis.exampleAdvanced")}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground">
        {t("costBasis.switchNote")}
      </p>
    </div>
  );
}

/** The choice itself. Rendered on Settings → Investments. */
export function CostBasisSetting() {
  const t = useTranslations("portfolio");
  const [status, setStatus] = useCostBasisStatus();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const choose = useCallback(
    async (enabled: boolean) => {
      if (saving || !status || status.enabled === enabled) return;
      setSaving(true);
      setError("");
      setNote("");
      try {
        const res = await fetch("/api/settings/lot-allocation", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        });
        if (!res.ok) {
          setError(await parseSaveError(res, t("costBasis.saveFailed")));
          return;
        }
        const data = (await res.json())?.data as Status & { rebuilt?: number };
        setStatus(data);
        setNote(
          enabled
            ? `${t("costBasis.noteOn")}${data.rebuilt ? t("costBasis.noteRebuilt", { count: data.rebuilt }) : ""}`
            : t("costBasis.noteOff"),
        );
      } catch {
        setError(t("costBasis.unreachable"));
      } finally {
        setSaving(false);
      }
    },
    [saving, status, setStatus, t],
  );

  return (
    <Card id="cost-basis">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{t("costBasis.settingTitle")}</CardTitle>
        <p className="text-xs text-muted-foreground mt-0.5">
          {t("costBasis.settingSubtitle")}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {METHODS.map((m) => {
            const active = status?.enabled === m.enabled;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => void choose(m.enabled)}
                disabled={saving || !status}
                aria-pressed={active}
                className={`rounded-lg border p-3 text-start transition-colors disabled:opacity-60 ${
                  active ? "border-primary bg-primary/5" : "hover:bg-muted/50"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{t(`costBasis.methods.${m.key}.name`)}</span>
                  {active && <span className="text-xs text-primary">{t("costBasis.inUse")}</span>}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">{t(`costBasis.methods.${m.key}.summary`)}</span>
              </button>
            );
          })}
        </div>

        {saving && <p className="text-sm text-muted-foreground">{t("costBasis.saving")}</p>}
        {note && <p className="text-sm text-emerald-600">{note}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {status?.enabled && status.mismatched > 0 && (
          <p className="rounded-lg border border-amber-500/40 p-3 text-sm">
            {t.rich("costBasis.mismatched", {
              count: status.mismatched,
              link: (chunks) => <Link href="/portfolio" className="text-primary underline-offset-4 hover:underline">{chunks}</Link>,
            })}
          </p>
        )}

        <CostBasisExplainer />
      </CardContent>
    </Card>
  );
}

/** One line on the Portfolio page: the method in use, the explanation, and where to change it. */
export function CostBasisNote() {
  const t = useTranslations("portfolio");
  const [status] = useCostBasisStatus();
  const [open, setOpen] = useState(false);
  if (!status) return null;
  return (
    <>
      <p className="text-xs text-muted-foreground mt-0.5">
        {t("costBasis.noteLabel", { method: status.enabled ? t("costBasis.methodAdvancedLower") : t("costBasis.methodSimpleLower") })}{" "}
        <button type="button" onClick={() => setOpen(true)} className="text-primary underline-offset-4 hover:underline">
          {t("costBasis.howItWorks")}
        </button>
      </p>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("costBasis.dialogTitle")}</DialogTitle>
          </DialogHeader>
          <CostBasisExplainer />
          <div className="flex justify-end">
            <Button size="sm" render={<Link href={COST_BASIS_SETTINGS_HREF} />}>
              {t("costBasis.changeInSettings")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
