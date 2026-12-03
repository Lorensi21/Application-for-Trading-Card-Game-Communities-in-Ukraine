import axios from 'axios';
import { currentLang, currentMessages } from '../i18n';
import type { ApiFailure } from '../types';

const TOKEN_KEY = 'koloda.token';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '',
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  // The server answers errors and notices in the same language as the UI.
  config.headers['Accept-Language'] = currentLang();
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      window.dispatchEvent(new Event('koloda:unauthorized'));
    }
    return Promise.reject(error);
  },
);

/**
 * One Idempotency-Key per user intent. Sending the same request again (a retry after a timeout, a double click) reuses the
 * key, so the server replays its first answer instead of acting twice; a changed request gets a new key. Call `done()` after
 * a success so a later, deliberate repeat of the same request is treated as new.
 */
export function idempotentAction() {
  let last: { body: string; key: string } | null = null;
  return {
    headers(request: unknown) {
      const body = JSON.stringify(request ?? null);
      if (last?.body !== body) last = { body, key: crypto.randomUUID() };
      return { headers: { 'Idempotency-Key': last.key } };
    },
    done() {
      last = null;
    },
  };
}

export function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as ApiFailure | undefined;
    const raw = data?.error?.details;
    const details = Array.isArray(raw) ? raw.map((item) => item.message).filter(Boolean) : undefined;
    if (details && details.length > 0) return details.join(' ');
    return data?.message || currentMessages().common.requestFailed;
  }
  return currentMessages().common.somethingWrong;
}

export { TOKEN_KEY };
