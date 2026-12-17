"use client";

/**
 * The budget arranged by a category attribute (GH #509): a read-only tree of
 * the attribute's values with what their lines add up to, and the categories
 * the attribute leaves out ("Not in this budget"). Shown for a leaf budget
 * viewed by an attribute; the Not in this budget block also shows under an
 * attribute budget.
 */
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronRight } from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import type { BudgetMonth } from "@/lib/budgets/month";
import type { BudgetTree, BudgetTreeNode } from "@/lib/budgets/attribute-month";

const NUM = "font-mono text-sm tabular-nums";
const ROW = "grid grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_6.5rem] items-center gap-x-3 px-2 py-1";

function money(v: number | null, cur: string) {
  return v == null ? <span className="text-muted-foreground">—</span> : formatCurrency(v, cur);
}

function NodeRow({ node, depth, cur }: { node: BudgetTreeNode; depth: number; cur: string }) {
  const t = useTranslations("budgets.rollup");
  const [open, setOpen] = useState(depth === 0);
  const hasChildren = node.children.length > 0;
  const over = node.left != null && node.left < -0.005 && node.side === "expense";
  return (
    <>
      <div className={`${ROW} ${depth === 0 ? "border-t first:border-t-0" : ""}`}>
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingInlineStart: depth * 16 }}>
          {hasChildren ? (
            <button
              type="button"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              aria-label={open ? t("collapse", { name: node.name }) : t("expand", { name: node.name })}
              className="text-muted-foreground"
            >
              {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          ) : (
            <span className="w-3.5" />
          )}
          {node.kind === "category" ? (
            <Link href={`/categories/${node.id}`} className="truncate text-sm hover:underline">
              <bdi>{node.name}</bdi>
            </Link>
          ) : (
            <span className={`truncate text-sm ${depth === 0 ? "font-semibold" : "font-medium"}`}><bdi>{node.name}</bdi></span>
          )}
          {node.kind === "category" && node.type === "I" && node.side === "expense" && (
            <span className="shrink-0 text-[10px] text-muted-foreground">{t("tagIncome")}</span>
          )}
          {node.kind === "category" && node.type === "E" && node.side === "income" && (
            <span className="shrink-0 text-[10px] text-muted-foreground">{t("tagExpense")}</span>
          )}
        </div>
        <span className={`text-end ${NUM}`}>{node.inLine ? <span className="text-xs text-muted-foreground">{t("inLine")}</span> : money(node.budgeted, cur)}</span>
        <span className={`text-end ${NUM}`}>{formatCurrency(node.actual, cur)}</span>
        <span className={`text-end ${NUM} ${over ? "text-rose-600 dark:text-rose-400" : ""}`}>{node.inLine ? null : money(node.left, cur)}</span>
      </div>
      {open && node.children.map((c) => <NodeRow key={c.key} node={c} depth={depth + 1} cur={cur} />)}
    </>
  );
}

function TreeSection({ title, actualLabel, nodes, cur }: { title: string; actualLabel: string; nodes: BudgetTreeNode[]; cur: string }) {
  const t = useTranslations("budgets.rollup");
  if (!nodes.length) return null;
  const label = "text-end text-[11px] uppercase tracking-wide text-muted-foreground";
  return (
    <section className="rounded-xl border bg-card p-2">
      <div className={`${ROW} border-b pb-1.5`}>
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className={label}>{t("colBudgeted")}</span>
        <span className={label}>{actualLabel}</span>
        <span className={label}>{t("colLeft")}</span>
      </div>
      {nodes.map((n) => (
        <NodeRow key={n.key} node={n} depth={0} cur={cur} />
      ))}
    </section>
  );
}

/** A leaf budget rolled up by an attribute (read only). */
export function RollupView({ data }: { data: BudgetMonth }) {
  const t = useTranslations("budgets.rollup");
  const tree = data.tree;
  if (!tree) return null;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {t.rich("intro", { name: tree.attributeName, bdi: (c) => <bdi>{c}</bdi> })}
      </p>
      <TreeSection title={t("income")} actualLabel={t("colReceived")} nodes={tree.income} cur={data.currency} />
      <TreeSection title={t("spending")} actualLabel={t("colSpent")} nodes={tree.spending} cur={data.currency} />
      <NotInBudget tree={tree} data={data} />
    </div>
  );
}

/** Categories the attribute leaves out: counted in cash flow, never budgeted. */
export function NotInBudget({ tree, data }: { tree: BudgetTree; data: BudgetMonth }) {
  const t = useTranslations("budgets.rollup");
  const [open, setOpen] = useState(false);
  const rows = tree.notInBudget.categories;
  if (!rows.length) return null;
  const cur = data.currency;
  return (
    <section className="rounded-xl border border-dashed bg-card p-2">
      <div className={ROW}>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 items-center gap-1.5 text-start">
          {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
          <span className="truncate text-sm font-semibold">{t("notInBudget")}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {t("categoryCount", { count: rows.length })}
          </span>
        </button>
        <span />
        <span className={`text-end ${NUM}`}>{formatCurrency(tree.notInBudget.actual, cur)}</span>
        <span />
      </div>
      {open && (
        <>
          {rows.map((r) => (
            <div key={r.categoryId} className={ROW}>
              <div className="flex min-w-0 items-center gap-1.5 ps-5">
                <Link href={`/categories/${r.categoryId}`} className="truncate text-sm hover:underline">
                  <bdi>{r.name}</bdi>
                </Link>
                <span className="shrink-0 text-[10px] text-muted-foreground">{r.reason === "hidden" ? t("hidden") : t("notSet")}</span>
              </div>
              <span />
              <span className={`text-end ${NUM}`}>{formatCurrency(r.actual, cur)}</span>
              <span />
            </div>
          ))}
          <p className="px-2 pb-0.5 pt-1 text-[11px] text-muted-foreground">
            {t.rich("notInBudgetHelp", {
              name: tree.attributeName,
              bdi: (c) => <bdi>{c}</bdi>,
              link: (c) => (
                <Link href="/settings/category-attributes" className="underline">
                  {c}
                </Link>
              ),
            })}
          </p>
        </>
      )}
    </section>
  );
}
