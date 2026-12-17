"use client";

/**
 * SplitBadge (FINLYNQ-111 Phase 2).
 *
 * Shows a small badge if the transaction has splits. Extracted verbatim from
 * transactions/page.tsx so both the page and the TransactionTable can use it.
 */

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { useTranslations } from "next-intl";

export function SplitBadge({ transactionId }: { transactionId: number }) {
  const tr = useTranslations("transactions");
  const [hasSplits, setHasSplits] = useState<boolean | null>(null);

  useEffect(() => {
    fetch(`/api/transactions/splits?transactionId=${transactionId}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d: unknown[]) => setHasSplits(d.length > 0))
      .catch(() => setHasSplits(false));
  }, [transactionId]);

  if (!hasSplits) return null;
  return (
    <Badge variant="outline" className="text-[10px] border-violet-300 bg-violet-50 text-violet-700 ms-1">
      {tr("table.splitBadge")}
    </Badge>
  );
}
