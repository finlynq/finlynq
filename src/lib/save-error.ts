/**
 * parseSaveError — client-side helper for turning a failed mutating-fetch
 * `Response` into a user-facing message (FINLYNQ-142).
 *
 * Money pages (goals/budgets/subscriptions) historically had ZERO `res.ok`
 * checks, so a failed save silently closed the dialog and discarded input.
 * This helper centralizes the two cases the UI must distinguish:
 *
 *   - **423 Locked** — `requireEncryption` refused because the session has
 *     no DEK. This is NOT a generic failure; the user just needs to unlock
 *     their data (sign in again). Always surfaces the dedicated message so
 *     callers never bury it under a generic "save failed".
 *   - **everything else** — prefer the server's parsed `{ error }` / `{ message }`
 *     body, falling back to the caller-supplied generic message.
 *
 * The caller owns keeping the dialog open + rendering the returned string.
 *
 * Localization (docs/localization.md): `<LocaleSync>` registers the active
 * language's versions of these messages with `setSaveErrorMessages`. In a
 * language other than English, a response carrying a known `code` shows the
 * translated message for that code instead of the server's English `error`
 * text (catalog `errors.codes.*`). English is unchanged: server text first.
 */

export const DEK_LOCKED_MESSAGE = "Unlock your data to make changes";
export const GENERIC_SAVE_ERROR = "Something went wrong. Please try again.";

interface SaveErrorMessages {
  dekLocked: string;
  generic: string;
  /** Translated message per API error `code`; empty in English. */
  codes: Record<string, string>;
}

let messages: SaveErrorMessages = { dekLocked: DEK_LOCKED_MESSAGE, generic: GENERIC_SAVE_ERROR, codes: {} };

/** Set by <LocaleSync> for the active language. `null` restores English. */
export function setSaveErrorMessages(next: SaveErrorMessages | null): void {
  if (typeof window === "undefined") return; // per-browser state; never on the server
  messages = next ?? { dekLocked: DEK_LOCKED_MESSAGE, generic: GENERIC_SAVE_ERROR, codes: {} };
}

/** The active language's "unlock your data" message. */
export function dekLockedMessage(): string {
  return messages.dekLocked;
}

export async function parseSaveError(res: Response, fallback?: string): Promise<string> {
  // 423 = requireEncryption refused (no DEK). Never a generic failure.
  if (res.status === 423) return messages.dekLocked;
  const body = await res.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code : null;
  if (code && messages.codes[code]) return messages.codes[code];
  return body?.error || body?.message || fallback || messages.generic;
}
