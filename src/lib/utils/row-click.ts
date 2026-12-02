/**
 * Should a click on a table row open the row? (GH #490)
 *
 * The row itself is the click target, but it holds its own controls (checkbox,
 * tag chips, Edit / Duplicate / Split / Delete). A click on one of those, or
 * the click that ends a text selection (someone copying a payee or an amount),
 * must not also open the row. Neither must the second click of a double click:
 * opening may navigate, and twice would leave two history entries.
 */
const CONTROLS = 'a, button, input, select, textarea, label, [role="button"], [data-no-row-click]';

export function opensRow(e: {
  target: EventTarget | null;
  detail: number;
  defaultPrevented: boolean;
}): boolean {
  if (e.defaultPrevented || e.detail > 1) return false;
  if (e.target instanceof Element && e.target.closest(CONTROLS)) return false;
  const selection = typeof window === "undefined" ? null : window.getSelection();
  return !selection || selection.isCollapsed || selection.toString().trim() === "";
}
