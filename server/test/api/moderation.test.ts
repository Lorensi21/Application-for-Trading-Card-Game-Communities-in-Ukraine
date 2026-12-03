/**
 * API tests for moderation and administration: reports, role-based access for the three admin levels, price overrides
 * with their audit alert, and bans. The tests run in order and share the accounts created before them.
 */
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { api, buy, createAdmin, listCard, PASSWORD, registerUser, useTestServer } from './helpers';

useTestServer();

type Account = { token: string; id: string };
let seller: Account & { email: string };
let reporter: Account & { email: string };
let moderator: Account;
let administrator: Account;
let superAdmin: Account;
let reportedListing = '';
let otherListing = '';
let reportId = '';

describe('Moderation and administration', () => {
  before(async () => {
    seller = await registerUser('seller');
    reporter = await registerUser('reporter');
    moderator = await createAdmin('moderator', 'Moderator');
    administrator = await createAdmin('administrator', 'Administrator');
    superAdmin = await createAdmin('superadmin', 'Super_Admin');
    reportedListing = await listCard(seller, 'tst1-4', 11000);
    otherListing = await listCard(seller, 'tst1-58', 500);
  });

  test('a collector reports a suspicious listing and follows it in My reports', async () => {
    const filed = await api('POST', '/api/reports', {
      token: reporter.token,
      idem: true,
      body: { listingId: reportedListing, reason: 'Falsified_Condition', description: 'The photos show a different card.' },
    });
    assert.equal(filed.status, 201);
    reportId = filed.body.data.reportId;
    assert.ok(reportId);

    const mine = await api('GET', '/api/reports/mine', { token: reporter.token });
    assert.equal(mine.body.data.length, 1);
    assert.equal(mine.body.data[0].isResolved, false);
  });

  test('guests and collectors cannot open the admin desk', async () => {
    assert.equal((await api('GET', '/api/admin/overview')).status, 401);
    const collector = await api('GET', '/api/admin/overview', { token: reporter.token });
    assert.equal(collector.status, 403);
    assert.equal((await api('GET', '/api/admin/overview', { token: moderator.token })).status, 200);
  });

  test('a moderator sees masked emails, an administrator sees full ones', async () => {
    const masked = await api('GET', '/api/admin/users', { token: moderator.token });
    const reporterRow = masked.body.data.find((user: { id: string }) => user.id === reporter.id);
    assert.equal(reporterRow.email, 'r***@example.test');
    const full = await api('GET', '/api/admin/users', { token: administrator.token });
    assert.equal(full.body.data.find((user: { id: string }) => user.id === reporter.id).email, reporter.email);
  });

  test('a moderator resolves the report by taking the listing down', async () => {
    const resolved = await api('POST', `/api/reports/${reportId}/resolve`, {
      token: moderator.token,
      idem: true,
      body: { action: 'remove_listing', response: 'The listing was removed after review.' },
    });
    assert.equal(resolved.status, 200);

    const listing = await api('GET', `/api/listings/${reportedListing}`, { token: reporter.token });
    assert.equal(listing.body.data.status, 'Cancelled');
    const mine = await api('GET', '/api/reports/mine', { token: reporter.token });
    assert.equal(mine.body.data[0].isResolved, true);

    const again = await api('POST', `/api/reports/${reportId}/resolve`, {
      token: moderator.token,
      idem: true,
      body: { action: 'dismiss', response: 'Trying to close it a second time.' },
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'REPORT_CLOSED');
  });

  test('only an administrator can override a price, and the change is logged as an alert', async () => {
    const byModerator = await api('POST', '/api/admin/cards/tst1-4/price', { token: moderator.token, idem: true, body: { priceUAH: 9999 } });
    assert.equal(byModerator.status, 403);

    const byAdministrator = await api('POST', '/api/admin/cards/tst1-4/price', {
      token: administrator.token,
      idem: true,
      body: { priceUAH: 9999 },
    });
    assert.equal(byAdministrator.status, 200);

    const card = await api('GET', '/api/catalog/cards/tst1-4', { token: reporter.token });
    assert.equal(card.body.data.latestPriceUAH, 9999);
    const alerts = await api('GET', '/api/admin/alerts', { token: moderator.token });
    assert.ok(alerts.body.data.some((alert: { alertType: string }) => alert.alertType === 'PRICE_OVERRIDE'));
  });

  test('only the super admin can ban; a ban takes the seller’s cards off the market and refunds their buyers', async () => {
    const pending = await buy(reporter.token, otherListing);
    assert.equal(pending.status, 201);
    const stillOnSale = await listCard(seller, 'mtg1-2', 800);

    assert.equal((await api('POST', `/api/admin/users/${seller.id}/ban`, { token: administrator.token, idem: true })).status, 403);
    const banned = await api('POST', `/api/admin/users/${seller.id}/ban`, { token: superAdmin.token, idem: true });
    assert.equal(banned.status, 200);
    assert.equal(banned.body.data.isBanned, true);
    assert.equal(banned.body.data.cancelledListings, 1);
    assert.equal(banned.body.data.refundedOrders, 1);

    const listing = await api('GET', `/api/listings/${stillOnSale}`, { token: reporter.token });
    assert.equal(listing.body.data.status, 'Cancelled');
    const orders = await api('GET', '/api/escrow/orders', { token: reporter.token });
    assert.equal(orders.body.data[0].escrowStatus, 'Refunded');

    const oldSession = await api('GET', '/api/auth/me', { token: seller.token });
    assert.equal(oldSession.status, 403);
    assert.equal(oldSession.body.error.code, 'BANNED');
    const signIn = await api('POST', '/api/auth/login', { body: { email: seller.email, password: PASSWORD } });
    assert.equal(signIn.status, 403);
    assert.equal(signIn.body.error.code, 'BANNED');
  });

  test('a super admin account cannot be banned', async () => {
    const other = await createAdmin('superadmin2', 'Super_Admin');
    const result = await api('POST', `/api/admin/users/${other.id}/ban`, { token: superAdmin.token, idem: true });
    assert.equal(result.status, 403);
  });
});
