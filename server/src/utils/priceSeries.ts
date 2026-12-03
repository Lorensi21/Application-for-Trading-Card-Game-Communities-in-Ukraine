import { round2 } from './money';

/** Back-filled history made up from one real price. Never shown or stored as if a market had recorded it. */
export const SYNTHETIC_PROVIDER = 'synthetic';
/** Providers whose points are not recorded market data: a rarity-based guess, or synthetic back-fill. */
export const ESTIMATED_PROVIDERS = ['estimated', SYNTHETIC_PROVIDER] as const;

export type PricePoint = { cardId: string; priceUAH: number; recordedAt: string; dataProvider: string };

/** Every daily point is stamped 00:01 UTC, so one card gets at most one point per provider per day. */
export function dailyStamp(daysAgo = 0): string {
  const recorded = new Date();
  recorded.setUTCHours(0, 1, 0, 0);
  recorded.setUTCDate(recorded.getUTCDate() - daysAgo);
  return recorded.toISOString();
}

function wobble(cardId: string, offset: number): number {
  let hash = 0;
  const text = `${cardId}:${offset}`;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) >>> 0;
  return 0.94 + ((hash % 1000) / 1000) * 0.1;
}

/**
 * Ninety daily UAH points ending today, so a newly imported card has a chart from day one. Only today's point is the
 * provider's real price; the 89 days before it are a deterministic wobble around it and are stored as `synthetic`.
 * Real points then accumulate from the daily price refresh.
 */
export function buildHistory(cardId: string, priceUAH: number, provider: string): PricePoint[] {
  return Array.from({ length: 90 }, (_, index) => {
    const offset = 89 - index;
    const factor = offset === 0 ? 1 : wobble(cardId, offset);
    return {
      cardId,
      priceUAH: Math.max(0.01, round2(priceUAH * factor)),
      recordedAt: dailyStamp(offset),
      dataProvider: offset === 0 ? provider : SYNTHETIC_PROVIDER,
    };
  });
}
