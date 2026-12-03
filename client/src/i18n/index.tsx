import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { en, type Messages } from './en';
import { uk } from './uk';

export type Lang = 'en' | 'uk';

/**
 * Language a first-time visitor sees. English for the thesis defense; change to 'uk' to make Ukrainian the default.
 * A visitor who picked a language keeps it (localStorage), whatever this says.
 */
export const DEFAULT_LANGUAGE: Lang = 'en';

const STORAGE_KEY = 'koloda.lang';
const DICTIONARIES: Record<Lang, Messages> = { en, uk };

function readStored(): Lang | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'en' || value === 'uk' ? value : null;
  } catch {
    return null; // private mode or blocked storage: fall back to the default
  }
}

function store(lang: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not fatal: the choice just will not survive a reload.
  }
}

/** Module-level copy so code outside React (axios interceptor, number/date formatters) uses the same language. */
let current: Lang = readStored() ?? DEFAULT_LANGUAGE;

export function currentLang(): Lang {
  return current;
}

export function currentMessages(): Messages {
  return DICTIONARIES[current];
}

function apply(lang: Lang): void {
  current = lang;
  document.documentElement.lang = DICTIONARIES[lang].meta.htmlLang;
  document.title = DICTIONARIES[lang].meta.title;
}

type I18nValue = { lang: Lang; t: Messages; setLang: (lang: Lang) => void };

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    apply(current);
    return current;
  });

  const setLang = useCallback((next: Lang) => {
    apply(next); // before re-render, so formatters already use the new locale
    store(next);
    setLangState(next);
  }, []);

  const value = useMemo<I18nValue>(() => ({ lang, t: DICTIONARIES[lang], setLang }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside I18nProvider');
  return context;
}
