import { api } from '../api/client';
import type { ApiSuccess, CardSummary } from '../types';

const KEY = 'koloda.searchHistory';

/** Guest session. Search history stays in the browser, capped at 10 queries. */
export class UnregisteredUser {
  searchHistory: string[];

  constructor() {
    this.searchHistory = readHistory();
  }

  async searchCatalog(query: string) {
    this.remember(query);
    const response = await api.get<ApiSuccess<CardSummary[]>>('/api/catalog/cards', {
      params: { q: query, limit: 24 },
    });
    return response.data;
  }

  convertToRegistered() {
    localStorage.setItem('koloda.guestConverted', '1');
  }

  private remember(query: string) {
    const next = query.trim();
    if (next.length < 2) return;
    this.searchHistory = [next, ...this.searchHistory.filter((item) => item.toLowerCase() !== next.toLowerCase())].slice(0, 10);
    localStorage.setItem(KEY, JSON.stringify(this.searchHistory));
  }
}

function readHistory(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string').slice(0, 10);
  } catch {
    return [];
  }
}
