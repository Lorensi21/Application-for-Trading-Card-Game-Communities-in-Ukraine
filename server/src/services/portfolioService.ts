import { pool } from '../config/db';
import { asRegisteredUser, Portfolio, PortfolioItem } from '../domain/models';
import type { CardCondition, UserRecord } from '../domain/types';
import { findCardById } from '../repositories/catalogRepository';
import { listingHasEscrowHistory } from '../repositories/escrowRepository';
import { lockListingByItem } from '../repositories/listingRepository';
import {
  appendPortfolioPhoto,
  deleteCancelledListing,
  deletePortfolioItem,
  findPortfolioByUser,
  findPortfolioItem,
  insertPortfolioItem,
  listingHasReports,
  listPortfolioItemIds,
  listPortfolioItems,
  lockPortfolioItem,
  databaseToday,
  updatePortfolioItemCondition,
  valueHistoryRows,
} from '../repositories/portfolioRepository';
import { AppError } from '../utils/errors';
import { round2 } from '../utils/money';
import { withTransaction } from '../utils/transaction';
import { assertPhotoUrls } from './photoPolicy';

function present(items: Awaited<ReturnType<typeof listPortfolioItems>>) {
  if (!items) return null;
  const valued = items.items.map((item) => {
    const valuationUAH = PortfolioItem.valuation(item.latestPriceUAH, item.condition, item.isGraded);
    return { ...item, valuationUAH };
  });
  const portfolio = new Portfolio(valued.map((item) => ({ id: item.id, value: item.valuationUAH })));
  return {
    portfolioId: items.portfolioId,
    totalPortfolioValue: portfolio.calculateTotalValue(),
    itemCount: portfolio.itemCount,
    items: valued,
  };
}

export async function getPortfolio(user: UserRecord) {
  asRegisteredUser(user);
  const portfolio = present(await listPortfolioItems(pool, user.id));
  if (!portfolio) throw new AppError(404, 'NOT_FOUND', 'Portfolio not found');
  return portfolio;
}

/**
 * Actual portfolio value per day: a card counts from the day it was added until its sale opened, priced at that day's market
 * price. `market*` fields cover only cards held for the whole window, so they show price movement without additions or sales.
 */
export async function getValueHistory(user: UserRecord, days: number) {
  asRegisteredUser(user);
  const portfolio = await findPortfolioByUser(pool, user.id);
  if (!portfolio) throw new AppError(404, 'NOT_FOUND', 'Portfolio not found');
  const [rows, today] = await Promise.all([valueHistoryRows(pool, portfolio.id, days), databaseToday(pool)]);
  const total = new Map<string, number>();
  const whole = new Map<string, number>();
  for (const row of rows) {
    const value = PortfolioItem.valuation(row.totalPrice, row.condition, row.isGraded);
    total.set(row.day, round2((total.get(row.day) ?? 0) + value));
    if (row.whole) whole.set(row.day, round2((whole.get(row.day) ?? 0) + value));
  }
  // Every day in the window gets a point (0 before the first card, and after the last one was sold), ending on the
  // database's CURRENT_DATE. Rows exist only for days with a held card, so the last row is not necessarily today.
  const points = Array.from({ length: days }, (_, index) => {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (days - 1 - index));
    const key = date.toISOString().slice(0, 10);
    return { date: key, valueUAH: total.get(key) ?? 0 };
  });
  const marketDays = [...whole.entries()].sort(([a], [b]) => a.localeCompare(b));
  const marketStart = marketDays[0]?.[1] ?? 0;
  const marketEnd = marketDays[marketDays.length - 1]?.[1] ?? 0;
  const first = points[0]?.valueUAH ?? 0;
  const last = points[points.length - 1]?.valueUAH ?? 0;
  return {
    days,
    points,
    startValueUAH: first,
    endValueUAH: last,
    changeUAH: round2(last - first),
    marketChangeUAH: marketStart > 0 ? round2(marketEnd - marketStart) : null,
    marketChangePercent: marketStart > 0 ? round2(((marketEnd - marketStart) / marketStart) * 100) : null,
    // Some days were valued with back-filled or rarity-estimated prices rather than recorded market prices.
    usesEstimatedPrices: rows.some((row) => row.estimated),
  };
}

export async function addItem(
  user: UserRecord,
  input: { cardId: string; condition: CardCondition; isGraded: boolean },
) {
  asRegisteredUser(user);
  await withTransaction(async (client) => {
    const card = await findCardById(client, input.cardId);
    if (!card) throw new AppError(404, 'NOT_FOUND', 'Card not found in the catalog');
    const portfolio = await findPortfolioByUser(client, user.id);
    if (!portfolio) throw new AppError(404, 'NOT_FOUND', 'Portfolio not found');
    const existingIds = await listPortfolioItemIds(client, portfolio.id);
    const id = await insertPortfolioItem(client, {
      portfolioId: portfolio.id,
      cardId: input.cardId,
      condition: input.condition,
      isGraded: input.isGraded,
    });
    // Membership is all the model checks here, so it gets ids only; values are irrelevant to addItem.
    const model = new Portfolio(existingIds.map((itemId) => ({ id: itemId, value: 0 })));
    model.addItem({ id, value: PortfolioItem.valuation(card.latestPriceUAH, input.condition, input.isGraded) });
  });
  return getPortfolio(user);
}

export async function updateCondition(
  user: UserRecord,
  itemId: string,
  input: { condition: CardCondition; isGraded?: boolean },
) {
  asRegisteredUser(user);
  return withTransaction(async (client) => {
    const locked = await lockPortfolioItem(client, itemId);
    if (!locked) throw new AppError(404, 'NOT_FOUND', 'Portfolio item not found');
    if (locked.ownerId !== user.id) throw new AppError(403, 'FORBIDDEN', 'You do not own this portfolio item');
    const listing = await lockListingByItem(client, itemId);
    const item = new PortfolioItem({
      condition: locked.condition,
      isGraded: locked.isGraded,
      listed: listing?.status === 'Active',
      sold: listing?.status === 'Sold',
    });
    item.updateCondition(input.condition, input.isGraded ?? locked.isGraded);
    await updatePortfolioItemCondition(client, itemId, item.condition, item.isGraded);
  });
  return getPortfolio(user);
}

export async function removeItem(user: UserRecord, itemId: string) {
  asRegisteredUser(user);
  await withTransaction(async (client) => {
    const locked = await lockPortfolioItem(client, itemId);
    if (!locked) throw new AppError(404, 'NOT_FOUND', 'Portfolio item not found');
    if (locked.ownerId !== user.id) throw new AppError(403, 'FORBIDDEN', 'You do not own this portfolio item');
    const portfolio = new Portfolio((await listPortfolioItemIds(client, locked.portfolioId)).map((id) => ({ id, value: 0 })));
    portfolio.removeItem(itemId);
    const listing = await lockListingByItem(client, itemId);
    if (listing?.status === 'Active' || listing?.status === 'Sold') {
      throw new AppError(409, 'ITEM_LOCKED', 'Cancel an active listing before removing the card. Sold copies stay in the portfolio.');
    }
    if (listing) {
      if (await listingHasEscrowHistory(client, listing.listingId)) {
        throw new AppError(409, 'ITEM_LOCKED', 'This copy has escrow history and stays in the portfolio');
      }
      // Moderation reports point at the listing; deleting it would erase that record (and fail on the foreign key).
      if (await listingHasReports(client, listing.listingId)) {
        throw new AppError(409, 'ITEM_LOCKED', 'This copy was listed and reported, so it stays in the portfolio as moderation history');
      }
      await deleteCancelledListing(client, listing.listingId);
    }
    await deletePortfolioItem(client, itemId);
  });
}

/** Cheap check before the upload is processed, so a wrong item or a full item never leaves an orphan file on disk. */
export async function assertPhotoSlot(user: UserRecord, itemId: string): Promise<void> {
  asRegisteredUser(user);
  const item = await findPortfolioItem(pool, itemId);
  if (!item) throw new AppError(404, 'NOT_FOUND', 'Portfolio item not found');
  if (item.ownerId !== user.id) throw new AppError(403, 'FORBIDDEN', 'You do not own this portfolio item');
  if (item.photoUrls.length >= 5) throw new AppError(422, 'PHOTO_LIMIT', 'A portfolio item can hold at most 5 photos');
}

export async function addPhoto(user: UserRecord, itemId: string, url: string) {
  asRegisteredUser(user);
  const [photo] = await assertPhotoUrls(pool, [url], { min: 1, max: 1, ownerId: user.id });
  return withTransaction(async (client) => {
    const locked = await lockPortfolioItem(client, itemId);
    if (!locked) throw new AppError(404, 'NOT_FOUND', 'Portfolio item not found');
    if (locked.ownerId !== user.id) throw new AppError(403, 'FORBIDDEN', 'You do not own this portfolio item');
    if (locked.photoUrls.length >= 5) {
      throw new AppError(422, 'PHOTO_LIMIT', 'A portfolio item can hold at most 5 photos');
    }
    const photos = await appendPortfolioPhoto(client, itemId, photo);
    if (photos.length === 0) throw new AppError(422, 'PHOTO_LIMIT', 'A portfolio item can hold at most 5 photos');
    return photos;
  });
}
