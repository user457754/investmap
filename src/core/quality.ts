// When a figure is uncertain enough to warn about. Pure, so the rules can be tested without a DOM.

/**
 * A published price per m² based on fewer sales than this gets a "few sales" warning. Statistics
 * Finland does not publish a postal code area's price with fewer than 6 sales, so the warning
 * covers the thin band of 6–9 sales, where one sale moves the mean noticeably.
 */
export const FEW_SALES = 10;

/** True when a count of sales is known and below the warning threshold. */
export function isFewSales(count: number | null | undefined): boolean {
  return typeof count === 'number' && Number.isFinite(count) && count < FEW_SALES;
}

/**
 * The count to warn about for a price change, which rests on two years' prices: the smaller of
 * the two years' counts when either is below the threshold, else null.
 */
export function fewSalesOfChange(
  now: number | null | undefined,
  before: number | null | undefined,
): number | null {
  const few = [now, before].filter(isFewSales) as number[];
  return few.length === 0 ? null : Math.min(...few);
}
