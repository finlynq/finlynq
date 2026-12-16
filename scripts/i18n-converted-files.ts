/**
 * Files whose user-visible text is fully in messages/*.json
 * (docs/localization.md). tests/i18n-literal-text.test.ts fails if any of them
 * regains hardcoded English JSX text or a hardcoded placeholder / title /
 * aria-label (scripts/i18n-literal-text.ts). Add a file here once you've
 * moved its strings into the catalog; never remove one to make the test pass.
 * Paths are relative to the repo root.
 */
export const I18N_CONVERTED_FILES: string[] = [
  "src/components/settings/language-picker.tsx",
];
