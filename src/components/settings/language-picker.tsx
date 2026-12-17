"use client";

/**
 * Settings → Display Preferences → Language (docs/localization.md).
 *
 * Lists every language in the locale registry, with a "Beta" badge on the ones
 * whose translation hasn't been reviewed yet (`beta` in the registry). Saving writes
 * `settings.locale` (and the `pf-locale` cookie) through
 * PUT /api/settings/locale, then reloads so the server renders the app in the
 * new language and text direction.
 */

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LOCALES, getLocaleDef, isLocaleCode } from "@/lib/i18n/locales";
import { parseSaveError } from "@/lib/save-error";

/** Opens the "Translation fix" issue form (.github/ISSUE_TEMPLATE/translation.yml). */
const TRANSLATION_ISSUE_URL = "https://github.com/finlynq/finlynq/issues/new?template=translation.yml";

export function LanguagePicker() {
  const t = useTranslations("settings.language");
  const tNav = useTranslations("nav");
  const locale = useLocale();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function choose(value: string | null) {
    const next = value ?? "";
    if (saving || !isLocaleCode(next) || next === locale) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/settings/locale", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: next }),
      });
      if (!res.ok) {
        setError(await parseSaveError(res, t("saveFailed")));
        setSaving(false);
        return;
      }
      window.location.reload();
    } catch {
      setError(t("saveFailed"));
      setSaving(false);
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <div>
          <Label>{t("label")}</Label>
          <p className="text-xs text-muted-foreground">{t("description")}</p>
        </div>
        <Select
          items={Object.fromEntries(LOCALES.map((l) => [l.code, l.nativeName]))}
          value={locale}
          onValueChange={choose}
          disabled={saving}
        >
          <SelectTrigger className="w-48" aria-label={t("label")}>
            <SelectValue />
          </SelectTrigger>
          {/* Grows past the trigger so the longest row ("Português (Brasil)",
              "Chinese (Simplified)") keeps its Beta badge in view. */}
          <SelectContent className="w-max min-w-(--anchor-width) max-w-(--available-width)">
            {LOCALES.map((l) => (
              <SelectItem key={l.code} value={l.code}>
                <span lang={l.code} dir={l.dir}>{l.nativeName}</span>
                {l.nativeName !== l.englishName ? (
                  <span className="text-xs text-muted-foreground">{l.englishName}</span>
                ) : null}
                {l.beta ? (
                  <Badge variant="outline" className="ms-auto text-[10px] font-normal">{t("beta")}</Badge>
                ) : null}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {getLocaleDef(locale).beta ? (
        <p className="text-xs text-muted-foreground">
          {t("betaNote", { feedback: tNav("sendFeedback") })}{" "}
          <a
            href={TRANSLATION_ISSUE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground"
          >
            {t("reportLink")}
          </a>
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
