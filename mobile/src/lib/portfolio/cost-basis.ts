// Cost-basis method: the wording shared by the Portfolio note and the Cost
// basis screen. Mirrors the web's `components/portfolio/cost-basis-method.tsx`;
// keep the two in sync.
//
// Lots are recorded for everyone on every trade either way. The setting only
// decides which figures are shown, so switching never changes a transaction.
//
// The English lives in the catalog (`portfolioCostBasisLib.*`, byte-identical
// to the web's wording) and is read when called, never at module load.

import { tr } from "../../i18n";
import type { MessageValues } from "../../i18n/icu";
import { formatNumberLocale } from "../../i18n/format";

const L = (key: string, values?: MessageValues): string => tr(`portfolioCostBasisLib.${key}`, values);

export interface CostBasisMethod {
  /** The server's flag: false = simple average, true = lot allocation. */
  enabled: boolean;
  readonly name: string;
  readonly summary: string;
}

function method(enabled: boolean, key: "simple" | "advanced"): CostBasisMethod {
  return {
    enabled,
    get name() {
      return L(`${key}Name`);
    },
    get summary() {
      return L(`${key}Summary`);
    },
  };
}

export const COST_BASIS_METHODS: readonly CostBasisMethod[] = [method(false, "simple"), method(true, "advanced")];

/** The method in a sentence: "Cost basis: simple average". */
export function costBasisNoteLabel(enabled: boolean): string {
  return enabled ? L("noteAdvanced") : L("noteSimple");
}

/** What to say after a switch. `rebuilt` = positions whose lots were just built. */
export function costBasisSavedNote(enabled: boolean, rebuilt?: number): string {
  if (!enabled) return L("savedSimple");
  return rebuilt ? L("savedAdvancedBuilt", { count: rebuilt }) : L("savedAdvanced");
}

/**
 * A warning for positions whose lots do not add up to the shares held, or null
 * when there is nothing to warn about. Only relevant while lots are in use.
 */
export function costBasisMismatchNote(enabled: boolean, mismatched: number): string | null {
  if (!enabled || !(mismatched > 0)) return null;
  return L("mismatch", { count: mismatched });
}

/** One worked example, the same numbers the web shows. */
export const COST_BASIS_EXAMPLE = {
  get setup() {
    return L("exampleSetup");
  },
  rows: [
    {
      get method() {
        return L("simpleName");
      },
      get value() {
        return formatNumberLocale(4000, { maximumFractionDigits: 0 }, () => "4,000");
      },
      get why() {
        return L("exampleSimpleWhy");
      },
    },
    {
      get method() {
        return L("advancedName");
      },
      get value() {
        return formatNumberLocale(5000, { maximumFractionDigits: 0 }, () => "5,000");
      },
      get why() {
        return L("exampleAdvancedWhy");
      },
    },
  ],
} as const;

/** The explanation of the simple method. */
export function costBasisSimpleText(): string {
  return L("simpleText");
}

/** The explanation of advanced lot allocation. */
export function costBasisAdvancedText(): string {
  return L("advancedText");
}

/** What switching does (and does not) change. */
export function costBasisSwitchText(): string {
  return L("switchText");
}
