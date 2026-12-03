/**
 * Unit tests for the domain classes in src/domain/models.ts: the business rules of the design class diagram, tested
 * without a database or a server.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import '../env';
import {
  Admin,
  Card,
  CardSet,
  EscrowTransaction,
  Listing,
  Portfolio,
  PortfolioItem,
  PriceHistory,
  RegisteredUser,
  Report,
  Shipment,
  priceChangePercent,
} from '../../src/domain/models';
import type { AdminLevel, UserRecord } from '../../src/domain/types';

function userRecord(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'olena@example.test',
    createdAt: '2026-01-01T00:00:00.000Z',
    passwordHash: 'not-a-real-hash',
    roleType: 'RegisteredUser',
    isBanned: false,
    userName: 'olena',
    totalSalesCount: 0,
    adminLevel: null,
    ...overrides,
  };
}

const admin = (adminLevel: AdminLevel) => new Admin(userRecord({ roleType: 'Admin', adminLevel, userName: 'staff' }));

describe('Listing', () => {
  test('charges a 2.5% commission and shows the seller what they receive', () => {
    assert.equal(Listing.calculateFee(1000), 25);
    assert.equal(new Listing(1000).sellerNetProceedsUAH, 975);
    assert.equal(Listing.calculateFee(333.33), 8.33);
  });

  test('rejects a price that is zero or negative', () => {
    assert.throws(() => new Listing(0), { code: 'INVALID_PRICE' });
    assert.throws(() => new Listing(-5), { code: 'INVALID_PRICE' });
  });

  test('is available only while Active', () => {
    assert.equal(new Listing(100).isAvailable, true);
    assert.equal(new Listing(100, 'Sold').isAvailable, false);
    assert.equal(new Listing(100, 'Cancelled').isAvailable, false);
  });

  test('can be cancelled only while Active', () => {
    const listing = new Listing(100);
    listing.cancel();
    assert.equal(listing.status, 'Cancelled');
    assert.throws(() => listing.cancel(), { code: 'LISTING_NOT_CANCELLABLE' });
    assert.throws(() => new Listing(100, 'Sold').cancel(), { code: 'LISTING_NOT_CANCELLABLE' });
  });

  test('a cancelled listing can be published again, a sold one cannot', () => {
    const cancelled = new Listing(100, 'Cancelled');
    cancelled.publish();
    assert.equal(cancelled.status, 'Active');
    assert.throws(() => new Listing(100, 'Sold').publish(), { code: 'LISTING_NOT_PUBLISHABLE' });
  });

  test('only a sold listing goes back on sale after a returned parcel', () => {
    const sold = new Listing(100, 'Sold');
    sold.release();
    assert.equal(sold.status, 'Active');
    assert.throws(() => new Listing(100).release(), { code: 'LISTING_NOT_RELEASABLE' });
  });
});

describe('EscrowTransaction', () => {
  test('locks the funds after the pre-authorisation and settles with the commission', () => {
    const escrow = new EscrowTransaction(1000);
    assert.equal(escrow.escrowStatus, 'Pre_Authorized');
    escrow.preAuthorizeHold();
    assert.equal(escrow.escrowStatus, 'Funds_Locked');
    const settlement = escrow.captureSettlement();
    assert.equal(escrow.escrowStatus, 'Settled');
    assert.equal(escrow.isSettled, true);
    assert.deepEqual(settlement, { commissionRate: 0.025, commissionUAH: 25, sellerPayoutUAH: 975 });
  });

  test('refunds locked funds', () => {
    const escrow = new EscrowTransaction(500, 'Funds_Locked');
    escrow.voidAndRefund();
    assert.equal(escrow.escrowStatus, 'Refunded');
    assert.equal(escrow.isSettled, false);
  });

  test('refuses transitions that skip a state or repeat one', () => {
    assert.throws(() => new EscrowTransaction(100).captureSettlement(), { code: 'ESCROW_STATE' });
    assert.throws(() => new EscrowTransaction(100).voidAndRefund(), { code: 'ESCROW_STATE' });
    assert.throws(() => new EscrowTransaction(100, 'Funds_Locked').preAuthorizeHold(), { code: 'ESCROW_STATE' });
    assert.throws(() => new EscrowTransaction(100, 'Settled').voidAndRefund(), { code: 'ESCROW_STATE' });
    assert.throws(() => new EscrowTransaction(100, 'Refunded').captureSettlement(), { code: 'ESCROW_STATE' });
  });

  test('rejects an amount that is not positive', () => {
    assert.throws(() => new EscrowTransaction(0), { code: 'INVALID_AMOUNT' });
  });
});

describe('Shipment', () => {
  test('follows Pending → On_The_Way → Delivered', () => {
    const parcel = new Shipment('Pending');
    parcel.processWebPayload('On_The_Way');
    assert.equal(parcel.shippingStatus, 'On_The_Way');
    parcel.processWebPayload('Delivered');
    assert.equal(parcel.shippingStatus, 'Delivered');
  });

  test('cannot be confirmed as delivered before it was dispatched', () => {
    assert.throws(() => new Shipment('Pending').confirmDelivery(), { code: 'SHIPMENT_NOT_DISPATCHED' });
  });

  test('can come back to the seller before or after dispatch', () => {
    const pending = new Shipment('Pending');
    pending.processWebPayload('Returned');
    assert.equal(pending.shippingStatus, 'Returned');
    const travelling = new Shipment('On_The_Way');
    travelling.processWebPayload('Returned');
    assert.equal(travelling.shippingStatus, 'Returned');
  });

  test('a finished parcel cannot change again', () => {
    assert.throws(() => new Shipment('Delivered').processWebPayload('Returned'), { code: 'SHIPMENT_STATE' });
    assert.throws(() => new Shipment('Returned').processWebPayload('On_The_Way'), { code: 'SHIPMENT_STATE' });
    assert.throws(() => new Shipment('Delivered').confirmDelivery(), { code: 'SHIPMENT_STATE' });
  });
});

describe('PortfolioItem and Portfolio', () => {
  test('values a copy by its condition, with a premium for graded cards', () => {
    assert.equal(PortfolioItem.valuation(1000, 'Mint', false), 1000);
    assert.equal(PortfolioItem.valuation(1000, 'Lightly_Played', false), 850);
    assert.equal(PortfolioItem.valuation(1000, 'Heavily_Played', false), 600);
    assert.equal(PortfolioItem.valuation(1000, 'Damaged', false), 350);
    assert.equal(PortfolioItem.valuation(1000, 'Mint', true), 1120);
    assert.equal(PortfolioItem.valuation(null, 'Mint', true), 0);
  });

  test('a copy can have only one active listing and a sold copy cannot be listed', () => {
    const item = new PortfolioItem({ condition: 'Mint', isGraded: false, listed: false, sold: false });
    item.markAsListed();
    assert.throws(() => item.markAsListed(), { code: 'ALREADY_LISTED' });
    const sold = new PortfolioItem({ condition: 'Mint', isGraded: false, listed: false, sold: true });
    assert.throws(() => sold.markAsListed(), { code: 'ITEM_SOLD' });
  });

  test('the condition of a listed copy is frozen', () => {
    const listed = new PortfolioItem({ condition: 'Mint', isGraded: false, listed: true, sold: false });
    assert.throws(() => listed.updateCondition('Damaged', false), { code: 'ITEM_LISTED' });
    const free = new PortfolioItem({ condition: 'Mint', isGraded: false, listed: false, sold: false });
    free.updateCondition('Damaged', true);
    assert.equal(free.condition, 'Damaged');
    assert.equal(free.isGraded, true);
  });

  test('sums the value of its items and rejects duplicates', () => {
    const portfolio = new Portfolio([
      { id: 'a', value: 100.1 },
      { id: 'b', value: 200.2 },
    ]);
    assert.equal(portfolio.itemCount, 2);
    assert.equal(portfolio.totalPortfolioValue, 300.3);
    assert.throws(() => portfolio.addItem({ id: 'a', value: 1 }), { code: 'DUPLICATE_ITEM' });
    portfolio.removeItem('a');
    assert.equal(portfolio.totalPortfolioValue, 200.2);
    assert.throws(() => portfolio.removeItem('missing'), { code: 'NOT_FOUND' });
  });
});

describe('Card, PriceHistory and CardSet', () => {
  test('calculates the price change between two points', () => {
    assert.equal(new PriceHistory(110, 100).calculateChange(), 10);
    assert.equal(new PriceHistory(75, 100).calculateChange(), -25);
    assert.equal(new PriceHistory(100, null).calculateChange(), null);
    assert.equal(new PriceHistory(100, 0).calculateChange(), null);
    assert.equal(priceChangePercent(null, 100), null);
  });

  test('gives the latest price and a trend with the change of every point', () => {
    const card = new Card('tst1-4', [
      { priceUAH: 120, recordedAt: '2026-01-03', dataProvider: 'test' },
      { priceUAH: 100, recordedAt: '2026-01-02', dataProvider: 'test' },
      { priceUAH: 80, recordedAt: '2026-01-01', dataProvider: 'test' },
    ]);
    assert.equal(card.getLatestPriceUAH(), 120);
    assert.deepEqual(
      card.fetchMarketTrend().map((point) => point.priceChangePercent),
      [20, 25, null],
    );
    assert.equal(new Card('empty', []).getLatestPriceUAH(), null);
  });

  test('shows how much of a set a collector owns', () => {
    assert.equal(new CardSet('tst1', 102).getCompletionPercentage(51), 50);
    assert.equal(new CardSet('tst1', 3).getCompletionPercentage(1), 33.33);
    assert.equal(new CardSet('empty', 0).getCompletionPercentage(5), 0);
  });

  test('accepts only named cards of its own set', () => {
    const set = new CardSet('tst1', 10);
    assert.doesNotThrow(() => set.addCardToCatalog({ setCode: 'tst1', cardName: 'Pikachu' }));
    assert.throws(() => set.addCardToCatalog({ setCode: 'mtg1', cardName: 'Pikachu' }), { code: 'SET_MISMATCH' });
    assert.throws(() => set.addCardToCatalog({ setCode: 'tst1', cardName: '   ' }), { code: 'INVALID_CARD' });
  });
});

describe('Report', () => {
  test('must be assigned to an administrator before it is resolved, and only once', () => {
    const report = new Report(false);
    assert.throws(() => report.resolve(), { code: 'REPORT_UNASSIGNED' });
    report.assignToAdmin('admin-1');
    report.resolve();
    assert.equal(report.isResolved, true);
    assert.equal(report.resolvedByAdminId, 'admin-1');
    assert.throws(() => report.resolve(), { code: 'REPORT_CLOSED' });
    assert.throws(() => report.assignToAdmin('admin-2'), { code: 'REPORT_CLOSED' });
  });
});

describe('User roles', () => {
  test('a banned collector cannot trade', () => {
    const banned = new RegisteredUser(userRecord({ isBanned: true }));
    assert.throws(() => banned.executePurchase(), { code: 'BANNED' });
    assert.throws(() => banned.listCardForSale(), { code: 'BANNED' });
    assert.doesNotThrow(() => new RegisteredUser(userRecord()).executePurchase());
  });

  test('an admin account is not a collector, and a collector is not an admin', () => {
    assert.throws(() => new RegisteredUser(userRecord({ roleType: 'Admin', adminLevel: 'Moderator' })), { code: 'FORBIDDEN' });
    assert.throws(() => new Admin(userRecord()), { code: 'FORBIDDEN' });
  });

  test('each admin level unlocks more actions', () => {
    const moderator = admin('Moderator');
    assert.doesNotThrow(() => moderator.resolveReport());
    assert.doesNotThrow(() => moderator.removeListing());
    assert.throws(() => moderator.overridePrice(), { code: 'FORBIDDEN' });

    const administrator = admin('Administrator');
    assert.doesNotThrow(() => administrator.overridePrice());
    assert.doesNotThrow(() => administrator.addCardToCatalog());
    assert.throws(() => administrator.banUser(), { code: 'FORBIDDEN' });

    const superAdmin = admin('Super_Admin');
    assert.doesNotThrow(() => superAdmin.banUser());
    assert.doesNotThrow(() => superAdmin.unbanUser());
  });
});
