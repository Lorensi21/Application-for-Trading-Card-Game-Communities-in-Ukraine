import { pool } from '../config/db';
import { asAdmin, CardSet } from '../domain/models';
import type { UserRecord } from '../domain/types';
import { findCardById, getSetCompletion, growSetTotalToCardCount, insertNewCard, insertPrice, upsertSet } from '../repositories/catalogRepository';
import { cancelActiveListingsForSeller, findListingById, presentListing, searchListings } from '../repositories/listingRepository';
import { adminOverview, insertAuditAlert, listAuditAlerts } from '../repositories/jobRepository';
import { findUserById, listUsers, publicUser, setUserBanned } from '../repositories/userRepository';
import { AppError } from '../utils/errors';
import { round2 } from '../utils/money';
import { withTransaction } from '../utils/transaction';
import { getCard } from './catalogService';
import { sendListingRemoved } from './mailService';
import { adminRemoveListing } from './listingService';
import { refundUndispatchedOrders } from './escrowService';
import { resolveReport } from './reportService';

export async function overview() {
  return adminOverview(pool);
}

export async function alerts() {
  return listAuditAlerts(pool);
}

/** "olena@koloda.ua" -> "o***@koloda.ua": enough to tell accounts apart without handing out the address. */
function maskEmail(email: string): string {
  const at = email.indexOf('@');
  return at > 0 ? `${email[0]}***${email.slice(at)}` : '***';
}

/** Moderators only review content, so they see masked emails; administrators handle accounts and see the full address. */
export async function users(admin: UserRecord) {
  const rows = await listUsers(pool);
  const fullEmails = asAdmin(admin).adminLevel !== 'Moderator';
  return rows.map((row) => {
    const user = publicUser(row);
    return fullEmails ? user : { ...user, email: maskEmail(user.email) };
  });
}

export async function banUser(admin: UserRecord, userId: string) {
  asAdmin(admin).banUser();
  if (admin.id === userId) throw new AppError(422, 'SELF_BAN', 'You cannot ban your own account');
  const target = await findUserById(pool, userId);
  if (!target) throw new AppError(404, 'NOT_FOUND', 'User not found');
  if (target.adminLevel === 'Super_Admin') {
    throw new AppError(403, 'FORBIDDEN', 'A super admin account cannot be banned here');
  }
  // A banned seller's cards must leave the market in the same commit, or buyers could still pay into escrow for them.
  const { updated, cancelledListings } = await withTransaction(async (client) => {
    const cancelled = await cancelActiveListingsForSeller(client, userId);
    const row = await setUserBanned(client, userId, true);
    if (!row) throw new AppError(404, 'NOT_FOUND', 'User not found');
    return { updated: row, cancelledListings: cancelled };
  });
  // A banned seller can no longer dispatch, so buyers waiting on them get their money back now instead of in a week.
  const refundedOrders = await refundUndispatchedOrders({ sellerId: userId });
  return { ...publicUser(updated), cancelledListings, refundedOrders };
}

/** Lifts a ban. Listings cancelled by the ban stay cancelled; the seller lists the cards again if they want to. */
export async function unbanUser(admin: UserRecord, userId: string) {
  asAdmin(admin).unbanUser();
  const updated = await setUserBanned(pool, userId, false);
  if (!updated) throw new AppError(404, 'NOT_FOUND', 'User not found');
  return publicUser(updated);
}

export async function closeReport(admin: UserRecord, reportId: string, action: 'dismiss' | 'remove_listing', response: string) {
  asAdmin(admin).resolveReport();
  if (action === 'remove_listing') asAdmin(admin).removeListing();
  const { report, removedListing } = await resolveReport(admin.id, reportId, action, response);
  // Same notice as a direct removal, sent only after the commit; the moderator's reply is the reason.
  if (removedListing) void notifySellerOfRemoval(report.listingId, response);
  return report;
}

async function notifySellerOfRemoval(listingId: string, reason: string): Promise<void> {
  try {
    const listing = await findListingById(pool, listingId);
    const seller = listing ? await findUserById(pool, listing.sellerId) : null;
    if (listing && seller) await sendListingRemoved(seller.email, listing.sellerName, listing.cardName, reason);
  } catch (error) {
    console.error('Could not send the listing-removed email', error);
  }
}

export async function removeListing(admin: UserRecord, listingId: string, reason: string) {
  asAdmin(admin).removeListing();
  const removed = await adminRemoveListing(listingId);
  // Sent only after the removal committed; a mail failure must not undo it.
  void notifySellerOfRemoval(listingId, reason);
  return removed;
}

export async function overridePrice(admin: UserRecord, cardId: string, priceUAH: number) {
  asAdmin(admin).overridePrice();
  const card = await findCardById(pool, cardId);
  if (!card) throw new AppError(404, 'NOT_FOUND', 'Card not found');
  // The price point and the record of who wrote it commit together.
  await withTransaction(async (client) => {
    await insertPrice(client, { cardId, priceUAH: round2(priceUAH), recordedAt: new Date(), dataProvider: 'admin_override' });
    await insertAuditAlert(client, 'PRICE_OVERRIDE', `@${admin.userName ?? admin.id} set ${card.cardName} to ${round2(priceUAH)} UAH`, {
      cardId,
      priceUAH: round2(priceUAH),
      previousPriceUAH: card.latestPriceUAH,
      adminId: admin.id,
    });
  });
  return getCard(cardId, admin.id);
}

export async function addCard(
  admin: UserRecord,
  input: {
    cardId: string;
    setCode: string;
    setName?: string;
    cardName: string;
    rarity?: string;
    hitPoints?: number;
    manaCost?: number;
    baseImageUrl?: string;
    priceUAH?: number;
  },
) {
  asAdmin(admin).addCardToCatalog();
  await withTransaction(async (client) => {
    const existing = await getSetCompletion(client, input.setCode, null);
    if (!existing && !input.setName) {
      throw new AppError(422, 'SET_REQUIRED', 'Provide a set name when the set is not in the catalog yet');
    }
    if (!existing) {
      await upsertSet(client, {
        setCode: input.setCode,
        setName: input.setName ?? input.setCode,
        releaseDate: null,
        totalCardsInSet: 1,
      });
    }
    const set = new CardSet(input.setCode, existing?.totalCardsInSet ?? 1);
    set.addCardToCatalog({ setCode: input.setCode, cardName: input.cardName });
    const added = await insertNewCard(client, {
      cardId: input.cardId,
      setCode: input.setCode,
      cardName: input.cardName,
      rarity: input.rarity ?? null,
      hitPoints: input.hitPoints ?? 0,
      manaCost: input.manaCost ?? 0,
      baseImageUrl: input.baseImageUrl ?? null,
      externalApiId: input.cardId,
    });
    if (!added) {
      throw new AppError(409, 'CARD_EXISTS', 'A card with this id is already in the catalog. Pick another id, or override its price instead.');
    }
    await growSetTotalToCardCount(client, input.setCode);
    // Without a starting price the card would be valued at 0 until a sync found one.
    if (input.priceUAH !== undefined) {
      await insertPrice(client, { cardId: input.cardId, priceUAH: input.priceUAH, recordedAt: new Date(), dataProvider: 'admin_override' });
      await insertAuditAlert(client, 'PRICE_OVERRIDE', `@${admin.userName ?? admin.id} added ${input.cardName} at ${input.priceUAH} UAH`, {
        cardId: input.cardId,
        priceUAH: input.priceUAH,
        adminId: admin.id,
      });
    }
  });
  return getCard(input.cardId);
}

export async function activeListings() {
  const result = await searchListings(pool, { status: 'Active', page: 1, limit: 100 });
  return result.items.map(presentListing);
}
