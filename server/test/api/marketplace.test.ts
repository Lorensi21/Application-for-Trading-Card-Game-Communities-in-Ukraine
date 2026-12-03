/**
 * API tests for the marketplace: listing a card, checkout into escrow, the parcel's journey, settlement with the
 * commission, and the 72-hour dispatch watchdog. The tests run in order and share the accounts created in the first one.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, describe, test } from 'node:test';
import {
  addToPortfolio,
  api,
  buy,
  DELIVERY,
  listCard,
  pool,
  registerUser,
  updateParcel,
  uploadPhoto,
  useTestServer,
} from './helpers';
import { refundUndispatchedOrders } from '../../src/services/escrowService';

useTestServer();

type Account = { token: string; id: string; email: string };
let seller: Account;
let buyer: Account;
let latecomer: Account;
let itemId = '';
let listingId = '';
let order: { transactionId: string; trackingNumber: string };

async function orderOf(user: Account, trackingNumber: string) {
  const orders = await api('GET', '/api/escrow/orders', { token: user.token });
  return orders.body.data.find((row: { trackingNumber: string }) => row.trackingNumber === trackingNumber);
}

describe('Marketplace and escrow', () => {
  before(async () => {
    seller = await registerUser('seller');
    buyer = await registerUser('buyer');
    latecomer = await registerUser('latecomer');
    itemId = await addToPortfolio(seller, 'tst1-4');
  });

  test('a listing needs at least one photo of the seller’s own copy', async () => {
    const catalogArtOnly = await api('POST', '/api/listings', {
      token: seller.token,
      idem: true,
      body: { portfolioItemId: itemId, askingPriceUAH: 11000, inspectionPhotos: ['https://assets.tcgdex.net/en/base/base1/4/high.webp'] },
    });
    assert.equal(catalogArtOnly.status, 422);
    assert.equal(catalogArtOnly.body.error.code, 'OWN_PHOTO_REQUIRED');

    const someoneElsesPhoto = await uploadPhoto(buyer.token);
    const borrowed = await api('POST', '/api/listings', {
      token: seller.token,
      idem: true,
      body: { portfolioItemId: itemId, askingPriceUAH: 11000, inspectionPhotos: [someoneElsesPhoto] },
    });
    assert.equal(borrowed.status, 403);
    assert.equal(borrowed.body.error.code, 'PHOTO_NOT_YOURS');
  });

  test('money-moving requests need an Idempotency-Key', async () => {
    const photo = await uploadPhoto(seller.token);
    const result = await api('POST', '/api/listings', {
      token: seller.token,
      body: { portfolioItemId: itemId, askingPriceUAH: 11000, inspectionPhotos: [photo] },
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  });

  test('a collector lists a card from their portfolio, once', async () => {
    const photo = await uploadPhoto(seller.token);
    const body = { portfolioItemId: itemId, askingPriceUAH: 11000, inspectionPhotos: [photo] };
    const listing = await api('POST', '/api/listings', { token: seller.token, idem: true, body });
    assert.equal(listing.status, 201);
    assert.equal(listing.body.data.status, 'Active');
    assert.equal(listing.body.data.askingPriceUAH, 11000);
    assert.equal(listing.body.data.cardName, 'Charizard');
    listingId = listing.body.data.listingId;

    const again = await api('POST', '/api/listings', { token: seller.token, idem: true, body });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'ALREADY_LISTED');
  });

  test('a seller cannot buy their own card', async () => {
    const result = await buy(seller.token, listingId);
    assert.equal(result.status, 403);
    assert.equal(result.body.error.code, 'SELF_PURCHASE');
  });

  test('checkout accepts only a real Nova Poshta branch of the chosen city', async () => {
    const result = await api('POST', '/api/escrow/checkout', {
      token: buyer.token,
      idem: true,
      body: { listingId, delivery: { ...DELIVERY, branchRef: randomUUID() } },
    });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'INVALID_DELIVERY');
  });

  test('checkout locks the money in escrow and creates the shipment', async () => {
    const result = await buy(buyer.token, listingId, 'checkout-key-0001');
    assert.equal(result.status, 201);
    assert.equal(result.body.data.escrowStatus, 'Funds_Locked');
    assert.equal(result.body.data.amount, 11000);
    assert.ok(result.body.data.trackingNumber);
    order = { transactionId: result.body.data.transactionId, trackingNumber: result.body.data.trackingNumber };

    const listing = await api('GET', `/api/listings/${listingId}`, { token: buyer.token });
    assert.equal(listing.body.data.status, 'Sold');
    const shipment = await orderOf(buyer, order.trackingNumber);
    assert.equal(shipment.shippingStatus, 'Pending');
  });

  test('a repeated checkout request returns the same order instead of charging twice', async () => {
    const replay = await buy(buyer.token, listingId, 'checkout-key-0001');
    assert.equal(replay.status, 201);
    assert.equal(replay.headers.get('x-idempotent-replay'), 'true');
    assert.equal(replay.body.data.transactionId, order.transactionId);
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM escrow_transactions WHERE listing_id = $1', [listingId]);
    assert.equal(rows[0].n, 1);
  });

  test('a sold card cannot be bought by someone else', async () => {
    const result = await buy(latecomer.token, listingId);
    assert.equal(result.status, 409);
    assert.equal(result.body.error.code, 'LISTING_UNAVAILABLE');
  });

  test('only the right person can move the parcel', async () => {
    const tooEarly = await updateParcel(buyer.token, order.trackingNumber, 'Delivered');
    assert.equal(tooEarly.status, 409);
    assert.equal(tooEarly.body.error.code, 'SHIPMENT_NOT_DISPATCHED');

    const buyerDispatches = await updateParcel(buyer.token, order.trackingNumber, 'On_The_Way');
    assert.equal(buyerDispatches.status, 403);
    const strangerDispatches = await updateParcel(latecomer.token, order.trackingNumber, 'On_The_Way');
    assert.equal(strangerDispatches.status, 403);
    const sellerConfirms = await updateParcel(seller.token, order.trackingNumber, 'Delivered');
    assert.equal(sellerConfirms.status, 403);
    assert.match(sellerConfirms.body.message, /Only the buyer/);
  });

  test('delivery pays the seller minus the 2.5% commission and moves the card to the buyer', async () => {
    assert.equal((await updateParcel(seller.token, order.trackingNumber, 'On_The_Way')).status, 200);
    assert.equal((await updateParcel(buyer.token, order.trackingNumber, 'Delivered')).status, 200);

    const settled = await orderOf(seller, order.trackingNumber);
    assert.equal(settled.escrowStatus, 'Settled');
    assert.equal(settled.shippingStatus, 'Delivered');
    assert.equal(settled.commissionUAH, 275);
    assert.equal(settled.sellerPayoutUAH, 10725);

    const portfolio = await api('GET', '/api/portfolio', { token: buyer.token });
    assert.ok(portfolio.body.data.items.some((item: { cardId: string }) => item.cardId === 'tst1-4'));
    const me = await api('GET', '/api/auth/me', { token: seller.token });
    assert.equal(me.body.data.totalSalesCount, 1);
  });

  test('an order not dispatched within 72 hours is refunded automatically', async () => {
    const lateListing = await listCard(seller, 'tst1-58', 500);
    const late = (await buy(buyer.token, lateListing)).body.data;
    const freshListing = await listCard(seller, 'mtg1-1', 200);
    const fresh = (await buy(buyer.token, freshListing)).body.data;

    // The first order is moved 73 hours into the past; the second one was just placed.
    await pool.query(`UPDATE escrow_transactions SET created_at = NOW() - INTERVAL '73 hours' WHERE transaction_id = $1`, [
      late.transactionId,
    ]);
    assert.equal(await refundUndispatchedOrders({ olderThanHours: 72 }), 1);

    const refunded = await orderOf(buyer, late.trackingNumber);
    assert.equal(refunded.escrowStatus, 'Refunded');
    assert.equal(refunded.shippingStatus, 'Returned');
    const listing = await api('GET', `/api/listings/${lateListing}`, { token: buyer.token });
    assert.equal(listing.body.data.status, 'Cancelled');

    const untouched = await orderOf(buyer, fresh.trackingNumber);
    assert.equal(untouched.escrowStatus, 'Funds_Locked');
  });
});
