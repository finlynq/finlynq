/**
 * How much of a card's credit limit is used (GH #493): a thin bar and one line
 * of text. `row` sits under the account name on the Accounts list, `card` in
 * the Balance tile of the account page. Renders nothing without a limit.
 */

import { useTranslations } from "next-intl";
import { formatCurrency } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { creditUsage, creditUsedLabel, type CreditLevel } from "@/lib/accounts/credit-limit";

const BAR: Record<CreditLevel, string> = {
  ok: "bg-emerald-500",
  high: "bg-amber-500",
  near_limit: "bg-rose-500",
};
const TEXT: Record<CreditLevel, string> = {
  ok: "text-foreground",
  high: "text-amber-600 dark:text-amber-400",
  near_limit: "text-rose-600 dark:text-rose-400",
};

export function CreditUsageBar({
  type,
  balance,
  creditLimit,
  currency,
  variant,
}: {
  type: string;
  balance: number;
  creditLimit?: number | null;
  currency: string;
  variant: "row" | "card";
}) {
  const t = useTranslations("accounts.creditUsage");
  const usage = creditUsage({ type, balance, creditLimit });
  if (!usage) return null;
  const usedLabel = creditUsedLabel(usage.used);
  const limit = formatCurrency(usage.limit, currency);
  const over = usage.available < 0;
  const left = over
    ? t("overLimit", { amount: formatCurrency(-usage.available, currency) })
    : t("available", { amount: formatCurrency(usage.available, currency) });
  const bar = (
    <span
      role="img"
      aria-label={t("barLabel", { used: usedLabel, limit })}
      className={cn(
        "overflow-hidden rounded-full bg-muted",
        variant === "row" ? "hidden h-1 w-12 shrink-0 sm:block" : "block h-1.5 w-full",
      )}
    >
      <span
        className={cn("block h-full rounded-full", BAR[usage.level])}
        style={{ width: `${Math.min(100, usage.used * 100)}%` }}
      />
    </span>
  );
  if (variant === "row") {
    return (
      <span
        className="mt-0.5 flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground"
        title={t("limitTitle", { limit })}
      >
        {bar}
        <span className="truncate">
          <span className={cn("font-medium", TEXT[usage.level])}>{t("used", { used: usedLabel })}</span>
          {/* A phone row has room for the share only. */}
          <span className="hidden sm:inline">
            {" · "}
            {left}
          </span>
        </span>
      </span>
    );
  }
  return (
    <div className="mt-3 space-y-1.5">
      {bar}
      <p className="text-xs text-muted-foreground">
        {t.rich("usedOfLimit", {
          used: usedLabel,
          limit,
          b: (c) => <span className={cn("font-medium", TEXT[usage.level])}>{c}</span>,
        })}
        {" · "}
        <span className={cn("font-medium", over ? TEXT.near_limit : "text-foreground")}>{left}</span>
      </p>
    </div>
  );
}
