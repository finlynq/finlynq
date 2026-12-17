import { z } from "zod";
import { isKnownCurrencyCode } from "@/lib/fx/supported-currencies";

export const UNKNOWN_CURRENCY_MESSAGE = "Unknown currency code. Use an ISO code such as USD, EUR or EGP.";

/**
 * A currency a user picks for a new record: trimmed, upper-cased, and a real
 * code (`isKnownCurrencyCode`). Before this, account create took any string,
 * so a typo ("EGY") was stored and then sent to the FX provider on every load.
 */
export const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isKnownCurrencyCode, { message: UNKNOWN_CURRENCY_MESSAGE });
