import type { CardCondition } from '../domain/types';
import { asNum, iso } from '../utils/money';
import { ESTIMATED_PROVIDERS } from '../utils/priceSeries';
import type { Db } from '../utils/transaction';
import { LATEST_PRICE_JOIN } from './sql';

export type PortfolioItemRecord = {
  id: string;
  portfolioId: string;
  cardId: string;
  condition: CardCondition;
  isGraded: boolean;
  photoUrls: string[];
  addedAt: string;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string | null;
  setCode: string;
  setName: string;
  latestPriceUAH: number | null;
  previousPriceUAH: number | null;
  isListed: boolean;
  isSold: boolean;
  /** The item's Active listing, so the owner can take it off the marketplace from the portfolio. */
  activeListingId: string | null;
};

type ItemRow = {
  id: string;
  portfolio_id: string;
  card_id: string;
  condition: CardCondition;
  is_graded: boolean;
  photo_urls: string[];
  added_at: Date;
  card_name: string;
  rarity: string | null;
  hit_points: number;
  mana_cost: number;
  base_image_url: string | null;
  set_code: string;
  set_name: string;
  latest_price_uah: string | null;
  previous_price_uah: string | null;
  is_listed: boolean;
  is_sold: boolean;
  active_listing_id: string | null;
};

function mapItem(row: ItemRow): PortfolioItemRecord {
  return {
    id: row.id,
    portfolioId: row.portfolio_id,
    cardId: row.card_id,
    condition: row.condition,
    isGraded: row.is_graded,
    photoUrls: row.photo_urls ?? [],
    addedAt: iso(row.added_at) ?? new Date(0).toISOString(),
    cardName: row.card_name,
    rarity: row.rarity,
    hitPoints: row.hit_points,
    manaCost: row.mana_cost,
    baseImageUrl: row.base_image_url,
    setCode: row.set_code,
    setName: row.set_name,
    latestPriceUAH: asNum(row.latest_price_uah),
    previousPriceUAH: asNum(row.previous_price_uah),
    isListed: row.is_listed,
    isSold: row.is_sold,
    activeListingId: row.active_listing_id,
  };
}

export async function findPortfolioByUser(db: Db, userId: string): Promise<{ id: string; userId: string } | null> {
  const { rows } = await db.query<{ id: string; user_id: string }>(
    `SELECT id, user_id FROM portfolios WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ? { id: rows[0].id, userId: rows[0].user_id } : null;
}

export async function insertPortfolio(db: Db, userId: string): Promise<{ id: string }> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO portfolios (user_id) VALUES ($1) RETURNING id`,
    [userId],
  );
  return { id: rows[0].id };
}

export async function listPortfolioItems(db: Db, userId: string): Promise<{ portfolioId: string; items: PortfolioItemRecord[] } | null> {
  const portfolio = await findPortfolioByUser(db, userId);
  if (!portfolio) return null;
  const { rows } = await db.query<ItemRow>(
    `SELECT
       pi.id, pi.portfolio_id, pi.card_id, pi.condition, pi.is_graded, pi.photo_urls, pi.added_at,
       c.card_name, c.rarity, c.hit_points, c.mana_cost, c.base_image_url, c.set_code, cs.set_name,
       price.latest_price_uah, price.previous_price_uah,
       EXISTS (SELECT 1 FROM listings l WHERE l.portfolio_item_id = pi.id AND l.status = 'Active') AS is_listed,
       (SELECT l.listing_id FROM listings l WHERE l.portfolio_item_id = pi.id AND l.status = 'Active') AS active_listing_id,
       EXISTS (SELECT 1 FROM listings l WHERE l.portfolio_item_id = pi.id AND l.status = 'Sold') AS is_sold
     FROM portfolio_items pi
     JOIN cards c ON c.card_id = pi.card_id
     JOIN card_sets cs ON cs.set_code = c.set_code
     ${LATEST_PRICE_JOIN}
     WHERE pi.portfolio_id = $1
       AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.portfolio_item_id = pi.id AND l.status = 'Sold')
     ORDER BY pi.added_at DESC`,
    [portfolio.id],
  );
  return { portfolioId: portfolio.id, items: rows.map(mapItem) };
}

/** Ids of every item in a portfolio, sold copies included: what the Portfolio model checks membership against. */
export async function listPortfolioItemIds(db: Db, portfolioId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM portfolio_items WHERE portfolio_id = $1`, [portfolioId]);
  return rows.map((row) => row.id);
}

/** Same row as lockPortfolioItem without the lock, for checks made outside a transaction. */
export async function findPortfolioItem(db: Db, itemId: string) {
  return readPortfolioItem(db, itemId, false);
}

export async function lockPortfolioItem(db: Db, itemId: string) {
  return readPortfolioItem(db, itemId, true);
}

async function readPortfolioItem(db: Db, itemId: string, forUpdate: boolean): Promise<{
  id: string;
  portfolioId: string;
  cardId: string;
  condition: CardCondition;
  isGraded: boolean;
  photoUrls: string[];
  ownerId: string;
} | null> {
  const { rows } = await db.query<{
    id: string;
    portfolio_id: string;
    card_id: string;
    condition: CardCondition;
    is_graded: boolean;
    photo_urls: string[];
    user_id: string;
  }>(
    `SELECT pi.id, pi.portfolio_id, pi.card_id, pi.condition, pi.is_graded, pi.photo_urls, p.user_id
     FROM portfolio_items pi
     JOIN portfolios p ON p.id = pi.portfolio_id
     WHERE pi.id = $1
     ${forUpdate ? 'FOR UPDATE OF pi' : ''}`,
    [itemId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    portfolioId: row.portfolio_id,
    cardId: row.card_id,
    condition: row.condition,
    isGraded: row.is_graded,
    photoUrls: row.photo_urls ?? [],
    ownerId: row.user_id,
  };
}

export async function insertPortfolioItem(
  db: Db,
  input: { portfolioId: string; cardId: string; condition: CardCondition; isGraded: boolean },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO portfolio_items (portfolio_id, card_id, condition, is_graded)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [input.portfolioId, input.cardId, input.condition, input.isGraded],
  );
  return rows[0].id;
}

export async function updatePortfolioItemCondition(
  db: Db,
  itemId: string,
  condition: CardCondition,
  isGraded: boolean,
): Promise<void> {
  await db.query(`UPDATE portfolio_items SET condition = $2, is_graded = $3 WHERE id = $1`, [
    itemId,
    condition,
    isGraded,
  ]);
}

export async function appendPortfolioPhoto(db: Db, itemId: string, url: string): Promise<string[]> {
  const { rows } = await db.query<{ photo_urls: string[] }>(
    `UPDATE portfolio_items
     SET photo_urls = photo_urls || ARRAY[$2]::text[]
     WHERE id = $1 AND cardinality(photo_urls) < 5
     RETURNING photo_urls`,
    [itemId, url],
  );
  return rows[0]?.photo_urls ?? [];
}

export async function deletePortfolioItem(db: Db, itemId: string): Promise<void> {
  await db.query(`DELETE FROM portfolio_items WHERE id = $1`, [itemId]);
}

export async function listingHasReports(db: Db, listingId: string): Promise<boolean> {
  const { rowCount } = await db.query(`SELECT 1 FROM reports WHERE listing_id = $1 LIMIT 1`, [listingId]);
  return (rowCount ?? 0) > 0;
}

export async function deleteCancelledListing(db: Db, listingId: string): Promise<void> {
  await db.query(`DELETE FROM listings WHERE listing_id = $1 AND status = 'Cancelled'`, [listingId]);
}

/** The database's current date, so day windows match CURRENT_DATE in SQL whatever timezone the API process runs in. */
export async function databaseToday(db: Db): Promise<string> {
  const { rows } = await db.query<{ today: string }>(`SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS today`);
  return rows[0].today;
}

/**
 * One statement for every day and every card: each card's latest price at or before that day, grouped by condition, grade and
 * `whole`. A card counts from the day it was added until the day its sale was opened; `whole` marks cards held the entire window,
 * which isolates pure market movement from additions and sales.
 */
export async function valueHistoryRows(
  db: Db,
  portfolioId: string,
  days: number,
): Promise<{ day: string; condition: CardCondition; isGraded: boolean; whole: boolean; totalPrice: number; estimated: boolean }[]> {
  const { rows } = await db.query<{
    day: string;
    condition: CardCondition;
    is_graded: boolean;
    whole: boolean;
    total_price: string | null;
    estimated: boolean | null;
  }>(
    `WITH days AS (
       SELECT d::date AS day FROM generate_series(CURRENT_DATE - ($2::int - 1), CURRENT_DATE, INTERVAL '1 day') AS d
     ),
     held AS (
       SELECT pi.card_id, pi.condition, pi.is_graded, pi.added_at::date AS added_day, sold.sold_day,
              (pi.added_at::date <= CURRENT_DATE - ($2::int - 1) AND sold.sold_day IS NULL) AS whole
       FROM portfolio_items pi
       LEFT JOIN LATERAL (
         SELECT e.created_at::date AS sold_day
         FROM listings l JOIN escrow_transactions e ON e.listing_id = l.listing_id
         WHERE l.portfolio_item_id = pi.id AND l.status = 'Sold' AND e.escrow_status <> 'Refunded'
         LIMIT 1
       ) sold ON TRUE
       WHERE pi.portfolio_id = $1
     )
     SELECT to_char(days.day, 'YYYY-MM-DD') AS day, held.condition, held.is_graded, held.whole,
            SUM(p.price_uah) AS total_price,
            BOOL_OR(p.data_provider = ANY ($3::varchar[])) AS estimated
     FROM days
     JOIN held ON days.day >= held.added_day AND (held.sold_day IS NULL OR days.day < held.sold_day)
     LEFT JOIN LATERAL (
       SELECT ph.price_uah, ph.data_provider FROM price_history ph
       WHERE ph.card_id = held.card_id AND ph.recorded_at < days.day + 1
       ORDER BY ph.recorded_at DESC LIMIT 1
     ) p ON TRUE
     GROUP BY days.day, held.condition, held.is_graded, held.whole
     ORDER BY days.day`,
    [portfolioId, days, [...ESTIMATED_PROVIDERS]],
  );
  return rows.map((row) => ({
    day: row.day,
    condition: row.condition,
    isGraded: row.is_graded,
    whole: row.whole,
    totalPrice: asNum(row.total_price) ?? 0,
    estimated: row.estimated === true,
  }));
}
