"use client";

/**
 * /settings/general — Display Preferences + Active Currencies + FX
 * Overrides + About (issue #57).
 *
 * Extracted from the monolith /settings/page.tsx. FX overrides live here
 * because their app-wide impact is essentially a display preference; the
 * legacy /settings deep-link from /transactions also lands here.
 */

import { useState, useCallback } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Settings2, Shield, Database, Loader2 } from "lucide-react";
import { useDisplayCurrency } from "@/components/currency-provider";
import { useFont, type FontKey } from "@/components/font-provider";
import { useDarkStyle, DARK_STYLE_OPTIONS, type DarkStyle } from "@/components/dark-style";
import { Combobox } from "@/components/ui/combobox";
import { useDisplayCurrencyOptions } from "@/lib/hooks/useDisplayCurrencyOptions";
import { FxOverridesSection } from "@/components/fx-overrides-section";
import { ActiveCurrenciesSection } from "@/components/active-currencies-section";
import { LanguagePicker } from "@/components/settings/language-picker";

type RecomputeState = { active: boolean; target: string; done: number; total: number; finished: boolean };

export default function GeneralSettingsPage() {
  const { displayCurrency, setDisplayCurrency, fxRatesInverted, setFxRatesInverted } = useDisplayCurrency();
  const currencyOptions = useDisplayCurrencyOptions(displayCurrency);
  const { font, fonts, locale, setFont } = useFont();
  const { darkStyle, setDarkStyle } = useDarkStyle();
  const t = useTranslations("settings.general");
  const tc = useTranslations("common");
  // Font names stay as they are; only the "System UI" entry is a phrase.
  const fontLabel = (o: { key: FontKey; label: string }) => (o.key === "system" ? t("fontSystem") : o.label);
  const fontItems = Object.fromEntries(fonts.map((o) => [o.key, fontLabel(o)]));
  const darkStyleLabel = (key: DarkStyle) => t(`darkStyles.${key}`);
  const [currencyError, setCurrencyError] = useState("");
  // Pending currency awaiting confirmation (Phase 3: switching re-derives every
  // transaction's stored reporting amount at historical rates).
  const [pendingCurrency, setPendingCurrency] = useState<string | null>(null);
  const [recompute, setRecompute] = useState<RecomputeState | null>(null);

  // Poll the recompute status so the toast/banner reflects the background job.
  const pollStatus = useCallback((target: string) => {
    setRecompute({ active: true, target, done: 0, total: 0, finished: false });
    const deadline = Date.now() + 3 * 60 * 1000; // safety cap
    const tick = async () => {
      try {
        const res = await fetch("/api/settings/reporting-currency/status");
        if (res.ok) {
          const s = await res.json();
          const finished = (!!s.finished && !s.inFlight) || Date.now() > deadline;
          setRecompute({ active: true, target, done: s.done ?? 0, total: s.total ?? 0, finished });
          if (finished) {
            setTimeout(() => setRecompute((r) => (r ? { ...r, active: false } : r)), 3500);
            return;
          }
        }
      } catch {
        /* keep polling */
      }
      setTimeout(tick, 1500);
    };
    setTimeout(tick, 800);
  }, []);

  // Step 1: the Select fires this. We don't apply yet — open a confirm dialog.
  function handleCurrencySelect(val: string | null) {
    const v = (val ?? "USD").toUpperCase();
    if (v === displayCurrency.toUpperCase()) return;
    setCurrencyError("");
    setPendingCurrency(v);
  }

  // Step 2: user confirmed — apply + kick the background recompute.
  async function confirmCurrencyChange() {
    const v = pendingCurrency;
    setPendingCurrency(null);
    if (!v) return;
    try {
      await setDisplayCurrency(v);
      try { localStorage.removeItem("pf-currency"); } catch {}
      pollStatus(v);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : t("currencySaveFailed");
      setCurrencyError(msg);
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">{t("subtitle")}</p>
      </div>

      {/* Display Preferences */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
              <Settings2 className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">{t("displayTitle")}</CardTitle>
              <CardDescription>{t("displayDescription")}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <LanguagePicker />

          <div className="flex items-center justify-between">
            <div>
              <Label>{t("displayCurrency")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("displayCurrencyHelp")}
              </p>
            </div>
            {/* Shared `useDisplayCurrencyOptions` rather than the bare built-in
                list: it also offers any currency the user has a custom rate
                for. Without that, the PUT route's own rejection message ("Add a
                custom rate via Settings → Custom exchange rates first") was a
                dead end — after adding the rate, no picker listed the currency. */}
            <div className="w-56">
              <Combobox
                value={displayCurrency}
                onValueChange={handleCurrencySelect}
                items={currencyOptions}
                placeholder={t("selectCurrency")}
                searchPlaceholder={t("searchCurrencies")}
                emptyMessage={t("noMatchingCurrency")}
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <Label>{t("uiFont")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("uiFontHelp")}
              </p>
              {locale.fontFallback && (
                <p className="text-xs text-muted-foreground">{t("uiFontDeviceScript")}</p>
              )}
            </div>
            {/* Only the fonts that cover this language's script (src/lib/fonts/registry.ts).
                Each option is drawn in its own font, so a font's files load when the
                list is open, never before. */}
            <Select items={fontItems} value={font} onValueChange={(v) => v && setFont(v as FontKey)}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              {/* Wider than the trigger (each option carries a sample): position it
                  like a popover so it stays on screen instead of over the trigger. */}
              <SelectContent
                alignItemWithTrigger={false}
                align="end"
                className="w-auto min-w-(--anchor-width) max-w-[min(20rem,calc(100vw-2rem))]"
              >
                {fonts.map((o) => (
                  <SelectItem key={o.key} value={o.key}>
                    <span className="flex min-w-0 flex-col py-0.5" style={{ fontFamily: locale.fontFallback ? `${o.family}, ${locale.fontFallback}` : o.family }}>
                      <span>{fontLabel(o)}</span>
                      <span className="truncate text-xs text-muted-foreground">{t("fontSample")}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <Label>{t("darkStyle")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("darkStyleHelp")}
              </p>
            </div>
            <Select items={Object.fromEntries(DARK_STYLE_OPTIONS.map((o) => [o.key, darkStyleLabel(o.key)]))} value={darkStyle} onValueChange={(v) => setDarkStyle((v as DarkStyle) || "black")}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                {DARK_STYLE_OPTIONS.map((o) => (
                  <SelectItem key={o.key} value={o.key}>
                    {darkStyleLabel(o.key)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <Label>{t("exchangeRates")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("exchangeRatesHelp")}
              </p>
            </div>
            <Select
              value={fxRatesInverted ? "inverted" : "direct"}
              onValueChange={(v) => {
                setFxRatesInverted(v === "inverted").catch(() =>
                  setCurrencyError(t("fxViewSaveFailed")),
                );
              }}
            >
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="direct">{t("fxAsQuoted")}</SelectItem>
                <SelectItem value="inverted">{t("fxInverted")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {currencyError ? (
            <p className="text-sm text-destructive">{currencyError}</p>
          ) : null}
          {recompute?.active ? (
            <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
              {recompute.finished ? (
                <span className="text-emerald-600">
                  {t("recomputeDone", { currency: recompute.target })}
                </span>
              ) : (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    {recompute.total > 0
                      ? t("recomputeProgress", { currency: recompute.target, done: recompute.done, total: recompute.total })
                      : t("recomputeStarting", { currency: recompute.target })}
                  </span>
                </>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Confirm currency switch — re-derives every stored reporting amount. */}
      <Dialog open={pendingCurrency != null} onOpenChange={(o) => { if (!o) setPendingCurrency(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("switchTitle", { currency: pendingCurrency ?? "" })}</DialogTitle>
            <DialogDescription>
              {t("switchBody", { currency: pendingCurrency ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingCurrency(null)}>
              {tc("cancel")}
            </Button>
            <Button onClick={confirmCurrencyChange}>{t("switchConfirm", { currency: pendingCurrency ?? "" })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ActiveCurrenciesSection />

      <FxOverridesSection />

      {/* About */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-600">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">{t("aboutTitle")}</CardTitle>
              <CardDescription>Finlynq</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {t("aboutTagline")}
          </p>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="text-xs">
              <Shield className="h-3 w-3 me-1" />
              {t("zeroKnowledge")}
            </Badge>
            <Badge variant="secondary" className="text-xs">
              <Database className="h-3 w-3 me-1" />
              {t("localFirst")}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("aboutStorage")}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
