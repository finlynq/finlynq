# Phone app localization

The phone speaks the web's 19 languages (English + 18 marked Beta), with Arabic and Urdu right to left.
The web's guide is `pf-app/docs/localization.md`; this page is what is different on the phone.

## The pieces

| Piece | Where | Notes |
|---|---|---|
| Language registry | `src/i18n/locales.ts` | **Mirrors** the web's `src/lib/i18n/locales.ts` (code, names, direction, Intl tag, Beta) without the font data. Pinned against the web by `src/__tests__/i18nCore.test.ts`. |
| Catalogs | `src/i18n/messages/<code>.json` | The phone's own (its screens differ), reusing the web's translation word for word wherever the English is the same. Bundled statically through `src/i18n/catalogs.ts`. |
| Runtime | `src/i18n/index.tsx` | `useT(namespace)` in components, `tr(key, values)` in plain code. A missing key shows English, then the key. |
| ICU | `src/i18n/icu.ts` | Arguments, `plural` (`=n`, `#`), `select`, quoting. Hermes has no `Intl.PluralRules`, so plural categories come from `src/i18n/plural.ts` (CLDR rules for the 19 languages, checked against Node's ICU). |
| Formatting | `src/lib/format.ts`, `src/i18n/format.ts` | `formatCurrency` & co. read the active language; English is byte-identical to before. |
| Language source | `src/i18n/LocaleSync.tsx`, `index.tsx` | `settings.locale` (GET/PUT `/api/settings/locale`) once signed in; before that, or when the account has no choice, the device language (exact tag, then same language, then English). The choice is cached on the device (`pf_locale`) so the next launch opens in it. |
| Picker | `src/components/LanguageSettings.tsx` | Settings → Language: native names, Beta badges, the web's Beta note and "report a translation" link. Saving writes the account's setting, so web and phone stay in one language. |

## Adding a language

Same as the web: one catalog (`src/i18n/messages/<code>.json`) + one line in `LOCALES` (keep it equal to
the web's line; the mirror test fails otherwise) + `CATALOGS` in `src/i18n/catalogs.ts` + the code in
`app.json` `ios.infoPlist.CFBundleLocalizations` (pinned) + a qualifier in
`scripts/i18n/android-widget-strings.js` (pinned) + plural rules in `src/i18n/plural.ts` (pinned against
Node) + compact units (`node scripts/i18n/compact-units.js`).

## Adding a phrase

English only, in `src/i18n/messages/en.json`; a missing translation shows English. Counts are ICU
plurals. `node scripts/i18n/web-reuse.js <pf-app checkout> --write` fills missing keys with the web's
translation where the English is word for word the same (it never overwrites). The gates:

- `node scripts/i18n/check.js`: the web's catalog check (`catalog-check.js` is the web's
  `src/lib/i18n/catalog-check.ts` compiled to JS): an untranslated key is a warning; extra keys, broken
  ICU, placeholders that differ from English and plurals missing a CLDR form of the language fail.
- `src/__tests__/i18nGates.test.ts` (in the Mobile CI workflow): the catalog check, **no hardcoded English
  in `src/`** (`scripts/i18n/literal-text.js`; a line that is not UI text carries `// i18n-ignore: <why>`),
  and **no physical left/right styles** (`scripts/i18n/physical-styles.js` against
  `physical-styles-baseline.json`, which only shrinks and is empty today; SVG geometry and data fields
  named `left`/`right` carry `// rtl-ignore: <why>`). The checks run in a child node process because
  loading the TypeScript compiler through jest's transformer takes minutes.

## Numbers, money and dates (what Hermes gives)

Hermes has `Intl.NumberFormat`, `Intl.DateTimeFormat`, `Intl.Collator` and the `toLocale*` methods (backed
by ICU on Android and Foundation on iOS). It has **no** `Intl.PluralRules`, `RelativeTimeFormat`,
`ListFormat` or `DisplayNames`. So:

- Plurals: own CLDR rules (`plural.ts`).
- Digits are always Western: the Intl tags carry `-u-nu-latn` where needed and every localized result
  goes through `latinDigits()` as a safety net (phones differ).
- Compact amounts ("1.5 lakh", "4万", "2,5 Mio. €"): a table generated from Node's ICU
  (`COMPACT_UNITS`, `scripts/i18n/compact-units.js`), not `notation: "compact"`.
- Currency names: a table generated from Node's `Intl.DisplayNames` (`src/i18n/currency-names.json`).
- Money: `formatCurrency` keeps its decimals TABLE (`CURRENCY_DECIMALS`) and English output; other
  languages format like the web (`src/__tests__/fixtures/web-i18n.json` holds the web's own output for
  every language, written by `scripts/i18n/snapshot-web.ts`; rerun it from a pf-app checkout on `dev`
  when the web's formatters or registry change).
- Right to left, amounts are wrapped in LTR isolates (U+2066/2069) like the web.

## Right to left

`I18nManager.allowRTL / forceRTL / swapLeftAndRightInRTL(true)`, then a restart: `I18nManager.isRTL` is fixed
at launch. Choosing a language of the other direction shows "Restart needed" and reloads the app
(`expo-updates` `reloadAsync`, which works with updates disabled; `DevSettings.reload` in development).
Styles use start/end only; directional icons (back, chevrons) mirror; text chevrons come from
`rowChevron()` / `backChevron()` and arrows from `flowArrow()`; charts set `direction: "ltr"` so time runs
left to right. The app has no swipe actions.

## Fonts

None bundled (app size unchanged): the phone uses system fonts, which cover Arabic, Urdu, Devanagari,
Bengali and CJK on current Android and iOS (the render harness showed no missing-glyph boxes; a device
check is still worth doing for Urdu, where the OS picks its own Nastaliq or Naskh face).

## Home-screen widgets

The app writes the widgets' words into the snapshot in its language (`language`: labels, "N days left"
for every count, direction; each upcoming row also carries its weekday and date), so the widgets read like
the app, not the phone, and lay out right to left in Arabic and Urdu (`setLayoutDirection` on Android,
`.environment(\.layoutDirection)` on iOS). Without a snapshot they fall back to their built-in strings:
on Android `res/values-*/strings.xml`, generated from the catalogs
(`node scripts/i18n/android-widget-strings.js --write`, pinned), which also translate the widget gallery;
on iOS English (the gallery names are fixed when the extension loads). The Android render check draws
`ar`, `ur` and `hi` scenarios from `widget-snapshot.<code>.sample.json` (regenerate with
`UPDATE_WIDGET_SAMPLES=1 npx jest src/__tests__/widgets.test.tsx`). Widgets keep their own colours and do
not follow the dark style.

## Dark style

Black (default) / Dim gray / Midnight blue in Settings, dark theme only, stored on the device
(`pf_dark_style`). Only surfaces change; the values are the web's OKLCH tokens converted to hex
(`DARK_STYLE_SURFACES`, pinned by `i18nCore.test.ts` against the web's `globals.css`). The tab bar follows the
style in dark (it is the web's sidebar colour); in light it stays near-black.

## What stays English

Server error text the phone shows as received (`res.error`), MCP output, SimpleFIN's per-account messages,
user data (names, payees, categories, account groups), category names the server creates ("Dividends"),
log messages, brand and product names, currency codes and tickers. Bank-feed sync status codes are
translated (`serverMessages.simplefinSync.*`, same keys as the web).
