/**
 * Seed the public demo account on Finlynq.
 *
 * Idempotent — re-running wipes the demo user's data and re-inserts fresh samples.
 * Safe to run from a nightly systemd timer.
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." npx tsx scripts/seed-demo.ts
 *
 * The demo account credentials are intentionally published — this data is public.
 */

import pg from "pg";
import { createHash, randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import {
  rewrapDEKForNewPassword,
  encryptField,
} from "../src/lib/crypto/envelope";
import { encryptName } from "../src/lib/crypto/encrypted-columns";
import { stageSampleOfxImport } from "./seed-demo-pending-import";
import { PostgresAdapter } from "../src/db/adapters/postgres";
import { setAdapter, setDialect } from "../src/db";
import { buildLotsForUser } from "../src/lib/portfolio/lots/backfill";
import { buildLoanSchedule } from "../src/lib/loan-calculator";

/** Mirror of src/lib/import-hash.ts generateImportHash(). Kept local so this
 *  CLI script doesn't reach into the Next.js bundle graph. Drift here breaks
 *  the "matches existing transaction" badge on the OFX overlap rows in the
 *  pre-staged demo batch — see scripts/seed-demo-pending-import.ts. */
function generateImportHash(
  date: string,
  accountId: number,
  amount: number,
  payee: string,
): string {
  const normalized = [
    date.trim(),
    String(accountId),
    amount.toFixed(2),
    (payee || "").trim().toLowerCase(),
  ].join("|");
  return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

// ─── Configuration ─────────────────────────────────────────────────────────

const DEMO_EMAIL = "demo@finlynq.com";
const DEMO_USERNAME = "demo";
const DEMO_PASSWORD = "finlynq-demo";
const DEMO_USER_ID = "00000000-0000-0000-0000-00000000demo";
const DEMO_DISPLAY_NAME = "Finlynq Demo";

// FINLYNQ-281 — pin the demo account's DEK to a FIXED, deterministic value.
//
// Historically each nightly reseed generated a RANDOM DEK, re-encrypting every
// demo row under a fresh key. Any long-lived session that had cached the
// previous DEK — notably the public claude.ai MCP connector — then failed to
// decrypt the newly-seeded rows with "unable to authenticate data" until it
// reconnected (this masqueraded as a SEV-1 crypto outage; see FINLYNQ-281). A
// stable DEK means the cached key keeps working across reseeds. Safe ONLY
// because the demo data is public and non-sensitive — NEVER pin a real user's
// DEK. The wrap (salt/iv/tag) is still regenerated each run; it merely unwraps
// to this same DEK.
const DEMO_DEK = createHash("sha256")
  .update("finlynq-demo-account-fixed-dek-v1")
  .digest();

const databaseUrl: string = (() => {
  const url = process.env.DATABASE_URL ?? process.env.PF_DATABASE_URL;
  if (!url) {
    console.error("ERROR: DATABASE_URL or PF_DATABASE_URL must be set.");
    process.exit(1);
  }
  return url;
})();

// ─── Sample data definitions ───────────────────────────────────────────────

// Account type uses single-letter codes in this app: "A" = asset, "L" = liability.
// Category type uses "I" = income, "E" = expense.
type AccountSeed = { type: "A" | "L"; group: string; name: string; isInvestment?: boolean };
// "R" = transfer / bookkeeping categories that are neither income nor spending.
type CategorySeed = { type: "I" | "E" | "R"; group: string; name: string };

const ACCOUNTS: AccountSeed[] = [
  { type: "A", group: "Banks", name: "Chequing" },
  { type: "A", group: "Banks", name: "Savings" },
  { type: "A", group: "Investments", name: "Brokerage", isInvestment: true },
  { type: "L", group: "Credit Cards", name: "Visa Rewards" },
  // Tracks the demo car loan (see CAR_LOAN): its balance is what is owed.
  { type: "L", group: "Loans", name: "Car Loan" },
];

const CATEGORIES: CategorySeed[] = [
  { type: "I", group: "Income", name: "Salary" },
  { type: "I", group: "Income", name: "Interest" },
  { type: "E", group: "Housing", name: "Rent" },
  { type: "E", group: "Housing", name: "Utilities" },
  { type: "E", group: "Housing", name: "Internet" },
  { type: "E", group: "Food", name: "Groceries" },
  { type: "E", group: "Food", name: "Dining" },
  { type: "E", group: "Transport", name: "Transit" },
  { type: "E", group: "Transport", name: "Fuel" },
  { type: "E", group: "Lifestyle", name: "Entertainment" },
  { type: "E", group: "Lifestyle", name: "Subscriptions" },
  { type: "E", group: "Lifestyle", name: "Shopping" },
  { type: "E", group: "Health", name: "Fitness" },
  { type: "E", group: "Health", name: "Medical" },
  { type: "E", group: "Savings", name: "Transfer to Savings" },
  // The car loan's interest, booked on the Car Loan account.
  { type: "E", group: "Financial", name: "Loan interest" },
  // The canonical names the app itself creates for transfers and opening
  // balances, so the loan's payments and opening balance look like the
  // app's own entries.
  { type: "R", group: "Transfer", name: "Transfer" },
  { type: "R", group: "Adjustments", name: "Opening Balance" },
];

/**
 * The demo's car loan, so the public Loans page, its payment schedule and its
 * interest entries have something to show. Started six months back on the
 * 15th; every payment that has come due is a transfer from Chequing, and its
 * interest is a separate expense on the Car Loan account, the way the app
 * books them. The MOST RECENT due payment's interest is left unbooked on
 * purpose, so a visitor can try "Generate" on the Interest entries tab.
 */
const CAR_LOAN = { name: "Car loan", principal: 15000, annualRate: 5.9, termMonths: 48 };

// ─── Transaction generation ────────────────────────────────────────────────

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, days: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + days);
  return r;
}

/** Deterministic-ish jitter so the seed looks realistic but re-runs produce the same data. */
function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

type TxSeed = {
  date: string;
  account: string;
  category: string;
  amount: number;
  payee: string;
  note?: string;
};

function generateTransactions(): TxSeed[] {
  const txs: TxSeed[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const startDate = new Date(today);
  startDate.setMonth(startDate.getMonth() - 6);

  // Income: salary twice a month (1st and 15th), plus a tiny interest credit monthly
  for (let m = 0; m < 6; m++) {
    const month = new Date(startDate);
    month.setMonth(startDate.getMonth() + m);
    const firstPay = new Date(month.getFullYear(), month.getMonth(), 1);
    const midPay = new Date(month.getFullYear(), month.getMonth(), 15);
    txs.push({ date: isoDate(firstPay), account: "Chequing", category: "Salary", amount: 3200, payee: "Acme Corp" });
    txs.push({ date: isoDate(midPay), account: "Chequing", category: "Salary", amount: 3200, payee: "Acme Corp" });
    const interestDay = new Date(month.getFullYear(), month.getMonth(), 28);
    txs.push({ date: isoDate(interestDay), account: "Savings", category: "Interest", amount: 18 + pseudoRandom(m) * 4, payee: "Bank interest" });
  }

  // Rent on the 1st of each month
  for (let m = 0; m < 6; m++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth() + m, 1);
    txs.push({ date: isoDate(d), account: "Chequing", category: "Rent", amount: -1850, payee: "Maple Leaf Properties" });
  }

  // Utilities + Internet on the 5th of each month
  for (let m = 0; m < 6; m++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth() + m, 5);
    txs.push({ date: isoDate(d), account: "Visa Rewards", category: "Utilities", amount: -(130 + Math.round(pseudoRandom(m * 3) * 40)), payee: "Hydro One" });
    txs.push({ date: isoDate(d), account: "Visa Rewards", category: "Internet", amount: -89.99, payee: "Rogers" });
  }

  // Subscriptions (recurring, monthly)
  const subs = [
    { payee: "Netflix", amount: -16.49 },
    { payee: "Spotify", amount: -10.99 },
    { payee: "Claude Pro", amount: -20.0 },
    { payee: "GitHub Copilot", amount: -13.0 },
    { payee: "Cloud Storage", amount: -9.99 },
  ];
  for (let m = 0; m < 6; m++) {
    const baseDay = new Date(startDate.getFullYear(), startDate.getMonth() + m, 10);
    subs.forEach((s, i) => {
      const day = new Date(baseDay);
      day.setDate(baseDay.getDate() + i);
      txs.push({ date: isoDate(day), account: "Visa Rewards", category: "Subscriptions", amount: s.amount, payee: s.payee });
    });
  }

  // Groceries — ~4/week on Visa
  const groceryStores = ["Loblaws", "Metro", "No Frills", "Costco", "Farm Boy"];
  const weeksBack = 26;
  for (let w = 0; w < weeksBack; w++) {
    for (let i = 0; i < 2; i++) {
      const day = addDays(startDate, w * 7 + 1 + i * 3);
      if (day > today) break;
      const store = groceryStores[(w + i) % groceryStores.length];
      // Make March (month 2 when looking back 6 months) noticeably higher for a believable anomaly
      const marchBump = day.getMonth() === 2 ? 1.6 : 1.0;
      const amount = -Math.round((55 + pseudoRandom(w * 10 + i) * 60) * marchBump * 100) / 100;
      txs.push({ date: isoDate(day), account: "Visa Rewards", category: "Groceries", amount, payee: store });
    }
  }

  // Dining — ~2/week
  const restaurants = ["Tim Hortons", "Starbucks", "Chipotle", "A&W", "Kinton Ramen", "Pai Northern", "Sushi Q"];
  for (let w = 0; w < weeksBack; w++) {
    for (let i = 0; i < 2; i++) {
      const day = addDays(startDate, w * 7 + 2 + i * 2);
      if (day > today) break;
      const place = restaurants[(w + i) % restaurants.length];
      const amount = -Math.round((12 + pseudoRandom(w * 7 + i) * 35) * 100) / 100;
      txs.push({ date: isoDate(day), account: "Visa Rewards", category: "Dining", amount, payee: place });
    }
  }

  // Transit — weekly
  for (let w = 0; w < weeksBack; w++) {
    const day = addDays(startDate, w * 7);
    if (day > today) break;
    txs.push({ date: isoDate(day), account: "Visa Rewards", category: "Transit", amount: -15.5, payee: "TTC" });
  }

  // Fuel — bi-weekly
  for (let w = 0; w < weeksBack; w += 2) {
    const day = addDays(startDate, w * 7 + 3);
    if (day > today) break;
    const amount = -Math.round((55 + pseudoRandom(w) * 25) * 100) / 100;
    txs.push({ date: isoDate(day), account: "Visa Rewards", category: "Fuel", amount, payee: "Shell" });
  }

  // Entertainment — ~2/month
  for (let m = 0; m < 6; m++) {
    for (let i = 0; i < 2; i++) {
      const d = new Date(startDate.getFullYear(), startDate.getMonth() + m, 8 + i * 10);
      if (d > today) break;
      const amount = -Math.round((25 + pseudoRandom(m * 5 + i) * 40) * 100) / 100;
      txs.push({ date: isoDate(d), account: "Visa Rewards", category: "Entertainment", amount, payee: "Cineplex" });
    }
  }

  // Fitness — monthly gym
  for (let m = 0; m < 6; m++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth() + m, 3);
    txs.push({ date: isoDate(d), account: "Visa Rewards", category: "Fitness", amount: -49, payee: "GoodLife Fitness" });
  }

  // Transfers to savings (monthly)
  for (let m = 0; m < 6; m++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth() + m, 16);
    txs.push({ date: isoDate(d), account: "Chequing", category: "Transfer to Savings", amount: -500, payee: "Transfer" });
    txs.push({ date: isoDate(d), account: "Savings", category: "Transfer to Savings", amount: 500, payee: "Transfer in" });
  }

  // Credit card payments (monthly)
  for (let m = 0; m < 6; m++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth() + m, 25);
    txs.push({ date: isoDate(d), account: "Chequing", category: "Transfer to Savings", amount: -1100, payee: "Visa payment" });
    txs.push({ date: isoDate(d), account: "Visa Rewards", category: "Transfer to Savings", amount: 1100, payee: "Visa payment in" });
  }

  // Brokerage deposit so TFSA has cash to invest
  const brokerageDepositDate = new Date(startDate);
  brokerageDepositDate.setDate(brokerageDepositDate.getDate() + 3);
  txs.push({ date: isoDate(brokerageDepositDate), account: "Chequing", category: "Transfer to Savings", amount: -25000, payee: "Transfer to TFSA" });
  txs.push({ date: isoDate(brokerageDepositDate), account: "Brokerage", category: "Transfer to Savings", amount: 25000, payee: "Transfer from Chequing" });

  return txs;
}

/** Investment buys/sells on the Brokerage account.
 * Each row binds to a portfolio_holdings row via portfolio_holding_id (FK)
 * so the portfolio page can price holdings at live market rates. */
type InvestmentTx = { daysFromStart: number; holding: string; quantity: number; amount: number; payee: string };

function investmentTransactions(_startDate: Date): InvestmentTx[] {
  return [
    { daysFromStart: 10,  holding: "VTI",    quantity: 20,    amount: -5500, payee: "Buy VTI" },
    { daysFromStart: 25,  holding: "VOO",    quantity: 10,    amount: -4800, payee: "Buy VOO" },
    { daysFromStart: 40,  holding: "VXUS",   quantity: 15,    amount: -1100, payee: "Buy VXUS" },
    { daysFromStart: 55,  holding: "VCN.TO", quantity: 25,    amount: -1200, payee: "Buy VCN.TO" },
    { daysFromStart: 70,  holding: "VAB.TO", quantity: 30,    amount: -750,  payee: "Buy VAB.TO" },
    { daysFromStart: 85,  holding: "AAPL",   quantity: 5,     amount: -1300, payee: "Buy AAPL" },
    { daysFromStart: 100, holding: "BTC",    quantity: 0.025, amount: -1200, payee: "Buy BTC" },
    { daysFromStart: 130, holding: "VTI",    quantity: 5,     amount: -1500, payee: "Buy VTI (DCA)" },
    // One sell to exercise realized-gain code paths
    { daysFromStart: 160, holding: "VOO",    quantity: -3,    amount: 1550,  payee: "Sell VOO (rebalance)" },
  ];
}

// ─── Main ──────────────────────────────────────────────────────────────────

/**
 * Guard against accidentally running this destructive script against a
 * non-demo database. The seeder wipes the demo user's data and reseeds
 * fresh samples — pointing it at a prod DB with a different
 * configuration would happily write the demo seed and clobber real data
 * for any user that happened to share the demo UUID.
 *
 * Three layered checks:
 *  1. Explicit opt-in: `PF_ALLOW_DEMO_SEED=1` bypasses the URL check (for
 *     CI / local dev where the URL doesn't follow naming conventions).
 *  2. URL substring: the connection string must contain "demo" or
 *     "finlynq" (case-insensitive). Production URLs in DEPLOY.md match
 *     ("postgres://finlynq_prod@..."); local dev DBs usually do not.
 *  3. Sanity check: refuse if the DB has more than one user row. The
 *     demo DB is single-user by definition; multi-user means we're
 *     pointing at the real app DB.
 *
 * Throws with a clear error message rather than `process.exit` so the
 * stack trace is captured in journalctl.
 */
export async function assertDemoDatabase(client: pg.PoolClient, url: string) {
  const explicitOptIn = process.env.PF_ALLOW_DEMO_SEED === "1";
  const urlMatches = /demo|finlynq/i.test(url);
  if (!explicitOptIn && !urlMatches) {
    throw new Error(
      "Refusing to run seed-demo on a non-demo DB. " +
        "Set PF_ALLOW_DEMO_SEED=1 or use a DATABASE_URL containing 'demo' / 'finlynq'."
    );
  }

  // Guard #3: a "demo" database should have at most one user row (the
  // demo user itself). If we see multiple, we are almost certainly
  // pointed at the real prod DB by accident.
  //
  // Exception: when PF_ALLOW_DEMO_SEED=1 is explicitly set, skip this
  // check. The Finlynq prod VPS deploys both the demo user and the
  // operator's real account onto the same `pf` Postgres DB (the demo
  // doesn't have its own DB). The seed's wipe step is strictly
  // user-scoped (`WHERE user_id = $1` with the demo UUID at every
  // table), so multi-user is fine — the count guard is only a
  // backstop for wrong-DB-connection mistakes, not the actual
  // protection mechanism. Operators acknowledging the multi-user
  // topology opt in via the env var.
  try {
    const { rows } = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM users`
    );
    const count = Number(rows[0]?.count ?? "0");
    if (count > 1 && !explicitOptIn) {
      throw new Error(
        `Refusing to run seed-demo on a DB with ${count} users — ` +
          `this looks like a real app database, not the single-user demo. ` +
          `If this is the intended multi-tenant topology (demo user shares ` +
          `the prod DB with real users), set PF_ALLOW_DEMO_SEED=1 to opt in.`
      );
    }
  } catch (err: unknown) {
    // `users` table missing on a fresh DB is fine — proceed (demo seed
    // creates it via existing migrations). Any other DB error is fatal.
    const code = (err as { code?: string } | null)?.code;
    if (code !== "42P01") throw err;
  }
}

async function main() {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  let lotsAdapter: PostgresAdapter | null = null;

  try {
    await assertDemoDatabase(client, databaseUrl);
    console.log(`[seed-demo] Target DB: ${databaseUrl.split("@")[1] ?? "(hidden)"}`);
    const now = new Date().toISOString();

    // 1. Upsert demo user (with envelope-encryption DEK).
    //
    // FINLYNQ-281 — the demo DEK is now a FIXED constant (DEMO_DEK), NOT a fresh
    // random key per reseed. Every reseed re-wraps the SAME DEK under a new
    // salt/iv (so `dek_wrapped` still changes) but unwraps back to DEMO_DEK, so
    // a session that cached the DEK before a reseed keeps decrypting the
    // freshly-seeded rows. The wipe step below still drops the old rows first.
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
    const demoDek = DEMO_DEK;
    const demoWrap = rewrapDEKForNewPassword(demoDek, DEMO_PASSWORD);
    // ON CONFLICT now targets the primary key (id). The old `(email)` target
    // assumed a hard UNIQUE on the email column, but that constraint was
    // replaced by a partial unique index on lower(email) when usernames
    // shipped — so ON CONFLICT (email) would error. Idempotent reseeds key
    // off the canonical demo UUID.
    await client.query(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, email_verified, mfa_enabled, onboarding_complete, plan, kek_salt, dek_wrapped, dek_wrapped_iv, dek_wrapped_tag, encryption_v, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'user', 1, 0, 1, 'free', $6, $7, $8, $9, 1, $10, $10)
       ON CONFLICT (id) DO UPDATE SET
         username = EXCLUDED.username,
         email = EXCLUDED.email,
         password_hash = EXCLUDED.password_hash,
         display_name = EXCLUDED.display_name,
         kek_salt = EXCLUDED.kek_salt,
         dek_wrapped = EXCLUDED.dek_wrapped,
         dek_wrapped_iv = EXCLUDED.dek_wrapped_iv,
         dek_wrapped_tag = EXCLUDED.dek_wrapped_tag,
         encryption_v = EXCLUDED.encryption_v,
         updated_at = EXCLUDED.updated_at`,
      [
        DEMO_USER_ID,
        DEMO_USERNAME,
        DEMO_EMAIL,
        passwordHash,
        DEMO_DISPLAY_NAME,
        demoWrap.salt.toString("base64"),
        demoWrap.wrapped.toString("base64"),
        demoWrap.iv.toString("base64"),
        demoWrap.tag.toString("base64"),
        now,
      ]
    );

    // Ensure the user row we just upserted has the canonical ID, in case it was created earlier with a different one
    const { rows: userRows } = await client.query(
      `SELECT id FROM users WHERE email = $1`,
      [DEMO_EMAIL]
    );
    const userId = userRows[0]?.id ?? DEMO_USER_ID;
    console.log(`[seed-demo] Demo user id: ${userId}`);

    // 2. Wipe existing demo data (order matters due to FKs)
    console.log(`[seed-demo] Wiping existing demo data…`);
    await client.query(
      `DELETE FROM transaction_splits
       WHERE transaction_id IN (SELECT id FROM transactions WHERE user_id = $1)`,
      [userId]
    );
    const tables = [
      "transactions",
      "budgets",
      "goals",
      // loans must be wiped BEFORE accounts because loans.account_id has
      // no ON DELETE CASCADE (intentional — losing a loan due to an
      // account delete is a data-loss footgun in normal app flow). Missing
      // this caused the demo wipe to half-complete: transactions/holdings
      // would drop fine, then the accounts DELETE would 23503 on the
      // loans FK and the rest of the wipe + the reseed never ran.
      "loans",
      "portfolio_holdings",
      "recurring_transactions",
      "subscriptions",
      "snapshots",
      "target_allocations",
      "transaction_rules",
      "budget_templates",
      "contribution_room",
      "fx_overrides",
      "notifications",
      "import_templates",
      "settings",
      // staged_transactions cascades from staged_imports via ON DELETE
      // CASCADE; dropping the parent rows is enough.
      "staged_imports",
      // GH #501: passkeys are refused on the demo now, but clear any that
      // were added (and their per-browser unlocks) every night regardless.
      "passkey_devices",
      "user_passkeys",
    ];
    for (const t of tables) {
      await client.query(`DELETE FROM ${t} WHERE user_id = $1`, [userId]);
    }
    await client.query(`DELETE FROM categories WHERE user_id = $1`, [userId]);
    await client.query(`DELETE FROM accounts WHERE user_id = $1`, [userId]);

    // Restore the demo's display currency. The wipe above drops `settings`, and
    // the `display_currency` decision prompt (FINLYNQ-301) asks any onboarded
    // user with no such row — which, after every nightly reseed, is the demo.
    // Without this, a public demo visitor is greeted by a "which currency?"
    // modal before seeing anything.
    //
    // USD, matching the fixture: every seeded account and transaction below is
    // USD-denominated. Anything else would run every demo figure through an FX
    // conversion for no reason and drift from the app-wide USD default
    // (FINLYNQ-183).
    await client.query(
      `INSERT INTO settings (user_id, key, value) VALUES ($1, 'display_currency', 'USD')
       ON CONFLICT (key, user_id) DO UPDATE SET value = EXCLUDED.value`,
      [userId]
    );

    // 3. Insert accounts. Stream D Phase 4 cutover (2026-05-03): plaintext
    // `name` and `alias` columns physically dropped — only name_ct + name_lookup
    // carry the display name. Demo's DEK is derivable here, so we encrypt directly.
    console.log(`[seed-demo] Inserting ${ACCOUNTS.length} accounts…`);
    const accountIds: Record<string, number> = {};
    for (const a of ACCOUNTS) {
      const enc = encryptName(demoDek, a.name);
      const { rows } = await client.query(
        `INSERT INTO accounts (user_id, type, "group", name_ct, name_lookup, currency, note, is_investment)
         VALUES ($1, $2, $3, $4, $5, 'USD', '', $6) RETURNING id`,
        [userId, a.type, a.group, enc.ct, enc.lookup, a.isInvestment ?? false]
      );
      accountIds[a.name] = rows[0].id;
    }

    // Inbox v4 Phase 3 (2026-05-27): flip the Visa Rewards demo account to
    // `mode='approve'` so the Approve-each card flow lights up on /inbox
    // without anyone having to curl the PATCH endpoint or click through
    // the Phase 5 settings UI (not yet shipped).
    //
    // Inbox v4 Phase 4 (2026-05-27): flip Savings to `mode='auto'` so the
    // Auto-pilot rule-firing-at-upload path is exercisable from the demo.
    // Chequing stays on `manual` so the demo still shows the two-pane
    // flow side-by-side.
    //
    // To actually exercise rule firing on the demo's Savings account, add
    // at least one transaction_rules row that matches the demo's payee
    // patterns. The demo seed doesn't auto-create rules today; the user
    // can run something like:
    //   INSERT INTO transaction_rules (user_id, name, conditions, actions,
    //     is_active, priority, created_at)
    //   VALUES ('00000000-0000-0000-0000-00000000demo',
    //           'Coffee → Dining',
    //           '{"all":[{"field":"payee","op":"contains","value":"STARBUCKS"}]}'::jsonb,
    //           '[{"kind":"set_category","categoryId":<demo Dining cat id>}]'::jsonb,
    //           true, 100, NOW()::text);
    // …then upload a CSV with a STARBUCKS row to Savings under Auto-pilot.
    if (accountIds["Visa Rewards"]) {
      await client.query(
        `UPDATE accounts SET mode = 'approve' WHERE id = $1 AND user_id = $2`,
        [accountIds["Visa Rewards"], userId],
      );
    }
    if (accountIds["Savings"]) {
      await client.query(
        `UPDATE accounts SET mode = 'auto' WHERE id = $1 AND user_id = $2`,
        [accountIds["Savings"], userId],
      );
    }

    // 4. Insert categories. Same encrypted-only contract.
    console.log(`[seed-demo] Inserting ${CATEGORIES.length} categories…`);
    const categoryIds: Record<string, number> = {};
    for (const c of CATEGORIES) {
      const enc = encryptName(demoDek, c.name);
      const { rows } = await client.query(
        `INSERT INTO categories (user_id, type, "group", name_ct, name_lookup, note)
         VALUES ($1, $2, $3, $4, $5, '') RETURNING id`,
        [userId, c.type, c.group, enc.ct, enc.lookup]
      );
      categoryIds[c.name] = rows[0].id;
    }

    // ─── Inbox v4 Phase 4 (2026-05-27) — seed a transaction rule ──────
    // One rule, matching the demo's existing "Bank interest" payee on
    // Savings → categorize as Interest. When the user uploads a CSV to
    // the Auto-pilot Savings account with a "Bank interest" row, the
    // upload-time rule firing materializes it directly to the ledger
    // with source='auto_rule' — proving out the pipeline end-to-end.
    // Coffee/Starbucks-style rules require a Dining-mapped income
    // category that doesn't exist in the demo seed; sticking with
    // Interest keeps this self-contained.
    if (categoryIds["Interest"]) {
      const conditions = {
        all: [{ field: "payee", op: "contains", value: "Bank interest" }],
      };
      const actions = [{ kind: "set_category", categoryId: categoryIds["Interest"] }];
      await client.query(
        `INSERT INTO transaction_rules
           (user_id, name, conditions, actions, is_active, priority, created_at)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, true, 100, NOW()::text)`,
        [
          userId,
          "Bank interest → Interest",
          JSON.stringify(conditions),
          JSON.stringify(actions),
        ],
      );
    }

    // 5. Insert transactions — payee, note, tags, portfolio_holding encrypted
    //    with the demo user's DEK.
    const txs = generateTransactions();
    console.log(`[seed-demo] Inserting ${txs.length} transactions…`);
    for (const tx of txs) {
      const accountId = accountIds[tx.account];
      const categoryId = categoryIds[tx.category];
      if (!accountId || !categoryId) continue;
      // import_hash on every seeded row so the OFX sample's dedup probe
      // can find overlapping Chequing rows and flag them as "matches
      // existing transaction" in the pre-staged demo batch. The hash is
      // the same recipe the staging upload route uses (sha256 of
      // date|accountId|amount|lowercased payee), so an OFX row that
      // describes the same payment is byte-identical at this column.
      const importHash = generateImportHash(
        tx.date,
        accountId,
        tx.amount,
        tx.payee,
      );
      await client.query(
        `INSERT INTO transactions (user_id, date, account_id, category_id, currency, amount, payee, note, tags, is_business, source, import_hash)
         VALUES ($1, $2, $3, $4, 'USD', $5, $6, $7, $8, 0, 'sample_data', $9)`,
        [
          userId,
          tx.date,
          accountId,
          categoryId,
          tx.amount,
          encryptField(demoDek, tx.payee),
          encryptField(demoDek, tx.note ?? ""),
          encryptField(demoDek, ""),
          importHash,
        ]
      );
    }

    // 5b. The car loan: opening balance, payments, interest, then the loan row.
    const carAccountId = accountIds["Car Loan"];
    const chequingId = accountIds["Chequing"];
    if (carAccountId && chequingId) {
      const today1 = new Date();
      today1.setHours(0, 0, 0, 0);
      const loanStart = isoDate(new Date(today1.getFullYear(), today1.getMonth() - 6, 15));
      const todayIso = isoDate(today1);
      const plan = buildLoanSchedule({
        principal: CAR_LOAN.principal,
        annualRate: CAR_LOAN.annualRate,
        termMonths: CAR_LOAN.termMonths,
        startDate: loanStart,
        paymentFrequency: "monthly",
      });
      const due = plan.schedule.filter((r) => r.date <= todayIso);
      console.log(`[seed-demo] Inserting a car loan with ${due.length} payments…`);
      const insertTx = (
        date: string,
        accountId: number,
        categoryId: number,
        amount: number,
        payee: string,
        extra: { kind?: string; linkId?: string } = {},
      ) =>
        client.query(
          `INSERT INTO transactions (user_id, date, account_id, category_id, currency, amount, payee, note, tags, is_business, source, kind, link_id)
           VALUES ($1, $2, $3, $4, 'USD', $5, $6, $7, $8, 0, 'sample_data', $9, $10)`,
          [
            userId,
            date,
            accountId,
            categoryId,
            amount,
            encryptField(demoDek, payee),
            encryptField(demoDek, ""),
            encryptField(demoDek, ""),
            extra.kind ?? null,
            extra.linkId ?? null,
          ],
        );
      // What was borrowed: the account's opening balance (owed = negative).
      await insertTx(loanStart, carAccountId, categoryIds["Opening Balance"], -CAR_LOAN.principal, "Opening balance", {
        kind: "opening_balance",
      });
      for (const [i, row] of due.entries()) {
        // The payment: one plain transfer pair, Chequing -> Car Loan.
        const linkId = randomUUID();
        await insertTx(row.date, chequingId, categoryIds["Transfer"], -row.payment, "Car loan payment", { linkId });
        await insertTx(row.date, carAccountId, categoryIds["Transfer"], row.payment, "Car loan payment", { linkId });
        // Its interest, except the latest one (left for the visitor to generate).
        if (i < due.length - 1) {
          await insertTx(row.date, carAccountId, categoryIds["Loan interest"], -row.interest, "Loan interest");
        }
      }
      const loanName = encryptName(demoDek, CAR_LOAN.name);
      await client.query(
        `INSERT INTO loans (user_id, type, account_id, currency, principal, annual_rate, term_months, start_date,
                            payment_amount, payment_frequency, extra_payment, residual_value, interest_method,
                            interest_amount, note, name_ct, name_lookup, interest_category_id)
         VALUES ($1, 'loan', $2, 'USD', $3, $4, $5, $6, NULL, 'monthly', 0, NULL, 'rate', NULL, '', $7, $8, $9)`,
        [
          userId,
          carAccountId,
          CAR_LOAN.principal,
          CAR_LOAN.annualRate,
          CAR_LOAN.termMonths,
          loanStart,
          loanName.ct,
          loanName.lookup,
          categoryIds["Loan interest"],
        ],
      );
    }

    // Portfolio holdings — inserted BEFORE investment transactions so we can
    // bind portfolio_holding_id (FK) directly on each tx. Without this, the
    // demo perpetually contributes withoutFk > 0 to
    // /api/admin/portfolio-holding-fk-progress and blocks the Phase 5 cutover.
    const brokerageId = accountIds["Brokerage"];
    console.log(`[seed-demo] Inserting portfolio holdings…`);
    // Stock holdings + 1 Cash USD sleeve. The Cash sleeve is the implicit
    // cash side for every investment-account transaction in this seed —
    // explicit creation (Phase 1 portfolio ops, 2026-05-25) replaces the
    // legacy getOrCreateCashHolding auto-create. `is_cash: true` lets the
    // lot engine + future operations.ts helpers identify the sleeve.
    type HoldingSeed = {
      name: string;
      symbol: string | null;
      currency: string;
      isCrypto: number;
      isCash: boolean;
      note: string;
    };
    const holdingsSeed: HoldingSeed[] = [
      { name: "VTI",    symbol: "VTI",    currency: "USD", isCrypto: 0, isCash: false, note: "Vanguard Total Stock Market (US broad)" },
      { name: "VOO",    symbol: "VOO",    currency: "USD", isCrypto: 0, isCash: false, note: "Vanguard S&P 500" },
      { name: "VXUS",   symbol: "VXUS",   currency: "USD", isCrypto: 0, isCash: false, note: "Vanguard International ex-US" },
      { name: "VCN.TO", symbol: "VCN.TO", currency: "USD", isCrypto: 0, isCash: false, note: "Vanguard FTSE Canada" },
      { name: "VAB.TO", symbol: "VAB.TO", currency: "USD", isCrypto: 0, isCash: false, note: "Vanguard Canadian Aggregate Bond" },
      { name: "AAPL",   symbol: "AAPL",   currency: "USD", isCrypto: 0, isCash: false, note: "Apple Inc. — single stock" },
      { name: "BTC",    symbol: "BTC",    currency: "USD", isCrypto: 1, isCash: false, note: "Bitcoin" },
      // Cash sleeve — explicit per portfolio ops Phase 1. symbol_ct stays
      // NULL (the canonical cash detection rule); the UI renders this as
      // "Cash USD" by combining is_cash=TRUE + currency.
      { name: "Cash",   symbol: null,     currency: "USD", isCrypto: 0, isCash: true,  note: "" },
    ];
    const holdingIdsByName: Record<string, number> = {};
    for (const h of holdingsSeed) {
      // Stream D Phase 4 cutover (2026-05-03): plaintext `name` + `symbol`
      // physically dropped. *_ct + *_lookup are the sole storage. Cash
      // sleeves have symbol=NULL (no symbol_ct, no symbol_lookup).
      const nameEnc = encryptName(demoDek, h.name);
      const symbolEnc = h.symbol != null ? encryptName(demoDek, h.symbol) : null;
      const { rows } = await client.query(
        `INSERT INTO portfolio_holdings (user_id, account_id, name_ct, name_lookup, symbol_ct, symbol_lookup, currency, is_crypto, is_cash, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          userId,
          brokerageId,
          nameEnc.ct,
          nameEnc.lookup,
          symbolEnc?.ct ?? null,
          symbolEnc?.lookup ?? null,
          h.currency,
          h.isCrypto,
          h.isCash,
          h.note,
        ]
      );
      const holdingId = rows[0].id;
      holdingIdsByName[h.name] = holdingId;

      // Dual-write the holding_accounts join row. Per CLAUDE.md "Load-bearing
      // gotchas" §"Every portfolio_holdings INSERT path must dual-write a
      // holding_accounts row": every aggregator (REST /api/portfolio/overview,
      // MCP HTTP accumulate(), get_portfolio_analysis, analyze_holding) JOINs
      // through this table on (holding_id, account_id, user_id). Without it
      // the demo portfolio is invisible to MCP — which is what regressed and
      // gave reviewers "zero holdings tracked". qty/cost_basis are cached
      // columns the aggregators don't read; default 0 and is_primary=false.
      await client.query(
        `INSERT INTO holding_accounts (holding_id, account_id, user_id, qty, cost_basis, is_primary)
         VALUES ($1, $2, $3, 0, 0, false)`,
        [holdingId, brokerageId, userId]
      );
    }

    // Investment buys — bind portfolio_holding_id (FK). Phase 5 (2026-04-29)
    // retired the legacy encrypted portfolio_holding text column.
    //
    // 2026-05-25 portfolio ops Phase 1 — each row now carries a `kind`
    // discriminator. The qty-sign rule mirrors what the schema migration's
    // backfill does for existing data; tagging at write time keeps the
    // discriminator consistent across fresh re-seeds. Phase 2 will route
    // these through src/lib/portfolio/operations.ts (recordBuy/recordSell)
    // to also produce paired cash-leg rows on the Cash sleeve.
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const invStart = new Date(today0); invStart.setMonth(invStart.getMonth() - 6);
    const invTxs = investmentTransactions(invStart);
    console.log(`[seed-demo] Inserting ${invTxs.length} investment transactions…`);
    for (const i of invTxs) {
      const d = new Date(invStart); d.setDate(d.getDate() + i.daysFromStart);
      const holdingId = holdingIdsByName[i.holding];
      if (!holdingId) {
        throw new Error(`[seed-demo] Investment tx references unknown holding '${i.holding}'`);
      }
      const kind = i.quantity > 0 ? "buy" : "sell";
      await client.query(
        `INSERT INTO transactions (user_id, date, account_id, category_id, currency, amount, quantity, portfolio_holding_id, payee, note, tags, is_business, source, kind)
         VALUES ($1, $2, $3, NULL, 'USD', $4, $5, $6, $7, $8, $9, 0, 'sample_data', $10)`,
        [
          userId,
          isoDate(d),
          brokerageId,
          i.amount,
          i.quantity,
          holdingId,
          encryptField(demoDek, i.payee),
          encryptField(demoDek, ""),
          encryptField(demoDek, ""),
          kind,
        ]
      );
    }

    // 6. Insert budgets for the current month (with Groceries noticeably over)
    const thisMonth = new Date().toISOString().slice(0, 7);
    const budgets = [
      { category: "Groceries", amount: 400 },
      { category: "Dining", amount: 200 },
      { category: "Entertainment", amount: 100 },
      { category: "Subscriptions", amount: 70 },
    ];
    console.log(`[seed-demo] Inserting ${budgets.length} budgets for ${thisMonth}…`);
    for (const b of budgets) {
      const categoryId = categoryIds[b.category];
      if (!categoryId) continue;
      await client.query(
        `INSERT INTO budgets (user_id, category_id, month, amount, currency)
         VALUES ($1, $2, $3, $4, 'USD')`,
        [userId, categoryId, thisMonth, b.amount]
      );
    }

    // 7. Goals. Phase 4: plaintext `name` dropped; encrypt the two literals.
    console.log(`[seed-demo] Inserting goals…`);
    const efEnc = encryptName(demoDek, "Emergency fund");
    const tjEnc = encryptName(demoDek, "Trip to Japan");
    const { rows: goalRows } = await client.query<{ id: number }>(
      // currency: USD — the Savings account both goals track is seeded USD,
      // as is the demo's display_currency. Omitting it let the column default
      // stamp the public demo's goals CAD on every nightly reseed.
      `INSERT INTO goals (user_id, name_ct, name_lookup, type, target_amount, currency, deadline, account_id, priority, status, note)
       VALUES
         ($1, $3, $4, 'savings', 10000, 'USD', NULL, $2, 1, 'active', 'Three months of expenses'),
         ($1, $5, $6, 'savings', 5000, 'USD', '2027-03-01', $2, 2, 'active', '')
       RETURNING id`,
      [userId, accountIds["Savings"], efEnc.ct, efEnc.lookup, tjEnc.ct, tjEnc.lookup]
    );
    // Issue #130: goal progress sums over the `goal_accounts` join, not the
    // legacy single `goals.account_id` column. Setting only the legacy column
    // left both demo goals at 0% on every reseed. Both goals track Savings, so
    // the RETURNING order doesn't matter. The wipe above needs no matching
    // DELETE: goal_accounts cascades from both goals and accounts.
    if (accountIds["Savings"]) {
      for (const g of goalRows) {
        await client.query(
          `INSERT INTO goal_accounts (user_id, goal_id, account_id) VALUES ($1, $2, $3)`,
          [userId, g.id, accountIds["Savings"]]
        );
      }
    }

    // 8. Pre-stage the sample OFX file as a pending import on the Chequing
    //    account so users landing on /import/pending immediately see the
    //    two-pane reconciliation surface without having to upload anything.
    //    The same file is downloadable at /sample-statement.ofx for users
    //    who want to try the upload flow themselves.
    console.log(`[seed-demo] Pre-staging sample OFX on Chequing…`);
    const staged = await stageSampleOfxImport({
      client,
      userId,
      dek: demoDek,
      accountId: accountIds["Chequing"],
    });
    console.log(
      `[seed-demo] Pre-staged ${staged.rowCount} rows ` +
        `(${staged.skippedDuplicateCount} flagged as already-imported).`,
    );

    // 9. Lot-tracking backfill for the demo user.
    //
    // The transaction INSERTs above are raw SQL and bypass the lot
    // write-hooks in src/lib/portfolio/lots/write-hooks.ts, so without an
    // explicit backfill the demo user would have 8 buys + 1 sell on the
    // brokerage but ZERO holding_lots / holding_lot_closures rows — the
    // /portfolio/realized-gains dashboard (and the get_realized_gains MCP
    // HTTP tool, and the Phase 3 performance chart) would render the
    // empty-state copy on every nightly reseed.
    //
    // The backfill walks the demo's investment transactions chronologically
    // via the same engine that powers live writes (issue #25/#84/#96/#128
    // /#129/#236 invariants honored), opens lots from the buys, and
    // FIFO-depletes on the VOO sell to produce one holding_lot_closures
    // row. The status row is upserted with backfill_done=true,
    // enabled=false — demo isn't part of the per-user rollout, the page
    // just reads the closures directly (the read path is not gated on
    // `enabled`, only the aggregator branch in /portfolio is).
    //
    // Uses the Drizzle db proxy via PostgresAdapter — independent pool
    // from the seed's pg.Pool. Released in `finally`.
    console.log(`[seed-demo] Backfilling holding lots for demo user…`);
    setDialect("postgres");
    lotsAdapter = new PostgresAdapter();
    await lotsAdapter.initialize({
      dialect: "postgres",
      postgres: { connectionString: databaseUrl, userId },
    });
    setAdapter(lotsAdapter);
    const lotsResult = await buildLotsForUser(userId, demoDek);
    console.log(
      `[seed-demo] Lots: ${lotsResult.lotsWritten} written, ` +
        `${lotsResult.closuresWritten} closures from ${lotsResult.txProcessed} txs` +
        (lotsResult.errors.length ? ` (${lotsResult.errors.length} non-fatal errors)` : ""),
    );

    // Note: login_count and last_login_at are intentionally NOT reset here
    // so they accumulate across nightly reseeds and give a true interaction metric.

    const { rows: metricRows } = await client.query(
      `SELECT login_count, last_login_at FROM users WHERE id = $1`,
      [userId]
    );
    console.log(
      `[seed-demo] Done. Demo user ${DEMO_EMAIL} is ready. ` +
        `Cumulative logins: ${metricRows[0]?.login_count ?? 0}, last: ${metricRows[0]?.last_login_at ?? "never"}.`
    );
  } catch (err) {
    console.error(`[seed-demo] Failed:`, err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
    if (lotsAdapter) await lotsAdapter.close();
  }
}

main();
