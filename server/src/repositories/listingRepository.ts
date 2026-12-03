import { Listing, priceChangePercent } from '../domain/models';
import type { CardCondition, ListingStatus, PriceSort } from '../domain/types';
import { asNum, iso } from '../utils/money';
import type { Db } from '../utils/transaction';
import { LATEST_PRICE_JOIN, likeLiteral, PRICE_CHANGE_EXPR } from './sql';

export type ListingRecord = {
  listingId: string;
  sellerId: string;
  sellerName: string;
  sellerSalesCount: number;
  portfolioItemId: string;
  askingPriceUAH: number;
  listedAt: string;
  status: ListingStatus;
  inspectionPhotos: string[];
  condition: CardCondition;
  isGraded: boolean;
  cardId: string;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string | null;
  setCode: string;
  setName: string;
  latestPriceUAH: number | null;
  previousPriceUAH: number | null;
};

type ListingRow = {
  listing_id: string;
  seller_id: string;
  seller_name: string;
  seller_sales_count: number;
  portfolio_item_id: string;
  asking_price_uah: string;
  listed_at: Date;
  status: ListingStatus;
  inspection_photos: string[];
  condition: CardCondition;
  is_graded: boolean;
  card_id: string;
  card_name: string;
  rarity: string | null;
  hit_points: number;
  mana_cost: number;
  base_image_url: string | null;
  set_code: string;
  set_name: string;
  latest_price_uah: string | null;
  previous_price_uah: string | null;
};

export function presentListing(row: ListingRecord) {
  const model = new Listing(row.askingPriceUAH, row.status);
  return {
    ...row,
    feeUAH: Listing.calculateFee(row.askingPriceUAH),
    sellerNetProceedsUAH: model.sellerNetProceedsUAH,
    isAvailable: model.isAvailable,
    priceChangePercent: priceChangePercent(row.latestPriceUAH, row.previousPriceUAH),
  };
}

function mapListing(row: ListingRow): ListingRecord {
  return {
    listingId: row.listing_id,
    sellerId: row.seller_id,
    sellerName: row.seller_name,
    sellerSalesCount: row.seller_sales_count,
    portfolioItemId: row.portfolio_item_id,
    askingPriceUAH: asNum(row.asking_price_uah) ?? 0,
    listedAt: iso(row.listed_at) ?? new Date(0).toISOString(),
    status: row.status,
    inspectionPhotos: row.inspection_photos ?? [],
    condition: row.condition,
    isGraded: row.is_graded,
    cardId: row.card_id,
    cardName: row.card_name,
    rarity: row.rarity,
    hitPoints: row.hit_points,
    manaCost: row.mana_cost,
    baseImageUrl: row.base_image_url,
    setCode: row.set_code,
    setName: row.set_name,
    latestPriceUAH: asNum(row.latest_price_uah),
    previousPriceUAH: asNum(row.previous_price_uah),
  };
}

const LISTING_SELECT = `
  SELECT
    l.listing_id, l.seller_id, u.user_name AS seller_name, u.total_sales_count AS seller_sales_count,
    l.portfolio_item_id, l.asking_price_uah, l.listed_at, l.status, l.inspection_photos,
    pi.condition, pi.is_graded,
    c.card_id, c.card_name, c.rarity, c.hit_points, c.mana_cost, c.base_image_url, c.set_code, cs.set_name,
    price.latest_price_uah, price.previous_price_uah
  FROM listings l
  JOIN users u ON u.id = l.seller_id
  JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
  JOIN cards c ON c.card_id = pi.card_id
  JOIN card_sets cs ON cs.set_code = c.set_code
  ${LATEST_PRICE_JOIN}
`;

function listingOrder(sort?: PriceSort): string {
  switch (sort) {
    case 'price_desc':
      return 'l.asking_price_uah DESC, l.listed_at DESC';
    case 'price_asc':
      return 'l.asking_price_uah ASC, l.listed_at DESC';
    case 'change_desc':
      return `${PRICE_CHANGE_EXPR} DESC NULLS LAST, l.listed_at DESC`;
    case 'change_asc':
      return `${PRICE_CHANGE_EXPR} ASC NULLS LAST, l.listed_at DESC`;
    default:
      return 'l.listed_at DESC';
  }
}

export async function searchListings(
  db: Db,
  filters: {
    condition?: CardCondition;
    rarity?: string;
    minPrice?: number;
    maxPrice?: number;
    q?: string;
    game?: string;
    sort?: PriceSort;
    page: number;
    limit: number;
    sellerId?: string;
    status?: ListingStatus;
  },
): Promise<{ items: ListingRecord[]; total: number }> {
  const offset = (filters.page - 1) * filters.limit;
  const where = `
     WHERE ($1::listing_status_enum IS NULL OR l.status = $1)
       AND ($2::card_condition_enum IS NULL OR pi.condition = $2)
       AND ($3::text IS NULL OR c.rarity = $3)
       AND ($4::numeric IS NULL OR l.asking_price_uah >= $4)
       AND ($5::numeric IS NULL OR l.asking_price_uah <= $5)
       AND ($6::text IS NULL OR c.card_name ILIKE '%' || $6 || '%')
       AND ($7::uuid IS NULL OR l.seller_id = $7)
       AND ($8::text IS NULL OR cs.game = $8)`;
  const params = [
    filters.status ?? null,
    filters.condition ?? null,
    filters.rarity ?? null,
    filters.minPrice ?? null,
    filters.maxPrice ?? null,
    filters.q ? likeLiteral(filters.q) : null,
    filters.sellerId ?? null,
    filters.game ?? null,
  ];
  // Page and total as two queries, so the page can use a top-N sort instead of sorting every match (see searchCards).
  const [page, count] = await Promise.all([
    db.query<ListingRow>(`${LISTING_SELECT} ${where} ORDER BY ${listingOrder(filters.sort)} LIMIT $9 OFFSET $10`, [
      ...params,
      filters.limit,
      offset,
    ]),
    db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM listings l
       JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
       JOIN cards c ON c.card_id = pi.card_id
       JOIN card_sets cs ON cs.set_code = c.set_code
       ${where}`,
      params,
    ),
  ]);
  return { items: page.rows.map(mapListing), total: Number(count.rows[0]?.total ?? 0) };
}

export async function findListingById(db: Db, listingId: string): Promise<ListingRecord | null> {
  const { rows } = await db.query<ListingRow>(`${LISTING_SELECT} WHERE l.listing_id = $1`, [listingId]);
  return rows[0] ? mapListing(rows[0]) : null;
}

export async function lockListing(db: Db, listingId: string): Promise<{
  listingId: string;
  sellerId: string;
  portfolioItemId: string;
  askingPriceUAH: number;
  status: ListingStatus;
} | null> {
  const { rows } = await db.query<{
    listing_id: string;
    seller_id: string;
    portfolio_item_id: string;
    asking_price_uah: string;
    status: ListingStatus;
  }>(
    `SELECT listing_id, seller_id, portfolio_item_id, asking_price_uah, status
     FROM listings WHERE listing_id = $1 FOR UPDATE`,
    [listingId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    listingId: row.listing_id,
    sellerId: row.seller_id,
    portfolioItemId: row.portfolio_item_id,
    askingPriceUAH: asNum(row.asking_price_uah) ?? 0,
    status: row.status,
  };
}

export async function lockListingByItem(db: Db, portfolioItemId: string) {
  const { rows } = await db.query<{
    listing_id: string;
    status: ListingStatus;
    asking_price_uah: string;
  }>(
    `SELECT listing_id, status, asking_price_uah
     FROM listings WHERE portfolio_item_id = $1 FOR UPDATE`,
    [portfolioItemId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    listingId: row.listing_id,
    status: row.status,
    askingPriceUAH: asNum(row.asking_price_uah) ?? 0,
  };
}

export async function insertListing(
  db: Db,
  input: {
    sellerId: string;
    portfolioItemId: string;
    askingPriceUAH: number;
    inspectionPhotos: string[];
    status: ListingStatus;
  },
): Promise<string> {
  const { rows } = await db.query<{ listing_id: string }>(
    `INSERT INTO listings (seller_id, portfolio_item_id, asking_price_uah, inspection_photos, status)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING listing_id`,
    [input.sellerId, input.portfolioItemId, input.askingPriceUAH, input.inspectionPhotos, input.status],
  );
  return rows[0].listing_id;
}

export async function republishListing(
  db: Db,
  listingId: string,
  askingPriceUAH: number,
  inspectionPhotos: string[],
): Promise<void> {
  await db.query(
    `UPDATE listings
     SET status = 'Active', asking_price_uah = $2, inspection_photos = $3, listed_at = NOW()
     WHERE listing_id = $1`,
    [listingId, askingPriceUAH, inspectionPhotos],
  );
}

/**
 * Cancels every Active listing of one seller in two statements. Locks the portfolio items first, then the listings,
 * the same order checkout and the courier webhook use, so it cannot deadlock against them.
 */
export async function cancelActiveListingsForSeller(db: Db, sellerId: string): Promise<number> {
  await db.query(
    `SELECT pi.id FROM portfolio_items pi
     JOIN listings l ON l.portfolio_item_id = pi.id
     WHERE l.seller_id = $1 AND l.status = 'Active'
     ORDER BY pi.id
     FOR UPDATE OF pi`,
    [sellerId],
  );
  const { rowCount } = await db.query(
    `UPDATE listings SET status = 'Cancelled' WHERE seller_id = $1 AND status = 'Active'`,
    [sellerId],
  );
  return rowCount ?? 0;
}

export async function updateListingStatus(db: Db, listingId: string, status: ListingStatus): Promise<void> {
  await db.query(`UPDATE listings SET status = $2 WHERE listing_id = $1`, [listingId, status]);
}
