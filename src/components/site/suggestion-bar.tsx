"use client";

import { useState } from "react";
import { X } from "lucide-react";
import type { LocaleCode, TextDirection } from "@/lib/i18n/locales";
import { dismissLanguageSuggestion, rememberSiteLocale } from "@/lib/i18n/site";

interface Props {
  locale: LocaleCode;
  dir: TextDirection;
  href: string;
  text: string;
  action: string;
  dismiss: string;
}

export function SuggestionBar({ locale, dir, href, text, action, dismiss }: Props) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div
      lang={locale}
      dir={dir}
      className="relative z-[60] flex items-center gap-3 border-b border-border bg-muted px-4 py-2 text-sm text-foreground"
    >
      <p className="flex-1 text-center">
        {text}{" "}
        <a
          href={href}
          hrefLang={locale}
          onClick={() => rememberSiteLocale(locale, true)}
          className="font-medium text-primary underline underline-offset-2"
        >
          {action}
        </a>
      </p>
      <button
        type="button"
        aria-label={dismiss}
        onClick={() => {
          dismissLanguageSuggestion();
          setOpen(false);
        }}
        className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
