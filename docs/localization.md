# Localization

Finlynq's signed-in web app can render in more than one language. English is
the source language; Arabic is the first translation and the first
right-to-left one. The library is [next-intl](https://next-intl.dev) in its
no-routing mode: URLs never carry a locale.

## The pieces

| What | Where |
|---|---|
| Locale registry (code, native name, direction, Intl tag, font) | `src/lib/i18n/locales.ts` |
| Message catalogs, one per language | `messages/<code>.json` (`en.json` is the source) |
| Which pages are translated | `src/lib/i18n/scope.ts` (the `(app)` folders minus `/admin`) |
| Locale resolution for a request | `src/i18n/request.ts` |
| Formatting locale for money / numbers / dates | `src/lib/i18n/format-locale.ts`, `src/lib/i18n/format.ts` |
| Browser-side sync (formatting locale, save errors, `<html lang dir>` on client navigation) | `src/components/locale-sync.tsx` |
| Language picker | Settings > Display Preferences (`src/components/settings/language-picker.tsx`) |
| The user's choice | `settings.locale`, written by `PUT /api/settings/locale`, mirrored to the `pf-locale` cookie |

**Locale resolution** (first hit wins): a page outside the app (marketing,
sign-in, OAuth consent, admin) is always English and left to right; then the
`pf-locale` cookie; then `Accept-Language`; then English. The cookie mirrors
`settings.locale`: the picker's PUT sets both, and `GET /api/auth/session`
re-sets the cookie when a signed-in user opens the app on a new device.

Out of scope for translation today: marketing, blog and `/vs/*` pages, MCP
tool descriptions and guides, `/admin/*`, emails, and the mobile app. The
catalogs live at the repo root so the mobile app can read them later.

## Adding a phrase

1. Add the key to `messages/en.json` under the namespace of the area
   (`nav`, `dashboard`, `transactions`, ...), and the translation to every
   other `messages/<code>.json` at the same key. Keys are typed: `t("x.y")`
   fails the typecheck when `x.y` is not in `en.json`.
2. In a client component: `const t = useTranslations("transactions");`
   then `t("title")`. In a server component: `await getTranslations(...)`.
3. **Counts are ICU plurals, never `n === 1 ? a : b`.** English:
   `"{count, plural, one {# row} other {# rows}}"`. Arabic has six forms
   and needs all of them: `zero`, `one`, `two`, `few`, `many`, `other`.
4. Variables are ICU arguments (`"Switch to {currency}?"`); every language
   must use the same arguments (checked).
5. Rich text: `t.rich("key", { b: (chunks) => <b>{chunks}</b> })` with
   `<b>...</b>` in the message.
6. Run `npm run i18n:check`. CI runs it, and `tests/i18n-catalogs.test.ts`
   checks the same: same keys in every catalog, valid ICU, same arguments,
   every plural has `other`, and Arabic plurals have all six forms.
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

1. Copy `messages/en.json` to `messages/<code>.json` and translate every value
   (keep the keys and the `{arguments}`; plurals use the language's CLDR
   categories).
2. Add one entry to `LOCALES` in `src/lib/i18n/locales.ts`: `code`,
   `nativeName`, `englishName`, `dir` (`"ltr"` or `"rtl"`), `intlTag` (the
   tag `Intl` formats with, for example `"fr-FR"`, or `"ar-u-nu-latn"` for
   Arabic with Western digits), and `font`.
3. `font` is `null` when the picker fonts (Geist, Inter, ...) cover the
   script (Latin, Cyrillic, Greek, Vietnamese). For another script, add a
   self-hosted font under `src/fonts/` the way `src/fonts/README.md`
   describes and name its CSS variable here.
4. `npm run i18n:check`.

Nothing else lists languages: the picker, `<html lang dir>`, Accept-Language
negotiation and the formatters all read the registry.

## Numbers, money and dates

- `formatCurrency`, `formatCompactNumber`, `formatFxRate` read the active
  formatting locale. In English they return exactly what they always did
  (`en-CA`; pinned by their tests). In Arabic they use `ar-u-nu-latn`:
  Western digits and the Gregorian calendar.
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
- Arabic uses IBM Plex Sans Arabic (`src/fonts/ibm-plex-sans-arabic`); the
  layout sets `--font-locale` and `data-locale-font` on `<html>`.

## Failed-save messages

`parseSaveError` returns the active language's "unlock your data" and generic
messages. In a language other than English, a response with a known `code`
(`errors.codes.*` in the catalog, for example `transfer_leg_edit_refused`)
shows the translated message; English keeps the server's own text. Server
error text without a known code stays English.

## Text the server writes

Most server-built sentences are still English. The pattern for translating one
is the Action Center (`src/lib/spotlight.ts`): the server keeps its English
`title`/`description` and also sends `text: { title, description }`, each a
message key with `values` (plain ICU arguments) and `money` (amounts the
client formats in the item's currency). The card renders the key in any
language other than English and the server's own text in English, so English
stays byte-identical. Use the same shape for the next server message you
translate.

## What is translated

The (app) shell and shared controls, Dashboard, Transactions, Accounts,
Categories, Budgets, Subscriptions, Goals, Reports, Loans, Import (overview,
queues, Reconcile, staging review), onboarding and Settings.
`scripts/i18n-converted-files.ts` is the exact list. Still English: Portfolio,
Forecast, FIRE, Tax, AI Chat, Connect (MCP guide), API docs, What's New,
Feedback, the backfill run page, the file-importer mapping/preview dialogs
under `src/app/(app)/import/components/`, and most server-built text
(Action Center excepted). Starter category and account names the onboarding
wizard creates are stored data and stay English.

## Commands

```bash
npm run i18n:check   # catalogs match en.json
npx vitest run tests/i18n-catalogs.test.ts tests/i18n-format.test.ts tests/i18n-literal-text.test.ts tests/rtl-logical-classes.test.ts
npx tsx scripts/rtl-codemod.ts --dry-run   # physical classes left in src/
```
