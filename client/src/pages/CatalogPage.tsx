import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { CardFace } from '../components/CardFace';
import { useAuth } from '../context/AuthContext';
import { useRegisterPrompt } from '../context/RegisterPrompt';
import { useI18n } from '../i18n';
import { percent, printingLine, uah } from '../lib/format';
import { PRICE_SORTS, type ApiSuccess, type CardGame, type CardSetSummary, type CardSummary, type PriceSort } from '../types';

const GAMES: ('' | CardGame)[] = ['', 'pokemon', 'onepiece', 'magic'];

export function CatalogPage() {
  const { user } = useAuth();
  const promptRegister = useRegisterPrompt();
  const { t } = useI18n();
  const [sets, setSets] = useState<CardSetSummary[]>([]);
  const [cards, setCards] = useState<CardSummary[]>([]);
  const [query, setQuery] = useState(() => (new URLSearchParams(window.location.search).get('q') ?? '').slice(0, 80));
  const [game, setGame] = useState<'' | CardGame>('');
  const [setCode, setSetCode] = useState('');
  const [rarities, setRarities] = useState<string[]>([]);
  const [rarity, setRarity] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState<PriceSort>('price_desc');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  /** Only the newest request may update the grid; a slow older response must not overwrite fresher filters. */
  const requestSeq = useRef(0);

  async function load(
    nextQuery = query,
    nextSet = setCode,
    nextPage = 1,
    nextGame = game,
    nextRarity = rarity,
    nextMin = minPrice,
    nextMax = maxPrice,
    nextSort = sort,
  ) {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError('');
    try {
      const response = await api.get<ApiSuccess<CardSummary[]>>('/api/catalog/cards', {
        params: {
          q: nextQuery || undefined,
          set: nextSet || undefined,
          game: nextGame || undefined,
          rarity: nextRarity || undefined,
          minPrice: nextMin || undefined,
          maxPrice: nextMax || undefined,
          sort: nextSort,
          page: nextPage,
          limit: 48,
        },
      });
      if (seq !== requestSeq.current) return;
      setCards((current) => (nextPage > 1 ? [...current, ...response.data.data] : response.data.data));
      setPage(nextPage);
      setTotal(response.data.meta?.total ?? response.data.data.length);
    } catch (loadError) {
      if (seq !== requestSeq.current) return;
      setError(errorMessage(loadError));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  useEffect(() => {
    api.get<ApiSuccess<CardSetSummary[]>>('/api/catalog/sets').then((response) => setSets(response.data.data)).catch(() => undefined);
    void load(query, '');
  }, []);

  useEffect(() => {
    api.get<ApiSuccess<string[]>>('/api/catalog/rarities', { params: { game: game || undefined } })
      .then((response) => setRarities(response.data.data))
      .catch(() => undefined);
  }, [game]);

  return (
    <div>
      <section className="max-w-3xl">
        <p className="text-xs uppercase tracking-[0.2em] text-[#9a6b2f]">{t.catalog.eyebrow}</p>
        <h1 className="display mt-2 text-5xl leading-tight">{t.catalog.title}</h1>
        <p className="mt-4 text-[#5c534b]">{t.catalog.intro}</p>
      </section>
      <form
        className="mt-6 flex flex-col gap-3 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          void load();
        }}
      >
        <div className="relative flex-1">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t.catalog.searchPlaceholder}
            className="w-full rounded-full border border-[#1c1915]/15 bg-white px-4 py-3 pr-11"
          />
          {query ? (
            <button
              type="button"
              aria-label={t.common.clearSearch}
              className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-lg leading-none text-[#6d645b] hover:bg-[#1c1915]/5"
              onClick={() => {
                setQuery('');
                void load('', setCode, 1, game, rarity, minPrice, maxPrice, sort);
              }}
            >
              ×
            </button>
          ) : null}
        </div>
        <button className="rounded-full bg-[#1c1915] px-5 py-3 text-white" type="submit">{t.catalog.search}</button>
      </form>
      <div className="mt-4 flex flex-wrap gap-2">
        {GAMES.map((id) => (
          <button
            key={id || 'all'}
            type="button"
            className={`rounded-full px-3 py-1 text-sm ${game === id ? 'bg-[#1c1915] text-white' : 'bg-white'}`}
            onClick={() => {
              setGame(id);
              setSetCode('');
              setRarity('');
              void load(query, '', 1, id, '');
            }}
          >
            {id ? t.games[id] : t.games.all}
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-expanded={filtersOpen}
        className={`mt-4 rounded-full px-4 py-2 text-sm ${filtersOpen ? 'bg-[#1c1915] text-white' : 'border border-[#1c1915]/15 bg-white'}`}
        onClick={() => setFiltersOpen((open) => !open)}
      >
        {t.common.filters}
      </button>
      {filtersOpen ? (
      <>
      <select
        className="mt-3 w-full rounded-full border border-[#1c1915]/15 bg-white px-4 py-3 sm:max-w-md"
        value={setCode}
        onChange={(event) => {
          const nextSet = event.target.value;
          setSetCode(nextSet);
          void load(query, nextSet, 1, game);
        }}
      >
        <option value="">{t.catalog.allSets}</option>
        {sets
          .filter((set) => !game || set.game === game)
          .map((set) => (
            <option key={set.setCode} value={set.setCode}>
              {set.setName} ({set.cardCount})
            </option>
          ))}
      </select>
      <form
        className="mt-3 grid gap-3 rounded-3xl bg-white/80 p-4 md:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          void load(query, setCode, 1, game, rarity, minPrice, maxPrice);
        }}
      >
        <select className="rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" value={rarity} onChange={(event) => setRarity(event.target.value)}>
          <option value="">{t.common.anyRarity}</option>
          {rarities.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <input className="rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" placeholder={t.common.minPrice} value={minPrice} onChange={(event) => setMinPrice(event.target.value)} />
        <input className="rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" placeholder={t.common.maxPrice} value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} />
        <div className="flex flex-wrap gap-2 md:col-span-4">
          <button className="rounded-full bg-[#1c1915] px-4 py-2 text-white" type="submit">{t.common.applyFilters}</button>
          <button
            className="rounded-full border border-[#1c1915]/15 bg-white px-4 py-2"
            type="button"
            onClick={() => {
              setSetCode('');
              setRarity('');
              setMinPrice('');
              setMaxPrice('');
              void load(query, '', 1, game, '', '', '', sort);
            }}
          >
            {t.common.clearFilters}
          </button>
        </div>
      </form>
      </>
      ) : null}
      {error ? <p className="mt-4 text-sm text-[#9c3d2f]">{error}</p> : null}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[#6d645b]">{total > 0 ? t.catalog.count(cards.length, total) : loading ? '' : t.catalog.none}</p>
        <select
          aria-label={t.catalog.sortLabel}
          className="rounded-full border border-[#1c1915]/15 bg-white px-4 py-2"
          value={sort}
          onChange={(event) => {
            const nextSort = event.target.value as PriceSort;
            setSort(nextSort);
            void load(query, setCode, 1, game, rarity, minPrice, maxPrice, nextSort);
          }}
        >
          {PRICE_SORTS.map((id) => <option key={id} value={id}>{t.sorts[id]}</option>)}
        </select>
      </div>
      {loading && cards.length === 0 ? <p className="mt-6 text-sm text-[#6d645b]">{t.catalog.loading}</p> : null}
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {cards.map((card) => (
          <Link
            key={card.cardId}
            to={`/catalog/${card.cardId}`}
            onClick={(event) => {
              if (user) return;
              event.preventDefault();
              promptRegister(`/catalog/${card.cardId}`);
            }}
            className="rounded-2xl border border-[#1c1915]/10 bg-white/80 p-3 transition hover:-translate-y-0.5"
          >
            <CardFace src={card.baseImageUrl} alt={card.cardName} />
            <p className="mt-3 font-medium leading-tight">{card.cardName}</p>
            <p className="text-xs text-[#6d645b]">{printingLine(card)}</p>
            <p className="mt-2 text-sm">
              {uah(card.latestPriceUAH)}{' '}
              <span className={card.priceChangePercent != null && card.priceChangePercent < 0 ? 'text-[#9c3d2f]' : 'text-[#1d6b58]'}>{percent(card.priceChangePercent)}</span>
            </p>
          </Link>
        ))}
      </div>
      {cards.length < total ? (
        <button
          type="button"
          className="mt-6 rounded-full border border-[#1c1915]/15 bg-white px-5 py-3 text-sm"
          disabled={loading}
          onClick={() => void load(query, setCode, page + 1, game, rarity, minPrice, maxPrice, sort)}
        >
          {loading ? t.common.loading : t.common.showMore}
        </button>
      ) : null}
    </div>
  );
}
