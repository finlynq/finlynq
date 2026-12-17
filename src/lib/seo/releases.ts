/**
 * Release-notes content for `/releases` + `/releases/<slug>`.
 *
 * Hand-authored, crawlable release announcements. Each entry targets
 * version-intent and "what's new in Finlynq" queries and feeds AI-assistant
 * citation. Rendered without any markdown dependency (sections are plain
 * structured data) so there is zero lockfile risk, mirroring the glossary
 * module.
 *
 * Add an entry here and it flows into the sitemap, the /releases index, and
 * llms-full.txt automatically. Slugs match the GitHub release tag
 * (`/releases/tag/<slug>`), e.g. "v3.3.0".
 */

/** A grouped block of highlights ("Investing", "Security", ...). */
export type ReleaseSection = { heading: string; items: string[] };

export type Release = {
  /** Semantic version without the "v" prefix, e.g. "3.3.0". */
  version: string;
  /** URL slug + GitHub tag, e.g. "v3.3.0". */
  slug: string;
  /** Page H1 + document title. */
  name: string;
  /** ISO release date. */
  date: string;
  /** True for the newest release (drives the "Latest" badge). */
  current: boolean;
  /** Meta description AND the index-card blurb (snippet-friendly). */
  tagline: string;
  /** Lead paragraph(s) after the H1. */
  summary: string[];
  /** Grouped highlights. */
  sections: ReleaseSection[];
  /** Canonical GitHub release URL. */
  githubUrl: string;
};

export const RELEASES: Release[] = [
  {
    version: "3.9.0",
    slug: "v3.9.0",
    name: "Finlynq v3.9.0",
    date: "2026-12-16",
    current: true,
    tagline:
      "Finlynq v3.9.0 puts the app in 19 languages, including Arabic and Urdu right to left, and adds passkeys, more fonts, category attributes, budgets built on them, credit limits and payment due dates.",
    summary: [
      "Finlynq v3.9.0 collects everything shipped since v3.8.0. The headline is languages: the app now speaks 19 of them, and Arabic and Urdu turn the whole layout right to left.",
      "Every language except English is in Beta. The translations were written by machine and have not been reviewed by native speakers yet, so we are asking for your help: if a phrase is wrong, tell us and we will fix it.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, ChatGPT, Gemini, Cursor, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Languages",
        items: [
          "Choose your language in Settings, General, Language: English, Arabic, Urdu, French, Spanish, Portuguese (Brazil), German, Russian, Polish, Turkish, Chinese (Simplified and Traditional), Japanese, Korean, Indonesian, Malay, Filipino, Hindi and Bengali.",
          "The choice is saved to your account and follows you to every device. Until you choose, the app follows your browser's language.",
          "Arabic and Urdu run right to left across the sidebar, dialogs, tables and the two-pane Reconcile screen. Amounts, dates and exchange rates stay readable inside right-to-left text, and charts keep time running left to right.",
          "Numbers, dates, currency and percentages follow the language you chose. English looks exactly as it did.",
          "Names you typed yourself, such as accounts, payees and categories, are shown as you wrote them.",
          "Still in English for now: AI chat answers, the MCP guide, the API docs, these release notes and the public website.",
        ],
      },
      {
        heading: "Help us fix the translations",
        items: [
          "Every language except English carries a Beta badge. A machine wrote the translations and no native speaker has reviewed them yet, so some financial terms will be off.",
          "If a phrase is wrong, awkward or cut off, use Send feedback in the app's menu, or open a Translation fix issue on GitHub. Tell us the language, the page, what it says now and what it should say.",
          "Each language is a single file in the open-source repository, so you can also send the correction yourself as a pull request.",
          "Want a language that is not on the list? Ask for it the same way.",
        ],
      },
      {
        heading: "Fonts",
        items: [
          "The font picker now lists only fonts that really cover the language on screen, and remembers one choice for each writing system. Picking a font in Arabic no longer changes English.",
          "Eleven new fonts, all open-licensed and served by Finlynq itself: Noto Sans, Source Sans 3 and Roboto; Noto Sans Arabic, Cairo and Noto Naskh Arabic; Noto Nastaliq Urdu; Noto Sans Devanagari and Mukta for Hindi; Noto Sans Bengali and Anek Bangla.",
          "Each font in the list is shown in its own face with a sample in your language. A font downloads only when you use it.",
        ],
      },
      {
        heading: "Signing in",
        items: [
          "Passkeys: add one in Settings, Account, then sign in with your fingerprint, face or device PIN instead of your password and two-factor code. Your data stays encrypted.",
          "Two-factor sign-in has its own settings page with a QR code and ten one-time recovery codes.",
          "Forgot password? on the sign-in page emails a reset link. Because your data is encrypted with your password, a reset erases the account's data, and the page says so before you confirm.",
        ],
      },
      {
        heading: "Budgets and reports",
        items: [
          "Category attributes: build your own trees over your categories, such as Needs and Wants or Fixed and Variable, and group reports by them.",
          "Build your budget on category groups, on single categories, or on one of your attributes.",
          "Expand all and Collapse all on the Income Statement.",
        ],
      },
      {
        heading: "Accounts",
        items: [
          "Credit limits on cards and lines of credit, with how much of the limit is used.",
          "A payment due day for each liability. The Accounts list shows the next due date and counts down in the last week.",
          "A quick note on each liability, stored encrypted.",
        ],
      },
      {
        heading: "Transactions and subscriptions",
        items: [
          "Click any row to edit it.",
          "Find a charge by its amount: type 42.50 in the search box.",
          "Look it up opens a web search for a payee you do not recognize. Only the payee text is sent.",
          "The New list also shows rows your AI assistant added, so you can review them like bank feed rows.",
          "Filter for transactions that are not in a category, and a rule action that skips a bank row.",
          "Subscriptions can track recurring income, such as a salary or rent received, without counting it as a cost.",
        ],
      },
      {
        heading: "Bank feeds, AI and self-hosting",
        items: [
          "SimpleFIN investment rows that arrive with only an amount now get a share count, and an estimate says it is one.",
          "Fixed: AI spending trends and the income statement added different currencies together. Each currency is now converted first.",
          "Self-hosting: Node 24 is the supported runtime. Pull the new Docker image, or move to Node 24 if you build from source.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.9.0",
  },
  {
    version: "3.8.0",
    slug: "v3.8.0",
    name: "Finlynq v3.8.0",
    date: "2026-12-01",
    current: false,
    tagline:
      "Finlynq v3.8.0 adds Forecast, a long-range planning page with scenarios and retirement, a loans redesign, a New list for synced transactions and goals that count part of an account.",
    summary: [
      "Finlynq v3.8.0 collects everything shipped since v3.7.0. The headline is Forecast, a new planning page, together with a redesign of how loans work.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, ChatGPT, Gemini, Cursor, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Forecast",
        items: [
          "A new Forecast page projects your budget, loans and investments month by month for up to 50 years, starting from today's balances.",
          "Fill blank budget lines from your own history, add inflation, and switch between rolling and calendar years.",
          "Add events: a one-off expense, an income change, a new loan, a refinance, buying a home, extra debt payments, or a debt payoff strategy.",
          "Save scenarios, make variants of them, freeze a snapshot, and compare two side by side.",
          "Retirement: set your birth year and a retirement age to see how long your money lasts.",
        ],
      },
      {
        heading: "Loans",
        items: [
          "A loan's type is now a free label, such as Mortgage, Car loan or Car lease, and nothing is calculated from it.",
          "Choose Standard or Balloon repayment (a lump sum at the end, such as a lease buyout).",
          "Set the payments by how long (years, months or an exact number of payments), by the payment amount, or with your own schedule from a CSV. A live summary shows the payoff date and the total interest.",
          "Every account linked to a loan counts as a debt payment in Budgets, and a paid-off loan stops planning payments.",
        ],
      },
      {
        heading: "Transactions and rules",
        items: [
          "New tab: rows your bank feed, imports or Auto-pilot rules brought in since you last looked, with the day each arrived and a Backdated badge, so a late charge never hides weeks back in the list.",
          "By day view: transactions grouped under each date with that day's totals.",
          "Filter for transactions with no category, see account logos in the list, and keep the merchant category code from bank feeds in its own field.",
          "One-click catch-all rule that files anything no other rule matches into Uncategorized. Rule amounts take cents.",
        ],
      },
      {
        heading: "Dashboard, goals and health",
        items: [
          "Insights are available to everyone, with a period picker for top merchants and category trends.",
          "The Budgets card shows your actual budget, and refunds lower spending instead of counting as spending.",
          "Goals can count a fixed amount or a percentage of an account, and the checkmark asks before completing a goal.",
          "Age of Money is fixed: it now tracks the age of the money behind your recent spending, first in first out.",
          "Choose which accounts count toward your emergency fund, including a money market or stablecoin account.",
          "Performance figures have a short explanation behind an info icon.",
        ],
      },
      {
        heading: "Look and setup",
        items: [
          "Dark style: Black, Dim gray or Midnight blue.",
          "New-account setup offers starter categories, the real ways to bring in transactions, and how to connect your AI assistant. Sample data is gone; the one-click demo shows the app instead.",
        ],
      },
      {
        heading: "Mobile apps",
        items: [
          "Version 1.0.36 is live on Google Play and the App Store, with account logos and the new loan form. iPhone users also get everything from 1.0.35, including payee and tag suggestions and the Payees & tags screen.",
        ],
      },
      {
        heading: "Self-hosting and security",
        items: [
          "Security update: Next.js and other dependencies were updated to fix critical advisories. Pull the new Docker image.",
          "What's New on a self-hosted server shows the release notes and tells you when a newer version is out.",
          "European bank feeds are on the roadmap.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.8.0",
  },
  {
    version: "3.7.0",
    slug: "v3.7.0",
    name: "Finlynq v3.7.0",
    date: "2026-11-24",
    current: false,
    tagline:
      "Finlynq v3.7.0 adds payee and tag suggestions with a cleanup page, saved reports and views, AI guidance notes, growth goals, account logos and Gemini support.",
    summary: [
      "Finlynq v3.7.0 collects everything shipped since v3.6.0. The headline is cleaner data: the app now suggests the payees and tags you already use as you type, and a new Payees & tags page merges the duplicates that built up over the years.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, ChatGPT, Gemini, Cursor, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Payees, tags and notes",
        items: [
          "The Payee field suggests payees you have used before as you type, and picking one fills in the category you last used with it.",
          "Tag fields suggest your existing tags with how often each is used, show finished tags as chips, and point out a new tag that is close to one you already have, such as Vacations next to Vacation.",
          "New page, Settings > Payees & tags: every payee and tag with how many transactions use it, groups of likely duplicates, and Merge, Rename and Remove. A payee merge can also rename the old spelling on future imports.",
          "Move to note: text that is not really a payee, such as Transfer to Savings, moves into the note in one step, and a note you already wrote is kept.",
          "New transfers, swaps, opening balances and loan interest entries put their description in the note and leave the payee for who you actually paid.",
          "These changes apply to your transactions only. What your bank sent is never changed.",
        ],
      },
      {
        heading: "Reports and dashboard",
        items: [
          "Save a report or a Transactions view under a name and open it again later, with date ranges like This year that move with the calendar. One Transactions view can open by default.",
          "Reports can be filtered by tag.",
          "The Cash Flow diagram and Year over Year report are available to everyone. Cash Flow pools your income first, then splits it into spending and surplus, with categories grouped.",
          "The category view can group by year and show all of a category's history.",
          "Split transactions count under each split's own category in every report.",
          "The Net Worth line fills its card, scaled to your range so a month's change is visible, and shows each month's value on hover.",
          "Monthly Income, Expenses, Budgets and Available to Spend each switch between last month and this month on their own.",
          "Budgets show a Carried in column when money rolled over, and turning rollover off in one month leaves earlier months alone.",
        ],
      },
      {
        heading: "Accounts, goals and subscriptions",
        items: [
          "Give an account a logo, fetched from the bank's website or uploaded, instead of the letter.",
          "Account groups show their subtotal on the Accounts page and the Balance Sheet, and a credit card you overpaid now lowers your liabilities instead of adding to them.",
          "Growth goals: measure a goal by how much an account grows from a start date, not by its whole balance.",
          "Mark a detected subscription as Not a subscription and it stops being suggested.",
          "Duplicate a transaction to enter a similar one quickly.",
        ],
      },
      {
        heading: "Imports and bank feeds",
        items: [
          "Import opens on an overview of every account with something waiting, and Auto-pilot and Approve-each accounts can be worked through in one list.",
          "Pending card charges from a SimpleFIN bank feed show on the account's page. They never count in a balance until the bank posts them.",
          "Bank feeds sync when you open the app, and the false 90-day warning on every sync is gone.",
          "A statement line is no longer skipped as already imported just because you typed a transaction of the same amount by hand.",
          "A statement's closing balance is kept even when its transactions were already loaded.",
        ],
      },
      {
        heading: "AI assistants (MCP)",
        items: [
          "AI guidance: Finlynq's guides plus your own notes about your money, which an assistant reads before it starts. Edit them in Settings > AI guidance or on your phone.",
          "Gemini can connect to Finlynq from the Gemini web app, and the connection guide has a Gemini tab.",
          "An assistant can record income received as shares, create a cash sleeve, bring in prices for securities Finlynq cannot price, and open your saved reports and views.",
          "Transactions an assistant records from another system can carry that system's id, so the same charge is never recorded twice.",
          "58 tools.",
        ],
      },
      {
        heading: "Mobile apps",
        items: [
          "Android 1.0.34, on Google Play: a redesigned Budgets screen, budget rules, editing a payment on a loan schedule, and your AI guidance notes.",
          "Payee and tag suggestions and the Payees & tags screen are in version 1.0.35, in Google Play review and on its way to the App Store as of this release, together with everything above for iPhone.",
        ],
      },
      {
        heading: "Self-hosting and fixes",
        items: [
          "Self-hosters can turn off public sign-up, and Docker images are published for ARM servers (linux/arm64) as well.",
          "Crypto prices are right for coins Yahoo lists under a different ticker, such as Arbitrum, Aptos, Sui, Uniswap and Polygon.",
          "Small currencies like the Uzbek som keep their exact rate even early on a day with no closing price yet.",
          "Opening a picker in the Edit transaction dialog no longer scrolls the page behind it.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.7.0",
  },
  {
    version: "3.6.0",
    slug: "v3.6.0",
    name: "Finlynq v3.6.0",
    date: "2026-11-10",
    current: false,
    tagline:
      "Finlynq v3.6.0 rebuilds Budgets as a cash-flow plan with rules that fill future months, adds phone widgets, and makes small-currency rates exact.",
    summary: [
      "Finlynq v3.6.0 collects everything shipped since v3.5.0. The headline is Budgets: rebuilt as a plan for the whole month's money in and out, and now able to follow a formula into the months ahead without ever rewriting the months behind you.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, ChatGPT, Cursor, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Budgets",
        items: [
          "Budgets is now a cash-flow plan. Every income and spending category is listed, budgeted or not, next to your loan payments, so you can see what is left to plan for the month.",
          "Budget a whole category group as one line, roll leftover money into next month, and fill budgets from last month, an average or the same month last year.",
          "New: budget rules. Give a budget a formula, such as $400 a month rising 3% every January, from a start month to an end month or with no end. Several rules can add up on one budget.",
          "Adjust any month on top of its rules, up or down, or use one amount for a month and ignore the rules there.",
          "Months that have ended keep their budgets. Rules fill this month and later, so changing or deleting a rule never rewrites your history.",
          "Fill budgets now offers Only this month, or This and future months, which adds a rule to each budget and tells you which existing rules it ends.",
        ],
      },
      {
        heading: "Mobile apps",
        items: [
          "Home-screen widgets on Android and iOS: Left to spend, Upcoming payments, Net worth and Add transaction. They show what the app last loaded and never hold your sign-in.",
          "Budgets on Android follows the new Budgets page: every category, loan payments, carryover and Fill.",
          "Read your feedback threads and our replies in the app. On Android, Home tells you when a newer version is in the store.",
          "Review and record emailed bank alerts from your phone, and pick dates from a calendar.",
          "Budget rules on the phone and editing a payment on a loan schedule are in version 1.0.32, in Google Play review and on its way to the App Store as of this release.",
        ],
      },
      {
        heading: "Loans",
        items: [
          "Loans are a sortable list instead of cards, which helps once you track more than a few.",
          "Change a payment on a loan's schedule, more, less or skipped, and the interest and payoff date follow.",
        ],
      },
      {
        heading: "Investing",
        items: [
          "Portfolio performance leaves new money out. Deposits and transfers in no longer count as returns, in both the time-weighted and money-weighted figures, across your whole history.",
          "Cost basis over time uses the exchange rate of each purchase, so the cost line on the performance chart no longer moves with currency swings.",
          "An investment account you emptied reads zero in your net worth history instead of carrying its last value.",
          "Rounding leftovers from fund sales count as closed positions, and every fund shows its name on All Holdings.",
          "PAX Gold and Tether Gold are priced when the holding is marked as crypto, and securities that changed ticker suggest their new symbol.",
        ],
      },
      {
        heading: "Currencies",
        items: [
          "Today's exchange rate is read at full precision. Small currencies were converted at a rounded rate: the Indonesian rupiah and Uzbek som read as 10,000 to the dollar instead of about 18,000 and 12,000, and the Korean won and Colombian peso were 5 to 8% off. Amounts already converted with the rounded rate are recalculated.",
          "Show exchange rates inverted (1 USD = 18,039 IDR) wherever a rate appears, from Settings, General.",
          "A currency you switch your reports to can be picked for accounts and other records straight away.",
        ],
      },
      {
        heading: "Imports and everyday fixes",
        items: [
          "Searching transactions covers your whole history, not only the newest 1,000 rows.",
          "Emailed bank alerts are recorded under the merchant, and an email a rule matched but held back says why and can be recorded with one click.",
          "A sign that looks unusual for a category is a heads-up, never a refusal, wherever a transaction is booked.",
          "Booking a bank row as a transfer keeps its date, amount and accounts.",
          "Restoring a backup either completes or changes nothing. A failed restore no longer empties your account.",
          "Problems a bank feed reports during a sync are listed in Settings, Bank feeds.",
        ],
      },
      {
        heading: "AI assistants (MCP)",
        items: [
          "manage_budgets can list, add, change and delete budget rules, adjust a month, and fill with rules. get_budget_summary shows how each budget is made up.",
          "An assistant can create an account, subscription or holding in any currency you can report in.",
          "54 tools: the broken add_snapshot tool is gone, since net worth history is built from your transactions automatically.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.6.0",
  },
  {
    version: "3.5.0",
    slug: "v3.5.0",
    name: "Finlynq v3.5.0",
    date: "2026-10-13",
    current: false,
    tagline:
      "Finlynq v3.5.0 adds loans with real interest handling, a cost basis method you choose, reports by year, by category and on a calendar, and a merged Subscriptions page.",
    summary: [
      "Finlynq v3.5.0 collects everything shipped since v3.4.1. Most of it started as feedback from people using the app: loans that match how your lender actually charges interest, a cost basis that follows the shares you still hold, and more ways to read your own history.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, ChatGPT, Cursor, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Loans and debt",
        items: [
          "Loans and Debt is now part of the standard app, and a loan can be edited from the web as well as created.",
          "Loan interest has a proper home. A payment stays one plain transfer into the loan account, and the interest is its own expense on that account. Generate it straight from the loan's schedule, one payment or all due payments at once, or enter it yourself. Either way the schedule shows what has been booked.",
          "The schedule tells you when your lender charges something different. It compares the interest you booked on recent payments with what it calculated, says whether you are being charged more or less, and suggests the rate that matches. The dashboard shows the same finding.",
          "Make a schedule your own. Change the interest on a single payment, or replace the whole schedule: download a template, edit it in a spreadsheet and upload it back.",
          "Enter a loan the way it was sold to you: a yearly rate, a fixed interest amount in every payment, or a total interest figure for the whole loan. For the last two, Finlynq shows the effective yearly rate so you can compare loans honestly.",
          "A loan is kept in its own currency. Each loan shows in the currency you borrowed in, totals are converted to your display currency, and the debt payoff plan converts before it ranks your debts.",
          "Paid-off loans move out of the way into a Completed section, and an account links directly to the loan that tracks it.",
        ],
      },
      {
        heading: "Investing",
        items: [
          "Choose your cost basis method. Simple uses the average price of every purchase. Advanced lot allocation keeps each purchase as its own lot and matches each sale to specific lots, first in first out, so cost basis and unrealized gain come only from the shares you still hold. You can change which lots a sale used, and switching methods never changes a transaction.",
          "Add a security by its ISIN. Finlynq resolves it to a priced symbol, remembers the ISIN, and does the same for a Ticker column of ISINs in an investment import.",
          "Prices saved for today are now today's. A caching layer could store the previous quote as the current one, which was invisible on a quiet day and wrong on a volatile one.",
          "Overdrawn cash sleeves and short positions are valued rather than dropped, so an account can no longer read higher than it is.",
        ],
      },
      {
        heading: "Reports",
        items: [
          "A Yearly period, plus Last 5 Years and All Time ranges, for anyone with a long history.",
          "Category reports: a month broken down by category against a usual month, and one category over time with its average, budget, top payees and recent transactions.",
          "A calendar view of your transactions by week, month or year, with each day's income and spending. Click a day to list its transactions.",
          "Every report can be filtered by account.",
        ],
      },
      {
        heading: "Subscriptions and the dashboard",
        items: [
          "Subscriptions and the bill calendar are one page now, with list and calendar views and suggestions found in your own transactions.",
          "The financial health score uses the same net worth as the rest of the app, with investments at market value, and its debt-to-income figure counts scheduled loan payments and real debt payments instead of card spending.",
          "The Action Center only raises things you can act on, prices them in your display currency, and now tells you when bank rows are waiting to be recorded.",
        ],
      },
      {
        heading: "Bank feeds and imports",
        items: [
          "A connected bank feed syncs when you sign in and reports what happened, including problems with individual accounts.",
          "In Auto-pilot mode, older bank rows that matched no rule are retried on every sync, so a rule you add later catches them. Contributed by @amityweb.",
          "A statement whose rows are all already in your ledger now closes itself instead of sitting in the pending list.",
          "A CSV without a currency column takes the currency of the account you are importing into. If there is no answer, the import stops and asks rather than guessing.",
        ],
      },
      {
        heading: "AI assistants (MCP)",
        items: [
          "55 tools. The new manage_lots tool shows and sets your cost basis method, lists the lots of a holding, and changes which lots a sale used. manage_loans can book interest and set a loan's schedule.",
          "Tool definitions are fully typed, which fixes strict clients such as Home Assistant that refused the whole integration over one untyped field.",
          "Fixes to assistant-made changes: a category given per row is no longer dropped, an edited amount updates your reports, and deleting one side of a transfer discloses and removes the whole pair.",
          "API keys return readable data. Requests made with a key could receive encrypted text and empty search results.",
        ],
      },
      {
        heading: "Mobile apps",
        items: [
          "The mobile apps gained a Subscriptions screen and category reports. Version 1.0.22, in App Store and Google Play review as of this release, adds Loans with payment schedules, the cost basis method, the transactions calendar, cross-currency transfers and yearly reports.",
        ],
      },
      {
        heading: "Accounts, currency and reliability",
        items: [
          "Archiving an account hides it from lists and pickers without removing its money from your net worth or your history, and an archived account can be opened and unarchived again.",
          "Currencies without minor units, such as JPY, are shown without decimals, and changing your display currency refreshes your history charts.",
          "Goals are kept in their own currency, and a debt payoff goal measures how much of the debt you have paid down.",
          "When your session's encryption key has expired, Finlynq asks you to sign in again instead of showing unreadable data.",
          "A trade or transfer is saved completely or not at all, and editing one can no longer lose the original.",
        ],
      },
      {
        heading: "Self-hosting",
        items: [
          "The documented install path is now npm run db:migrate, the same migration runner the hosted service and the Docker image use. Installs built the old way were missing indexes and constraints, which silently broke statement imports and net worth history.",
          "The published Docker image is smoke-tested end to end, including registering a user, before it is released.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.5.0",
  },
  {
    version: "3.4.1",
    slug: "v3.4.1",
    name: "Finlynq v3.4.1",
    date: "2026-07-27",
    current: false,
    tagline:
      "Finlynq v3.4.1 records every balance in the account's own currency as well as your reporting currency, warns you when a holding cannot be priced, and makes MCP connections work with standard clients.",
    summary: [
      "Finlynq v3.4.1 is an interim update since v3.4.0. The theme is honesty about your money: balances in the currency the account is actually held in, a loud warning when a holding cannot be priced, and an end to hardcoded currency defaults quietly stamping the wrong currency on your records.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, Cursor, Windsurf, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Accounts and balances",
        items: [
          "Foreign-currency accounts now track their balance in their own currency as well as your reporting currency. Opening a USD account previously showed two numbers that never tied out: the Balance tile in account currency, and the Balance Over Time chart directly beneath it in your reporting currency. Both bases are now recorded, the account page defaults to the account's own currency, and a toggle switches between them. No existing number changes.",
          "The accounts list shows each account's native balance first, with the converted amount underneath.",
        ],
      },
      {
        heading: "Investing",
        items: [
          "Finlynq now tells you when a holding cannot be priced. If no provider can return a quote for a ticker, the Securities tab flags it with two one-click fixes: correct the symbol, or switch the holding to manual pricing. Previously the price simply stayed blank and Finlynq retried in the background forever without saying anything.",
          "Class shares such as BRK.B and warrants are now sent to the price provider in the notation it expects, so they price correctly instead of failing silently forever.",
          "Renamed tickers get a suggested replacement with a one-click switch, starting with Polygon's MATIC to POL rename.",
          "You can now edit a holding's ticker symbol directly from the Securities tab, and positions re-point cleanly when you do.",
        ],
      },
      {
        heading: "Currency",
        items: [
          "Detected subscriptions are no longer stamped and totalled in CAD regardless of what currency you actually spend in. A subscription now inherits the currency of the account it came from, and a payee billed in two currencies stays two separate series.",
          "The onboarding wizard now saves the currency you pick. It asked, then wrote the answer to a key nothing ever read, so every new account silently kept the default.",
          "Records created by an AI assistant resolve currency from the account or your display currency rather than a hardcoded default.",
          "Currencies worth a fraction of a cent, such as VND, now get a live rate instead of failing every lookup permanently.",
        ],
      },
      {
        heading: "AI assistants (MCP)",
        items: [
          "Connecting from a standard MCP client now works. Claude Desktop, Cursor, and ChatGPT could get stuck re-authenticating in a loop, and read-only tokens were shown an empty permissions list on the consent screen while being granted full read and write access. Both are fixed, along with three related defects.",
          "The local stdio server starts again. The entry point documented for Claude Desktop could not launch at all.",
          "Setup instructions for the Claude Desktop path are now in the MCP guide.",
        ],
      },
      {
        heading: "Privacy",
        items: [
          "Deleting your account now removes everything. An audit found 13 per-user tables left behind, including encrypted security names. All of them are now deleted, and a test enforces that any new table is covered before it can ship.",
        ],
      },
      {
        heading: "Fixes",
        items: [
          "Deleting an account that still has transactions, loans, or goals attached now explains exactly what is blocking it instead of failing with a database error. Archiving remains the answer for an account with history.",
          "Renaming a category to a name you already use, or deleting one still attached to a budget, now returns a clear message instead of a raw error.",
          "Re-importing a statement where the bank edited a pending charge before it posted no longer aborts the whole import.",
          "New in-app prompts can ask you a single question when Finlynq needs an answer it cannot infer. The first one asks for your display currency if you never set one.",
        ],
      },
      {
        heading: "Self-hosting",
        items: [
          "Third-party container builds using pnpm now resolve the workspace package correctly.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.4.1",
  },
  {
    version: "3.4.0",
    slug: "v3.4.0",
    name: "Finlynq v3.4.0",
    date: "2026-07-24",
    current: false,
    tagline:
      "Finlynq v3.4.0 rebuilds the MCP surface around 54 focused tools, makes statement reconciliation something you can do entirely in chat, and fixes self-hosting so the documented Docker Quick Start works end to end.",
    summary: [
      "Finlynq v3.4.0 is the biggest update to the AI side of the app so far. The MCP server went from 117 tools to 54, reconciliation became something you can run start to finish in a conversation, and every number the assistant reports now states how it was valued.",
      "Self-hosters get the headline fix: the published Docker image can now build its own database schema, so the Quick Start in the README actually works. Every published tag from 3.2.0 through 3.3.2 was unusable.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, Cursor, Windsurf, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Self-hosting",
        items: [
          "The published Docker image now builds its own database schema on first boot, so the documented Quick Start works end to end. Previously the container crash-looped or came up with roughly half the tables missing, which made every published tag from 3.2.0 to 3.3.2 unusable for new self-hosters. Reported by jcdev7858.",
          "CI now builds the image, runs the documented Quick Start verbatim, and registers a real user before anything is published. A health check alone passed against a half-built schema, which is exactly how this shipped in the first place.",
        ],
      },
      {
        heading: "AI assistants",
        items: [
          "The tool surface is consolidated from 117 tools to 54. Related operations are grouped into single tools that take an operation name, so assistants choose correctly more often and spend far fewer tokens reading the tool list.",
          "Reconciliation now works entirely in chat: hand your assistant a statement, and it can stage it, match rows against your ledger, commit in batches, and set a balance anchor. It works on the hosted connector with no configuration, where it previously required a setting most people never found.",
          "Every money figure now states the basis it was valued on, so market value, ledger value, and cost basis can no longer be mistaken for one another.",
          "When a name matches two or more of your records, tools now return the candidates and ask, instead of silently picking the first one. Passing an explicit id always wins over a name.",
          "Categories can be renamed and merged from your assistant.",
          "Note for existing integrations: tool names retired in the v4 consolidation now return a clear error instead of working silently. If you have scripts calling the old per-verb names, point them at the grouped tools.",
        ],
      },
      {
        heading: "Investing",
        items: [
          "Cross-currency cash transfers no longer stop a full lot rebuild partway through.",
          "Realized-gain responses state which FX conversion method produced them.",
        ],
      },
      {
        heading: "Fixes",
        items: [
          "The cash-flow forecast now scopes to your actual cash accounts rather than matching account group names literally, so default Checking and Savings accounts are no longer excluded. Recurring items from out-of-scope accounts no longer project against an unrelated balance.",
          "A biweekly paycheck that alternates between two amounts is now detected as recurring instead of being dropped as inconsistent.",
          "Bulk transaction creation returns each new transaction id, so an assistant can act on what it just created without searching for it again.",
        ],
      },
      {
        heading: "Licensing",
        items: [
          "LICENSE is now the complete, unmodified AGPL-3.0 text, so automated tooling can identify it correctly. The commercial position moved to COMMERCIAL.md and is now an offer rather than a restriction: the AGPL applies to everyone on identical terms, and a commercial license is available to companies that need an exemption from its copyleft.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.4.0",
  },
  {
    version: "3.3.2",
    slug: "v3.3.2",
    name: "Finlynq v3.3.2",
    date: "2026-07-01",
    current: false,
    tagline:
      "Finlynq v3.3.2 brings native iOS and Android apps, direct bank connections, a unified import pipeline, and more control over investing accuracy.",
    summary: [
      "Finlynq v3.3.2 is an interim update since v3.3.1. The headline: native mobile apps are here, and you can now connect your bank so transactions sync in automatically.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, Cursor, Windsurf, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Mobile",
        items: [
          "Native iOS and Android apps, free on the App Store and Google Play. They cover Dashboard, Transactions, Import, Budgets, and Settings, and sign in to the same encrypted account as the web app, on the managed cloud or your own self-hosted instance.",
        ],
      },
      {
        heading: "Bank connections and import",
        items: [
          "Connect your bank directly and transactions flow in automatically, with a review step before anything lands. Your bank login stays with a third-party aggregator and never touches Finlynq's servers.",
          "One unified import pipeline: bank feeds and uploaded statements flow through the same staged review, and a per-account mode (manual, approve, or auto) decides how far each import advances on its own.",
          "Auto-skip duplicates you already have, so re-syncing or re-importing never doubles up your ledger.",
        ],
      },
      {
        heading: "Investing",
        items: [
          "Manual and custom pricing for your own securities, so holdings your providers can't price still value correctly.",
          "A whole-ticker lot allocation editor: assign each sale to specific lots in one matrix, with FIFO, HIFO, and LIFO quick strategies.",
          "Per-ticker lot rebuild plus an out-of-order-import warning, to fix positions where a sell was imported before its buy.",
          "The All Holdings page now reads the lot engine, so cost basis and realized gains match the rest of your reports.",
        ],
      },
      {
        heading: "Portfolio views",
        items: [
          "All Holdings gains sortable columns, split Day and Unrealized gain columns, Price, Total Cost, and Day G/L columns, a holding-currency toggle, and Day G/L for metals and foreign-currency cash.",
        ],
      },
      {
        heading: "Accounts",
        items: [
          "Set an account opening balance, backed by a single linked transaction so your history stays correct.",
          "An investment-account toggle on the create and edit dialogs.",
        ],
      },
      {
        heading: "Fixes",
        items: [
          "Realized-gain conversion is now correct in a non-USD display currency, including short positions in the Show in CAD view.",
          "Editing a dividend received as shares (DRIP) no longer converts it to cash.",
          "More reliable crypto prices, plus fixes to the transactions ticker filter and holding drill-through.",
          "Paste a screenshot straight into the feedback box to attach it.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.3.2",
  },
  {
    version: "3.3.1",
    slug: "v3.3.1",
    name: "Finlynq v3.3.1",
    date: "2026-06-26",
    current: false,
    tagline:
      "Finlynq v3.3.1 adds Money Pro and Generic CSV importers, transaction quick-actions on account pages, a UI font picker, file attachments on feedback, and new MCP reconciliation tools (now 117 tools).",
    summary: [
      "Finlynq v3.3.1 is an interim update since v3.3.0, focused on getting your data in from other apps, faster everyday actions, and more for AI assistants.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, Cursor, Windsurf, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Import",
        items: [
          "A Money Pro (iBear) CSV importer for moving your history out of Money Pro.",
          "A Generic CSV (full-ledger) importer that takes any multi-account export, including transfers, with a column-matching step so it adapts to your file.",
          "Deep-linkable Settings to Import for jumping straight to a connector.",
        ],
      },
      {
        heading: "Accounts",
        items: [
          "Transaction quick-actions on the account page: add a transaction or investment transaction with the account pre-filled.",
          "Account configuration consolidated into a tabbed Edit dialog (Details, Reconciliation, Import, Cash sleeves).",
        ],
      },
      {
        heading: "Personalization and feedback",
        items: [
          "A user-selectable UI font with five options; numbers stay in a monospaced font for easy scanning.",
          "Attach a screenshot or file to feedback and replies.",
        ],
      },
      {
        heading: "AI and the MCP server",
        items: [
          "The MCP server now ships 117 HTTP tools, up from 109.",
          "New reconciliation tools: upload a statement via MCP, a portfolio-wide reconciliation summary, duplicate bank-row detection and removal, bulk accept matches, read and write balance anchors, and a bank-only staged promote.",
          "Reconciliation accuracy fixes for transfer legs and cascade deletes.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.3.1",
  },
  {
    version: "3.3.0",
    slug: "v3.3.0",
    name: "Finlynq v3.3.0",
    date: "2026-06-24",
    current: false,
    tagline:
      "Finlynq v3.3.0 adds a full lot-tracked investing engine, an MCP server that reconciles your bank ledger, import-by-email, multi-currency historical reporting, and an OAuth security pass. 248 improvements since v3.2.0.",
    summary: [
      "Finlynq v3.3.0 is our biggest update yet, with 248 features and fixes since v3.2.0. The headline is a complete lot-tracked investing engine, an MCP server that can now reconcile your bank ledger, the ability to import statements by email, and a round of security and OAuth hardening.",
      "Finlynq is an open-source (AGPL v3) personal finance app with a first-party Model Context Protocol (MCP) server, so you can track your money in the app and analyze it from Claude, Cursor, Windsurf, or any MCP-compatible assistant.",
    ],
    sections: [
      {
        heading: "Investing and portfolio",
        items: [
          "A full lot-tracked cost-basis engine with FIFO lots, short positions, per-lot reallocation, and a read-only lot inspector. Editing or deleting a buy now re-plans the dependent sells instead of blocking you.",
          "Performance reporting with time-weighted and money-weighted returns (TWRR and MWRR), daily snapshots, and a chart with by-holding and by-account stacked views.",
          "Realized-gains and dividend reports, with hide-zero and group-by options.",
          "A securities master that gives each ticker one identity across all your accounts, so a holding owned in three accounts rolls up to a single row, plus a one-click ticker change for renamed symbols.",
          "One-step DRIP: record dividends or income received as shares without the old income-then-buy workaround.",
          "Net Worth Over Time and Balance Over Time charts with historical-FX valuation and crypto pricing back to 2014.",
        ],
      },
      {
        heading: "AI and the MCP server (v3.3)",
        items: [
          "The MCP server now ships 109 HTTP tools and 93 stdio tools.",
          "Canonical portfolio write tools (buy, sell, swap, transfer, deposit, withdrawal, income and expense, FX conversion) run through the same lot-aware engine as the web app.",
          "New bank-ledger reconciliation and rule-application tools: get suggestions, materialize a bank row, accept or unlink a match, set account mode, and run Auto-pilot rules.",
          "Investment accounts are valued at market in the balance tools.",
          "Bookkeeping-only by design: Finlynq writes only to your own database and never connects to a bank or moves real money.",
        ],
      },
      {
        heading: "Import and reconciliation",
        items: [
          "One unified money-in screen with a two-ledger bank model, bank balance anchors, a reconciliation summary panel, and the ability to hide accounts from the dropdown.",
          "Auto-pilot, Approve-each, and Manual lenses per account.",
          "Investment imports can map ticker, security name, and quantity columns, and investment reconciliation rules can turn a matched bank row into a real lot-aware portfolio op.",
          "An OFX and QFX confirm dialog, per-template sign flip, CSV mapping confirmation, and out-of-range amount rejection at preview.",
        ],
      },
      {
        heading: "Import by email",
        items: [
          "Forward statements to a personal import address and Finlynq stages them automatically.",
          "Email rules with multi-condition matching (payee, body, amount) and a configurable retention window for raw emails.",
        ],
      },
      {
        heading: "Multi-currency",
        items: [
          "Reporting amounts are stored at the historical date rate per transaction, and flow reports sum the stored amounts.",
          "One display currency as the single source of truth, dollar-family symbols (C$, A$, and friends), and a USD default.",
          "Crypto is priced in USD with a Yahoo historical tier beyond CoinGecko's 365-day window, and precious metals are priced from Yahoo futures.",
          "Currency dropdowns are scoped to the currencies you actually use, with type-to-lookup to add more.",
        ],
      },
      {
        heading: "Security and OAuth",
        items: [
          "OAuth token revocation (RFC 7009) and a Connected Apps screen to manage grants.",
          "Unverified-app and external-redirect warnings on the consent screen, auto-expiry of inactive clients after 60 days, and unspecified-scope logging.",
          "A published /.well-known/security.txt (RFC 9116), the X-Powered-By header removed, and import numeric-bounds hardening.",
          "In-app change password and change email: a non-destructive key re-wrap that keeps your existing sessions valid.",
        ],
      },
      {
        heading: "Loans, admin, and the website",
        items: [
          "Loans and debt v2 with payment-driven or term-driven schedules, six payment frequencies, lease residual value, and account-linked balances.",
          "A sortable admin users table with last-active tracking, an OAuth grants panel, cross-user email oversight, a market-data rate-cache inspector, and an outbound API log.",
          "New comparison pages, a glossary, JSON-LD structured data, and llms.txt for AI crawlers.",
        ],
      },
      {
        heading: "Mobile",
        items: [
          "Finlynq is now live on both the App Store and Google Play, built from a single React Native codebase with the same encryption as the web app.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.3.0",
  },
  {
    version: "3.2.0",
    slug: "v3.2.0",
    name: "Finlynq v3.2.0",
    date: "2026-05-21",
    current: false,
    tagline:
      "Finlynq v3.2.0 rebuilt the statement import flow, shipped the v2 auto-categorization rules engine, and hardened the Content Security Policy.",
    summary: [
      "Finlynq v3.2.0 focused on getting money into the app cleanly and safely: a rewritten statement import flow, a more capable auto-categorization rules engine, and a stricter Content Security Policy.",
    ],
    sections: [
      {
        heading: "Import flow rewrite",
        items: [
          "A reworked statement import pipeline with clearer previews, duplicate detection, and per-account handling on the path to the unified import surface.",
        ],
      },
      {
        heading: "Rules engine v2",
        items: [
          "Auto-categorization rules moved to structured JSONB conditions and actions, supporting richer matching and multiple action kinds.",
        ],
      },
      {
        heading: "Security hardening",
        items: [
          "A stricter nonce-based Content Security Policy with strict-dynamic and no unsafe-inline in script-src.",
        ],
      },
    ],
    githubUrl: "https://github.com/finlynq/finlynq/releases/tag/v3.2.0",
  },
];

export const RELEASE_SLUGS = RELEASES.map((r) => r.slug);

export function getRelease(slug: string): Release | undefined {
  return RELEASES.find((r) => r.slug === slug);
}

/** Newest release first (used by the index + the "Latest" pointer). */
export const RELEASES_BY_DATE = [...RELEASES].sort((a, b) =>
  b.date.localeCompare(a.date),
);

export const LATEST_RELEASE = RELEASES_BY_DATE[0];
