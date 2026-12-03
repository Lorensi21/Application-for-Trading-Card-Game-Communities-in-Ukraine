import type { Listing } from '../types';

/**
 * What the market showed when the user last left it: results already loaded (including "Show more" pages) and the scroll
 * position. Going back to the same market URL restores it as it was instead of starting over. Kept in memory only, so a
 * page reload starts again from the URL.
 */
export type MarketSnapshot = { search: string; listings: Listing[]; page: number; total: number; scrollY: number; savedAt: number };

/** Older results are fetched again (the filters are still kept), so cards sold in the meantime do not linger. */
const SNAPSHOT_TTL_MS = 10 * 60_000;

let snapshot: MarketSnapshot | null = null;

export function saveMarketSnapshot(next: Omit<MarketSnapshot, 'savedAt'>): void {
  snapshot = { ...next, savedAt: Date.now() };
}

/** The saved view for this exact search, if it is recent and still has results. */
export function marketSnapshotFor(search: string): MarketSnapshot | null {
  if (!snapshot || snapshot.search !== search || snapshot.listings.length === 0) return null;
  return Date.now() - snapshot.savedAt < SNAPSHOT_TTL_MS ? snapshot : null;
}

/** Called after a purchase or unlisting: the market keeps its filters but reloads its results. */
export function forgetMarketResults(): void {
  if (snapshot) snapshot = { ...snapshot, listings: [] };
}
