import { pool } from '../config/db';
import { asRegisteredUser, EscrowTransaction, Listing, Shipment } from '../domain/models';
import type { ShippingStatus, UserRecord } from '../domain/types';
import {
  findEscrowById,
  findLiveEscrowByListing,
  findOrderParties,
  findShipmentByTracking,
  insertEscrow,
  insertShipment,
  listOrdersForUser,
  listUndispatchedOrders,
  lockEscrow,
  lockShipment,
  updateEscrowState,
  updateShipmentStatus,
} from '../repositories/escrowRepository';
import { findListingById, lockListing, updateListingStatus } from '../repositories/listingRepository';
import { findPortfolioByUser, insertPortfolio, insertPortfolioItem, lockPortfolioItem } from '../repositories/portfolioRepository';
import { insertAuditAlert } from '../repositories/jobRepository';
import { findUserById, incrementSalesCount } from '../repositories/userRepository';
import { assertDeliveryOption } from './novaPoshtaService';
import { sendDispatchDeadline, sendOrderCancelled } from './mailService';
import { AppError } from '../utils/errors';
import { newTrackingNumber } from '../utils/hash';
import { round2 } from '../utils/money';
import { withTransaction } from '../utils/transaction';

/**
 * The user's orders. A settled order carries the commission recorded at settlement; an open one shows what settlement
 * would record now, so a seller knows their payout in advance. `commissionRecorded` tells the two apart.
 */
export async function listMyOrders(user: UserRecord) {
  asRegisteredUser(user);
  const orders = await listOrdersForUser(pool, user.id);
  return orders.map((order) => {
    const recorded = order.commissionUAH !== null && order.sellerPayoutUAH !== null;
    const commissionUAH = recorded ? (order.commissionUAH as number) : Listing.calculateFee(order.amount);
    const waitingForDispatch = order.escrowStatus === 'Funds_Locked' && order.shippingStatus === 'Pending';
    return {
      ...order,
      commissionUAH,
      sellerPayoutUAH: recorded ? (order.sellerPayoutUAH as number) : round2(order.amount - commissionUAH),
      commissionRecorded: recorded,
      dispatchDeadline: waitingForDispatch ? dispatchDeadline(order.createdAt).toISOString() : null,
    };
  });
}

export async function executePurchase(user: UserRecord, listingId: string, delivery: { cityRef: string; branchRef: string }) {
  asRegisteredUser(user).executePurchase();
  // External call first, outside the DB transaction: a slow courier API must never hold row locks.
  await assertDeliveryOption(delivery.cityRef, delivery.branchRef);
  const summary = await withTransaction(async (client) => {
    const preview = await findListingById(client, listingId);
    if (!preview) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
    await lockPortfolioItem(client, preview.portfolioItemId);
    const listing = await lockListing(client, listingId);
    if (!listing) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
    if (listing.sellerId === user.id) {
      throw new AppError(403, 'SELF_PURCHASE', 'You cannot buy your own listing');
    }
    const sale = new Listing(listing.askingPriceUAH, listing.status);
    if (!sale.isAvailable) {
      // A retry of this buyer's own successful checkout (e.g. the response was lost and the idempotency record with it)
      // must not report "sold": the listing was sold to them, so answer with their order.
      const mine = await findLiveEscrowByListing(client, listing.listingId);
      if (mine && mine.buyerId === user.id) {
        const model = new EscrowTransaction(mine.amount, mine.escrowStatus);
        return {
          transactionId: mine.transactionId,
          trackingNumber: mine.trackingNumber,
          amount: model.amount,
          escrowStatus: model.escrowStatus,
          isSettled: model.isSettled,
          courierName: 'Nova Poshta',
          dispatchDeadline: dispatchDeadline(mine.createdAt).toISOString(),
          newOrder: false,
        };
      }
      throw new AppError(409, 'LISTING_UNAVAILABLE', 'This listing is no longer available');
    }
    await updateListingStatus(client, listing.listingId, 'Sold');

    // Every purchase gets its own escrow; an earlier refunded one for this listing stays as the first buyer's history.
    const hold = new EscrowTransaction(sale.askingPriceUAH);
    hold.preAuthorizeHold();
    const created = await insertEscrow(client, {
      listingId: listing.listingId,
      buyerId: user.id,
      sellerId: listing.sellerId,
      amount: hold.amount,
      escrowStatus: hold.escrowStatus,
    });
    const transactionId = created.transactionId;

    const trackingNumber = newTrackingNumber();
    await insertShipment(client, trackingNumber, transactionId);
    const escrow = await findEscrowById(client, transactionId);
    if (!escrow) throw new AppError(500, 'INTERNAL_ERROR', 'Escrow was not created');
    const model = new EscrowTransaction(escrow.amount, escrow.escrowStatus);
    return {
      transactionId,
      trackingNumber,
      amount: model.amount,
      escrowStatus: model.escrowStatus,
      isSettled: model.isSettled,
      courierName: 'Nova Poshta',
      dispatchDeadline: dispatchDeadline(escrow.createdAt).toISOString(),
      newOrder: true,
    };
  });
  // The seller learns about the sale and the 72-hour deadline once the order is committed (not on a buyer's retry).
  if (summary.newOrder) void notifySale(summary.transactionId);
  const { newOrder: _new, ...result } = summary;
  return result;
}

export async function processWebPayload(
  input: { trackingNumber: string; shippingStatus: ShippingStatus },
  actor: { kind: 'webhook' } | { kind: 'user'; user: UserRecord },
) {
  await withTransaction(async (client) => {
    const shipmentPreview = await findShipmentByTracking(client, input.trackingNumber);
    if (!shipmentPreview) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
    const escrowPreview = await findEscrowById(client, shipmentPreview.transactionId);
    if (!escrowPreview) throw new AppError(404, 'NOT_FOUND', 'Escrow not found');
    if (actor.kind === 'user') {
      // Only the buyer can confirm receipt (otherwise a seller could settle their own escrow);
      // the seller handles dispatch and returns; admins may drive any transition.
      const isAdmin = actor.user.roleType === 'Admin';
      const isBuyer = actor.user.id === escrowPreview.buyerId;
      const isSeller = actor.user.id === escrowPreview.sellerId;
      if (!isAdmin && !isBuyer && !isSeller) {
        throw new AppError(403, 'FORBIDDEN', 'Only the buyer, seller, or an admin can update this parcel');
      }
      const allowed = isAdmin || (isBuyer && input.shippingStatus === 'Delivered') || (isSeller && input.shippingStatus !== 'Delivered');
      if (!allowed) {
        throw new AppError(
          403,
          'FORBIDDEN',
          input.shippingStatus === 'Delivered' ? 'Only the buyer can confirm delivery' : 'Only the seller can dispatch or return this parcel',
        );
      }
    }
    const listingPreview = await findListingById(client, escrowPreview.listingId);
    if (!listingPreview) throw new AppError(404, 'NOT_FOUND', 'Listing not found');

    const soldItem = await lockPortfolioItem(client, listingPreview.portfolioItemId);
    const listing = await lockListing(client, listingPreview.listingId);
    const escrow = await lockEscrow(client, escrowPreview.transactionId);
    const shipment = await lockShipment(client, input.trackingNumber);
    if (!listing || !escrow || !shipment) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');

    const parcel = new Shipment(shipment.shippingStatus);
    parcel.processWebPayload(input.shippingStatus);
    const terminal = parcel.shippingStatus === 'Delivered' || parcel.shippingStatus === 'Returned';
    await updateShipmentStatus(client, input.trackingNumber, parcel.shippingStatus, terminal ? new Date() : null);

    if (parcel.shippingStatus === 'Delivered') {
      const held = new EscrowTransaction(escrow.amount, escrow.escrowStatus);
      // The commission is recorded with the settlement, at the rate in force now.
      const settlement = held.captureSettlement();
      await updateEscrowState(client, escrow.transactionId, {
        escrowStatus: held.escrowStatus,
        completedAt: new Date(),
        settlement,
      });
      await incrementSalesCount(client, escrow.sellerId);
      // Ownership transfer: the seller's copy is already hidden (listing Sold); the buyer receives one new copy.
      if (soldItem) {
        const buyerPortfolio = (await findPortfolioByUser(client, escrow.buyerId)) ?? (await insertPortfolio(client, escrow.buyerId));
        await insertPortfolioItem(client, {
          portfolioId: buyerPortfolio.id,
          cardId: soldItem.cardId,
          condition: soldItem.condition,
          isGraded: soldItem.isGraded,
        });
      }
    } else if (parcel.shippingStatus === 'Returned') {
      const held = new EscrowTransaction(escrow.amount, escrow.escrowStatus);
      held.voidAndRefund();
      await updateEscrowState(client, escrow.transactionId, {
        escrowStatus: held.escrowStatus,
        completedAt: new Date(),
      });
      const sale = new Listing(listing.askingPriceUAH, listing.status);
      sale.release();
      // A banned seller's listings were all taken down; a parcel coming back must not put this one on sale again.
      const seller = await findUserById(client, escrow.sellerId);
      if (seller?.isBanned) sale.cancel();
      await updateListingStatus(client, listing.listingId, sale.status);
    }
  });

  if (actor.kind === 'user') {
    const orders = await listOrdersForUser(pool, actor.user.id);
    return orders.find((order) => order.trackingNumber === input.trackingNumber) ?? { trackingNumber: input.trackingNumber, shippingStatus: input.shippingStatus };
  }
  const shipment = await findShipmentByTracking(pool, input.trackingNumber);
  return shipment;
}

/** Hours a seller has to dispatch a sold card before the order is cancelled and the buyer refunded. */
export const DISPATCH_DEADLINE_HOURS = 72;

/** When an order placed at `createdAt` is cancelled if the parcel is still not on its way. */
export function dispatchDeadline(createdAt: string | Date): Date {
  return new Date(new Date(createdAt).getTime() + DISPATCH_DEADLINE_HOURS * 3600_000);
}

type CancelReason = { code: 'seller_banned' | 'dispatch_deadline'; text: string };

/**
 * Cancels one order whose parcel never left the seller: shipment Returned, escrow Refunded, and the listing taken off the
 * market (released, then cancelled), since a seller who did not ship should not get the next buyer's money either.
 * Same lock order as checkout and the courier webhook. Returns the escrow id, or null when the order moved on meanwhile.
 */
async function cancelUndispatchedOrder(trackingNumber: string, reason: CancelReason): Promise<string | null> {
  return withTransaction(async (client) => {
    const shipmentPreview = await findShipmentByTracking(client, trackingNumber);
    const escrowPreview = shipmentPreview ? await findEscrowById(client, shipmentPreview.transactionId) : null;
    const listingPreview = escrowPreview ? await findListingById(client, escrowPreview.listingId) : null;
    if (!escrowPreview || !listingPreview) return null;

    await lockPortfolioItem(client, listingPreview.portfolioItemId);
    const listing = await lockListing(client, listingPreview.listingId);
    const escrow = await lockEscrow(client, escrowPreview.transactionId);
    const shipment = await lockShipment(client, trackingNumber);
    if (!listing || !escrow || !shipment) return null;
    if (shipment.shippingStatus !== 'Pending' || escrow.escrowStatus !== 'Funds_Locked') return null;

    const parcel = new Shipment(shipment.shippingStatus);
    parcel.processWebPayload('Returned');
    await updateShipmentStatus(client, trackingNumber, parcel.shippingStatus, new Date());
    const held = new EscrowTransaction(escrow.amount, escrow.escrowStatus);
    held.voidAndRefund();
    await updateEscrowState(client, escrow.transactionId, { escrowStatus: held.escrowStatus, completedAt: new Date() });
    const sale = new Listing(listing.askingPriceUAH, listing.status);
    sale.release();
    sale.cancel();
    await updateListingStatus(client, listing.listingId, sale.status);
    await insertAuditAlert(client, 'AUTO_REFUND', reason.text, {
      reason: reason.code,
      transactionId: escrow.transactionId,
      trackingNumber,
      listingId: listing.listingId,
      amountUAH: escrow.amount,
    });
    return escrow.transactionId;
  });
}

/**
 * Refunds every order still waiting for dispatch: one seller's (when they are banned and can no longer ship), or all that
 * passed the 72-hour dispatch deadline. Each order is its own transaction so one stuck row cannot hold the others back.
 * The buyer is always emailed; the seller too when they missed the deadline.
 */
export async function refundUndispatchedOrders(filter: { sellerId: string } | { olderThanHours: number }): Promise<number> {
  const reason: CancelReason =
    'sellerId' in filter
      ? { code: 'seller_banned', text: 'Seller was banned before dispatching; the buyer was refunded automatically' }
      : {
          code: 'dispatch_deadline',
          text: `Seller did not dispatch within ${filter.olderThanHours} hours; the buyer was refunded automatically`,
        };
  const trackingNumbers = await listUndispatchedOrders(pool, filter);
  let refunded = 0;
  for (const trackingNumber of trackingNumbers) {
    const transactionId = await cancelUndispatchedOrder(trackingNumber, reason);
    if (!transactionId) continue;
    refunded += 1;
    void notifyCancellation(transactionId, reason.code);
  }
  return refunded;
}

/** Emails sent after the commit; a mail failure never undoes the cancellation. */
async function notifyCancellation(transactionId: string, reason: CancelReason['code']): Promise<void> {
  try {
    const order = await findOrderParties(pool, transactionId);
    if (!order) return;
    const details = { cardName: order.cardName, amountUAH: order.amountUAH, trackingNumber: order.trackingNumber, reason };
    await sendOrderCancelled(order.buyer.email, { ...details, name: order.buyer.name, role: 'buyer' }).catch((error) =>
      console.error('Could not send the cancellation email to the buyer', error),
    );
    if (reason === 'dispatch_deadline') {
      await sendOrderCancelled(order.seller.email, { ...details, name: order.seller.name, role: 'seller' }).catch((error) =>
        console.error('Could not send the cancellation email to the seller', error),
      );
    }
  } catch (error) {
    console.error('Could not prepare the cancellation emails', error);
  }
}

/** Tells the seller a card sold and when it must be dispatched; sent after the checkout commit. */
async function notifySale(transactionId: string): Promise<void> {
  try {
    const order = await findOrderParties(pool, transactionId);
    if (!order) return;
    await sendDispatchDeadline(order.seller.email, {
      sellerName: order.seller.name,
      buyerName: order.buyer.name,
      cardName: order.cardName,
      amountUAH: order.amountUAH,
      trackingNumber: order.trackingNumber,
      deadline: dispatchDeadline(order.createdAt),
      hours: DISPATCH_DEADLINE_HOURS,
    });
  } catch (error) {
    console.error('Could not send the sale email to the seller', error);
  }
}
