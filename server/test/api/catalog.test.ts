/** API tests for the catalog: browsing, search, filters, sorting, card details and the scanner without Gemini. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addToPortfolio, api, postImage, registerUser, samplePng, useTestServer } from './helpers';

useTestServer();

const names = (result: { body: { data: { cardName: string }[] } }) => result.body.data.map((card) => card.cardName);

describe('Catalog', () => {
  test('a guest can browse it, most expensive card first', async () => {
    const result = await api('GET', '/api/catalog/cards');
    assert.equal(result.status, 200);
    assert.deepEqual(names(result), ['Charizard', 'Serra Angel', 'Pikachu', 'Lightning Bolt', 'Discount 50% Energy']);
    assert.equal(result.body.meta.total, 5);
    assert.equal(result.body.data[0].latestPriceUAH, 12000);
    assert.equal(result.body.data[0].priceChangePercent, 20);
  });

  test('search matches the card name or its catalog id', async () => {
    assert.deepEqual(names(await api('GET', '/api/catalog/cards?q=pika')), ['Pikachu']);
    assert.deepEqual(names(await api('GET', '/api/catalog/cards?q=tst1-58')), ['Pikachu']);
    assert.equal((await api('GET', '/api/catalog/cards?q=mewtwo')).body.meta.total, 0);
  });

  test('% and _ in a search are plain characters, not wildcards', async () => {
    assert.deepEqual(names(await api('GET', '/api/catalog/cards?q=%25')), ['Discount 50% Energy']);
    assert.equal((await api('GET', '/api/catalog/cards?q=_')).body.meta.total, 0);
  });

  test('filters by game, set, rarity and price range', async () => {
    assert.deepEqual(names(await api('GET', '/api/catalog/cards?game=magic')), ['Serra Angel', 'Lightning Bolt']);
    assert.equal((await api('GET', '/api/catalog/cards?set=tst1')).body.meta.total, 3);
    assert.deepEqual(names(await api('GET', '/api/catalog/cards?rarity=Rare%20Holo')), ['Charizard']);
    assert.deepEqual(names(await api('GET', '/api/catalog/cards?minPrice=200&maxPrice=1000')), ['Serra Angel', 'Pikachu']);
  });

  test('sorts by price or by the latest price change', async () => {
    assert.equal(names(await api('GET', '/api/catalog/cards?sort=price_asc'))[0], 'Discount 50% Energy');
    const rising = names(await api('GET', '/api/catalog/cards?sort=change_desc'));
    assert.equal(rising[0], 'Charizard');
    assert.equal(rising.at(-1), 'Pikachu');
  });

  test('pages through the results', async () => {
    const second = await api('GET', '/api/catalog/cards?limit=2&page=2');
    assert.deepEqual(names(second), ['Pikachu', 'Lightning Bolt']);
    assert.deepEqual(second.body.meta, { page: 2, limit: 2, total: 5 });
  });

  test('impossible filters are rejected instead of returning nothing', async () => {
    const range = await api('GET', '/api/catalog/cards?minPrice=500&maxPrice=100');
    assert.equal(range.status, 422);
    assert.equal(range.body.error.code, 'VALIDATION_ERROR');
    assert.equal((await api('GET', '/api/catalog/cards?limit=999')).status, 422);
    assert.equal((await api('GET', '/api/catalog/cards?game=yugioh')).status, 422);
  });

  test('lists the sets of every game', async () => {
    const sets = await api('GET', '/api/catalog/sets');
    assert.equal(sets.status, 200);
    const codes = sets.body.data.map((set: { setCode: string }) => set.setCode).sort();
    assert.deepEqual(codes, ['mtg1', 'tst1']);
  });

  test('card details and the price trend are for signed-in members', async () => {
    const guest = await api('GET', '/api/catalog/cards/tst1-4');
    assert.equal(guest.status, 401);

    const collector = await registerUser('collector');
    const card = await api('GET', '/api/catalog/cards/tst1-4', { token: collector.token });
    assert.equal(card.status, 200);
    assert.equal(card.body.data.cardName, 'Charizard');
    assert.equal(card.body.data.latestPriceUAH, 12000);
    assert.deepEqual(
      card.body.data.marketTrend.map((point: { priceUAH: number; priceChangePercent: number | null }) => [point.priceUAH, point.priceChangePercent]),
      [
        [12000, 20],
        [10000, null],
      ],
    );
    assert.equal(card.body.data.setCompletion.completionPercentage, 0);

    await addToPortfolio(collector, 'tst1-4');
    const owned = await api('GET', '/api/catalog/cards/tst1-4', { token: collector.token });
    assert.equal(owned.body.data.setCompletion.ownedCount, 1);
    assert.equal(owned.body.data.setCompletion.completionPercentage, 25);

    const missing = await api('GET', '/api/catalog/cards/no-such-card', { token: collector.token });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'NOT_FOUND');
  });

  test('without a Gemini key the scanner says so and points to the catalog search', async () => {
    const image = await samplePng();
    assert.equal((await postImage('/api/scanner/scan', undefined, image)).status, 401);

    const { token } = await registerUser('scanner_fan');
    const scan = await postImage('/api/scanner/scan', token, image);
    assert.equal(scan.status, 503);
    assert.equal(scan.body.error.code, 'SCANNER_NOT_CONFIGURED');
    assert.match(scan.body.message, /Search the catalog/);
  });
});
