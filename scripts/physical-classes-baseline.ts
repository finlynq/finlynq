/**
 * Right-to-left guardrail baseline (docs/localization.md).
 *
 * tests/rtl-logical-classes.test.ts fails when a file under src/ uses more
 * direction-specific Tailwind classes (`ml-2`, `text-right`, `border-l`, ...;
 * the list is scripts/rtl-physical-classes.ts) than this map allows. Use the
 * logical forms instead (`ms-2`, `text-end`, `border-s`).
 *
 * The 2026-12-16 codemod (scripts/rtl-codemod.ts) converted all 1,005 of them,
 * so the map is empty. It only ever shrinks: an entry is a file that still has
 * physical classes for a documented reason, with its count. Never add a file
 * to make the test pass; convert the class.
 */
export const PHYSICAL_CLASS_BASELINE: Record<string, number> = {};
