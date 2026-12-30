# Localization

Finlynq's signed-in web app and its main public pages can render in more than one language. English is
the source language. Translations: Arabic and Urdu (right to left), French,
Spanish, Brazilian Portuguese, German, Russian, Polish, Turkish, Simplified and
Traditional Chinese, Japanese, Korean, Indonesian, Malay, Filipino, Hindi and
Bengali, all marked "Beta" in the picker until a native speaker has reviewed them. The library is [next-intl](https://next-intl.dev) in its
no-routing mode: URLs inside the app never carry a locale. The translated public
pages do (see [Public pages](#public-pages)).

## The pieces

| What | Where |
|---|---|
| Locale registry (code, native name, direction, Intl tag, font scripts / group / default, Beta flag) | `src/lib/i18n/locales.ts` |
| UI font registry (which scripts each font covers) | `src/lib/fonts/registry.ts` (files in `src/fonts/`) |
| Message catalogs, one per language | `messages/<code>.json` (`en.json` is the source) |
| Which app pages are translated | `src/lib/i18n/scope.ts` (the `(app)` folders minus `/admin`) |
| Which public pages are translated, and their addresses | `src/lib/i18n/site.ts` |
| Locale resolution for a request | `src/i18n/request.ts` |
| Formatting locale for money / numbers / dates | `src/lib/i18n/format-locale.ts`, `src/lib/i18n/format.ts` |
| Browser-side sync (formatting locale, save errors, `<html lang dir>` on client navigation) | `src/components/locale-sync.tsx` |
| Language picker | Settings > Display Preferences (`src/components/settings/language-picker.tsx`) |
| The user's choice | `settings.locale`, written by `PUT /api/settings/locale`, mirrored to the `pf-locale` cookie |

**Locale resolution** (first hit wins): a translated public page takes the
language in its address (`/es/cloud`); any other page outside the app is
English and left to right; then the `pf-locale` cookie; then `Accept-Language`; then English. The cookie mirrors
`settings.locale`: the picker's PUT sets both, and `GET /api/auth/session`
re-sets the cookie when a signed-in user opens the app on a new device.

Out of scope for translation today: the blog, `/vs/*`, about, roadmap,
releases, glossary, terms, privacy, the MCP tool catalog and tool
descriptions, OAuth consent, the password reset page, `/admin/*` and emails.

## Public pages

Four public pages exist in every language: the home page, `/cloud` (sign in
and sign up), `/self-hosted` and `/mcp-guide`. They are listed once, in
`LOCALIZED_SITE_PAGES` (`src/lib/i18n/site.ts`).

- **Addresses.** English keeps its address. Other languages get a lower-case
  prefix: `/es`, `/pt-br/cloud`. `/en/...` and other capitals redirect to the
  one real address; an unknown prefix is a 404.
- **Never redirect by language.** The address decides. A visitor whose browser
  or saved language differs gets a small bar offering the other version, and
  the language menu is on every page. Search engines crawl from one place in
  one language, so a redirect would hide the other versions from them.
- **Search engines** get a canonical per language, `hreflang` links between all
  versions (English is `x-default`), and every version in the sitemap.
- **Into the app.** Signing in, or opening the demo, from a translated page sets
  the `pf-locale` cookie when there is none; choosing a language from the menu
  always sets it. Signing up saves the page's language to the account. Only
  looking at a page sets nothing. The shared demo accounts have no saved
  language of their own (`getUserLocale`), so each visitor keeps theirs.
- **Text** is in `site.*` in the catalogs, sent only to these pages, and
  `siteShared.*`. Unlike the app, a missing translation here **fails** a test:
  a search engine must not index a half-English page.
- **Links to English-only pages** use `SiteLink`, which adds an "EN" label.
- **Sign-in errors** come from the server in English and are matched by exact
  text in `src/lib/auth/sign-in-errors.ts`.
- **The home page** has its own stylesheet, `src/app/landing.css`. Rules per
  language (fonts, letter spacing, headline size) are at the end of it.

**Translating another public page:** add it to `LOCALIZED_SITE_PAGES`, to
`SITE_PAGE_COMPONENTS` (`src/components/site/site-pages.tsx`) and to
`site.meta`; make `src/app/<page>/page.tsx` call `englishSiteRoute` and
`src/app/[locale]/<page>/page.tsx` call `translatedSiteRoute`; put its text in
`site.*` in every language. Tests: `tests/site-languages.test.tsx`,
`tests/sign-in-errors.test.ts`.

## Adding a phrase

1. Add the key to `messages/en.json` under the namespace of the area
   (`nav`, `dashboard`, `transactions`, ...). Keys are typed: `t("x.y")`
   fails the typecheck when `x.y` is not in `en.json`.

   **You don't need to know the other languages.** Add the English only.
   Every other catalog is merged over English when it loads
   (`src/i18n/messages.ts`), so a key a language doesn't have yet shows in
   English there instead of breaking. `npm run i18n:check` lists it as a
   warning ("de: 1 key(s) not translated yet"), not an error, and a
   translator picks it up later (`npm run i18n:check -- --verbose` names the
   keys). If you do speak one of the languages, add that translation too.
2. In a client component: `const t = useTranslations("transactions");`
   then `t("title")`. In a server component: `await getTranslations(...)`.
3. **Counts are ICU plurals, never `n === 1 ? a : b`.** English:
   `"{count, plural, one {# row} other {# rows}}"`. A translation must carry
   every plural form its language has (CLDR, as `Intl.PluralRules` reports
   them; checked): Arabic `zero one two few many other`, Russian and
   Polish `one few many other`, French/Spanish/Portuguese `one many other`,
   German/Turkish/Hindi/Bengali/Urdu/Filipino `one other`,
   Chinese/Japanese/Korean/Indonesian/Malay `other`.
4. Variables are ICU arguments (`"Switch to {currency}?"`); every language
   must use the same arguments (checked).
5. Rich text: `t.rich("key", { b: (chunks) => <b>{chunks}</b> })` with
   `<b>...</b>` in the message. A translation must use the same tags as
   English (checked; only `<br></br>` may be dropped). Write an apostrophe
   before a tag as `’`: a straight one makes ICU print the tag as text.
6. Run `npm run i18n:check`. CI runs it, and `tests/i18n-catalogs.test.ts`
   checks the same. It **fails** on: a problem in `en.json` itself, a key in
   a translation that `en.json` doesn't have (a renamed or deleted English
   key: delete or rename it in every catalog too), invalid ICU, a changed
   `{argument}`, or a plural missing one of its language's forms. It
   **warns** about keys not translated yet.
   Renaming a key: rename it in every catalog in the same change, or the old
   translation becomes an "extra key" error.
7. Once a file has no hardcoded English left, add it to
   `scripts/i18n-converted-files.ts`; `tests/i18n-literal-text.test.ts` then
   stops it regaining any. Mark a deliberate literal with an `i18n-ignore`
   comment on the line (or the line before).

Names the code matches literally (the "Dividends" and "Transfer" categories,
account types stored in the database) stay English in the database; translate
them at display time only.

User-typed text (payees, notes, account and category names) goes inside
`<bdi>` where it is shown, so an English payee in an Arabic page keeps its own
direction. Text fields do this by themselves (`unicode-bidi: plaintext` in
`globals.css`).

## Adding a language

1. Create `messages/<code>.json` (the file name is the code, for example
   `pt-BR.json`) and translate as much as you can: same keys and nesting as
   `en.json`, same `{arguments}`, plurals with the language's CLDR forms.
   Anything left out shows in English.
2. Add one entry to `LOCALES` in `src/lib/i18n/locales.ts`: `code`,
   `nativeName`, `englishName`, `dir` (`"ltr"` or `"rtl"`), `intlTag` (the
   tag `Intl` formats with, for example `"fr-FR"`; add `-u-nu-latn` where the
   language's default digits are not Western, as Arabic, Urdu and Bengali do,
   so amounts read like the bank's), `scripts`, `fontGroup`, `defaultFont`,
   `fontFallback` and `beta: true` (see Fonts below).
3. Fonts: if no font in `src/lib/fonts/registry.ts` covers the new
   language's script, add one under `src/fonts/` the way `src/fonts/README.md`
   describes and register it with the scripts it covers. For a script whose
   fonts are too large to ship (Chinese, Japanese, Korean), set `scripts:
   ["latin"]` and list system fonts in `fontFallback` instead.
4. `npm run i18n:check`.

Nothing else lists languages: the picker, `<html lang dir>`, Accept-Language
negotiation (exact tag first, then the same language: `pt-PT` → `pt-BR`,
`zh-CN` → `zh-Hans`, `zh-TW`/`zh-HK` → `zh-Hant`, and the old tags `tl` →
`fil`, `in` → `id`) and the formatters all read
the registry. Set `beta: false` once a native speaker has reviewed the
translation.

## Numbers, money and dates

- `formatCurrency`, `formatCompactNumber`, `formatFxRate` read the active
  formatting locale. In English they return exactly what they always did
  (`en-CA`; pinned by their tests). In Arabic they use `ar-u-nu-latn`:
  Western digits and the Gregorian calendar.
- Every displayed percentage goes through `formatPercent(value, opts)`
  (`src/lib/currency.ts`; 36.62 means 36.62%): `decimals` or
  `minDecimals`/`maxDecimals`, `signed` (`true` = "+" from 0, `"positive"`
  = only above 0), `grouping`. "36,62 %" in German, "%36,62" in Turkish,
  LTR-isolated in RTL; English equals the old `${x.toFixed(n)}%` strings
  (`tests/format-percent.test.ts`). Never hand-build `${x}%`; a message
  takes the formatted string as its argument, with no literal `%`.
- Display calls that need a date or number in the user's language pass their
  old English tag through `intlTag(...)`:
  `d.toLocaleDateString(intlTag("en-US"), opts)` is `"en-US"` in English and
  the registry tag otherwise; `intlTag(null)` keeps "the browser's locale" in
  English. `src/lib/i18n/format.ts` has the shared helpers
  (`formatDateLocale`, `monthNames`, `weekdayNames`, ...).
- Module-level `Intl` formatters are built before the language is known; build
  them inside the function instead.
- Inputs are unchanged: amount fields stay `.`-decimal (`amountInputValue`),
  which Western digits keep unambiguous.

## Right to left

- `<html dir>` comes from the registry. Layout uses Tailwind's logical
  classes: `ms-/me-/ps-/pe-`, `start-/end-`, `text-start/text-end`,
  `border-s/border-e`, `rounded-s/rounded-e`. `tests/rtl-logical-classes.test.ts`
  fails on a new physical class (`ml-2`, `text-right`, `border-l`, ...) beyond
  `scripts/physical-classes-baseline.ts`, which only shrinks. Centering with
  `left-1/2 -translate-x-1/2` is direction-neutral and stays.
- `cn()` (src/lib/utils.ts) knows that `px-*`, `mx-*`, `inset-x-*` and
  `border-x-*` override the logical side classes, as they did the physical
  ones.
- Money, FX rates and compact numbers carry a left-to-right isolate (Unicode
  LRI ... PDI) in a right-to-left language, so `-$1,234.50` never has its sign
  moved. For anything else that must read left to right (account numbers,
  tickers next to punctuation, hand-built `"-12.5%"`), use `<Ltr>`
  (`src/components/ltr.tsx`) or put it in a `span.tabular-nums`, which
  `globals.css` isolates in rtl.
- Icons that point along the reading direction (chevrons, back/forward
  arrows) mirror in rtl through one rule in `globals.css`, except while
  rotated. Add `rtl-mirror` to mirror another icon.
- Charts keep time running left to right (`.recharts-wrapper` is `ltr`);
  tooltips and legends follow the page.

## Fonts

The UI font picker (Settings > Display Preferences) only offers fonts that
really cover the language on screen. The data:

- **`src/lib/fonts/registry.ts`** lists every UI font with the scripts its
  self-hosted files cover (`latin`, `latin-ext`, `cyrillic`, `arabic`,
  `devanagari`, `bengali`), plus "System UI" (the device's own font,
  offered everywhere), and `madeFor`, its writing system: Arabic, Devanagari
  and Bengali fonts carry Latin letters too but are offered only in their own
  languages. `onlyFor` limits a font to some languages (Noto Nastaliq Urdu is
  Urdu-only).
- **Each language** in `locales.ts` names the `scripts` a font must cover,
  its `fontGroup` and its `defaultFont`. The picker list is
  `fontsForLocale(locale)`, computed, never a per-language list.
- **The choice is stored per group** in `localStorage` `pf-font` as JSON
  (`{"latin":"inter","arabic":"cairo"}`), so switching English → Arabic →
  English keeps both. A stored font that doesn't cover the language falls back
  to the language's default (`resolveFont`), never to a browser fallback. The
  old single-key value is read as the `latin` group's choice.
- **Applying it:** the root layout sets `data-font` on `<html>` to the
  language's default and renders `fontBootScript(locale)`, which swaps in the
  stored choice before first paint; `LocaleSync` re-applies it when client
  navigation changes the language; `globals.css` has one `[data-font]` rule
  per font. `.font-sans` follows the picked font too.
- **Chinese, Japanese, Korean** are not self-hosted (several MB each):
  `scripts: ["latin"]`, the picker chooses the font for Latin letters and
  digits, and `fontFallback` (the device's CJK fonts) follows it. The picker
  says so in a line under it.
- **Page weight:** no picker font is preloaded. A font file downloads only
  when its font is the active one (or drawn in the open picker list, where each
  option shows its name and a sample in its own font) and the page has a
  character in that file's `unicode-range`.
- **Urdu** defaults to IBM Plex Sans Arabic, not Nastaliq: Nastaliq is about
  twice as tall, so in the dense tables and the sidebar it needs line heights
  of 1.7 to 2 and extra room in truncated text (`globals.css` applies both only
  while it is picked). It stays one click away in the picker.
- **Digits:** amount cells (`.tabular-nums`, `[data-value]`) always use Geist
  Mono, whatever the picked font. Every picker font also has equal-width digits
  or a `tnum` feature.

| Languages | Group | Picker (default first) |
|---|---|---|
| English, French, Spanish, Portuguese, German, Indonesian, Malay, Filipino | `latin` | Geist, Inter, IBM Plex Sans, Noto Sans, Source Sans 3, Roboto, Atkinson Hyperlegible, System UI |
| Polish, Turkish | `latin` | the same without Atkinson Hyperlegible (it has no Turkish İ) |
| Russian | `cyrillic` | Geist, Inter, IBM Plex Sans, Noto Sans, Source Sans 3, Roboto, System UI (Atkinson has no Cyrillic) |
| Arabic | `arabic` | IBM Plex Sans Arabic, Noto Sans Arabic, Cairo, Noto Naskh Arabic, System UI |
| Urdu | `urdu` | IBM Plex Sans Arabic, Noto Sans Arabic, Cairo, Noto Naskh Arabic, Noto Nastaliq Urdu, System UI |
| Hindi | `devanagari` | Noto Sans Devanagari, Mukta, System UI |
| Bengali | `bengali` | Noto Sans Bengali, Anek Bangla, System UI |
| Chinese, Japanese, Korean | `cjk` | the English list (Latin letters and digits); characters from the device |

`tests/font-coverage.test.ts` reads each font's woff2 character map and every
catalog's letters: a font that lacks a letter a language uses can't be offered
in it, every language has a self-hosted font for its script (or a
`fontFallback` for letters none covers), and every font has its CSS rule.

## Failed-save messages

`parseSaveError` returns the active language's "unlock your data" and generic
messages. In a language other than English, a response with a known `code`
(`errors.codes.*` in the catalog, for example `transfer_leg_edit_refused`)
shows the translated message; English keeps the server's own text. Server
error text without a known code stays English.

## Text the server writes

Server-built sentences the app shows carry a message key next to their English
text. The pattern is the Action Center (`src/lib/spotlight.ts`): the server keeps its English
`title`/`description` and also sends `text: { title, description }`, each a
message key with `values` (plain ICU arguments) and `money` (amounts the
client formats in the item's currency). The card renders the key in any
language other than English and the server's own text in English, so English
stays byte-identical. Use the same shape for the next server message you
translate; `localizedServerText` (`src/lib/i18n/server-message.ts`) does the
"key outside English, server text in English" choice. Converted this way:
SimpleFIN sync status and the sync summary, ticker advisories, financial-health
details and the net-worth note, loan validation and schedule-CSV errors
(`LoanValidationError.code`), opening-balance errors, bank-row link errors.
Lib helpers that build text in the browser take an optional words argument with
English defaults instead (`describeIncrease`, `rangeLabel`, `budgetCardView`,
`linkSavedToBankRow`). Currency names outside English come from
`Intl.DisplayNames` (`currencyDisplayName`, `src/lib/i18n/currency-name.ts`).
MCP tool output stays English.

## What is translated

The [public pages](#public-pages) above, and every page of the signed-in app
except API docs, `/admin/*` and the backfill run page. `scripts/i18n-converted-files.ts` is the
exact list of files the literal-text gate guards. Still English by design:
release-note bodies and announcements (content), AI chat replies and MCP
output, the Tax page's server recommendations, raw provider/API error text,
names the app stores (starter categories and accounts, "Dividends",
"Transfer"), and CSV export headers.

## Commands

```bash
npm run i18n:check   # catalogs match en.json
npx vitest run tests/i18n-catalogs.test.ts tests/i18n-format.test.ts tests/i18n-literal-text.test.ts tests/rtl-logical-classes.test.ts
npx tsx scripts/rtl-codemod.ts --dry-run   # physical classes left in src/
```

## Corrections from users

Every language marked `beta` shows a note under Settings > General > Language (`settings.language.betaNote`) that links to the **Translation fix** issue form (`.github/ISSUE_TEMPLATE/translation.yml`, label `translation`). Send feedback in the app works too. Apply a correction by editing `messages/<code>.json` and running `npm run i18n:check`.

## Phone app

The phone (`mobile/` on the `mobile-dev` branch) speaks the same 19 languages with the same Beta marking,
and reads and writes the same `settings.locale`, so web and phone stay in one language. Its full guide is
`mobile/docs/localization.md` on `mobile-dev`. What to keep in step from the web side:

- **The language registry is mirrored**, not shared: `mobile/src/i18n/locales.ts` copies `LOCALES` without
  the font data (Metro would have to bundle a file from outside the app). A language added here also needs
  its phone line, catalog and plural rules; the phone's tests compare against a snapshot of this side
  (`mobile/scripts/i18n/snapshot-web.ts`, run from a checkout on `dev`).
- **The phone has its own catalogs** (`mobile/src/i18n/messages/`), and takes this side's translation word for
  word wherever the English is the same. A corrected translation here can be carried over by rerunning the reuse
  step described in the phone guide.
- **Formatting matches this side** in every language (money, percentages, digits), pinned against the same
  snapshot; English stays byte-identical to the phone's own older output.
- **The bank-feed sync status codes** (`serverMessages.simplefinSync.*`) are shown with the same keys on the
  phone; a new code needs a phone key too.
- **Dark styles** (Black / Dim / Midnight) use this side's surface tokens converted to hex; a change to the
  `.dark[data-dark-style]` tokens needs the phone's `DARK_STYLE_SURFACES` updated (its test fails otherwise
  once the snapshot is rerun).
