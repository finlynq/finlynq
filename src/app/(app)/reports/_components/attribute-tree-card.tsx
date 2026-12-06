"use client";

/**
 * Reports income tab grouped by a category attribute (GH #496). One table:
 * each value with In / Out / Net, folding open to its child values and then
 * its own categories. The roll-up is the pure buildAttributeRollup over the
 * same category breakdown the Income and Expenses tables show, so the total
 * always equals the income statement's net.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/currency";
import {
  buildAttributeRollup,
  rollupTotals,
  type Assignment,
  type Attribute,
  type CategoryAmount,
  type RollupNode,
} from "@/lib/category-attributes/tree";
import { ChevronDown, ChevronRight, ListTree } from "lucide-react";

interface Item {
  name: string;
  categoryId?: number | null;
  total: number;
  /** Signed sum from the trends API; preferred so refunds net out. */
  net?: number;
}

const nodeKey = (path: string, n: RollupNode) => `${path}/${n.valueId ?? "notset"}`;

export function AttributeTreeCard({
  attribute,
  assignments,
  income,
  expenses,
  currency,
}: {
  attribute: Attribute;
  assignments: Assignment[];
  income: Item[];
  expenses: Item[];
  currency: string;
}) {
  const nodes = useMemo(() => {
    const byCategory = new Map<number, number>();
    for (const a of assignments) if (a.attributeId === attribute.id) byCategory.set(a.categoryId, a.valueId);
    // The tree is signed: `net` from the API (refunds net out). Older
    // responses only had `total` (spending as a positive amount).
    const amounts: CategoryAmount[] = [
      ...income.map((r) => ({ categoryId: r.categoryId ?? null, name: r.name, amount: r.net ?? r.total })),
      ...expenses.map((r) => ({ categoryId: r.categoryId ?? null, name: r.name, amount: r.net ?? -r.total })),
    ];
    return buildAttributeRollup(attribute.values, byCategory, amounts);
  }, [attribute, assignments, income, expenses]);
  const totals = rollupTotals(nodes);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const allKeys = useMemo(() => {
    const out: string[] = [];
    const walk = (list: RollupNode[], path: string) => {
      for (const n of list) {
        const k = nodeKey(path, n);
        out.push(k);
        walk(n.children, k);
      }
    };
    walk(nodes, "");
    return out;
  }, [nodes]);

  const fmt = (v: number) => (v === 0 ? "" : formatCurrency(v, currency));
  const toggle = (k: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const rows: React.ReactNode[] = [];
  const walk = (list: RollupNode[], depth: number, path: string) => {
    for (const n of list) {
      const k = nodeKey(path, n);
      const isOpen = open.has(k);
      rows.push(
        <tr
          key={k}
          className="border-b cursor-pointer hover:bg-muted/50"
          onClick={() => toggle(k)}
          aria-expanded={isOpen}
        >
          <td className="py-2 pr-3">
            <span className="flex items-center gap-1" style={{ paddingLeft: depth * 18 }}>
              {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
              <span className={n.valueId == null ? "text-muted-foreground" : "font-medium"}>{n.name}</span>
            </span>
          </td>
          <td className="py-2 pr-3 text-right font-mono text-emerald-600 dark:text-emerald-400">{fmt(n.inflow)}</td>
          <td className="py-2 pr-3 text-right font-mono text-rose-600 dark:text-rose-400">{fmt(n.outflow)}</td>
          <td className={`py-2 text-right font-mono font-semibold ${n.net >= 0 ? "text-emerald-600 dark:text-emerald-400" : ""}`}>
            {formatCurrency(n.net, currency)}
          </td>
        </tr>,
      );
      if (!isOpen) continue;
      walk(n.children, depth + 1, k);
      for (const c of n.categories) {
        rows.push(
          <tr key={`${k}/c${c.categoryId ?? c.name}`} className="border-b text-muted-foreground">
            <td className="py-1.5 pr-3">
              <span style={{ paddingLeft: (depth + 1) * 18 + 20 }} className="block truncate">
                {c.categoryId != null ? (
                  <Link href={`/categories/${c.categoryId}`} className="hover:underline">{c.name || "Uncategorized"}</Link>
                ) : (
                  c.name || "Uncategorized"
                )}
              </span>
            </td>
            <td className="py-1.5 pr-3 text-right font-mono">{c.amount > 0 ? formatCurrency(c.amount, currency) : ""}</td>
            <td className="py-1.5 pr-3 text-right font-mono">{c.amount < 0 ? formatCurrency(c.amount, currency) : ""}</td>
            <td className="py-1.5 text-right font-mono">{formatCurrency(c.amount, currency)}</td>
          </tr>,
        );
      }
    }
  };
  walk(nodes, 0, "");

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted">
              <ListTree className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">By {attribute.name ?? "attribute"}</CardTitle>
              <CardDescription>
                Income and spending grouped by this attribute. Edit it in{" "}
                <Link href="/settings/category-attributes" className="underline">Category attributes</Link>.
              </CardDescription>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen(new Set(allKeys))}>Open all</Button>
            <Button variant="outline" size="sm" onClick={() => setOpen(new Set())}>Close all</Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {nodes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No income or spending in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="py-2 pr-3 text-left font-medium">Name</th>
                  <th className="py-2 pr-3 text-right font-medium w-32">In</th>
                  <th className="py-2 pr-3 text-right font-medium w-32">Out</th>
                  <th className="py-2 text-right font-medium w-32">Net</th>
                </tr>
              </thead>
              <tbody>{rows}</tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="pt-3 pr-3">Total</td>
                  <td className="pt-3 pr-3 text-right font-mono text-emerald-600 dark:text-emerald-400">{formatCurrency(totals.inflow, currency)}</td>
                  <td className="pt-3 pr-3 text-right font-mono text-rose-600 dark:text-rose-400">{formatCurrency(totals.outflow, currency)}</td>
                  <td className="pt-3 text-right font-mono">{formatCurrency(totals.net, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
