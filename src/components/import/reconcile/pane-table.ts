/**
 * Table classes shared by the two-pane views (Reconcile and Staging).
 *
 * Rows have a FIXED height on both sides: cells carry no vertical padding of
 * their own, so a row with buttons is exactly as tall as one without and the
 * two lists stay level. Put nothing taller than the height in a row, and never
 * let a cell wrap.
 */

/** One line of text per row (Reconcile). */
export const PANE_ROW = "h-11 [&>td]:h-11 [&>td]:py-0";
/** Payee over its type and status badges (Staging). */
export const PANE_ROW_TWO_LINE = "h-12 [&>td]:h-12 [&>td]:py-0";
/** The cell that takes whatever width the other columns leave, and shortens. */
export const PANE_FLEX_CELL = "w-full max-w-0 truncate";
