"use client";

import { useState, useEffect } from "react";
import { X, Lightbulb, ArrowRight } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import { useTranslations } from "next-intl";

/** `key` names the tip's title + description under `onboarding.tips.<key>`. */
type TipKey = "dashOverview" | "dashImport" | "txnSearch" | "txnCategorize" | "budgetStart" | "acctTypes" | "importFormats";

interface OnboardingTip {
  id: string;
  key: TipKey;
  action?: { labelKey: "viewAccounts" | "importFiles"; href: string };
}

const STORAGE_KEY = "pf-dismissed-tips";

function getDismissed(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch {
    return new Set();
  }
}

function setDismissed(ids: Set<string>) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
}

interface OnboardingTipsProps {
  page: "dashboard" | "transactions" | "budgets" | "accounts" | "import";
}

const TIPS_BY_PAGE: Record<string, OnboardingTip[]> = {
  dashboard: [
    { id: "dash-overview", key: "dashOverview", action: { labelKey: "viewAccounts", href: "/accounts" } },
    { id: "dash-import", key: "dashImport", action: { labelKey: "importFiles", href: "/import" } },
  ],
  transactions: [
    { id: "txn-search", key: "txnSearch" },
    { id: "txn-categorize", key: "txnCategorize" },
  ],
  budgets: [{ id: "budget-start", key: "budgetStart" }],
  accounts: [{ id: "acct-types", key: "acctTypes" }],
  import: [{ id: "import-formats", key: "importFormats" }],
};

export function OnboardingTips({ page }: OnboardingTipsProps) {
  const t = useTranslations("onboarding.tips");
  const [dismissed, setDismissedState] = useState<Set<string>>(new Set());
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setDismissedState(getDismissed());
    setMounted(true);
  }, []);

  const tips = (TIPS_BY_PAGE[page] ?? []).filter((tip) => !dismissed.has(tip.id));

  function dismiss(id: string) {
    const next = new Set(dismissed);
    next.add(id);
    setDismissedState(next);
    setDismissed(next);
  }

  function dismissAll() {
    const next = new Set(dismissed);
    tips.forEach((tip) => next.add(tip.id));
    setDismissedState(next);
    setDismissed(next);
  }

  if (!mounted || tips.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-3"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-indigo-500" />
          <span className="text-sm font-medium text-indigo-700 dark:text-indigo-300">
            {t("heading")}
          </span>
        </div>
        <button
          onClick={dismissAll}
          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          {t("dismissAll")}
        </button>
      </div>

      <AnimatePresence>
        {tips.map((tip) => (
          <motion.div
            key={tip.id}
            layout
            exit={{ opacity: 0, height: 0, marginTop: 0 }}
            className="flex items-start gap-3 rounded-lg bg-white dark:bg-card border border-border p-3"
          >
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium">{t(`${tip.key}.title`)}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{t(`${tip.key}.description`)}</p>
              {tip.action && (
                <Link
                  href={tip.action.href}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline mt-1.5"
                >
                  {t(tip.action.labelKey)}
                  <ArrowRight className="h-3 w-3" />
                </Link>
              )}
            </div>
            <button
              onClick={() => dismiss(tip.id)}
              className="text-muted-foreground hover:text-foreground shrink-0"
              aria-label={t("dismiss")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  );
}
