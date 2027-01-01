/**
 * What a backup does with every table that holds a user's data.
 *
 * A table is either a section of the file, or it is left out on purpose with
 * the reason written here. `tests/backup-table-coverage.test.ts` fails when a
 * table with a `user_id` (or hanging off one) is missing from this list, so a
 * new table can't be forgotten: the settings page tells people the file holds
 * all their data.
 *
 * Adding a table: put it in `more-sections.ts` (export and restore read that
 * list) and give it a `section` here, or say why it stays out.
 */

export type BackupDisposition = { section: string } | { leftOut: string };

const own = (section: string): BackupDisposition => ({ section });
const leftOut = (reason: string): BackupDisposition => ({ leftOut: reason });

/** Keyed by the table's name in `schema-pg.ts`. */
export const BACKUP_TABLES: Record<string, BackupDisposition> = {
  // ── In the file ──
  accounts: own("accounts"),
  accountLogos: own("accountLogos"),
  bankDailyBalances: own("bankDailyBalances"),
  bankTransactions: own("bankTransactions"),
  bankUploadBatches: own("bankUploadBatches"),
  budgetCarryoverSets: own("budgetCarryoverSets"),
  budgetGroupAmounts: own("budgetGroupAmounts"),
  budgetLineSettings: own("budgetLineSettings"),
  budgetRules: own("budgetRules"),
  budgets: own("budgets"),
  budgetTemplates: own("budgetTemplates"),
  budgetValueAmounts: own("budgetValueAmounts"),
  categories: own("categories"),
  categoryAttributeAssignments: own("categoryAttributeAssignments"),
  categoryAttributes: own("categoryAttributes"),
  categoryAttributeValues: own("categoryAttributeValues"),
  contributionRoom: own("contributionRoom"),
  customSecurityPrices: own("customSecurityPrices"),
  emailImportRules: own("emailImportRules"),
  forecastScenarios: own("forecastScenarios"),
  forecastSnapshots: own("forecastSnapshots"),
  fxOverrides: own("fxOverrides"),
  goalAccounts: own("goalAccounts"),
  goals: own("goals"),
  holdingLotClosures: own("holdingLotClosures"),
  holdingLots: own("holdingLots"),
  importTemplates: own("importTemplates"),
  loans: own("loans"),
  payeeLogos: own("payeeLogos"),
  payees: own("payees"),
  portfolioHoldings: own("portfolioHoldings"),
  portfolioLotsStatus: own("portfolioLotsStatus"),
  recurringTransactions: own("recurringTransactions"),
  savedViews: own("savedViews"),
  securities: own("securities"),
  settings: own("settings"),
  snapshots: own("snapshots"),
  subscriptionDismissals: own("subscriptionDismissals"),
  subscriptions: own("subscriptions"),
  targetAllocations: own("targetAllocations"),
  transactionBankLinks: own("transactionBankLinks"),
  transactionReconciliationFlags: own("transactionReconciliationFlags"),
  transactionRules: own("transactionRules"),
  transactions: own("transactions"),
  transactionSplits: own("transactionSplits"),
  txCurrencyAudit: own("txCurrencyAudit"),
  userGuidanceNotes: own("guidanceNotes"),

  // ── Worked out again from what is in the file ──
  holdingAccounts: leftOut("rebuilt from the holdings and their trades"),
  portfolioCashSnapshotDirty: leftOut("balance history bookkeeping, rebuilt"),
  portfolioCashSnapshotMeta: leftOut("balance history bookkeeping, rebuilt"),
  portfolioSnapshotDirty: leftOut("balance history bookkeeping, rebuilt"),
  portfolioSnapshots: leftOut("balance history, rebuilt from the trades and prices"),
  reportingRecomputeStatus: leftOut("progress of a recalculation"),

  // ── Waiting or undoable work about the rows being replaced: cleared ──
  backfillAudit: leftOut("undo data for a repair of the replaced trades; cleared"),
  backfillProposals: leftOut("undo data for a repair of the replaced trades; cleared"),
  backfillRuns: leftOut("undo data for a repair of the replaced trades; cleared"),
  notifications: leftOut("alerts about the replaced rows; cleared"),
  portfolioLegacyRealizedGainSnapshot: leftOut("one-off comparison figures for the replaced holdings; cleared"),
  stagedImports: leftOut("statement files waiting for approval; cleared, import them again"),
  stagedTransactions: leftOut("statement files waiting for approval; cleared, import them again"),

  // ── Refilled by the next bank sync ──
  simplefinHoldingSnapshots: leftOut("daily copy from the bank feed"),
  simplefinPendingTransactions: leftOut("daily copy from the bank feed"),

  // ── History of edits: starts again after a restore ──
  forecastScenarioRevisions: leftOut("earlier versions of a scenario; the current one is in the file"),
  userGuidanceNoteRevisions: leftOut("earlier versions of a note; the current one is in the file"),

  // ── About the account, not the money: sign-in, keys, messages ──
  announcementReads: leftOut("which announcements were read"),
  emailInbox: leftOut("received emails, deleted after a few days anyway"),
  feedback: leftOut("messages to the maintainer, kept outside the user's data"),
  feedbackMessages: leftOut("messages to the maintainer, kept outside the user's data"),
  mcpIdempotencyKeys: leftOut("short-lived record of repeated requests"),
  mfaRecoveryCodes: leftOut("sign-in secret of this account"),
  oauthAccessTokens: leftOut("sign-in secret of this account"),
  oauthAuthorizationCodes: leftOut("sign-in secret of this account"),
  passkeyDevices: leftOut("sign-in secret of this account"),
  passwordResetTokens: leftOut("sign-in secret of this account"),
  userPasskeys: leftOut("sign-in secret of this account"),
  userPromptAcks: leftOut("which questions this account already answered"),
  webhookDeliveries: leftOut("log of calls to a webhook"),
  webhooks: leftOut("holds a signing secret"),
};
