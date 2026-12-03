/**
 * Latest two price points for a card aliased as `c`, exposed as `price.latest_price_uah` / `price.previous_price_uah`.
 * Reads the trigger-maintained card_latest_prices cache (migration 007) instead of probing price_history per card.
 */
export const LATEST_PRICE_JOIN = `
LEFT JOIN card_latest_prices price ON price.card_id = c.card_id
`;

/** Escapes LIKE wildcards so a search for "50%" or "OP01_001" matches those characters literally. */
export function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Change between the card's two newest price points (day over day once the daily refresh runs); used for sorting. */
export const PRICE_CHANGE_EXPR = `(CASE
  WHEN price.previous_price_uah IS NULL OR price.previous_price_uah = 0 THEN NULL
  ELSE (price.latest_price_uah - price.previous_price_uah) / price.previous_price_uah
END)`;
