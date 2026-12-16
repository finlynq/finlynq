"use client";

/**
 * Portfolio operations chooser — Phase 2 of plan/portfolio-lots-and-performance.md.
 *
 * Six tile-style cards for the high-level portfolio operations. The same
 * page renders the chosen form when `?op=` is present so deep-links land
 * straight in the form (search params via useSearchParams; wrapped in
 * Suspense per Next 16 App Router).
 */

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ShoppingCart,
  TrendingDown,
  ArrowRightLeft,
  Send,
  Receipt,
  Globe2,
  ArrowLeft,
  ArrowDownToLine,
  ArrowUpFromLine,
  type LucideIcon,
} from "lucide-react";
import { opHrefKeepingBankRow } from "@/lib/reconcile/bank-row-prefill";
import { readReturnTo } from "@/lib/navigation/return-to";
import BuyForm from "@/components/portfolio/forms/BuyForm";
import SellForm from "@/components/portfolio/forms/SellForm";
import SwapForm from "@/components/portfolio/forms/SwapForm";
import TransferForm from "@/components/portfolio/forms/TransferForm";
import IncomeExpenseForm from "@/components/portfolio/forms/IncomeExpenseForm";
import FxConversionForm from "@/components/portfolio/forms/FxConversionForm";
import DepositForm from "@/components/portfolio/forms/DepositForm";
import WithdrawalForm from "@/components/portfolio/forms/WithdrawalForm";

type OpKey =
  | "buy"
  | "sell"
  | "swap"
  | "transfer"
  | "income-expense"
  | "fx-conversion"
  | "deposit"
  | "withdrawal";

// Title + description text live in messages (portfolio.newOp.ops.<key>.*).
interface OpTile {
  key: OpKey;
  icon: LucideIcon;
}

const OPS: OpTile[] = [
  {
    key: "buy",
    icon: ShoppingCart,
  },
  {
    key: "sell",
    icon: TrendingDown,
  },
  {
    key: "swap",
    icon: ArrowRightLeft,
  },
  {
    key: "transfer",
    icon: Send,
  },
  {
    key: "income-expense",
    icon: Receipt,
  },
  {
    key: "fx-conversion",
    icon: Globe2,
  },
  {
    key: "deposit",
    icon: ArrowDownToLine,
  },
  {
    key: "withdrawal",
    icon: ArrowUpFromLine,
  },
];

function isOpKey(v: string | null): v is OpKey {
  if (!v) return false;
  return OPS.some((o) => o.key === v);
}

function PortfolioNewInner() {
  const t = useTranslations("portfolio");
  const router = useRouter();
  const params = useSearchParams();
  // GH #512 — opened from a list (Edit on Transactions / Reconcile): go back there.
  const returnTo = readReturnTo(params);
  const opParam = params.get("op");
  const op: OpKey | null = isOpKey(opParam) ? opParam : null;

  if (op) {
    return (
      <div className="container mx-auto max-w-2xl space-y-4 p-6">
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => router.push(returnTo ?? "/portfolio/new")}
          >
            <ArrowLeft className="me-1 h-4 w-4" />
            {returnTo ? t("newOp.back") : t("newOp.operations")}
          </Button>
          <Link
            href="/portfolio"
            className="text-sm text-muted-foreground hover:underline"
          >
            {t("newOp.overview")} <span className="inline-block rtl-mirror">→</span>
          </Link>
        </div>
        {op === "buy" && <BuyForm />}
        {op === "sell" && <SellForm />}
        {op === "swap" && <SwapForm />}
        {op === "transfer" && <TransferForm />}
        {op === "income-expense" && <IncomeExpenseForm />}
        {op === "fx-conversion" && <FxConversionForm />}
        {op === "deposit" && <DepositForm />}
        {op === "withdrawal" && <WithdrawalForm />}
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{t("newOp.title")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("newOp.subtitle")}
          </p>
        </div>
        <Link
          href="/portfolio"
          className="text-sm text-muted-foreground hover:underline self-center"
        >
          <span className="inline-block rtl-mirror">←</span> {t("newOp.portfolio")}
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {OPS.map((o) => {
          const Icon = o.icon;
          return (
            <Link
              key={o.key}
              // GH #488: keep the bank row and account a Reconcile "Create" sent.
              href={opHrefKeepingBankRow(o.key, new URLSearchParams(params.toString()))}
              className="group"
            >
              <Card className="h-full transition-colors hover:border-primary/40 hover:bg-muted/30">
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <div className="rounded-md border border-border/50 bg-muted/40 p-1.5">
                      <Icon className="h-4 w-4 text-primary" />
                    </div>
                    <CardTitle>{t(`newOp.ops.${o.key}.title`)}</CardTitle>
                  </div>
                  <CardDescription>{t(`newOp.ops.${o.key}.description`)}</CardDescription>
                </CardHeader>
                <CardContent>
                  <span className="text-xs text-muted-foreground group-hover:text-primary">
                    {t("newOp.open")} <span className="inline-block rtl-mirror">→</span>
                  </span>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export default function PortfolioNewPage() {
  const t = useTranslations("portfolio");
  return (
    <Suspense
      fallback={
        <div className="container mx-auto max-w-2xl p-6 text-sm text-muted-foreground">
          {t("dividends.loading")}
        </div>
      }
    >
      <PortfolioNewInner />
    </Suspense>
  );
}
