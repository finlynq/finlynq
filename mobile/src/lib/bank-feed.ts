// Bank feed (SimpleFIN) wording for BankFeedScreen. Pure, so the screen only
// renders what these return. The text comes from the catalog (`bankFeedLib.*`)
// at call time, so it follows the active language.
//
// Mobile syncs the accounts already linked on the web (POST .../sync with no
// choices). A bank account that is not linked yet comes back in
// `skippedNoChoice` and is pointed at the web, where the Create / Link choice
// lives. The problem list and its explanation mirror the web page's
// `SyncProblems` (src/app/(app)/settings/bank-feeds/page.tsx): keep in sync.
import type {
  SimplefinStagedResult,
  SimplefinStatus,
  SimplefinSyncResult,
  SimplefinSyncStatus,
} from "../../../shared/types";
import { localizedServerText, tr } from "../i18n";
import { formatDateLocale, formatTimeLocale, monthNames } from "../i18n/format";

export const SIMPLEFIN_BRIDGE_URL = "https://beta-bridge.simplefin.org/";

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * A sync time in the phone's local time: "today, 5:17 PM", "yesterday, 9:02 AM",
 * "Oct 28, 5:17 PM", or with the year when it is not this year. Built by hand
 * in English (like DateField's label) so it reads the same on every phone;
 * other languages use Intl.
 */
export function syncTimeLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const time = formatTimeLocale(d, { hour: "numeric", minute: "2-digit" }, (x) => {
    const h = x.getHours();
    return `${h % 12 === 0 ? 12 : h % 12}:${String(x.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  });
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(d, now)) return tr("bankFeedLib.todayAt", { time });
  if (sameDay(d, yesterday)) return tr("bankFeedLib.yesterdayAt", { time });
  const day =
    d.getFullYear() === now.getFullYear()
      ? formatDateLocale(d, { month: "short", day: "numeric" }, (x) => `${monthNames("short")[x.getMonth()]} ${x.getDate()}`)
      : formatDateLocale(
          d,
          { year: "numeric", month: "short", day: "numeric" },
          (x) => `${monthNames("short")[x.getMonth()]} ${x.getDate()}, ${x.getFullYear()}`,
        );
  return tr("bankFeedLib.dayAt", { day, time });
}

function later(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return new Date(b).getTime() > new Date(a).getTime() ? b : a;
}

/**
 * When the feed last reached the bank data: the later of the last time rows
 * were staged and the last sync that ran (fully or with problems). A sync that
 * found nothing new still counts, unlike the web page's "Last synced".
 */
export function lastSyncedAt(status: SimplefinStatus): string | null {
  const ran = status.lastSync && (status.lastSync.ok || status.lastSync.partial) ? status.lastSync.at : null;
  return later(status.lastSyncAt, ran);
}

export function lastSyncLine(status: SimplefinStatus, now: Date = new Date()): string {
  const at = lastSyncedAt(status);
  return at ? tr("bankFeedLib.lastSynced", { when: syncTimeLabel(at, now) }) : tr("bankFeedLib.notSyncedYet");
}

/**
 * The stored sync message in the active language. The server keeps a code +
 * number next to its English message (`serverMessages.simplefinSync.<code>`,
 * the same keys the web uses); English shows the message as stored, other
 * languages rebuild it, and an unknown code falls back to the English text.
 */
export function syncStatusMessage(lastSync: SimplefinSyncStatus): string | undefined {
  const s = lastSync;
  if (!s.message) return s.message;
  return localizedServerText(s.message, s.code && `serverMessages.simplefinSync.${s.code}`, { count: s.count ?? 0 });
}

/** The note shown when the last sync failed or reported problems, else null. */
export function lastSyncProblemNote(
  lastSync: SimplefinSyncStatus | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!lastSync || lastSync.ok) return null;
  const lead = tr("bankFeedLib.problemLead", {
    trigger: lastSync.trigger === "auto" ? "auto" : "manual",
    outcome: lastSync.partial ? "partial" : "failed",
    when: syncTimeLabel(lastSync.at, now),
  });
  const msg = syncStatusMessage(lastSync);
  const message = msg ? ` ${msg}` : "";
  const next = lastSync.partial ? tr("bankFeedLib.syncNowToSee") : tr("bankFeedLib.syncNowToRetry");
  return `${lead}${message} ${next}`;
}

export function problemsHeading(count: number): string {
  return tr("bankFeedLib.problemsHeading", { count });
}

/** Where to go next for one account's rows. */
export type SyncTarget =
  | { screen: "StagedImport"; id: string; title: string; label: string }
  | { screen: "Inbox"; accountId: number; label: string };

export interface SyncAccountLine {
  accountId: number;
  accountName: string;
  text: string;
  target: SyncTarget | null;
}

/** What the sync did for one account, and where its new rows are waiting. */
export function syncAccountLine(s: SimplefinStagedResult): SyncAccountLine {
  const base = { accountId: s.accountId, accountName: s.accountName };
  const dupes = s.duplicateCount > 0 ? ` · ${tr("bankFeedLib.alreadyIn", { count: s.duplicateCount })}` : "";
  const swept =
    (s.sweptStaleRows ?? 0) > 0 ? ` · ${tr("bankFeedLib.sweptRows", { count: s.sweptStaleRows ?? 0 })}` : "";
  const reconcile: SyncTarget = { screen: "Inbox", accountId: s.accountId, label: tr("bankFeedLib.reconcile") };

  if (s.newCount === 0) return { ...base, text: `${tr("bankFeedLib.nothingNew")}${dupes}${swept}`, target: null };

  const count = s.newCount;
  if (s.stage === "pending") {
    return {
      ...base,
      text: `${tr("bankFeedLib.newWaitingReview", { count })}${dupes}`,
      target: { screen: "StagedImport", id: s.stagedImportId, title: s.accountName, label: tr("bankFeedLib.review") },
    };
  }
  if (s.stage === "loaded") {
    return { ...base, text: `${tr("bankFeedLib.newReadyReconcile", { count })}${dupes}`, target: reconcile };
  }
  // auto: the account's rules recorded what they matched; the rest wait in Reconcile.
  const left = Math.max(0, s.newCount - s.recorded);
  if (left === 0) return { ...base, text: `${tr("bankFeedLib.newAllRecorded", { count })}${dupes}${swept}`, target: null };
  const text =
    s.recorded > 0
      ? tr("bankFeedLib.newSomeRecorded", { count, recorded: s.recorded, remaining: left })
      : tr("bankFeedLib.newToCategorize", { count, remaining: left });
  return {
    ...base,
    text: `${text}${dupes}${swept}`,
    target: reconcile,
  };
}

export interface SyncSummary {
  headline: string;
  accounts: SyncAccountLine[];
  /** Bank accounts with nothing imported because they are not linked yet. */
  newAccounts: string | null;
  pendingNote: string | null;
  problems: string[];
}

export function summarizeSync(result: SimplefinSyncResult): SyncSummary {
  const staged = Array.isArray(result.staged) ? result.staged : [];
  const skipped = Array.isArray(result.skippedNoChoice) ? result.skippedNoChoice : [];
  const total = staged.reduce((n, s) => n + s.newCount, 0);
  const headline = total > 0 ? tr("bankFeedLib.headlineNew", { count: total }) : tr("bankFeedLib.headlineNothing");
  const newAccounts =
    skipped.length === 0
      ? null
      : tr("bankFeedLib.notLinked", { count: skipped.length, names: skipped.map((s) => s.name).join(", ") });
  const pending = result.skippedPending ?? 0;
  const pendingNote = pending > 0 ? tr("bankFeedLib.pendingLeftOut", { count: pending }) : null;
  return {
    headline,
    accounts: staged.map(syncAccountLine),
    newAccounts,
    pendingNote,
    problems: Array.isArray(result.errors) ? result.errors : [],
  };
}
