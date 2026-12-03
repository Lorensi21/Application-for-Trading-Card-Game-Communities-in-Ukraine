import type { PoolClient } from 'pg';
import { pool } from '../config/db';
import { asRegisteredUser, Listing, PortfolioItem } from '../domain/models';
import type { CardCondition, UserRecord } from '../domain/types';
import {
  findListingById,
  insertListing,
  lockListing,
  lockListingByItem,
  presentListing,
  republishListing,
  searchListings,
  updateListingStatus,
} from '../repositories/listingRepository';
import { lockPortfolioItem } from '../repositories/portfolioRepository';
import { AppError } from '../utils/errors';
import { withTransaction } from '../utils/transaction';
import { assertPhotoUrls } from './photoPolicy';

export async function browseListings(filters: {
  condition?: CardCondition;
  rarity?: string;
  minPrice?: number;
  maxPrice?: number;
  q?: string;
  game?: string;
  sort?: 'price_desc' | 'price_asc' | 'change_asc' | 'change_desc';
  page: number;
  limit: number;
}) {
  const result = await searchListings(pool, { ...filters, status: 'Active' });
  return { items: result.items.map(presentListing), total: result.total };
}

export async function getListing(listingId: string) {
  const listing = await findListingById(pool, listingId);
  if (!listing) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  return presentListing(listing);
}

export async function listCardForSale(
  user: UserRecord,
  input: { portfolioItemId: string; askingPriceUAH: number; inspectionPhotos: string[] },
) {
  asRegisteredUser(user).listCardForSale();
  const photos = await assertPhotoUrls(pool, input.inspectionPhotos, { min: 1, max: 4, ownerId: user.id, requireOwnUpload: true });
  const draft = new Listing(input.askingPriceUAH);
  draft.publish();

  const listingId = await withTransaction(async (client) => {
    const item = await lockPortfolioItem(client, input.portfolioItemId);
    if (!item) throw new AppError(404, 'NOT_FOUND', 'Portfolio item not found');
    if (item.ownerId !== user.id) throw new AppError(403, 'FORBIDDEN', 'You can only list cards from your own portfolio');
    const existing = await lockListingByItem(client, item.id);
    const portfolioItem = new PortfolioItem({
      condition: item.condition,
      isGraded: item.isGraded,
      listed: existing?.status === 'Active',
      sold: existing?.status === 'Sold',
    });
    portfolioItem.markAsListed();
    if (existing?.status === 'Cancelled') {
      const revived = new Listing(draft.askingPriceUAH, 'Cancelled');
      revived.publish();
      await republishListing(client, existing.listingId, revived.askingPriceUAH, photos);
      return existing.listingId;
    }
    return insertListing(client, {
      sellerId: user.id,
      portfolioItemId: item.id,
      askingPriceUAH: draft.askingPriceUAH,
      inspectionPhotos: photos,
      status: draft.status,
    });
  });
  return getListing(listingId);
}

export async function cancelListing(user: UserRecord, listingId: string) {
  asRegisteredUser(user);
  await withTransaction(async (client) => {
    const preview = await findListingById(client, listingId);
    if (!preview) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
    await lockPortfolioItem(client, preview.portfolioItemId);
    const locked = await lockListing(client, listingId);
    if (!locked) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
    if (locked.sellerId !== user.id) throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own listing');
    const model = new Listing(locked.askingPriceUAH, locked.status);
    model.cancel();
    await updateListingStatus(client, listingId, model.status);
  });
  return getListing(listingId);
}

/**
 * Cancels a listing inside the caller's transaction: item row first, then listing, the same order checkout uses.
 * A sold listing has a buyer's money in escrow, so it is refused with its own code rather than a generic state error.
 */
export async function cancelListingAsAdmin(client: PoolClient, listingId: string): Promise<void> {
  const preview = await findListingById(client, listingId);
  if (!preview) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  await lockPortfolioItem(client, preview.portfolioItemId);
  const locked = await lockListing(client, listingId);
  if (!locked) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  if (locked.status === 'Sold') {
    throw new AppError(409, 'LISTING_SOLD', 'This listing is already sold and its order is in escrow, so it cannot be taken down');
  }
  const model = new Listing(locked.askingPriceUAH, locked.status);
  model.cancel();
  await updateListingStatus(client, listingId, model.status);
}

export async function adminRemoveListing(listingId: string) {
  await withTransaction((client) => cancelListingAsAdmin(client, listingId));
  return getListing(listingId);
}
