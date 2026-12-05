/**
 * Dashboard Insights grid (GH #505): every insight card goes in one grid whose
 * column count follows how many cards are showing, so no row ends in an
 * empty slot. Alerts and Recurring come and go with the data, which used to
 * leave Recurring alone on the left with a blank column beside it.
 *
 * 1 card: one column. 3 cards: three columns, like the rows above. Otherwise
 * (2 or 4): two columns.
 */
export function insightGridClass(cardCount: number): string {
  if (cardCount <= 1) return "grid grid-cols-1 gap-5";
  if (cardCount === 3) return "grid grid-cols-1 lg:grid-cols-3 gap-5";
  return "grid grid-cols-1 lg:grid-cols-2 gap-5";
}
