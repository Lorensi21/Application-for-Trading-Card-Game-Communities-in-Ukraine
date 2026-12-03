import { env } from '../config/env';
import { AppError } from '../utils/errors';

const API_URL = 'https://api.novaposhta.ua/v2.0/json/';
const TTL_MS = 12 * 60 * 60 * 1000;
/** One page covers every city (Lviv: 3,034 entries, mostly parcel lockers); Kyiv (8,082) needs two. */
const PAGE_SIZE = 5000;
const MAX_PAGES = 4;
const PAGE_DELAY_MS = 1000;
const RATE_LIMIT_RETRIES = 3;
/** Parcel lockers are not branches: the buyer picks a counter ("Відділення"), not a locker. */
const POSTOMAT_TYPE = 'f9316480-5f2d-425d-bc2c-ac7cd29decf0';

export type NpCity = { ref: string; name: string; area: string };
export type NpBranch = { ref: string; number: number; address: string };

type NpResponse<T> = { success: boolean; data: T[]; errors?: string[]; errorCodes?: string[]; info?: { totalCount?: number } };
type CityRow = { Ref: string; Description: string; AreaDescription: string };
type WarehouseRow = { Ref: string; Number: string; Description: string; TypeOfWarehouse: string };

type Cached<T> = { at: number; value: T };
const cityCache = new Map<string, Cached<NpCity[]>>();
const branchCache = new Map<string, Cached<NpBranch[]>>();

/** Keys come from what buyers type, so the caches are capped instead of growing for the life of the process. */
const MAX_CACHE_ENTRIES = 500;

function fresh<T>(entry: Cached<T> | undefined): T | null {
  return entry && Date.now() - entry.at < TTL_MS ? entry.value : null;
}

function remember<T>(cache: Map<string, Cached<T>>, key: string, value: T): void {
  if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), value });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Nova Poshta answers bursts with "To many requests" (sic); wait a little and try again instead of failing the buyer. */
async function call<T>(modelName: string, calledMethod: string, methodProperties: Record<string, unknown>): Promise<NpResponse<T>> {
  for (let attempt = 1; ; attempt += 1) {
    const body = await callOnce<T>(modelName, calledMethod, methodProperties);
    const rateLimited = !body.success && /many requests/i.test((body.errors ?? []).join(' '));
    if (!rateLimited || attempt > RATE_LIMIT_RETRIES) return finish(body, modelName, calledMethod);
    await sleep(1500 * attempt);
  }
}

async function callOnce<T>(modelName: string, calledMethod: string, methodProperties: Record<string, unknown>): Promise<NpResponse<T>> {
  if (!env.NOVA_POSHTA_API_KEY) {
    throw new AppError(503, 'NOVA_POSHTA_NOT_CONFIGURED', 'Delivery lookup is not configured: set NOVA_POSHTA_API_KEY on the server');
  }
  let response: Response;
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: env.NOVA_POSHTA_API_KEY, modelName, calledMethod, methodProperties }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(502, 'NOVA_POSHTA_UNAVAILABLE', 'Nova Poshta is not reachable right now. Try again in a moment');
  }
  if (!response.ok) throw new AppError(502, 'NOVA_POSHTA_UNAVAILABLE', 'Nova Poshta is not reachable right now. Try again in a moment');
  return (await response.json()) as NpResponse<T>;
}

function finish<T>(body: NpResponse<T>, modelName: string, calledMethod: string): NpResponse<T> {
  if (!body.success) {
    const reasons = (body.errors ?? []).join('; ');
    console.error(`Nova Poshta ${modelName}.${calledMethod} failed: ${reasons || 'no reason given'}`);
    if (/api ?key/i.test(reasons)) {
      throw new AppError(503, 'NOVA_POSHTA_BAD_KEY', 'Delivery lookup is misconfigured: the server Nova Poshta API key was rejected');
    }
    throw new AppError(502, 'NOVA_POSHTA_ERROR', 'Nova Poshta could not complete that lookup. Please try again');
  }
  return body;
}

/** Up to 20 cities whose name contains the search text. */
export async function searchCities(query: string): Promise<NpCity[]> {
  const key = query.trim().toLowerCase();
  const cached = fresh(cityCache.get(key));
  if (cached) return cached;
  const result = await call<CityRow>('Address', 'getCities', { FindByString: query.trim(), Limit: 20, Language: 'UA' });
  const cities = result.data.map((row) => ({ ref: row.Ref, name: row.Description, area: row.AreaDescription }));
  remember(cityCache, key, cities);
  return cities;
}

/** Every real branch (no parcel lockers) of one city, ordered by branch number. Paginated upstream, cached here. */
export async function listBranches(cityRef: string): Promise<NpBranch[]> {
  const cached = fresh(branchCache.get(cityRef));
  if (cached) return cached;
  const rows: WarehouseRow[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    if (page > 1) await sleep(PAGE_DELAY_MS);
    const result = await call<WarehouseRow>('AddressGeneral', 'getWarehouses', { CityRef: cityRef, Language: 'UA', Limit: PAGE_SIZE, Page: page });
    rows.push(...result.data);
    if (result.data.length < PAGE_SIZE || rows.length >= (result.info?.totalCount ?? 0)) break;
  }
  const branches = rows
    .filter((row) => row.TypeOfWarehouse !== POSTOMAT_TYPE && Number(row.Number) > 0)
    .map((row) => ({
      ref: row.Ref,
      number: Number(row.Number),
      // "Відділення №15 (до 30 кг): вул. Чорновола, 2в" -> "вул. Чорновола, 2в"
      address: row.Description.includes(':') ? row.Description.slice(row.Description.indexOf(':') + 1).trim() : row.Description,
    }))
    .sort((a, b) => a.number - b.number);
  remember(branchCache, cityRef, branches);
  return branches;
}

/** Rejects a checkout whose city or branch is not a real Nova Poshta pair (the client is never trusted). */
export async function assertDeliveryOption(cityRef: string, branchRef: string): Promise<void> {
  const branches = await listBranches(cityRef);
  if (!branches.some((branch) => branch.ref === branchRef)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Choose a Nova Poshta branch from the list for that city');
  }
}
