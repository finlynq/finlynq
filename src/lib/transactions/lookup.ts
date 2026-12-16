/**
 * GH #494 phase one: "Look it up" for an unfamiliar transaction.
 *
 * Opens a web search for the payee text in a new tab. Nothing is sent from our
 * server and no AI runs: the browser goes straight to the search engine, with
 * the payee text only (never the amount, account, date or any number that
 * looks like a card or reference number). Client-safe, no imports.
 */

/** Payment-processor prefixes that hide the real merchant name ("SQ *", "TST*", "PAYPAL *"). */
const PROCESSOR_PREFIX =
  /^(?:SQ|SQU|TST|PAYPAL|PP|SP|PY|IC|IN|GOOGLE|APL|APPLE PAY|AMZN MKTP|STRIPE|ZETTLE|IZ|SUMUP|CKO|PMT|POS|DEBIT|PURCHASE|CHECKCARD|VISA|MC)\s*[*#+]\s*/i;

/** Bank wording in front of the merchant ("POS ", "DEBIT CARD PURCHASE "). */
const BANK_WORD_PREFIX = /^(?:(?:POS|DEBIT|DEBIT CARD|CHECKCARD|CHECK CARD|VISA DEBIT)\s+)?(?:PURCHASE\s+)?(?:POS\s+)?(?=\S)/i;

/** The search engine "Look it up" opens. DuckDuckGo: no account, no tracking of the query. */
export const LOOKUP_SEARCH_BASE = "https://duckduckgo.com/?q=";

/**
 * The payee text worth searching for: processor prefixes dropped, long digit
 * runs (card, reference or terminal numbers) removed, phone numbers kept
 * (they identify a merchant well), whitespace collapsed. Empty when nothing
 * useful is left.
 */
export function lookupQuery(payee: string | null | undefined): string {
  let s = (payee ?? "").trim();
  // A descriptor can stack two prefixes ("POS SQ *CAFE"); strip up to three.
  for (let i = 0; i < 3; i++) {
    const next = s.replace(BANK_WORD_PREFIX, "").replace(PROCESSOR_PREFIX, "");
    if (next === s) break;
    s = next;
  }
  s = s
    // Masked card numbers ("XXXX1234", "****1234").
    .replace(/[X*]{2,}\d{2,}/gi, " ")
    // A bare run of 6+ digits is a reference or terminal number. A phone
    // number written with separators (888-555-0100) has no such run.
    .replace(/(^|[^\d-])\d{6,}(?=$|[^\d-])/g, "$1 ")
    // Store numbers like "#1234".
    .replace(/#\s*\d+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Nothing but punctuation/digits left: not worth a search.
  return /[a-z]/i.test(s) ? s : "";
}

/** The search URL for a payee, or null when there is nothing to search for. */
export function lookupUrl(payee: string | null | undefined): string | null {
  const q = lookupQuery(payee);
  return q ? LOOKUP_SEARCH_BASE + encodeURIComponent(q) : null;
}
