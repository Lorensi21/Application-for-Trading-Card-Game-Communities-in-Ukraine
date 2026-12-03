import readline from 'readline';
import { Readable } from 'stream';
import { createGunzip } from 'zlib';
import { pool } from '../config/db';
import { insertPriceSnapshots, upsertCardsBatch, upsertSetsBatch } from '../repositories/catalogRepository';
import { round2 } from '../utils/money';
import { buildHistory, type PricePoint } from '../utils/priceSeries';

type ScryCard = {
  id?: string;
  name?: string;
  lang?: string;
  layout?: string;
  set?: string;
  set_name?: string;
  set_type?: string;
  released_at?: string | null;
  rarity?: string;
  power?: string | null;
  cmc?: number | null;
  games?: string[];
  image_uris?: { normal?: string };
  card_faces?: { image_uris?: { normal?: string }; power?: string | null }[];
  prices?: { eur?: string | null; eur_foil?: string | null; usd?: string | null; usd_foil?: string | null };
  collector_number?: string;
};

type MagicCard = {
  cardId: string;
  setCode: string;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string;
  externalApiId: string;
  priceUAH: number;
  provider: 'scryfall' | 'estimated';
};

type SetBucket = {
  setCode: string;
  setName: string;
  releaseDate: string | null;
  totalCardsInSet: number;
  game: 'magic';
};

const SKIP_LAYOUTS = new Set([
  'token',
  'double_faced_token',
  'art_series',
  'emblem',
  'vanguard',
  'scheme',
  'planar',
  'dungeon',
]);

const SKIP_SET_TYPES = new Set(['token', 'memorabilia', 'art_series', 'vanguard']);

const RARITY: Record<string, string> = {
  common: 'Common',
  uncommon: 'Uncommon',
  rare: 'Rare',
  mythic: 'Mythic',
  special: 'Special',
  bonus: 'Bonus',
};

function money(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function powerOf(card: ScryCard): number {
  const raw = card.power ?? card.card_faces?.[0]?.power ?? '';
  const parsed = Number(String(raw).replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function estimateMagicEur(rarity: string | null): number {
  const label = (rarity ?? '').toLowerCase();
  if (label.includes('mythic')) return 8;
  if (label.includes('rare')) return 1.5;
  if (label.includes('uncommon')) return 0.25;
  return 0.08;
}

function mapScryCard(card: ScryCard, eurUah: number, usdUah: number): MagicCard | null {
  if (card.lang !== 'en') return null;
  if (!card.id || !card.name || !card.set || !card.set_name) return null;
  if (card.layout && SKIP_LAYOUTS.has(card.layout)) return null;
  if (card.set_type && SKIP_SET_TYPES.has(card.set_type)) return null;
  if (!(card.games ?? []).includes('paper')) return null;
  const image = card.image_uris?.normal || card.card_faces?.[0]?.image_uris?.normal;
  if (!image) return null;
  const setCode = `mtg-${card.set}`.slice(0, 32);
  if (card.id.length > 64 || setCode.length > 32) return null;
  const rarity = RARITY[card.rarity ?? ''] ?? (card.rarity ? card.rarity.slice(0, 64) : null);
  const eur = money(card.prices?.eur) ?? money(card.prices?.eur_foil);
  const usd = money(card.prices?.usd) ?? money(card.prices?.usd_foil);
  const priceUAH = eur ? round2(eur * eurUah) : usd ? round2(usd * usdUah) : round2(estimateMagicEur(rarity) * eurUah);
  return {
    cardId: card.id,
    setCode,
    cardName: card.name.slice(0, 255),
    rarity,
    hitPoints: powerOf(card),
    manaCost: Math.max(0, Math.round(card.cmc ?? 0)),
    baseImageUrl: image,
    externalApiId: `${card.set}/${card.collector_number ?? card.id}`.slice(0, 128),
    priceUAH,
    provider: eur || usd ? 'scryfall' : 'estimated',
  };
}

async function openBulkStream(): Promise<readline.Interface> {
  const listed = await fetch('https://api.scryfall.com/bulk-data/default-cards', {
    headers: { 'User-Agent': 'koloda-catalog/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!listed.ok) throw new Error(`Scryfall bulk index returned HTTP ${listed.status}`);
  const body = (await listed.json()) as { jsonl_download_uri?: string };
  if (!body.jsonl_download_uri) throw new Error('Scryfall bulk file URL is missing');
  const file = await fetch(body.jsonl_download_uri, {
    headers: { 'User-Agent': 'koloda-catalog/1.0', 'Accept-Encoding': 'identity' },
  });
  if (!file.ok || !file.body) throw new Error(`Scryfall bulk download returned HTTP ${file.status}`);
  const source = Readable.fromWeb(file.body);
  const first = await new Promise<Buffer>((resolve, reject) => {
    source.once('data', (chunk: Buffer | string) => {
      source.pause();
      resolve(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    source.once('error', reject);
  });
  source.unshift(first);
  const gzip = first.length >= 2 && first[0] === 0x1f && first[1] === 0x8b;
  const input = gzip ? source.pipe(createGunzip()) : source;
  return readline.createInterface({ input, crlfDelay: Infinity });
}

async function flush(batch: MagicCard[], sets: Map<string, SetBucket>): Promise<void> {
  const touched = [...new Set(batch.map((card) => card.setCode))]
    .map((setCode) => sets.get(setCode))
    .filter((set): set is SetBucket => Boolean(set));
  await upsertSetsBatch(pool, touched);
  await upsertCardsBatch(pool, batch);
  await insertPriceSnapshots(
    pool,
    batch.flatMap((card) => buildHistory(card.cardId, card.priceUAH, card.provider)),
  );
}

/**
 * English paper Magic printings from Scryfall's free bulk file. No API key. New printings are imported with their history;
 * printings already in the catalog get today's Scryfall price (none when Scryfall has no price for them).
 */
export async function syncMagicCatalog(
  rates: { eurUah: number; usdUah: number },
  known: Set<string>,
  refresh: { stamp: string; pricedToday: Set<string> },
): Promise<{ added: number; refreshed: number }> {
  const lines = await openBulkStream();
  const sets = new Map<string, SetBucket>();
  let batch: MagicCard[] = [];
  let prices: PricePoint[] = [];
  let added = 0;
  let refreshed = 0;
  let scanned = 0;
  for await (const line of lines) {
    if (!line.trim()) continue;
    scanned += 1;
    let raw: ScryCard;
    try {
      raw = JSON.parse(line) as ScryCard;
    } catch {
      continue;
    }
    const card = mapScryCard(raw, rates.eurUah, rates.usdUah);
    if (!card) continue;
    if (known.has(card.cardId)) {
      if (card.provider === 'scryfall' && !refresh.pricedToday.has(card.cardId)) {
        prices.push({ cardId: card.cardId, priceUAH: card.priceUAH, recordedAt: refresh.stamp, dataProvider: 'scryfall' });
        if (prices.length >= 2000) {
          refreshed += await insertPriceSnapshots(pool, prices);
          prices = [];
        }
      }
      continue;
    }
    known.add(card.cardId);
    const current = sets.get(card.setCode);
    const releaseDate = raw.released_at?.slice(0, 10) ?? null;
    if (!current) {
      sets.set(card.setCode, {
        setCode: card.setCode,
        setName: raw.set_name!.slice(0, 255),
        releaseDate,
        totalCardsInSet: 1,
        game: 'magic',
      });
    } else {
      current.totalCardsInSet += 1;
      if (releaseDate && (!current.releaseDate || releaseDate < current.releaseDate)) current.releaseDate = releaseDate;
    }
    batch.push(card);
    added += 1;
    if (batch.length >= 250) {
      await flush(batch, sets);
      batch = [];
      if (added % 2000 === 0) console.log(`Magic: saved ${added} new paper cards…`);
    }
  }
  if (batch.length > 0) await flush(batch, sets);
  if (prices.length > 0) refreshed += await insertPriceSnapshots(pool, prices);
  await pool.query(
    `UPDATE card_sets cs
     SET total_cards_in_set = counted.n
     FROM (SELECT set_code, COUNT(*)::int AS n FROM cards GROUP BY set_code) counted
     WHERE cs.set_code = counted.set_code AND cs.game = 'magic'`,
  );
  console.log(`Magic: scanned ${scanned} Scryfall rows, added ${added} English paper cards across ${sets.size} sets, refreshed ${refreshed} prices`);
  return { added, refreshed };
}
