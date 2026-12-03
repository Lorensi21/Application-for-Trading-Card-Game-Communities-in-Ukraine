import { asNum, iso } from '../utils/money';
import type { Db } from '../utils/transaction';
import type { PriceSort } from '../domain/types';
import { ESTIMATED_PROVIDERS } from '../utils/priceSeries';
import { LATEST_PRICE_JOIN, likeLiteral, PRICE_CHANGE_EXPR } from './sql';

export type CardRecord = {
  cardId: string;
  setCode: string;
  setName: string;
  releaseDate: string | null;
  totalCardsInSet: number;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string | null;
  externalApiId: string | null;
  latestPriceUAH: number | null;
  previousPriceUAH: number | null;
};

type CardRow = {
  card_id: string;
  set_code: string;
  set_name: string;
  release_date: Date | null;
  total_cards_in_set: number;
  card_name: string;
  rarity: string | null;
  hit_points: number;
  mana_cost: number;
  base_image_url: string | null;
  external_api_id: string | null;
  latest_price_uah: string | null;
  previous_price_uah: string | null;
};

function mapCard(row: CardRow): CardRecord {
  return {
    cardId: row.card_id,
    setCode: row.set_code,
    setName: row.set_name,
    releaseDate: row.release_date ? iso(row.release_date)?.slice(0, 10) ?? null : null,
    totalCardsInSet: row.total_cards_in_set,
    cardName: row.card_name,
    rarity: row.rarity,
    hitPoints: row.hit_points,
    manaCost: row.mana_cost,
    baseImageUrl: row.base_image_url,
    externalApiId: row.external_api_id,
    latestPriceUAH: asNum(row.latest_price_uah),
    previousPriceUAH: asNum(row.previous_price_uah),
  };
}

const CARD_SELECT = `
  SELECT
    c.card_id, c.set_code, cs.set_name, cs.release_date, cs.total_cards_in_set,
    c.card_name, c.rarity, c.hit_points, c.mana_cost, c.base_image_url, c.external_api_id,
    price.latest_price_uah, price.previous_price_uah
  FROM cards c
  JOIN card_sets cs ON cs.set_code = c.set_code
  ${LATEST_PRICE_JOIN}
`;

function cardOrder(sort?: PriceSort): string {
  switch (sort) {
    case 'price_asc':
      return 'price.latest_price_uah ASC NULLS LAST, c.card_name ASC';
    case 'change_desc':
      return `${PRICE_CHANGE_EXPR} DESC NULLS LAST, c.card_name ASC`;
    case 'change_asc':
      return `${PRICE_CHANGE_EXPR} ASC NULLS LAST, c.card_name ASC`;
    case 'price_desc':
    default:
      return 'price.latest_price_uah DESC NULLS LAST, c.card_name ASC';
  }
}

const CARD_FILTERS = `
  WHERE ($1::text IS NULL OR c.card_name ILIKE '%' || $1 || '%' OR c.card_id ILIKE '%' || $1 || '%')
    AND ($2::text IS NULL OR c.set_code = $2)
    AND ($3::text IS NULL OR c.rarity = $3)
    AND ($4::text IS NULL OR cs.game = $4)
    AND ($5::numeric IS NULL OR price.latest_price_uah >= $5)
    AND ($6::numeric IS NULL OR price.latest_price_uah <= $6)
`;

/**
 * One page of the catalog plus the total. The total is a separate COUNT: with `COUNT(*) OVER()` in the page query, Postgres
 * had to sort every matching card (126k, spilling to disk on the 4 MB work_mem) instead of keeping just the top page.
 */
export async function searchCards(
  db: Db,
  filters: { q?: string; setCode?: string; rarity?: string; game?: string; minPrice?: number; maxPrice?: number; sort?: PriceSort; page: number; limit: number },
): Promise<{ items: CardRecord[]; total: number }> {
  const offset = (filters.page - 1) * filters.limit;
  const params = [
    filters.q ? likeLiteral(filters.q) : null,
    filters.setCode ?? null,
    filters.rarity ?? null,
    filters.game ?? null,
    filters.minPrice ?? null,
    filters.maxPrice ?? null,
  ];
  const [page, count] = await Promise.all([
    db.query<CardRow>(`${CARD_SELECT} ${CARD_FILTERS} ORDER BY ${cardOrder(filters.sort)} LIMIT $7 OFFSET $8`, [
      ...params,
      filters.limit,
      offset,
    ]),
    db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM cards c
       JOIN card_sets cs ON cs.set_code = c.set_code
       ${LATEST_PRICE_JOIN}
       ${CARD_FILTERS}`,
      params,
    ),
  ]);
  return { items: page.rows.map(mapCard), total: Number(count.rows[0]?.total ?? 0) };
}

export async function findCardById(db: Db, cardId: string): Promise<CardRecord | null> {
  const { rows } = await db.query<CardRow>(`${CARD_SELECT} WHERE c.card_id = $1`, [cardId]);
  return rows[0] ? mapCard(rows[0]) : null;
}

export async function listCardIds(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ card_id: string }>('SELECT card_id FROM cards');
  return rows.map((row) => row.card_id);
}

export async function listSets(db: Db): Promise<
  { setCode: string; setName: string; game: string; releaseDate: string | null; totalCardsInSet: number; cardCount: number }[]
> {
  const { rows } = await db.query<{
    set_code: string;
    set_name: string;
    game: string;
    release_date: Date | null;
    total_cards_in_set: number;
    card_count: string;
  }>(
    `SELECT cs.set_code, cs.set_name, cs.game, cs.release_date, cs.total_cards_in_set, COUNT(c.card_id)::text AS card_count
     FROM card_sets cs
     LEFT JOIN cards c ON c.set_code = cs.set_code
     GROUP BY cs.set_code
     ORDER BY cs.game ASC, cs.set_name ASC`,
  );
  return rows.map((row) => ({
    setCode: row.set_code,
    setName: row.set_name,
    game: row.game,
    releaseDate: row.release_date ? iso(row.release_date)?.slice(0, 10) ?? null : null,
    totalCardsInSet: row.total_cards_in_set,
    cardCount: Number(row.card_count),
  }));
}

export async function getSetCompletion(
  db: Db,
  setCode: string,
  userId: string | null,
): Promise<{ setCode: string; setName: string; totalCardsInSet: number; ownedCount: number } | null> {
  const { rows } = await db.query<{
    set_code: string;
    set_name: string;
    total_cards_in_set: number;
    owned_count: string;
  }>(
    `SELECT cs.set_code, cs.set_name, cs.total_cards_in_set,
            COALESCE((
              SELECT COUNT(DISTINCT pi.card_id)::text
              FROM portfolio_items pi
              JOIN portfolios p ON p.id = pi.portfolio_id
              JOIN cards owned ON owned.card_id = pi.card_id
              WHERE p.user_id = $2 AND owned.set_code = cs.set_code
                -- A copy the user sold stays as a row for escrow history but no longer counts as owned.
                AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.portfolio_item_id = pi.id AND l.status = 'Sold')
            ), '0') AS owned_count
     FROM card_sets cs
     WHERE cs.set_code = $1`,
    [setCode, userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    setCode: row.set_code,
    setName: row.set_name,
    totalCardsInSet: row.total_cards_in_set,
    ownedCount: Number(row.owned_count),
  };
}

export async function listPriceHistory(db: Db, cardId: string) {
  const { rows } = await db.query<{
    price_uah: string;
    recorded_at: Date;
    data_provider: string;
  }>(
    `SELECT price_uah, recorded_at, data_provider
     FROM price_history
     WHERE card_id = $1
     ORDER BY recorded_at DESC
     LIMIT 90`,
    [cardId],
  );
  return rows.map((row) => ({
    priceUAH: asNum(row.price_uah) ?? 0,
    recordedAt: iso(row.recorded_at) ?? new Date(0).toISOString(),
    dataProvider: row.data_provider,
  }));
}

export async function listRarities(db: Db, game?: string): Promise<string[]> {
  const { rows } = await db.query<{ rarity: string }>(
    `SELECT DISTINCT c.rarity
     FROM cards c
     JOIN card_sets cs ON cs.set_code = c.set_code
     WHERE c.rarity IS NOT NULL
       AND ($1::text IS NULL OR cs.game = $1)
     ORDER BY c.rarity`,
    [game ?? null],
  );
  return rows.map((row) => row.rarity);
}

export type ScanProbe = {
  /** Lower-cased, punctuation-stripped card name read from the photo. */
  name: string;
  /** Words of the name that are at least three characters long. */
  tokens: string[];
  /** Collector number without leading zeros, digits only (the "4" of "004/102"). */
  number: string | null;
  /** Full printed code such as "OP01-001" or "SV01-086", upper-case. */
  code: string | null;
  /** Printed set size, the 102 of "004/102". */
  total: number | null;
  /** Printed set code with every non-alphanumeric character removed, lower-case. */
  setCode: string | null;
  rarity: string | null;
};

export type ScanCandidate = CardRecord & {
  matchScore: number;
  nameScore: number;
  numberMatch: boolean;
  setMatch: boolean;
};

let trigramAvailable: boolean | null = null;

/** pg_trgm powers similarity(); without it the scanner ranks with ILIKE only. */
export async function hasTrigram(db: Db): Promise<boolean> {
  if (trigramAvailable !== null) return trigramAvailable;
  const { rowCount } = await db.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`);
  trigramAvailable = (rowCount ?? 0) > 0;
  return trigramAvailable;
}

/**
 * Top fuzzy matches for what the scanner read, in one statement. Candidates come from the trigram index (when pg_trgm is
 * installed), ILIKE name tokens, the printed collector code, and number + set; only those rows are scored on name
 * similarity, tokens, collector number, set code, set size and rarity, then joined to the latest UAH price.
 */
export async function findScanCandidates(db: Db, probe: ScanProbe, limit = 3): Promise<ScanCandidate[]> {
  const trigram = await hasTrigram(db);
  const nameScore = trigram
    ? `GREATEST(similarity(lower(c.card_name), $1), word_similarity($1, lower(c.card_name)))`
    : `(CASE
         WHEN $1 = '' THEN 0
         WHEN lower(c.card_name) = $1 THEN 1
         WHEN lower(c.card_name) LIKE $1 || '%' THEN 0.85
         WHEN lower(c.card_name) LIKE '%' || $1 || '%' THEN 0.7
         ELSE 0
       END)`;

  const sources: string[] = [];
  if (probe.name.length >= 3) {
    if (trigram) {
      sources.push(`SELECT card_id FROM cards WHERE lower(card_name) % $1`);
      sources.push(`SELECT card_id FROM cards WHERE $1 <% lower(card_name)`);
    }
    sources.push(`SELECT card_id FROM cards WHERE lower(card_name) LIKE '%' || $1 || '%'`);
  }
  if (probe.tokens.length > 0) {
    sources.push(`SELECT card_id FROM cards WHERE lower(card_name) LIKE ANY ($9::text[])`);
  }
  if (probe.code) {
    sources.push(`SELECT card_id FROM cards WHERE upper(split_part(card_id, '_', 1)) = $4`);
  }
  if (probe.number && (probe.setCode || probe.name.length < 3)) {
    sources.push(
      `SELECT c2.card_id FROM cards c2
       WHERE c2.card_id ~* $3
         AND ($1 = '' OR regexp_replace(lower(c2.set_code), '[^a-z0-9]', '', 'g') = $5
              OR regexp_replace(lower(c2.card_id), '[^a-z0-9]', '', 'g') LIKE $5 || '%')`,
    );
  }
  if (sources.length === 0) return [];

  const numberPattern = probe.number ? `(^|[-_/])0*${probe.number}($|[_/])` : null;
  const likePatterns = probe.tokens.length > 0 ? probe.tokens.map((token) => `%${token}%`) : ['%'];
  const { rows } = await db.query<
    CardRow & { match_score: string; name_score: string; number_match: boolean; set_match: boolean }
  >(
    `WITH cand AS (
       ${sources.join('\n       UNION\n       ')}
     ),
     scored AS (
       SELECT s.*,
              LEAST(1, 0.55 * s.name_score + 0.10 * s.token_score + 0.22 * s.number_hit::int
                       + 0.10 * s.set_hit::int + 0.08 * s.total_hit::int + 0.03 * s.rarity_hit::int
                       + CASE WHEN s.code_hit THEN 0.2 ELSE 0 END) AS match_score
       FROM (
         SELECT c.card_id,
                ${nameScore}::float AS name_score,
                (SELECT COUNT(*) FROM unnest($2::text[]) AS t(token) WHERE lower(c.card_name) LIKE '%' || t.token || '%')::float
                  / GREATEST(cardinality($2::text[]), 1) AS token_score,
                ($3::text IS NOT NULL AND (c.card_id ~* $3 OR COALESCE(c.external_api_id, '') ~* $3)) AS number_hit,
                ($4::text IS NOT NULL AND upper(split_part(c.card_id, '_', 1)) = $4) AS code_hit,
                ($5::text IS NOT NULL AND (
                   regexp_replace(lower(c.set_code), '[^a-z0-9]', '', 'g') = $5
                   OR regexp_replace(lower(c.card_id), '[^a-z0-9]', '', 'g') LIKE $5 || '%'
                )) AS set_hit,
                ($8::int IS NOT NULL AND cs.total_cards_in_set = $8::int) AS total_hit,
                ($6::text IS NOT NULL AND lower(COALESCE(c.rarity, '')) = lower($6)) AS rarity_hit
         FROM cand
         JOIN cards c ON c.card_id = cand.card_id
         JOIN card_sets cs ON cs.set_code = c.set_code
       ) s
     ),
     top AS (
       SELECT * FROM scored
       WHERE (name_score >= 0.3 OR token_score > 0 OR code_hit OR number_hit)
       ORDER BY match_score DESC, char_length(card_id), card_id
       LIMIT $7
     )
     SELECT
       c.card_id, c.set_code, cs.set_name, cs.release_date, cs.total_cards_in_set,
       c.card_name, c.rarity, c.hit_points, c.mana_cost, c.base_image_url, c.external_api_id,
       price.latest_price_uah, price.previous_price_uah,
       top.match_score::text AS match_score, top.name_score::text AS name_score,
       top.number_hit AS number_match, top.set_hit AS set_match
     FROM top
     JOIN cards c ON c.card_id = top.card_id
     JOIN card_sets cs ON cs.set_code = c.set_code
     ${LATEST_PRICE_JOIN}
     ORDER BY top.match_score DESC, char_length(c.card_id), c.card_id`,
    [probe.name, probe.tokens, numberPattern, probe.code, probe.setCode, probe.rarity, limit, probe.total, likePatterns],
  );
  return rows.map((row) => ({
    ...mapCard(row),
    matchScore: Number(row.match_score),
    nameScore: Number(row.name_score),
    numberMatch: row.number_match,
    setMatch: row.set_match,
  }));
}

export async function insertPrice(
  db: Db,
  input: { cardId: string; priceUAH: number; recordedAt: Date; dataProvider: string },
): Promise<void> {
  await db.query(
    `INSERT INTO price_history (card_id, price_uah, recorded_at, data_provider)
     VALUES ($1, $2, $3, $4)`,
    [input.cardId, input.priceUAH, input.recordedAt.toISOString(), input.dataProvider],
  );
}

export async function upsertSet(
  db: Db,
  input: { setCode: string; setName: string; releaseDate: string | null; totalCardsInSet: number; game?: string },
): Promise<void> {
  await db.query(
    `INSERT INTO card_sets (set_code, set_name, release_date, total_cards_in_set, game)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (set_code) DO UPDATE SET
       set_name = EXCLUDED.set_name,
       release_date = COALESCE(EXCLUDED.release_date, card_sets.release_date),
       total_cards_in_set = EXCLUDED.total_cards_in_set,
       game = EXCLUDED.game`,
    [input.setCode, input.setName, input.releaseDate, input.totalCardsInSet, input.game ?? 'pokemon'],
  );
}

/** Adds one card; returns false (and changes nothing) when the card id is already in the catalog. */
export async function insertNewCard(
  db: Db,
  input: {
    cardId: string;
    setCode: string;
    cardName: string;
    rarity: string | null;
    hitPoints: number;
    manaCost: number;
    baseImageUrl: string | null;
    externalApiId: string | null;
  },
): Promise<boolean> {
  const { rowCount } = await db.query(
    `INSERT INTO cards (card_id, set_code, card_name, rarity, hit_points, mana_cost, base_image_url, external_api_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (card_id) DO NOTHING`,
    [input.cardId, input.setCode, input.cardName, input.rarity, input.hitPoints, input.manaCost, input.baseImageUrl, input.externalApiId],
  );
  return (rowCount ?? 0) > 0;
}

/** Keeps a set's size at least as large as the cards it holds, so set completion never passes 100 %. */
export async function growSetTotalToCardCount(db: Db, setCode: string): Promise<void> {
  await db.query(
    `UPDATE card_sets
     SET total_cards_in_set = GREATEST(total_cards_in_set, (SELECT COUNT(*) FROM cards WHERE set_code = $1))
     WHERE set_code = $1`,
    [setCode],
  );
}

export async function upsertSetsBatch(
  db: Db,
  sets: { setCode: string; setName: string; releaseDate: string | null; totalCardsInSet: number; game: string }[],
): Promise<void> {
  if (sets.length === 0) return;
  await db.query(
    `INSERT INTO card_sets (set_code, set_name, release_date, total_cards_in_set, game)
     SELECT * FROM unnest($1::varchar[], $2::varchar[], $3::date[], $4::int[], $5::varchar[])
     ON CONFLICT (set_code) DO UPDATE SET
       set_name = EXCLUDED.set_name,
       release_date = COALESCE(EXCLUDED.release_date, card_sets.release_date),
       total_cards_in_set = EXCLUDED.total_cards_in_set,
       game = EXCLUDED.game`,
    [
      sets.map((set) => set.setCode),
      sets.map((set) => set.setName),
      sets.map((set) => set.releaseDate),
      sets.map((set) => set.totalCardsInSet),
      sets.map((set) => set.game),
    ],
  );
}

export async function insertCardsIfMissing(
  db: Db,
  cards: {
    cardId: string;
    setCode: string;
    cardName: string;
    rarity: string | null;
    hitPoints: number;
    manaCost: number;
    baseImageUrl: string | null;
    externalApiId: string | null;
  }[],
): Promise<void> {
  if (cards.length === 0) return;
  await db.query(
    `INSERT INTO cards (card_id, set_code, card_name, rarity, hit_points, mana_cost, base_image_url, external_api_id)
     SELECT * FROM unnest($1::varchar[], $2::varchar[], $3::varchar[], $4::varchar[], $5::int[], $6::int[], $7::text[], $8::varchar[])
     ON CONFLICT (card_id) DO NOTHING`,
    [
      cards.map((card) => card.cardId),
      cards.map((card) => card.setCode),
      cards.map((card) => card.cardName),
      cards.map((card) => card.rarity),
      cards.map((card) => card.hitPoints),
      cards.map((card) => card.manaCost),
      cards.map((card) => card.baseImageUrl),
      cards.map((card) => card.externalApiId),
    ],
  );
}

export async function updateCardImages(
  db: Db,
  cards: { cardId: string; baseImageUrl: string }[],
): Promise<void> {
  if (cards.length === 0) return;
  await db.query(
    `UPDATE cards AS c
     SET base_image_url = v.base_image_url
     FROM unnest($1::varchar[], $2::text[]) AS v(card_id, base_image_url)
     WHERE c.card_id = v.card_id`,
    [cards.map((card) => card.cardId), cards.map((card) => card.baseImageUrl)],
  );
}

export async function upsertCardsBatch(
  db: Db,
  cards: {
    cardId: string;
    setCode: string;
    cardName: string;
    rarity: string | null;
    hitPoints: number;
    manaCost: number;
    baseImageUrl: string | null;
    externalApiId: string | null;
  }[],
): Promise<void> {
  if (cards.length === 0) return;
  await db.query(
    `INSERT INTO cards (card_id, set_code, card_name, rarity, hit_points, mana_cost, base_image_url, external_api_id)
     SELECT * FROM unnest($1::varchar[], $2::varchar[], $3::varchar[], $4::varchar[], $5::int[], $6::int[], $7::text[], $8::varchar[])
     ON CONFLICT (card_id) DO UPDATE SET
       card_name = EXCLUDED.card_name,
       rarity = EXCLUDED.rarity,
       hit_points = EXCLUDED.hit_points,
       mana_cost = EXCLUDED.mana_cost,
       base_image_url = EXCLUDED.base_image_url,
       external_api_id = EXCLUDED.external_api_id`,
    [
      cards.map((card) => card.cardId),
      cards.map((card) => card.setCode),
      cards.map((card) => card.cardName),
      cards.map((card) => card.rarity),
      cards.map((card) => card.hitPoints),
      cards.map((card) => card.manaCost),
      cards.map((card) => card.baseImageUrl),
      cards.map((card) => card.externalApiId),
    ],
  );
}

/**
 * Adds price points; returns how many were written. A card keeps one point per timestamp, except that a real market price
 * replaces an estimated or synthetic one. Every part of this statement sees the same snapshot, so the existence check must
 * itself skip the rows `replaced` is deleting, or the replacement would be dropped along with them.
 */
export async function insertPriceSnapshots(
  db: Db,
  points: { cardId: string; priceUAH: number; recordedAt: string; dataProvider: string }[],
): Promise<number> {
  if (points.length === 0) return 0;
  const { rowCount } = await db.query(
    `WITH incoming AS (
       SELECT * FROM unnest($1::varchar[], $2::numeric[], $3::timestamptz[], $4::varchar[])
         AS v(card_id, price_uah, recorded_at, data_provider)
     ),
     replaced AS (
       DELETE FROM price_history ph
       USING incoming v
       WHERE ph.card_id = v.card_id
         AND ph.recorded_at = v.recorded_at
         AND ph.data_provider = ANY ($5::varchar[])
         AND NOT (v.data_provider = ANY ($5::varchar[]))
     )
     INSERT INTO price_history (card_id, price_uah, recorded_at, data_provider)
     SELECT v.card_id, v.price_uah, v.recorded_at, v.data_provider
     FROM incoming v
     WHERE NOT EXISTS (
       SELECT 1 FROM price_history ph
       WHERE ph.card_id = v.card_id
         AND ph.recorded_at = v.recorded_at
         AND NOT (ph.data_provider = ANY ($5::varchar[]) AND NOT (v.data_provider = ANY ($5::varchar[])))
     )
     ON CONFLICT (card_id, recorded_at, data_provider) DO NOTHING`,
    [
      points.map((point) => point.cardId),
      points.map((point) => point.priceUAH),
      points.map((point) => point.recordedAt),
      points.map((point) => point.dataProvider),
      [...ESTIMATED_PROVIDERS],
    ],
  );
  return rowCount ?? 0;
}

/** Cards that already have a point stamped at or after `since`, so a second sync on the same day skips their price fetch. */
export async function listCardsPricedSince(db: Db, since: string): Promise<Set<string>> {
  const { rows } = await db.query<{ card_id: string }>(
    `SELECT card_id FROM card_latest_prices WHERE latest_recorded_at >= $1`,
    [since],
  );
  return new Set(rows.map((row) => row.card_id));
}
