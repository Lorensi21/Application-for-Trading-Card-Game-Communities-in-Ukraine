import { pool } from '../config/db';
import { updateCardImages } from '../repositories/catalogRepository';

const TCGDEX = 'https://api.tcgdex.net/v2/en/sets';
const DATA = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master';

type TcgBrief = { id: string; localId?: string; name?: string; image?: string };
type TcgSet = { name?: string; cards?: TcgBrief[] };
type PtcgSet = { id: string; name: string };
type PtcgCard = { name?: string; number?: string; images?: { large?: string; small?: string } };
type MissingCard = { cardId: string; setCode: string; localId: string; name: string };

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function numberVariants(localId: string): string[] {
  const variants: string[] = [];
  const add = (value: string) => {
    const decoded = /%[0-9a-f]{2}/i.test(value) ? safeDecode(value) : value;
    if (decoded && !variants.includes(decoded)) variants.push(decoded);
  };
  add(localId);
  if (/^\d+$/.test(localId)) add(String(Number(localId)));
  const match = localId.match(/^([A-Za-z]*)(\d+)([A-Za-z]*)$/);
  if (match) add(`${match[1]}${Number(match[2])}${match[3]}`);
  return variants;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function fetchJson<T>(url: string): Promise<T | null> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'koloda-catalog/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(40_000),
      });
      if (!response.ok) throw new Error(String(response.status));
      return (await response.json()) as T;
    } catch {
      if (attempt === 3) return null;
    }
  }
  return null;
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

async function imageExists(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0', 'User-Agent': 'koloda-catalog/1.0' },
      signal: AbortSignal.timeout(12_000),
    });
    return response.ok || response.status === 206;
  } catch {
    return false;
  }
}

/** Official Pokémon TCG set ids use different codes for a few TCGdex sets. */
function aliasFor(setCode: string, setName: string, sets: PtcgSet[]): string[] {
  const known = new Set(sets.map((set) => set.id));
  if (known.has(setCode)) return [setCode];
  const name = normalizeName(setName);
  const exact = sets.filter((set) => normalizeName(set.name) === name);
  if (exact.length === 1) return [exact[0].id];
  if (exact.length > 1) return [];

  const tokens = name.split(' ').filter(Boolean);
  let best: { id: string; overlap: number; extra: number } | null = null;
  let tie = false;
  for (const set of sets) {
    const official = normalizeName(set.name).split(' ').filter(Boolean);
    if (official.length < 2 || tokens.length < 2) continue;
    const officialTokens = new Set(official);
    const tokenSet = new Set(tokens);
    const phraseInside = ` ${name} `.includes(` ${official.join(' ')} `);
    const tokensInside = tokens.every((token) => officialTokens.has(token));
    if (!phraseInside && !tokensInside) continue;
    const overlap = official.filter((token) => tokenSet.has(token)).length;
    const extra = phraseInside ? tokens.length - official.length : official.length - tokens.length;
    if (extra < 0 || extra > 3 || overlap < 2) continue;
    if (!best || overlap > best.overlap || (overlap === best.overlap && extra < best.extra)) {
      best = { id: set.id, overlap, extra };
      tie = false;
    } else if (best && overlap === best.overlap && extra === best.extra && set.id !== best.id) {
      tie = true;
    }
  }
  return best && !tie ? [best.id] : [];
}

/**
 * TCGdex omits artwork for promos and alternate printings. The Pokémon TCG
 * image CDN still has many of those files, sometimes under a different set
 * code or an unpadded collector number.
 */
export async function repairMissingPokemonImages(): Promise<number> {
  const index = await fetchJson<{ id: string; name: string }[]>(TCGDEX);
  const ptcgSets = await fetchJson<PtcgSet[]>(`${DATA}/sets/en.json`);
  if (!index?.length || !ptcgSets?.length) return 0;

  const missing: MissingCard[] = [];
  const aliases = new Map<string, string[]>();
  for (const set of index) {
    const remote = await fetchJson<TcgSet>(`${TCGDEX}/${set.id}`);
    const setName = remote?.name || set.name;
    aliases.set(set.id, aliasFor(set.id, setName, ptcgSets));
    for (const card of remote?.cards ?? []) {
      if (card.image || !card.id) continue;
      const localId = card.localId || (card.id.startsWith(`${set.id}-`) ? card.id.slice(set.id.length + 1) : '');
      if (!localId) continue;
      missing.push({ cardId: card.id, setCode: set.id, localId, name: card.name ?? '' });
    }
  }

  const needed = new Set(missing.flatMap((card) => aliases.get(card.setCode) ?? []));
  const byNumber = new Map<string, { image: string; name: string }>();
  const byName = new Map<string, string[]>();
  await mapPool([...needed], 8, async (setId) => {
    const cards = await fetchJson<PtcgCard[]>(`${DATA}/cards/en/${setId}.json`);
    for (const card of cards ?? []) {
      const image = card.images?.large || card.images?.small;
      const number = card.number;
      if (!image || !number) continue;
      byNumber.set(`${setId}/${number}`, { image, name: normalizeName(card.name ?? '') });
      const key = `${setId}/${normalizeName(card.name ?? '')}`;
      const images = byName.get(key) ?? [];
      if (!images.includes(image)) images.push(image);
      byName.set(key, images);
    }
  });

  const candidates: { cardId: string; baseImageUrl: string }[] = [];
  for (const card of missing) {
    const wanted = normalizeName(card.name);
    let image = '';
    for (const setId of aliases.get(card.setCode) ?? []) {
      for (const number of numberVariants(card.localId)) {
        const row = byNumber.get(`${setId}/${number}`);
        if (!row) continue;
        if (wanted && row.name && wanted !== row.name) continue;
        image = row.image;
        break;
      }
      if (image) break;
      const images = byName.get(`${setId}/${wanted}`) ?? [];
      if (images.length === 1) image = images[0];
    }
    if (image) candidates.push({ cardId: card.cardId, baseImageUrl: image });
  }

  console.log(`Checking ${candidates.length} replacement images for ${missing.length} Pokémon cards…`);
  const confirmed: { cardId: string; baseImageUrl: string }[] = [];
  await mapPool(candidates, 12, async (card) => {
    if (await imageExists(card.baseImageUrl)) confirmed.push(card);
  });
  for (let index = 0; index < confirmed.length; index += 400) {
    await updateCardImages(pool, confirmed.slice(index, index + 400));
  }
  await pool.query(`UPDATE cards SET rarity = NULL WHERE rarity ILIKE 'none'`);
  console.log(`Restored images for ${confirmed.length} cards`);
  return confirmed.length;
}
