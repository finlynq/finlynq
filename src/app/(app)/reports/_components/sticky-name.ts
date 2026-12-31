/**
 * Classes that keep a report table's name column in place while its period
 * columns scroll sideways (feedback #39). `start-*` follows the reading
 * direction, so in Arabic and Urdu the names stay on the right.
 *
 * The figures slide UNDER these cells, so each needs an opaque background.
 * Report rows are tinted with a see-through `bg-muted/N`; the matching mix over
 * the card colour looks the same and hides what is behind it, in every theme.
 * Hover tints need `group/row` (REPORT_ROW) on the row.
 *
 * On a phone a long name wraps instead of taking the whole width.
 */
export const REPORT_ROW = "group/row";

const FROZEN = "sticky z-10 transition-colors";
const NAME = `${FROZEN} max-sm:min-w-[110px] max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere]`;

/** The narrow open/close column before the name: exactly 2rem, the offset of the name after it. */
export const STICKY_TOGGLE = `${FROZEN} start-0 w-8 min-w-8 max-w-8 pe-0`;
/** The name column, first in its table. */
export const STICKY_NAME = `${NAME} start-0`;
/** The name column after a STICKY_TOGGLE column. */
export const STICKY_NAME_AFTER_TOGGLE = `${NAME} start-8`;

/** Backgrounds, by the tint of the row the cell sits in. */
export const STICKY_TINT = {
  /** `hover:bg-muted/50`, the table default: header and plain rows. */
  plain: "bg-card group-hover/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))]",
  /** `hover:bg-muted/30` */
  row: "bg-card group-hover/row:bg-[color-mix(in_srgb,var(--muted)_30%,var(--card))]",
  /** `bg-muted/10 hover:bg-muted/20`: a category inside an open group. */
  nested:
    "bg-[color-mix(in_srgb,var(--muted)_10%,var(--card))] group-hover/row:bg-[color-mix(in_srgb,var(--muted)_20%,var(--card))]",
  /** `bg-muted/40`: the totals row. */
  total: "bg-[color-mix(in_srgb,var(--muted)_40%,var(--card))]",
} as const;
