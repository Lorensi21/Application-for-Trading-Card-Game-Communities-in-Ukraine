/**
 * Shared set-up for the API tests: a real Express server on a random port, a real PostgreSQL database that is emptied
 * before every test file, and fakes for the only outside service a test reaches (Nova Poshta).
 */
import { isTestDatabase } from '../env';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before } from 'node:test';
import bcrypt from 'bcrypt';
import sharp from 'sharp';
import { app } from '../../src/app';
import { env } from '../../src/config/env';
import { pool } from '../../src/config/db';
import { migrate } from '../../src/db/migrate';

// If server code was loaded before test/env.ts, it read server/.env instead: stop before anything is touched.
if (!isTestDatabase(env.DATABASE_URL) || env.SMTP_URL || env.GEMINI_API_KEY || env.GEMINI_API_KEYS) {
  throw new Error('The API tests must run on a local *_test database without SMTP and Gemini keys (see test/env.ts)');
}

/** One Nova Poshta city with one branch, answered by the fake below. */
export const DELIVERY = {
  recipientName: 'Test Buyer',
  phone: '+380501234567',
  cityRef: 'a1e0c1f4-0000-4000-8000-000000000001',
  branchRef: 'b2f1d2e5-0000-4000-8000-000000000002',
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('https://api.novaposhta.ua/')) return realFetch(input, init);
  const request = JSON.parse(String(init?.body ?? '{}')) as { calledMethod?: string; methodProperties?: { CityRef?: string } };
  const knownCity = request.calledMethod === 'getWarehouses' && request.methodProperties?.CityRef === DELIVERY.cityRef;
  const data = knownCity
    ? [{ Ref: DELIVERY.branchRef, Number: '1', Description: 'Відділення №1: вул. Тестова, 1', TypeOfWarehouse: 'branch' }]
    : [];
  return Response.json({ success: true, data, info: { totalCount: data.length } });
};

/** Lines the server printed with console.log (request log, emails written to the console because SMTP is off). */
export const printed: string[] = [];
console.log = (...parts: unknown[]) => {
  printed.push(parts.map(String).join(' '));
};

let server: Server;
let baseUrl = '';

/** Registers the before/after hooks of one test file: migrations, an empty database and a running server. */
export function useTestServer(): void {
  before(async () => {
    await migrate();
    await resetDatabase();
    await seedCatalog();
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  });
}

async function resetDatabase(): Promise<void> {
  // Second guard, asked of the server itself: never empty a database that is not a *_test one.
  const current = await pool.query<{ name: string }>('SELECT current_database() AS name');
  if (!current.rows[0].name.endsWith('_test')) {
    throw new Error(`Refusing to empty "${current.rows[0].name}": the API tests only run on a *_test database`);
  }
  const { rows } = await pool.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`,
  );
  await pool.query(`TRUNCATE ${rows.map((row) => `"${row.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

/** A small catalog: three Pokémon cards and two Magic cards, each with two daily prices. */
async function seedCatalog(): Promise<void> {
  await pool.query(`
    INSERT INTO card_sets (set_code, set_name, release_date, total_cards_in_set, game) VALUES
      ('tst1', 'Test Base Set', '1999-01-09', 4, 'pokemon'),
      ('mtg1', 'Test Magic Set', '2024-02-01', 2, 'magic')
  `);
  await pool.query(`
    INSERT INTO cards (card_id, set_code, card_name, rarity, hit_points, mana_cost, base_image_url) VALUES
      ('tst1-4', 'tst1', 'Charizard', 'Rare Holo', 120, 3, 'https://assets.tcgdex.net/en/base/base1/4/high.webp'),
      ('tst1-58', 'tst1', 'Pikachu', 'Common', 40, 1, 'https://assets.tcgdex.net/en/base/base1/58/high.webp'),
      ('tst1-50%', 'tst1', 'Discount 50% Energy', 'Common', 0, 0, NULL),
      ('mtg1-1', 'mtg1', 'Lightning Bolt', 'Common', 0, 1, NULL),
      ('mtg1-2', 'mtg1', 'Serra Angel', 'Uncommon', 4, 5, NULL)
  `);
  await pool.query(`
    INSERT INTO price_history (card_id, price_uah, recorded_at, data_provider) VALUES
      ('tst1-4', 10000, NOW() - INTERVAL '1 day', 'test'), ('tst1-4', 12000, NOW(), 'test'),
      ('tst1-58', 400, NOW() - INTERVAL '1 day', 'test'), ('tst1-58', 300, NOW(), 'test'),
      ('tst1-50%', 20, NOW() - INTERVAL '1 day', 'test'), ('tst1-50%', 20, NOW(), 'test'),
      ('mtg1-1', 150, NOW() - INTERVAL '1 day', 'test'), ('mtg1-1', 165, NOW(), 'test'),
      ('mtg1-2', 900, NOW() - INTERVAL '1 day', 'test'), ('mtg1-2', 900, NOW(), 'test')
  `);
}

export type ApiResult = { status: number; body: any; headers: Headers };

/**
 * Calls the API like the React client does. `idem: true` sends a fresh Idempotency-Key; a string sends that key.
 */
export async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; idem?: boolean | string; headers?: Record<string, string> } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.idem) headers['idempotency-key'] = options.idem === true ? randomUUID() : options.idem;
  const response = await realFetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

export const PASSWORD = 'correct-horse-battery';

/** Creates a collector through the public sign-up endpoint and returns its token and id. */
export async function registerUser(userName: string): Promise<{ token: string; id: string; email: string }> {
  const email = `${userName.toLowerCase()}@example.test`;
  const result = await api('POST', '/api/auth/register', { body: { email, password: PASSWORD, userName } });
  if (result.status !== 201) throw new Error(`Could not register ${userName}: ${JSON.stringify(result.body)}`);
  return { token: result.body.data.token, id: result.body.data.user.id, email };
}

/** Staff accounts cannot sign up, so they are written to the database and then signed in through the API. */
export async function createAdmin(
  userName: string,
  adminLevel: 'Moderator' | 'Administrator' | 'Super_Admin',
): Promise<{ token: string; id: string }> {
  const email = `${userName.toLowerCase()}@example.test`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  await pool.query(
    `INSERT INTO users (email, password_hash, role_type, user_name, admin_level) VALUES ($1, $2, 'Admin', $3, $4)`,
    [email, hash, userName, adminLevel],
  );
  const result = await api('POST', '/api/auth/login', { body: { email, password: PASSWORD } });
  if (result.status !== 200) throw new Error(`Could not sign in ${userName}: ${JSON.stringify(result.body)}`);
  return { token: result.body.data.token, id: result.body.data.user.id };
}

/** Uploads a generated 64×64 PNG as the user's own photo and returns its /uploads/... URL. */
export async function uploadPhoto(token: string): Promise<string> {
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#c0392b' } }).png().toBuffer();
  const result = await postImage('/api/uploads', token, png);
  if (result.status !== 201 || !result.body.data?.url) throw new Error(`Upload failed: ${JSON.stringify(result.body)}`);
  return result.body.data.url;
}

/** Sends an image as multipart form data, the way the photo picker and the webcam scanner do. */
export async function postImage(path: string, token: string | undefined, image: Buffer): Promise<ApiResult> {
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(image)], { type: 'image/png' }), 'card.png');
  const response = await realFetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: form,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

/** A plain 64×64 PNG, big enough for the upload rules. */
export function samplePng(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: '#2e86de' } }).png().toBuffer();
}

/** Adds a card to the user's portfolio and returns the new portfolio item id. */
export async function addToPortfolio(user: { token: string; id: string }, cardId: string): Promise<string> {
  const added = await api('POST', '/api/portfolio/items', { token: user.token, body: { cardId, condition: 'Mint' } });
  if (added.status !== 201) throw new Error(`Could not add ${cardId}: ${JSON.stringify(added.body)}`);
  const { rows } = await pool.query<{ id: string }>(
    `SELECT pi.id FROM portfolio_items pi JOIN portfolios p ON p.id = pi.portfolio_id
     WHERE p.user_id = $1 AND pi.card_id = $2 ORDER BY pi.added_at DESC LIMIT 1`,
    [user.id, cardId],
  );
  return rows[0].id;
}

/** Adds a card to the seller's portfolio and lists it with one uploaded photo; returns the listing id. */
export async function listCard(user: { token: string; id: string }, cardId: string, askingPriceUAH: number): Promise<string> {
  const token = user.token;
  const portfolioItemId = await addToPortfolio(user, cardId);
  const photo = await uploadPhoto(token);
  const listing = await api('POST', '/api/listings', {
    token,
    idem: true,
    body: { portfolioItemId, askingPriceUAH, inspectionPhotos: [photo] },
  });
  if (listing.status !== 201) throw new Error(`Could not list ${cardId}: ${JSON.stringify(listing.body)}`);
  return listing.body.data.listingId;
}

/** Buys a listing with the fake Nova Poshta branch; returns the checkout response. */
export function buy(token: string, listingId: string, idem: boolean | string = true): Promise<ApiResult> {
  return api('POST', '/api/escrow/checkout', { token, idem, body: { listingId, delivery: DELIVERY } });
}

/** Moves a parcel the way the order page does: seller dispatches or returns, buyer confirms delivery. */
export function updateParcel(token: string, trackingNumber: string, shippingStatus: string): Promise<ApiResult> {
  return api('POST', '/api/webhooks/shipment', { token, idem: true, body: { trackingNumber, shippingStatus } });
}

export { pool };
