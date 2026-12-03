import { CATALOG_SETS } from '../config/constants';
import { FALLBACK_CARDS } from '../db/fallbackCatalog';
import { pool } from '../config/db';
import {
  insertCardsIfMissing,
  insertPriceSnapshots,
  listCardIds,
  listCardsPricedSince,
  upsertCardsBatch,
  upsertSetsBatch,
} from '../repositories/catalogRepository';
import { repairMissingPokemonImages } from './pokemonImageRepair';
import { syncMagicCatalog } from './magicCatalog';
import { round2 } from '../utils/money';
import { buildHistory, dailyStamp, type PricePoint } from '../utils/priceSeries';

type RemoteCard = {
  id?: string;
  name?: string;
  rarity?: string;
  hp?: number | string;
  retreat?: number;
  image?: string;
  pricing?: { cardmarket?: Record<string, unknown> };
  variants_detailed?: { pricing?: { cardmarket?: Record<string, unknown> } }[];
};

type TcgSetBrief = {
  id: string;
  localId?: string;
  name: string;
  image?: string;
};

type TcgSet = {
  name?: string;
  serie?: { id?: string };
  releaseDate?: string;
  cardCount?: { official?: number; total?: number };
  cards?: TcgSetBrief[];
};

type TcgSetResume = { id: string; name: string };

type PokemonSetRef = { setCode: string; setName: string; releaseDate: string; series: string };

type OpCard = {
  market_price?: number | null;
  inventory_price?: number | null;
  card_name?: string;
  set_name?: string;
  rarity?: string;
  card_set_id?: string;
  card_image_id?: string;
  card_image?: string;
  card_cost?: string | number | null;
  card_power?: string | number | null;
  life?: string | number | null;
};

export type SyncedCard = {
  cardId: string;
  setCode: string;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string;
  externalApiId: string;
  priceUAH: number;
  provider: 'cardmarket' | 'optcg' | 'estimated';
  detailComplete: boolean;
};

type OnePieceSetRef = { setCode: string; setName: string; releaseDate: string };

const OP_RARITY: Record<string, string> = {
  C: 'Common',
  UC: 'Uncommon',
  R: 'Rare',
  SR: 'Super Rare',
  SEC: 'Secret Rare',
  L: 'Leader',
  P: 'Promo',
  SP: 'Special',
};

const fallbackById = new Map(FALLBACK_CARDS.map((card) => [card.cardId, card]));

function pokemonCdnImage(setCode: string, localId: string): string {
  const number = /^\d+$/.test(localId) ? String(Number(localId)) : localId;
  return `https://images.pokemontcg.io/${setCode}/${number}_hires.png`;
}

function imageFor(setCode: string, cardId: string, series: string, remote?: string): string {
  if (remote) return remote.endsWith('.webp') || remote.endsWith('.png') || remote.endsWith('.jpg') ? remote : `${remote}/high.webp`;
  const local = cardId.startsWith(`${setCode}-`) ? cardId.slice(setCode.length + 1) : cardId;
  if (local) return pokemonCdnImage(setCode, local);
  return `https://assets.tcgdex.net/en/${series}/${setCode}/high.webp`;
}

function pickEur(source: Record<string, unknown> | undefined): number | null {
  if (!source) return null;
  for (const key of ['avg7', 'avg', 'trend', 'avg30', 'low']) {
    const value = source[key];
    if (typeof value === 'number' && value > 0) return value;
  }
  return null;
}

function remoteEur(card: RemoteCard): number | null {
  const direct = pickEur(card.pricing?.cardmarket);
  if (direct) return direct;
  for (const variant of card.variants_detailed ?? []) {
    const price = pickEur(variant.pricing?.cardmarket);
    if (price) return price;
  }
  return null;
}

export function estimateEur(rarity: string | null, name: string): number {
  const label = `${rarity ?? ''} ${name}`.toLowerCase();
  if (label.includes('charizard') || label.includes('secret')) return 80;
  if (label.includes('leader') || label.includes('illustration') || label.includes('special') || label.includes('ultra')) return 20;
  if (label.includes(' ex') || label.includes('double') || label.includes('super')) return 10;
  if (label.includes('holo') || /\bv\b/.test(label)) return 5;
  if (label.includes('rare')) return 2;
  if (label.includes('uncommon')) return 0.6;
  if (label.includes('common')) return 0.2;
  return 1;
}

async function fetchJson<T>(url: string, attempts = 3): Promise<T | null> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'koloda-catalog/1.0' },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      if (attempt === attempts - 1) {
        console.warn(`Catalog fetch failed for ${url}: ${error instanceof Error ? error.message : 'unknown error'}`);
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
    }
  }
  return null;
}

async function fetchFxRates(): Promise<{ eurUah: number; usdUah: number }> {
  try {
    const response = await fetch('https://open.er-api.com/v6/latest/EUR', { signal: AbortSignal.timeout(12_000) });
    if (response.ok) {
      const body = (await response.json()) as { rates?: { UAH?: number; USD?: number } };
      const uah = body.rates?.UAH;
      const usd = body.rates?.USD;
      if (uah && uah > 0 && usd && usd > 0) return { eurUah: uah, usdUah: uah / usd };
    }
  } catch (error) {
    console.warn(`FX rate unavailable, using fallbacks: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  return { eurUah: 50.4, usdUah: 41.5 };
}

function asInt(value: unknown): number {
  const parsed = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function displayName(name: string): string {
  let current = name.trim();
  let next = current.replace(/\s+\([^)]*\)\s*$/, '').trim();
  while (next && next !== current) {
    current = next;
    next = current.replace(/\s+\([^)]*\)\s*$/, '').trim();
  }
  return current || name.trim();
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function fromFallback(set: PokemonSetRef, rate: number): SyncedCard[] {
  return FALLBACK_CARDS.filter((card) => card.cardId.startsWith(`${set.setCode}-`)).map((card) => ({
    cardId: card.cardId,
    setCode: set.setCode,
    cardName: card.name,
    rarity: card.rarity,
    hitPoints: card.hp,
    manaCost: card.retreat,
    baseImageUrl: imageFor(set.setCode, card.cardId, set.series),
    externalApiId: card.cardId,
    priceUAH: round2(card.eur * rate),
    provider: 'estimated' as const,
    detailComplete: false,
  }));
}

async function loadPokemon(set: PokemonSetRef, brief: TcgSetBrief, rate: number): Promise<SyncedCard> {
  const remote = await fetchJson<RemoteCard>(`https://api.tcgdex.net/v2/en/cards/${brief.id}`, 2);
  const fallback = fallbackById.get(brief.id);
  const cardName = remote?.name || brief.name || fallback?.name || brief.id;
  const rawRarity = remote?.rarity || fallback?.rarity || null;
  const rarity = rawRarity && rawRarity.toLowerCase() !== 'none' ? rawRarity : null;
  const eur = remote ? remoteEur(remote) : null;
  const provider = eur ? 'cardmarket' : 'estimated';
  const priceEur = eur ?? fallback?.eur ?? estimateEur(rarity, cardName);
  return {
    cardId: brief.id,
    setCode: set.setCode,
    cardName,
    rarity,
    hitPoints: Number(remote?.hp ?? fallback?.hp ?? 0) || 0,
    manaCost: Number(remote?.retreat ?? fallback?.retreat ?? 0) || 0,
    baseImageUrl: imageFor(set.setCode, brief.id, set.series, remote?.image || brief.image),
    externalApiId: brief.id,
    priceUAH: round2(priceEur * rate),
    provider,
    detailComplete: Boolean(remote?.name),
  };
}

function loadOnePiece(set: OnePieceSetRef, row: OpCard, usdUah: number): SyncedCard | null {
  const cardId = row.card_image_id || row.card_set_id;
  const cardName = displayName(row.card_name || '');
  if (!cardId || !cardName || !row.card_image) return null;
  const rarity = OP_RARITY[row.rarity ?? ''] ?? row.rarity ?? null;
  const usd = [row.market_price, row.inventory_price].find((value) => typeof value === 'number' && value > 0) ?? null;
  const priceUsd = usd ?? estimateEur(rarity, cardName);
  return {
    cardId,
    setCode: set.setCode,
    cardName,
    rarity,
    hitPoints: asInt(row.card_power) || asInt(row.life),
    manaCost: asInt(row.card_cost),
    baseImageUrl: row.card_image,
    externalApiId: row.card_set_id || cardId,
    priceUAH: round2(priceUsd * usdUah),
    provider: usd ? 'optcg' : 'estimated',
    detailComplete: true,
  };
}

/** Today's Cardmarket price of a card already in the catalog, or null when TCGdex has none (no estimate is stored). */
async function pokemonPrice(cardId: string, rate: number, stamp: string): Promise<PricePoint | null> {
  const remote = await fetchJson<RemoteCard>(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(cardId)}`, 2);
  const eur = remote ? remoteEur(remote) : null;
  return eur ? { cardId, priceUAH: round2(eur * rate), recordedAt: stamp, dataProvider: 'cardmarket' } : null;
}

async function loadPokemonSet(
  set: PokemonSetRef,
  rate: number,
  known: Set<string>,
  refresh: { stamp: string; pricedToday: Set<string> },
): Promise<{ cards: SyncedCard[]; prices: PricePoint[]; total: number; name: string; releaseDate: string | null; series: string }> {
  const remote = await fetchJson<TcgSet>(`https://api.tcgdex.net/v2/en/sets/${set.setCode}`);
  const briefs = remote?.cards ?? [];
  const series = remote?.serie?.id || set.series;
  const resolved = { ...set, series };
  if (briefs.length === 0) {
    console.warn(`TCGdex set ${set.setCode} unavailable. Using the local fallback list.`);
    const cards = fromFallback(resolved, rate).filter((card) => !known.has(card.cardId));
    return { cards, prices: [], total: cards.length, name: set.setName, releaseDate: set.releaseDate || null, series };
  }
  const pending = briefs.filter((brief) => !known.has(brief.id));
  const stale = briefs.filter((brief) => known.has(brief.id) && !refresh.pricedToday.has(brief.id));
  if (pending.length > 0) console.log(`Enriching ${pending.length} ${remote?.name || set.setName} cards…`);
  const cards = await mapPool(pending, 8, (brief) => loadPokemon(resolved, brief, rate));
  const prices = (await mapPool(stale, 8, (brief) => pokemonPrice(brief.id, rate, refresh.stamp))).filter(
    (point): point is PricePoint => point !== null,
  );
  return {
    cards,
    prices,
    total: remote?.cardCount?.official || remote?.cardCount?.total || briefs.length,
    name: remote?.name || set.setName,
    releaseDate: (remote?.releaseDate || set.releaseDate || '').slice(0, 10) || null,
    series,
  };
}

async function loadOnePieceSet(set: OnePieceSetRef, usdUah: number): Promise<{ cards: SyncedCard[]; total: number; name: string; releaseDate: string | null } | null> {
  const rows = await fetchJson<OpCard[]>(`https://optcgapi.com/api/sets/${set.setCode}/`);
  if (!rows?.length) {
    console.warn(`One Piece set ${set.setCode} unavailable.`);
    return null;
  }
  const seen = new Set<string>();
  const cards: SyncedCard[] = [];
  for (const row of rows) {
    const card = loadOnePiece(set, row, usdUah);
    if (!card || seen.has(card.cardId)) continue;
    seen.add(card.cardId);
    cards.push(card);
  }
  return { cards, total: cards.length, name: rows[0]?.set_name || set.setName, releaseDate: set.releaseDate || null };
}

type SavedSet = { setCode: string; setName: string; releaseDate: string | null; totalCardsInSet: number; game: string };

async function saveCards(set: SavedSet, cards: SyncedCard[], known: Set<string>): Promise<void> {
  const fresh = cards.filter((card) => !known.has(card.cardId));
  if (fresh.length === 0) {
    await upsertSetsBatch(pool, [set]);
    return;
  }
  const points = fresh.flatMap((card) => buildHistory(card.cardId, card.priceUAH, card.provider));
  await upsertSetsBatch(pool, [set]);
  await writeInChunks(fresh.filter((card) => card.detailComplete), 400, (chunk) => upsertCardsBatch(pool, chunk));
  await writeInChunks(fresh.filter((card) => !card.detailComplete), 400, (chunk) => insertCardsIfMissing(pool, chunk));
  await savePrices(points);
  for (const card of fresh) known.add(card.cardId);
}

/** Writes price points in chunks and returns how many were new. */
async function savePrices(points: PricePoint[]): Promise<number> {
  let written = 0;
  await writeInChunks(points, 2000, async (chunk) => {
    written += await insertPriceSnapshots(pool, chunk);
  });
  return written;
}

async function pokemonSets(): Promise<PokemonSetRef[]> {
  const index = await fetchJson<TcgSetResume[]>('https://api.tcgdex.net/v2/en/sets');
  if (index?.length) {
    return index
      .filter((set) => set.id && set.name)
      .map((set) => ({ setCode: set.id, setName: set.name, releaseDate: '', series: 'base' }));
  }
  console.warn('TCGdex set index unavailable. Falling back to the curated Pokémon sets.');
  return CATALOG_SETS.filter((set) => set.game === 'pokemon').map((set) => ({
    setCode: set.setCode,
    setName: set.setName,
    releaseDate: set.releaseDate,
    series: set.series,
  }));
}

async function onePieceSets(): Promise<OnePieceSetRef[]> {
  const index = await fetchJson<{ set_id?: string; set_name?: string }[]>('https://optcgapi.com/api/allSets/');
  if (index?.length) {
    return index
      .filter((set) => set.set_id && set.set_name)
      .map((set) => ({ setCode: set.set_id!, setName: set.set_name!, releaseDate: '' }));
  }
  console.warn('One Piece set index unavailable. Falling back to the curated sets.');
  return CATALOG_SETS.filter((set) => set.game === 'onepiece').map((set) => ({
    setCode: set.setCode,
    setName: set.setName,
    releaseDate: set.releaseDate,
  }));
}

async function writeInChunks<T>(items: T[], size: number, write: (chunk: T[]) => Promise<void>): Promise<void> {
  for (let index = 0; index < items.length; index += size) {
    await write(items.slice(index, index + size));
  }
}

/**
 * The daily catalog job. New cards are imported with their history; every card already in the catalog gets today's real
 * market price (Cardmarket via TCGdex, OPTCG, Scryfall). Cards with no market price get no new point rather than a guess.
 */
export async function syncCuratedCatalog(): Promise<{ sets: number; cards: number; rate: number; pricesRefreshed: number }> {
  const rates = await fetchFxRates();
  const known = new Set(await listCardIds(pool));
  const stamp = dailyStamp();
  const refresh = { stamp, pricedToday: await listCardsPricedSince(pool, stamp) };
  let sets = 0;
  let added = 0;
  let refreshed = 0;

  for (const set of await pokemonSets()) {
    const loaded = await loadPokemonSet(set, rates.eurUah, known, refresh);
    await saveCards(
      { setCode: set.setCode, setName: loaded.name, releaseDate: loaded.releaseDate, totalCardsInSet: loaded.total, game: 'pokemon' },
      loaded.cards,
      known,
    );
    const priced = await savePrices(loaded.prices);
    sets += 1;
    added += loaded.cards.length;
    refreshed += priced;
    console.log(`${loaded.name}: ${loaded.cards.length} new cards, ${priced} prices refreshed`);
  }

  for (const set of await onePieceSets()) {
    const loaded = await loadOnePieceSet(set, rates.usdUah);
    if (!loaded) continue;
    const fresh = loaded.cards.filter((card) => !known.has(card.cardId));
    const prices: PricePoint[] = loaded.cards
      .filter((card) => known.has(card.cardId) && !refresh.pricedToday.has(card.cardId) && card.provider === 'optcg')
      .map((card) => ({ cardId: card.cardId, priceUAH: card.priceUAH, recordedAt: stamp, dataProvider: 'optcg' }));
    await saveCards(
      { setCode: set.setCode, setName: loaded.name, releaseDate: loaded.releaseDate, totalCardsInSet: loaded.total, game: 'onepiece' },
      fresh,
      known,
    );
    const priced = await savePrices(prices);
    sets += 1;
    added += fresh.length;
    refreshed += priced;
    console.log(`${loaded.name}: ${fresh.length} new cards, ${priced} prices refreshed`);
  }

  try {
    const magic = await syncMagicCatalog(rates, known, refresh);
    added += magic.added;
    refreshed += magic.refreshed;
  } catch (error) {
    console.warn(`Magic sync failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  }

  try {
    await repairMissingPokemonImages();
  } catch (error) {
    console.warn(`Pokémon image repair failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  }

  const totals = await pool.query<{ cards: string; sets: string }>(
    `SELECT (SELECT COUNT(*) FROM cards)::text AS cards, (SELECT COUNT(*) FROM card_sets)::text AS sets`,
  );
  console.log(`Added ${added} cards and refreshed ${refreshed} prices this run`);
  return {
    sets: Number(totals.rows[0]?.sets ?? sets),
    cards: Number(totals.rows[0]?.cards ?? known.size),
    rate: round2(rates.eurUah),
    pricesRefreshed: refreshed,
  };
}

export { repairMissingPokemonImages };
