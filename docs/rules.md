# Rules

Rules categorize and tidy up your transactions as they come in. You manage them under **Settings > Rules**.

A rule has one or more **conditions** and one or more **actions**. All the conditions must match before the actions run. Rules are tried from the highest priority to the lowest, and **only the first rule that matches is used**.

## Conditions

| Condition | What you can test |
| --- | --- |
| Payee, Note, Tags | Text in the field: contains, is exactly, or matches a regular expression |
| Amount | Greater than, less than, equal to, or between two amounts |
| Account | Is, or is not, one of your accounts |
| Currency | Is, or is not, a currency |
| Date | A day of the week, a day of the month, or between two dates |
| Merchant category code | One code, a prefix (`581` covers 5811 to 5814), or a list of codes |
| Ticker, Security name, Quantity | Details from an investment statement row |

## Actions

| Action | What it does |
| --- | --- |
| Set category | Puts the transaction in a category |
| Set tags | Sets the transaction's tags |
| Rename payee | Replaces the payee text, so "SQ *CORNER CAFE #1234" can become "Corner Cafe" |
| Move to account | Puts the row in another account, when you approve it |
| Set entered currency | Sets the currency the amount was entered in |
| Set holding | Links the row to one of your existing holdings |
| Create transfer pair | Records the row as a transfer to another of your accounts, when you approve it |
| Skip this row | Sets the bank row aside: it is never recorded as a transaction, and a later sync does not bring it back |
| Record investment transaction | Turns an investment row into a buy, sell, dividend, interest, fee, deposit or withdrawal |

Move to account, Create transfer pair, Skip this row and Record investment transaction act on rows from a bank feed or an imported file. They do nothing to transactions you already have.

## The catch-all rule

**Add catch-all rule** creates an ordinary rule with the lowest priority. It records anything no other rule matched under Uncategorized, so those rows don't wait for you.

## Good to know

- Rules change your transactions, never the bank rows themselves. What the bank sent stays as sent.
- Your rules' text (payees, notes, tags) is encrypted, like your transactions.
- An AI assistant connected through the [MCP server](https://finlynq.com/mcp-guide) can create and test rules for you.
