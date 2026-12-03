import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import { useI18n } from '../i18n';
import { printingLine, uah } from '../lib/format';
import type { ApiSuccess, CardSummary } from '../types';
import { CardFace } from './CardFace';

/**
 * Finds a catalog card by name or id: matches appear as you type, with set, collector number and current price, so an
 * admin never has to know or type the raw card id.
 */
export function CardSearchPicker({ selected, onSelect }: { selected: CardSummary | null; onSelect: (card: CardSummary | null) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CardSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const text = query.trim();
    if (selected || text.length < 2) {
      setResults([]);
      setMessage('');
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setSearching(true);
      api.get<ApiSuccess<CardSummary[]>>('/api/catalog/cards', { params: { q: text, limit: 8 } })
        .then((response) => {
          if (!active) return;
          setResults(response.data.data);
          setMessage(response.data.data.length === 0 ? t.admin.override.none : '');
        })
        .catch((searchError) => { if (active) setMessage(errorMessage(searchError)); })
        .finally(() => { if (active) setSearching(false); });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [query, selected, t]);

  if (selected) {
    return (
      <div className="mt-3 flex items-center gap-3 rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2">
        <div className="w-12 shrink-0"><CardFace src={selected.baseImageUrl} alt={selected.cardName} /></div>
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-tight">{selected.cardName}</p>
          <p className="truncate text-xs text-[#6d645b]">{printingLine(selected)}</p>
          <p className="text-xs text-[#6d645b]">{t.admin.override.current(uah(selected.latestPriceUAH))}</p>
        </div>
        <button type="button" className="text-sm underline" onClick={() => { onSelect(null); setQuery(''); }}>{t.admin.override.change}</button>
      </div>
    );
  }

  return (
    <div className="relative mt-3">
      <input
        className="w-full rounded-2xl border px-3 py-2"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t.admin.override.searchPlaceholder}
        aria-label={t.admin.override.searchPlaceholder}
      />
      {searching ? <p className="mt-1 text-xs text-[#6d645b]">{t.admin.override.searching}</p> : null}
      {message ? <p className="mt-1 text-xs text-[#6d645b]">{message}</p> : null}
      {results.length > 0 ? (
        <ul className="absolute z-10 mt-1 max-h-80 w-full overflow-auto rounded-2xl border border-[#1c1915]/10 bg-white shadow-lg">
          {results.map((card) => (
            <li key={card.cardId}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-[#1c1915]/5"
                onClick={() => onSelect(card)}
              >
                <div className="w-9 shrink-0"><CardFace src={card.baseImageUrl} alt={card.cardName} /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{card.cardName}</p>
                  <p className="truncate text-xs text-[#6d645b]">{printingLine(card)}</p>
                </div>
                <span className="shrink-0 text-sm">{uah(card.latestPriceUAH)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
