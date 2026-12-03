import { randomUUID } from 'crypto';
import bcrypt from 'bcrypt';
import { pool } from '../config/db';
import { assertLocalDatabase } from './localOnly';
import { CONDITION_FACTOR, GRADED_PREMIUM } from '../config/constants';
import { round2 } from '../utils/money';

const USER_COUNT = 1000;
const TARGET_LISTINGS = { pokemon: 1015, onepiece: 1089, magic: 921 } as const;
const CONDITIONS = ['Mint', 'Lightly_Played', 'Heavily_Played', 'Damaged'] as const;
const CROWD_EMAIL = 'desk.%@koloda.ua';

const FIRST = [
  'ira', 'oleh', 'sofia', 'marko', 'daria', 'andrii', 'oksana', 'bohdan', 'yulia', 'nazarii',
  'solomiia', 'denys', 'kateryna', 'roman', 'anastasia', 'mykhailo', 'halyna', 'vasyl', 'olha', 'nazar',
  'polina', 'yehor', 'mariia', 'ostap', 'alina', 'ivan', 'tetiana', 'pavlo', 'diana', 'artem',
  'vika', 'maksym', 'lesya', 'stepan', 'zoryana', 'kyrylo', 'hanna', 'dmytro', 'iryna', 'oleksii',
];

const LAST = [
  'melnyk', 'shevchenko', 'kovalenko', 'bondarenko', 'boyko', 'tkachenko', 'kravchuk', 'polishchuk',
  'lysenko', 'savchenko', 'petrenko', 'marchenko', 'rudenko', 'pavlenko', 'moroz', 'honchar',
  'bilous', 'sydorenko', 'romanenko', 'koval', 'hnatiuk', 'taran', 'horobets', 'levytskyi',
  'opanasenko', 'chubenko', 'yaremchuk', 'klymenko', 'dovhan', 'savenko',
];

type Game = keyof typeof TARGET_LISTINGS;

type PickedCard = {
  card_id: string;
  base_image_url: string;
  price_uah: string | null;
};

function handles(count: number): string[] {
  const out: string[] = [];
  for (let n = 0; out.length < count; n += 1) {
    const first = FIRST[n % FIRST.length];
    const last = LAST[Math.floor(n / FIRST.length) % LAST.length];
    const cycle = Math.floor(n / (FIRST.length * LAST.length));
    out.push(cycle === 0 ? `${first}.${last}` : `${first}.${last}.${cycle + 1}`);
  }
  return out;
}

function askingPrice(index: number, market: number | null, condition: (typeof CONDITIONS)[number], graded: boolean): number {
  const wobble = 0.8 + ((index * 17) % 50) / 100;
  const base = market && market > 0 ? market : 25 + (index % 380);
  const factor = CONDITION_FACTOR[condition] * (graded ? GRADED_PREMIUM : 1);
  return round2(Math.max(1, base * factor * wobble));
}

async function clearCrowd(): Promise<void> {
  await pool.query(
    `DELETE FROM reports
     WHERE listing_id IN (
       SELECT l.listing_id FROM listings l
       JOIN users u ON u.id = l.seller_id
       WHERE u.email LIKE $1
     )`,
    [CROWD_EMAIL],
  );
  await pool.query(
    `DELETE FROM listings
     WHERE seller_id IN (SELECT id FROM users WHERE email LIKE $1)`,
    [CROWD_EMAIL],
  );
  await pool.query(
    `DELETE FROM portfolio_items
     WHERE portfolio_id IN (
       SELECT p.id FROM portfolios p
       JOIN users u ON u.id = p.user_id
       WHERE u.email LIKE $1
     )`,
    [CROWD_EMAIL],
  );
  await pool.query(
    `DELETE FROM portfolios
     WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`,
    [CROWD_EMAIL],
  );
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [CROWD_EMAIL]);
}

async function keptListings(): Promise<Record<Game, number>> {
  const { rows } = await pool.query<{ game: Game; kept: string }>(
    `SELECT cs.game, COUNT(*)::text AS kept
     FROM listings l
     JOIN users u ON u.id = l.seller_id
     JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
     JOIN cards c ON c.card_id = pi.card_id
     JOIN card_sets cs ON cs.set_code = c.set_code
     WHERE l.status = 'Active'
       AND u.email NOT LIKE $1
     GROUP BY cs.game`,
    [CROWD_EMAIL],
  );
  const counts: Record<Game, number> = { pokemon: 0, onepiece: 0, magic: 0 };
  for (const row of rows) counts[row.game] = Number(row.kept);
  return counts;
}

async function pickCards(game: Game, limit: number): Promise<PickedCard[]> {
  const { rows } = await pool.query<PickedCard>(
    `SELECT c.card_id, c.base_image_url,
            (SELECT ph.price_uah FROM price_history ph
             WHERE ph.card_id = c.card_id
             ORDER BY ph.recorded_at DESC
             LIMIT 1) AS price_uah
     FROM cards c
     JOIN card_sets cs ON cs.set_code = c.set_code
     WHERE cs.game = $1
       AND c.base_image_url IS NOT NULL
       AND length(c.base_image_url) > 12
     ORDER BY random()
     LIMIT $2`,
    [game, limit],
  );
  if (rows.length < limit) {
    throw new Error(`${game} only has ${rows.length} cards with images, needed ${limit}`);
  }
  return rows;
}

async function populate(): Promise<void> {
  console.log('Replacing earlier crowd accounts, then adding collectors and listings…');
  const kept = await keptListings();
  const needed = {} as Record<Game, number>;
  for (const game of Object.keys(TARGET_LISTINGS) as Game[]) {
    needed[game] = TARGET_LISTINGS[game] - kept[game];
    if (needed[game] < 0) throw new Error(`${game} already has ${kept[game]} listings, above the target of ${TARGET_LISTINGS[game]}`);
    console.log(`${game}: keeping ${kept[game]}, adding ${needed[game]}`);
  }
  await clearCrowd();

  const passwordHash = await bcrypt.hash('Collector#2026', 10);
  const names = handles(USER_COUNT);
  const emails = names.map((name) => `desk.${name}@koloda.ua`);
  const sales = names.map((_, index) => (index * 3) % 14);

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, role_type, user_name, total_sales_count)
     SELECT email, $1, 'RegisteredUser', user_name, sales
     FROM unnest($2::varchar[], $3::varchar[], $4::int[]) AS t(email, user_name, sales)
     RETURNING id`,
    [passwordHash, emails, names, sales],
  );
  if (inserted.rowCount !== USER_COUNT) {
    throw new Error(`Expected ${USER_COUNT} users, inserted ${inserted.rowCount ?? 0}`);
  }
  const userIds = inserted.rows.map((row) => row.id);

  const portfolios = await pool.query<{ id: string; user_id: string }>(
    `INSERT INTO portfolios (user_id)
     SELECT unnest($1::uuid[])
     RETURNING id, user_id`,
    [userIds],
  );
  const portfolioByUser = new Map(portfolios.rows.map((row) => [row.user_id, row.id]));

  const games = Object.keys(TARGET_LISTINGS) as Game[];
  const picked: { game: Game; card: PickedCard }[] = [];
  for (const game of games) {
    const cards = await pickCards(game, needed[game]);
    for (const card of cards) picked.push({ game, card });
    console.log(`Picked ${cards.length} ${game} cards`);
  }

  const itemIds: string[] = [];
  const sellerIds: string[] = [];
  const portfolioIds: string[] = [];
  const cardIds: string[] = [];
  const conditions: string[] = [];
  const gradedFlags: boolean[] = [];
  const photos: string[] = [];
  const prices: string[] = [];
  const listedAt: string[] = [];

  picked.forEach((entry, index) => {
    const sellerId = userIds[index % userIds.length];
    const portfolioId = portfolioByUser.get(sellerId);
    if (!portfolioId) throw new Error(`Missing portfolio for seller ${sellerId}`);
    const condition = CONDITIONS[index % CONDITIONS.length];
    const graded = index % 9 === 0;
    const market = entry.card.price_uah == null ? null : Number(entry.card.price_uah);
    itemIds.push(randomUUID());
    sellerIds.push(sellerId);
    portfolioIds.push(portfolioId);
    cardIds.push(entry.card.card_id);
    conditions.push(condition);
    gradedFlags.push(graded);
    photos.push(entry.card.base_image_url);
    prices.push(askingPrice(index, market, condition, graded).toFixed(2));
    const listed = new Date();
    listed.setUTCDate(listed.getUTCDate() - (index % 40));
    listed.setUTCHours(listed.getUTCHours() - (index % 18));
    listedAt.push(listed.toISOString());
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const chunk = 250;
    for (let start = 0; start < picked.length; start += chunk) {
      const end = start + chunk;
      await client.query(
        `INSERT INTO portfolio_items (id, portfolio_id, card_id, condition, is_graded, photo_urls)
         SELECT id, portfolio_id, card_id, condition::card_condition_enum, graded, ARRAY[photo]
         FROM unnest($1::uuid[], $2::uuid[], $3::varchar[], $4::text[], $5::boolean[], $6::text[])
           AS t(id, portfolio_id, card_id, condition, graded, photo)`,
        [
          itemIds.slice(start, end),
          portfolioIds.slice(start, end),
          cardIds.slice(start, end),
          conditions.slice(start, end),
          gradedFlags.slice(start, end),
          photos.slice(start, end),
        ],
      );
      await client.query(
        `INSERT INTO listings (seller_id, portfolio_item_id, asking_price_uah, inspection_photos, listed_at, status)
         SELECT seller_id, item_id, price, ARRAY[photo], listed_at, 'Active'
         FROM unnest($1::uuid[], $2::uuid[], $3::numeric[], $4::text[], $5::timestamptz[])
           AS t(seller_id, item_id, price, photo, listed_at)`,
        [
          sellerIds.slice(start, end),
          itemIds.slice(start, end),
          prices.slice(start, end),
          photos.slice(start, end),
          listedAt.slice(start, end),
        ],
      );
      console.log(`Saved listings ${start + 1}–${Math.min(end, picked.length)}`);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const summary = await pool.query<{ game: string; listings: string }>(
    `SELECT cs.game, COUNT(*)::text AS listings
     FROM listings l
     JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
     JOIN cards c ON c.card_id = pi.card_id
     JOIN card_sets cs ON cs.set_code = c.set_code
     WHERE l.status = 'Active'
     GROUP BY cs.game
     ORDER BY cs.game`,
  );
  const users = await pool.query<{ users: string }>(`SELECT COUNT(*)::text AS users FROM users`);
  console.log(`Users in the desk: ${users.rows[0]?.users}`);
  for (const row of summary.rows) console.log(`Active ${row.game} listings: ${row.listings}`);
  for (const game of Object.keys(TARGET_LISTINGS) as Game[]) {
    const actual = Number(summary.rows.find((row) => row.game === game)?.listings ?? 0);
    if (actual !== TARGET_LISTINGS[game]) {
      throw new Error(`${game} has ${actual} active listings, expected ${TARGET_LISTINGS[game]}`);
    }
  }
  const filed = await seedReports();
  console.log(`Reports on the desk: ${filed}`);
}

const REPORT_TARGET = 100;
const REPORT_REASONS = ['Spam', 'Prohibited_Item', 'Fraud_Suspicion', 'Falsified_Condition'] as const;

function reportDescription(
  reason: (typeof REPORT_REASONS)[number],
  cardName: string,
  condition: string,
  price: string,
  variant: number,
): string {
  const wear = condition.replaceAll('_', ' ').toLowerCase();
  const lines: Record<(typeof REPORT_REASONS)[number], string[]> = {
    Spam: [
      `The same ${cardName} photo is pasted on several listings from this seller, all asking ${price} UAH.`,
      `This ${cardName} post repeats a description used on unrelated cards. It reads like a bulk paste at ${price} UAH.`,
    ],
    Prohibited_Item: [
      `The ${cardName} photo shows writing on the card face. The listing still asks ${price} UAH for a ${wear} copy.`,
      `This ${cardName} looks altered: the border is trimmed. KOLODA should not carry it at ${price} UAH.`,
    ],
    Fraud_Suspicion: [
      `The ${cardName} inspection photo is too soft to match a real ${wear} copy, and ${price} UAH is well under the catalog price.`,
      `The seller opened this ${cardName} listing at ${price} UAH with no sales history. The photo does not show the back of the card.`,
    ],
    Falsified_Condition: [
      `The listing calls this ${cardName} ${wear}, but the photo shows whitening along the edges. The ask is ${price} UAH.`,
      `A ${wear} ${cardName} should not have the crease visible in the inspection photo. Price on the listing is ${price} UAH.`,
    ],
  };
  const choices = lines[reason];
  return choices[variant % choices.length] ?? choices[0];
}

/** Fill the moderation desk to about 100 reports, using active listings that are not already reported. */
export async function seedReports(): Promise<number> {
  const existing = await pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM reports`);
  const have = Number(existing.rows[0]?.count ?? 0);
  const missing = REPORT_TARGET - have;
  if (missing <= 0) return have;

  const listings = await pool.query<{
    listing_id: string;
    seller_id: string;
    card_name: string;
    condition: string;
    asking_price_uah: string;
    listed_at: Date;
  }>(
    `SELECT l.listing_id, l.seller_id, c.card_name, pi.condition::text AS condition,
            l.asking_price_uah::text AS asking_price_uah, l.listed_at
     FROM listings l
     JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
     JOIN cards c ON c.card_id = pi.card_id
     WHERE l.status = 'Active'
       AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.listing_id = l.listing_id)
     ORDER BY md5(l.listing_id::text)
     LIMIT $1`,
    [missing],
  );
  const reporters = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE email LIKE $1 ORDER BY id`,
    [CROWD_EMAIL],
  );
  const admin = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE email = 'admin@koloda.ua' AND role_type = 'Admin' LIMIT 1`,
  );
  const adminId = admin.rows[0]?.id;
  if (!adminId || reporters.rows.length === 0 || listings.rows.length === 0) return have;

  const listingIds: string[] = [];
  const reporterIds: string[] = [];
  const reasons: string[] = [];
  const descriptions: string[] = [];
  const createdAt: string[] = [];
  const resolved: boolean[] = [];
  const resolverIds: (string | null)[] = [];
  const completedAt: (string | null)[] = [];

  listings.rows.forEach((listing, index) => {
    let reporter = reporters.rows[(index * 17) % reporters.rows.length]?.id;
    if (reporter === listing.seller_id) {
      reporter = reporters.rows[(index * 17 + 1) % reporters.rows.length]?.id;
    }
    if (!reporter || reporter === listing.seller_id) return;
    const reason = REPORT_REASONS[index % REPORT_REASONS.length];
    const filed = new Date(listing.listed_at);
    filed.setUTCDate(filed.getUTCDate() + (index % 6));
    if (filed.getTime() > Date.now()) filed.setTime(Date.now() - (index % 20) * 3_600_000);
    const closeIt = index % 6 === 0;
    const closed = new Date(filed);
    closed.setUTCHours(closed.getUTCHours() + 18);
    listingIds.push(listing.listing_id);
    reporterIds.push(reporter);
    reasons.push(reason);
    descriptions.push(reportDescription(reason, listing.card_name, listing.condition, Number(listing.asking_price_uah).toFixed(2), index));
    createdAt.push(filed.toISOString());
    resolved.push(closeIt);
    resolverIds.push(closeIt ? adminId : null);
    completedAt.push(closeIt ? closed.toISOString() : null);
  });

  if (listingIds.length === 0) return have;
  await pool.query(
    `INSERT INTO reports (listing_id, reporter_id, reason, description, created_at, is_resolved, resolved_by_admin_id, completed_at)
     SELECT listing_id, reporter_id, reason::report_reason_enum, description, created_at, is_resolved, resolver_id, completed_at
     FROM unnest(
       $1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::timestamptz[], $6::boolean[], $7::uuid[], $8::timestamptz[]
     ) AS t(listing_id, reporter_id, reason, description, created_at, is_resolved, resolver_id, completed_at)`,
    [listingIds, reporterIds, reasons, descriptions, createdAt, resolved, resolverIds, completedAt],
  );
  const after = await pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM reports`);
  return Number(after.rows[0]?.count ?? have);
}

if (require.main === module) {
  assertLocalDatabase('populateCrowd');
  populate()
    .then(() => pool.end())
    .catch(async (error) => {
      console.error(error);
      await pool.end();
      process.exit(1);
    });
}
