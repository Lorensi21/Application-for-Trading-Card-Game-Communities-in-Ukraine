import { pool } from '../config/db';
import { Card, CardSet, priceChangePercent } from '../domain/models';
import {
  findCardById,
  getSetCompletion,
  listPriceHistory,
  listRarities,
  listSets,
  searchCards,
} from '../repositories/catalogRepository';
import { AppError } from '../utils/errors';

function presentCard<T extends { latestPriceUAH: number | null; previousPriceUAH: number | null }>(card: T) {
  return {
    ...card,
    priceChangePercent: priceChangePercent(card.latestPriceUAH, card.previousPriceUAH),
  };
}

export async function browseCatalog(filters: {
  q?: string;
  setCode?: string;
  rarity?: string;
  game?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: 'price_desc' | 'price_asc' | 'change_asc' | 'change_desc';
  page: number;
  limit: number;
}) {
  const result = await searchCards(pool, filters);
  return { items: result.items.map(presentCard), total: result.total };
}

export async function getSets() {
  return listSets(pool);
}

export async function getRarities(game?: string) {
  return listRarities(pool, game);
}

export async function getCard(cardId: string, userId?: string) {
  const card = await findCardById(pool, cardId);
  if (!card) throw new AppError(404, 'NOT_FOUND', 'Card not found');
  const history = await listPriceHistory(pool, cardId);
  const model = new Card(card.cardId, history);
  const completionRow = await getSetCompletion(pool, card.setCode, userId ?? null);
  const completion = completionRow
    ? new CardSet(completionRow.setCode, completionRow.totalCardsInSet).getCompletionPercentage(completionRow.ownedCount)
    : null;
  return {
    ...presentCard(card),
    latestPriceUAH: model.getLatestPriceUAH(),
    marketTrend: model.fetchMarketTrend(),
    setCompletion: completionRow
      ? { ...completionRow, completionPercentage: userId ? completion : null }
      : null,
  };
}

export async function getSet(setCode: string, userId?: string) {
  const row = await getSetCompletion(pool, setCode, userId ?? null);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Set not found');
  const model = new CardSet(row.setCode, row.totalCardsInSet);
  return {
    ...row,
    completionPercentage: userId ? model.getCompletionPercentage(row.ownedCount) : null,
  };
}
