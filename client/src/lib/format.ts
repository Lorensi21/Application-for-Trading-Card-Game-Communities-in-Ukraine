import { currentLang, currentMessages } from '../i18n';

function locale(): string {
  return currentMessages().meta.locale;
}

export function uah(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat(locale(), {
    style: 'currency',
    currency: 'UAH',
    currencyDisplay: currentLang() === 'uk' ? 'symbol' : 'narrowSymbol',
    maximumFractionDigits: 2,
  }).format(value);
}

/** Axis label: full hryvnia, without kopiykas once the price is in the hundreds. */
export function uahAxis(value: number): string {
  if (!Number.isFinite(value)) return '';
  const digits = Math.abs(value) >= 100 ? 0 : 2;
  const formatted = new Intl.NumberFormat(locale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  return currentLang() === 'uk' ? `${formatted} грн` : `₴${formatted}`;
}

export function percent(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return currentMessages().common.newPrice;
  const sign = value > 0 ? '+' : '';
  const number = new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  return `${sign}${number}%`;
}

/** Display name of an enum value (condition, status, reason, admin level, role) in the current language. */
export function labelize(value: string): string {
  return currentMessages().enums[value] ?? value.replaceAll('_', ' ');
}

export function mediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('http')) return url;
  return `${import.meta.env.VITE_API_URL || ''}${url}`;
}

export function collectorNumber(card: { cardId: string; setCode: string; externalApiId?: string | null }): string {
  const external = card.externalApiId ?? '';
  if (external.includes('/')) return external.split('/').pop() ?? '';
  const prefix = `${card.setCode}-`;
  if (card.cardId.startsWith(prefix)) return card.cardId.slice(prefix.length);
  if (external && external !== card.cardId) return external;
  if (/\d/.test(card.cardId) && card.cardId.length <= 24) return card.cardId;
  return '';
}

export function printingLine(card: {
  setName: string;
  setCode: string;
  cardId: string;
  externalApiId?: string | null;
  rarity?: string | null;
}): string {
  const rarity = card.rarity && !/^none$/i.test(card.rarity) ? card.rarity : '';
  return [card.setName, collectorNumber(card), rarity].filter(Boolean).join(' · ');
}

export function shortDate(value: string): string {
  return new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric' }).format(new Date(value));
}

export function dateTime(value: string): string {
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}
