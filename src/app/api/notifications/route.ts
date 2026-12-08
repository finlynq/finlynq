import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { eq, and, desc, sql } from "drizzle-orm";
import { apiHandler } from "@/lib/api-handler";

// raw/compat mode (FINLYNQ-116): both handlers return bare bodies and the catch
// branch stays bare `{ error }`. No web/mobile consumer reads this route today
// (grep: zero callsites in pf-app/src or mobile/src), so apiHandler centralizes
// auth + error handling WITHOUT changing the wire shape. The GET self-dispatch
// on `body.action` keeps its own validation (multiple shapes), so no `body`
// schema is passed. → FINLYNQ-107 / CLAUDE.md "API route wrapper".

export const GET = apiHandler(
  { auth: "auth", raw: true, fallbackMessage: "Failed to load notifications" },
  async ({ userId }) => {
    const notifications = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, userId))
      .orderBy(desc(schema.notifications.createdAt))
      .limit(50)
      .all();

    const unreadCount = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.read, 0)))
      .get();

    return NextResponse.json({
      notifications,
      unreadCount: unreadCount?.count ?? 0,
    });
  },
);

export const POST = apiHandler(
  { auth: "auth", raw: true, fallbackMessage: "Notification operation failed" },
  async ({ request, userId, dek }) => {
    const body = await request.json();

    if (body.action === "mark-read") {
      if (body.id) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await db.update(schema.notifications).set({ read: 1 } as any).where(and(eq(schema.notifications.id, body.id), eq(schema.notifications.userId, userId)));
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await db.update(schema.notifications).set({ read: 1 } as any).where(eq(schema.notifications.userId, userId));
      }
      return NextResponse.json({ success: true });
    }

    if (body.action === "generate") {
      // Auto-generate notifications based on current state
      const generated = [];

      // Budgets at 80% or more of what there is to spend this month. Read from
      // the month model (GH #509 phase 1), so group and attribute-value lines,
      // rollover and the account roles count exactly as on the Budgets page.
      const now = new Date();
      const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const { loadBudgetMonth } = await import("@/lib/budgets/load-month");
      const { spendingUnits } = await import("@/lib/budgets/month-units");
      const { formatCurrency } = await import("@/lib/currency");
      const budgetMonth = await loadBudgetMonth(userId, dek, month);
      const cur = budgetMonth.currency;

      for (const u of spendingUnits(budgetMonth)) {
        if (u.pctUsed == null) continue;
        const name = u.name || "your category";
        if (u.pctUsed >= 100) {
          generated.push({
            userId,
            type: "budget_exceeded",
            title: `Budget Exceeded: ${name}`,
            message: `You've spent ${formatCurrency(u.spent, cur)} of your ${formatCurrency(u.available, cur)} ${name} budget (${u.pctUsed}%)`,
            read: 0,
            createdAt: new Date().toISOString(),
          });
        } else if (u.pctUsed >= 80) {
          generated.push({
            userId,
            type: "budget_warning",
            title: `Budget Warning: ${name}`,
            message: `You've used ${u.pctUsed}% of your ${name} budget (${formatCurrency(u.spent, cur)} / ${formatCurrency(u.available, cur)})`,
            read: 0,
            createdAt: new Date().toISOString(),
          });
        }
      }

      if (generated.length > 0) {
        await db.insert(schema.notifications).values(generated);
      }

      return NextResponse.json({ generated: generated.length });
    }

    // Create custom notification
    const notif = await db.insert(schema.notifications).values({
      userId,
      type: body.type ?? "info",
      title: body.title,
      message: body.message,
      read: 0,
      createdAt: new Date().toISOString(),
    }).returning().get();

    return NextResponse.json(notif, { status: 201 });
  },
);
