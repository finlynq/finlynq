import { NextRequest, NextResponse } from "next/server";
import { db, schema } from "@/db";
import { eq, inArray } from "drizzle-orm";
import { pbkdf2Sync, randomBytes, createCipheriv } from "crypto";
import { requireAuth } from "@/lib/auth/require-auth";
import { tryDecryptField } from "@/lib/crypto/envelope";
import { decryptStaged } from "@/lib/crypto/staging-envelope";
import { exportNotes } from "@/lib/guides/notes-store";
import { decryptStagingMeta } from "@/lib/crypto/staging-metadata";
import { toPortableRow, toPortableRule, type PortableSection } from "@/lib/backup/portable";
import { exportMoreSections, exportSettings } from "@/lib/backup/more-sections";
import { fitToLimit } from "@/lib/backup/limits";
import { safeErrorMessage } from "@/lib/validate";
import { validatePasswordStrength } from "@/lib/auth/password-policy";

// Finding #8 â€” optional passphrase-wrap for backup exports.
// Format when wrapped:
//   {"v": "pf-backup-1", "kdf": "pbkdf2-sha256", "iters": 600000,
//    "salt": "<b64 16>", "iv": "<b64 12>", "tag": "<b64 16>",
//    "ciphertext": "<b64>"}
// On import, client derives a 32-byte key with PBKDF2-SHA256(passphrase, salt,
// iters, 32) and AES-GCM-decrypts the ciphertext. The inner plaintext is the
// same JSON as the non-wrapped export (so import code only needs one format).
const PBKDF2_ITERS = 600_000;
const PBKDF2_SALT_LEN = 16;
const WRAP_IV_LEN = 12;
const WRAP_KEY_LEN = 32;

function wrapBackupWithPassphrase(jsonBody: string, passphrase: string): string {
  const salt = randomBytes(PBKDF2_SALT_LEN);
  const iv = randomBytes(WRAP_IV_LEN);
  const key = pbkdf2Sync(passphrase, salt, PBKDF2_ITERS, WRAP_KEY_LEN, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(jsonBody, "utf8")), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify(
    {
      v: "pf-backup-1",
      kdf: "pbkdf2-sha256",
      iters: PBKDF2_ITERS,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: ct.toString("base64"),
    },
    null,
    2
  );
}

// Two-ledger refactor (2026-05-22) — bank-ledger rows are encrypted-in-place
// under either the user DEK ('user' tier, v1: envelope) or PF_STAGING_KEY
// ('service' tier, sv1: envelope from the email-webhook ingest path). The
// export decrypts both tiers to plaintext for backup portability.
// FINLYNQ-195 — ticker + securityName are investment-import capture columns,
// encrypted-in-place like payee/note/tags/accountName. Decrypt for portability.
const BANK_TX_FIELDS = ["payee", "note", "tags", "accountName", "ticker", "securityName"] as const;

/**
 * FINLYNQ-132 — source_filenames (TEXT[]) is encrypted per element, on bank
 * rows and on balance anchors. Anchors have no `encryption_tier` column, so the
 * envelope itself says which key opens it. A name that won't open is dropped
 * and counted, never written to the file as ciphertext.
 */
function readableFilenames(dek: Buffer | null, filenames: unknown[], failures: { count: number }): string[] {
  const out: string[] = [];
  for (const el of filenames) {
    if (typeof el !== "string") continue;
    const tier = el.startsWith("sv1:") ? "service" : el.startsWith("v1:") ? "user" : null;
    if (tier === null) {
      out.push(el);
      continue;
    }
    try {
      // The service tier THROWS on a bad envelope; one must not abort the export.
      const plain = decryptStagingMeta(el, tier, dek);
      if (plain == null) failures.count++;
      else out.push(plain);
    } catch {
      failures.count++;
    }
  }
  return out;
}

/**
 * Tier-aware row decrypt for bank_transactions. `encryption_tier` column
 * selects v1: (user DEK) vs sv1: (PF_STAGING_KEY) decryption. Mirrors the
 * tier-branching read paths in src/app/api/import/staged/[id]/route.ts.
 */
function decryptBankLedgerRow(
  dek: Buffer | null,
  row: Record<string, unknown>,
  failures: { count: number },
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  const tier = String(row.encryptionTier ?? "user");
  for (const f of BANK_TX_FIELDS) {
    const v = out[f];
    if (typeof v !== "string") continue;
    if (tier === "service") {
      try {
        out[f] = decryptStaged(v) ?? v;
      } catch {
        failures.count++;
        out[f] = null;
      }
    } else if (dek) {
      const dec = tryDecryptField(dek, v, `export.bank_transactions.${f}`);
      if (dec === null && v.startsWith("v1:")) {
        out[f] = null;
        failures.count++;
      } else {
        out[f] = dec ?? v;
      }
    }
  }
  if (Array.isArray(out.sourceFilenames)) out.sourceFilenames = readableFilenames(dek, out.sourceFilenames, failures);
  return out;
}

// POST accepts `{ passphrase: string }` to passphrase-wrap the export â€”
// Finding #8. Both GET and POST share the same body builder below.
export async function POST(request: NextRequest) {
  return handleExport(request);
}

export async function GET(request: NextRequest) {
  return handleExport(request);
}

async function handleExport(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { userId, dek } = auth.context;
  // Export tolerates a missing DEK â€” without it, encrypted rows ship as
  // ciphertext (still restoreable into the same account).

  try {
    const [
      accounts,
      categories,
      transactions,
      portfolioHoldings,
      bankTransactions,
      transactionBankLinks,
      bankDailyBalances,
      bankUploadBatches,
      budgets,
      budgetTemplates,
      loans,
      goals,
      goalAccounts,
      snapshots,
      targetAllocations,
      recurringTransactions,
      subscriptions,
      transactionRules,
      importTemplates,
      fxOverrides,
      settingsRows,
      contributionRoom,
    ] = await Promise.all([
      db.select().from(schema.accounts).where(eq(schema.accounts.userId, userId)),
      db.select().from(schema.categories).where(eq(schema.categories.userId, userId)),
      db.select().from(schema.transactions).where(eq(schema.transactions.userId, userId)),
      db.select().from(schema.portfolioHoldings).where(eq(schema.portfolioHoldings.userId, userId)),
      db.select().from(schema.bankTransactions).where(eq(schema.bankTransactions.userId, userId)),
      // M:N reconcile join (2026-05-23). No encrypted fields — straight pass-through.
      db.select().from(schema.transactionBankLinks).where(eq(schema.transactionBankLinks.userId, userId)),
      // Bank balance anchors (2026-05-24). Only source_filenames is encrypted.
      db.select().from(schema.bankDailyBalances).where(eq(schema.bankDailyBalances.userId, userId)),
      // Bank upload batches (Phase 4 of import-modes refactor, 2026-05-25).
      // No encrypted fields — straight pass-through. FKs from
      // bank_transactions.upload_batch_id + bank_daily_balances.upload_batch_id
      // are remapped by the import path's standard FK-remap helper.
      db.select().from(schema.bankUploadBatches).where(eq(schema.bankUploadBatches.userId, userId)),
      db.select().from(schema.budgets).where(eq(schema.budgets.userId, userId)),
      db.select().from(schema.budgetTemplates).where(eq(schema.budgetTemplates.userId, userId)),
      db.select().from(schema.loans).where(eq(schema.loans.userId, userId)),
      db.select().from(schema.goals).where(eq(schema.goals.userId, userId)),
      db.select().from(schema.goalAccounts).where(eq(schema.goalAccounts.userId, userId)),
      db.select().from(schema.snapshots).where(eq(schema.snapshots.userId, userId)),
      db.select().from(schema.targetAllocations).where(eq(schema.targetAllocations.userId, userId)),
      db.select().from(schema.recurringTransactions).where(eq(schema.recurringTransactions.userId, userId)),
      db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId)),
      db.select().from(schema.transactionRules).where(eq(schema.transactionRules.userId, userId)),
      db.select().from(schema.importTemplates).where(eq(schema.importTemplates.userId, userId)),
      db.select().from(schema.fxOverrides).where(eq(schema.fxOverrides.userId, userId)),
      db.select().from(schema.settings).where(eq(schema.settings.userId, userId)),
      db.select().from(schema.contributionRoom).where(eq(schema.contributionRoom.userId, userId)),
    ]);

    // Transaction splits have no userId â€” filter by user's transaction IDs
    // through a subquery: a list of ids hits Postgres's 65,535-value limit.
    const transactionSplits = await db
      .select()
      .from(schema.transactionSplits)
      .where(
        inArray(
          schema.transactionSplits.transactionId,
          db.select({ id: schema.transactions.id }).from(schema.transactions).where(eq(schema.transactions.userId, userId)),
        ),
      );

    // Decrypt text fields so the backup is portable (user can restore into
    // a fresh account with a different DEK). Backup files are downloaded to
    // the user's device; they're responsible for securing them at rest.
    const failures = { count: 0 };
    const portable = (section: PortableSection, rows: Record<string, unknown>[]) =>
      rows.map((row) => toPortableRow(section, dek, row, failures));
    const decryptedBankTransactions = bankTransactions.map((b) =>
      decryptBankLedgerRow(dek, b as Record<string, unknown>, failures)
    );
    // FINLYNQ-120 — bank_upload_batches.filename is now encrypted in-place
    // (v1:/sv1: per encryptionTier). Decrypt to plaintext so the backup is
    // portable across DEKs (mirrors the bank_transactions tier-aware decrypt).
    const decryptedBankUploadBatches = bankUploadBatches.map((b) => {
      const row = b as Record<string, unknown>;
      const tier = String(row.encryptionTier ?? "user");
      return {
        ...row,
        filename: decryptStagingMeta(
          row.filename as string | null,
          tier,
          dek,
        ),
      };
    });

    // FINLYNQ-219: AI guidance notes, decrypted like transactions so the file
    // restores into any account. Without a key they can't be read, so the
    // key is left out and a restore keeps whatever notes the account has.
    const guidanceNotes = dek ? await exportNotes(userId, dek) : undefined;

    const more = await exportMoreSections(userId, dek, failures);

    // Built first: every section adds to `failures`.
    const data: Record<string, unknown> = {
      accounts: portable("accounts", accounts),
      categories: portable("categories", categories),
      transactions: portable("transactions", transactions),
      transactionSplits: portable("transactionSplits", transactionSplits),
      portfolioHoldings: portable("portfolioHoldings", portfolioHoldings),
      bankTransactions: decryptedBankTransactions,
      transactionBankLinks,
      bankDailyBalances: bankDailyBalances.map((a) => ({
        ...a,
        sourceFilenames: readableFilenames(dek, a.sourceFilenames ?? [], failures),
      })),
      bankUploadBatches: decryptedBankUploadBatches,
      budgets,
      budgetTemplates,
      loans: portable("loans", loans),
      goals: portable("goals", goals),
      goalAccounts,
      snapshots: portable("snapshots", snapshots),
      targetAllocations,
      recurringTransactions: portable("recurringTransactions", recurringTransactions),
      subscriptions: portable("subscriptions", subscriptions),
      transactionRules: transactionRules.map((r) => toPortableRule(dek, r as Record<string, unknown>)),
      importTemplates,
      // fxRates is now a global cache (not user-scoped) â€” exported as fxOverrides for the user's pinned rates only.
      fxOverrides: portable("fxOverrides", fxOverrides),
      settings: exportSettings(settingsRows, categories),
      contributionRoom: portable("contributionRoom", contributionRoom),
      ...(guidanceNotes ? { guidanceNotes } : {}),
      ...more.sections,
    };
    // A file the restore would refuse for its size is no backup.
    const leftOut = [...more.leftOut, ...fitToLimit(data)];

    const dateStr = new Date().toISOString().slice(0, 10);
    const backup = {
      version: "1.0",
      exportedAt: new Date().toISOString(),
      appVersion: "3.0",
      decryptFailures: failures.count,
      ...(leftOut.length > 0 ? { leftOut } : {}),
      data,
    };

    const jsonBody = JSON.stringify(backup, null, 2);

    // Optional passphrase-wrap â€” if the caller supplies a ?passphrase=..., we
    // AES-GCM the export body with a PBKDF2-derived key. The file is then
    // self-protecting: losing it to cloud sync or email attachments does not
    // leak content unless the attacker also has the passphrase. Passphrase
    // lives in the request body (POST only) rather than the URL (GET query)
    // so it doesn't end up in Caddy access logs.
    let body: string;
    let filename: string;
    let contentType: string;
    if (request.method === "POST") {
      let passphrase: string | null = null;
      try {
        const parsed = await request.json();
        if (parsed && typeof parsed.passphrase === "string") {
          passphrase = parsed.passphrase;
        }
      } catch {
        // No JSON body â€” fall through to plain export.
      }
      if (passphrase) {
        const strengthError = validatePasswordStrength(passphrase);
        if (strengthError) {
          return NextResponse.json(
            { error: `Backup passphrase too weak: ${strengthError}` },
            { status: 400 }
          );
        }
        body = wrapBackupWithPassphrase(jsonBody, passphrase);
        filename = `finlynq-backup-${dateStr}.pf-encrypted.json`;
        contentType = "application/json";
      } else {
        body = jsonBody;
        filename = `finlynq-backup-${dateStr}.json`;
        contentType = "application/json";
      }
    } else {
      body = jsonBody;
      filename = `finlynq-backup-${dateStr}.json`;
      contentType = "application/json";
    }

    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        ...(leftOut.length > 0 ? { "X-Backup-Left-Out": leftOut.join(",") } : {}),
      },
    });
  } catch (error: unknown) {
    const message = safeErrorMessage(error, "Export failed");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
