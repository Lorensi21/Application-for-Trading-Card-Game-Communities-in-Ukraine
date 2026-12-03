import bcrypt from 'bcrypt';
import { CONDITION_FACTOR } from '../config/constants';
import { pool } from '../config/db';
import { assertLocalDatabase } from './localOnly';
import { syncCuratedCatalog } from '../services/catalogSyncService';
import { round2 } from '../utils/money';

const USERS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'super@koloda.ua',
    userName: 'superadmin',
    password: 'SuperAdmin#2026',
    role: 'Admin',
    level: 'Super_Admin',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'admin@koloda.ua',
    userName: 'administrator',
    password: 'Admin#2026',
    role: 'Admin',
    level: 'Administrator',
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'moderator@koloda.ua',
    userName: 'moderator',
    password: 'Moderator#2026',
    role: 'Admin',
    level: 'Moderator',
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'olena@koloda.ua',
    userName: 'olena',
    password: 'Olena#2026',
    role: 'RegisteredUser',
    level: null,
  },
  {
    id: '55555555-5555-4555-8555-555555555555',
    email: 'taras@koloda.ua',
    userName: 'taras',
    password: 'Taras#2026',
    role: 'RegisteredUser',
    level: null,
  },
] as const;

const OLENA_ID = '44444444-4444-4444-8444-444444444444';
const TARAS_ID = '55555555-5555-4555-8555-555555555555';
const OLENA_PORTFOLIO = 'c3000000-0000-4000-8000-000000000001';
const TARAS_PORTFOLIO = 'c3000000-0000-4000-8000-000000000002';

const CONDITIONS = ['Mint', 'Lightly_Played', 'Heavily_Played', 'Damaged'] as const;

const OWNED = [
  { id: 'a1000000-0000-4000-8000-000000000001', owner: OLENA_PORTFOLIO, cardId: 'base1-4', graded: true, list: true },
  { id: 'a1000000-0000-4000-8000-000000000002', owner: OLENA_PORTFOLIO, cardId: 'base1-2', graded: false, list: true },
  { id: 'a1000000-0000-4000-8000-000000000003', owner: OLENA_PORTFOLIO, cardId: 'base1-15', graded: false, list: true },
  { id: 'a1000000-0000-4000-8000-000000000004', owner: OLENA_PORTFOLIO, cardId: 'base1-10', graded: false, list: true },
  { id: 'a1000000-0000-4000-8000-000000000005', owner: OLENA_PORTFOLIO, cardId: 'swsh1-138', graded: false, list: false },
  { id: 'a1000000-0000-4000-8000-000000000006', owner: OLENA_PORTFOLIO, cardId: 'sv01-086', graded: true, list: false },
  { id: 'a1000000-0000-4000-8000-000000000007', owner: OLENA_PORTFOLIO, cardId: 'base1-58', graded: false, list: false },
  { id: 'a1000000-0000-4000-8000-000000000008', owner: OLENA_PORTFOLIO, cardId: 'swsh1-65', graded: false, list: false },
  { id: 'a1000000-0000-4000-8000-000000000009', owner: TARAS_PORTFOLIO, cardId: 'sv01-125', graded: false, list: true },
  { id: 'a1000000-0000-4000-8000-00000000000a', owner: TARAS_PORTFOLIO, cardId: 'sv01-081', graded: false, list: true },
  { id: 'a1000000-0000-4000-8000-00000000000b', owner: TARAS_PORTFOLIO, cardId: 'base1-6', graded: false, list: false },
  { id: 'a1000000-0000-4000-8000-00000000000c', owner: TARAS_PORTFOLIO, cardId: 'swsh1-139', graded: false, list: false },
  { id: 'a1000000-0000-4000-8000-00000000000d', owner: TARAS_PORTFOLIO, cardId: 'base1-8', graded: false, list: false },
  { id: 'a1000000-0000-4000-8000-00000000000e', owner: TARAS_PORTFOLIO, cardId: 'sv01-001', graded: false, list: false },
];

async function seedPeople(cards: Map<string, { image: string; price: number }>) {
  const hashes = await Promise.all(USERS.map((user) => bcrypt.hash(user.password, 12)));
  const values: unknown[] = [];
  const tuples = USERS.map((user, index) => {
    const base = index * 6;
    values.push(user.id, user.email, hashes[index], user.role, user.userName, user.level);
    return `($${base + 1}::uuid, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}::admin_level_enum)`;
  }).join(', ');
  await pool.query(
    `INSERT INTO users (id, email, password_hash, role_type, user_name, admin_level)
     VALUES ${tuples}
     ON CONFLICT (email) DO UPDATE SET
       password_hash = EXCLUDED.password_hash,
       user_name = EXCLUDED.user_name,
       role_type = EXCLUDED.role_type,
       admin_level = EXCLUDED.admin_level,
       is_banned = FALSE`,
    values,
  );

  await pool.query(
    `INSERT INTO portfolios (id, user_id) VALUES ($1, $2), ($3, $4)
     ON CONFLICT (user_id) DO NOTHING`,
    [OLENA_PORTFOLIO, OLENA_ID, TARAS_PORTFOLIO, TARAS_ID],
  );

  const itemValues: unknown[] = [];
  const itemTuples = OWNED.map((item, index) => {
    const card = cards.get(item.cardId);
    if (!card) throw new Error(`Missing seeded card ${item.cardId}`);
    const base = index * 6;
    itemValues.push(item.id, item.owner, item.cardId, CONDITIONS[index % CONDITIONS.length], item.graded, [card.image]);
    return `($${base + 1}::uuid, $${base + 2}::uuid, $${base + 3}, $${base + 4}::card_condition_enum, $${base + 5}, $${base + 6}::text[])`;
  }).join(', ');
  await pool.query(
    `INSERT INTO portfolio_items (id, portfolio_id, card_id, condition, is_graded, photo_urls)
     VALUES ${itemTuples}
     ON CONFLICT (id) DO NOTHING`,
    itemValues,
  );

  const listed = OWNED.filter((item) => item.list);
  const listingValues: unknown[] = [];
  const listingTuples = listed.map((item, index) => {
    const card = cards.get(item.cardId);
    if (!card) throw new Error(`Missing seeded card ${item.cardId}`);
    const condition = CONDITIONS[OWNED.findIndex((owned) => owned.id === item.id) % CONDITIONS.length];
    const factor = CONDITION_FACTOR[condition] * (item.graded ? 1.12 : 1);
    const price = round2(Math.max(1, card.price * factor));
    const seller = item.owner === OLENA_PORTFOLIO ? OLENA_ID : TARAS_ID;
    const listingId = `b2000000-0000-4000-8000-00000000000${index + 1}`;
    const base = index * 5;
    listingValues.push(listingId, seller, item.id, price, [card.image]);
    return `($${base + 1}::uuid, $${base + 2}::uuid, $${base + 3}::uuid, $${base + 4}, $${base + 5}::text[])`;
  }).join(', ');
  await pool.query(
    `INSERT INTO listings (listing_id, seller_id, portfolio_item_id, asking_price_uah, inspection_photos)
     VALUES ${listingTuples}
     ON CONFLICT (listing_id) DO NOTHING`,
    listingValues,
  );

  await pool.query(
    `INSERT INTO reports (report_id, listing_id, reporter_id, reason, description)
     VALUES ($1, $2, $3, 'Falsified_Condition', $4)
     ON CONFLICT (report_id) DO NOTHING`,
    [
      'd4000000-0000-4000-8000-000000000001',
      'b2000000-0000-4000-8000-000000000001',
      TARAS_ID,
      'The scan of the holo looks softer than a Mint copy. Please compare it with the inspection photos.',
    ],
  );
}

async function seed() {
  console.log('Syncing sets, cards, and UAH price history…');
  const summary = await syncCuratedCatalog();
  console.log(`Catalog ready: ${summary.cards} cards across ${summary.sets} sets at ${summary.rate} UAH/EUR`);

  const wanted = OWNED.map((item) => item.cardId);
  const { rows } = await pool.query<{ card_id: string; base_image_url: string | null; price_uah: string | null }>(
    `SELECT c.card_id, c.base_image_url,
            (SELECT ph.price_uah FROM price_history ph WHERE ph.card_id = c.card_id ORDER BY ph.recorded_at DESC LIMIT 1) AS price_uah
     FROM cards c
     WHERE c.card_id = ANY($1::varchar[])`,
    [wanted],
  );
  const cards = new Map(
    rows.map((row) => [
      row.card_id,
      { image: row.base_image_url ?? '', price: Number(row.price_uah ?? 100) },
    ]),
  );
  if (cards.size < wanted.length) {
    const missing = wanted.filter((id) => !cards.has(id));
    throw new Error(`Seed is missing cards: ${missing.join(', ')}`);
  }
  for (const card of cards.values()) {
    if (!card.image.startsWith('https://assets.tcgdex.net/')) {
      throw new Error(`Unexpected catalog image URL: ${card.image}`);
    }
  }
  await seedPeople(cards);
  console.log('Demo accounts, portfolios, and 6 active listings are ready.');
}

if (require.main === module) {
  assertLocalDatabase('seed');
  seed()
    .then(() => pool.end())
    .catch(async (error) => {
      console.error(error);
      await pool.end();
      process.exit(1);
    });
}
