import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, idempotentAction } from '../api/client';
import { CardFace } from '../components/CardFace';
import { CheckoutModal } from '../components/CheckoutModal';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { labelize, percent, printingLine, uah } from '../lib/format';
import { marketSnapshotFor, saveMarketSnapshot } from '../lib/marketSnapshot';
import { CONDITIONS, PRICE_SORTS, REPORT_REASONS, type ApiSuccess, type CardGame, type Listing, type PriceSort, type ReportReason } from '../types';

/** `size` fits each logo (different aspect ratios) and `shift` lifts it inside the tile. One Piece is the reference. */
const GAMES: { id: CardGame; size: string; shift: string }[] = [
  { id: 'pokemon', size: 'h-20 w-auto', shift: '-translate-y-1' },
  { id: 'onepiece', size: 'w-[200px] h-auto', shift: '' },
  { id: 'magic', size: 'w-[200px] h-auto', shift: '-translate-y-2' },
];
/** Bump when the files in public/games change, so browsers do not keep serving the old logos. */
const LOGO_VERSION = 3;
const FILTER_KEYS = ['q', 'condition', 'rarity', 'minPrice', 'maxPrice'] as const;

type MarketQuery = { game: CardGame; q?: string; condition?: string; rarity?: string; minPrice?: string; maxPrice?: string; sort?: PriceSort; page?: number };

/** The applied game, filters and sort as URL parameters, so a reload or the browser's Back button keeps them. */
function toSearch(query: MarketQuery): string {
  const params = new URLSearchParams({ game: query.game });
  for (const key of FILTER_KEYS) if (query[key]) params.set(key, query[key] as string);
  if (query.sort && query.sort !== 'price_desc') params.set('sort', query.sort);
  return params.toString();
}

function fromSearch(search: string) {
  const params = new URLSearchParams(search);
  const game: CardGame | '' = GAMES.find((item) => item.id === params.get('game'))?.id ?? '';
  const sort: PriceSort = PRICE_SORTS.find((id) => id === params.get('sort')) ?? 'price_desc';
  const filters = Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) ?? ''])) as Record<(typeof FILTER_KEYS)[number], string>;
  return { game, sort, ...filters };
}


export function MarketplacePage() {
  const reportAction = useRef(idempotentAction()).current;
  const { user } = useAuth();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  // Only a return to the same market URL (Back from a listing) restores the saved view; the nav link opens /market fresh.
  const initialSearch = useRef(searchParams.toString()).current;
  const initial = useRef(fromSearch(initialSearch)).current;
  const restored = useRef(initial.game ? marketSnapshotFor(initialSearch) : null).current;
  const [listings, setListings] = useState<Listing[]>(restored?.listings ?? []);
  const [rarities, setRarities] = useState<string[]>([]);
  const [condition, setCondition] = useState(initial.condition);
  const [rarity, setRarity] = useState(initial.rarity);
  const [minPrice, setMinPrice] = useState(initial.minPrice);
  const [maxPrice, setMaxPrice] = useState(initial.maxPrice);
  const [q, setQ] = useState(initial.q);
  const [sort, setSort] = useState<PriceSort>(initial.sort);
  const [filtersOpen, setFiltersOpen] = useState(FILTER_KEYS.some((key) => initial[key]));
  const [game, setGame] = useState<CardGame | ''>(initial.game);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [buying, setBuying] = useState<Listing | null>(null);
  const [reporting, setReporting] = useState<Listing | null>(null);
  const [reason, setReason] = useState<ReportReason>('Fraud_Suspicion');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(restored?.page ?? 1);
  const [total, setTotal] = useState(restored?.total ?? 0);
  const requestSeq = useRef(0);
  const scrollY = useRef(restored?.scrollY ?? 0);
  const latest = useRef({ search: initialSearch, listings, page, total });
  latest.current = { ...latest.current, listings, page, total };

  // Restore the scroll position before the first paint, then keep track of it until the user leaves.
  useLayoutEffect(() => {
    if (restored) window.scrollTo(0, restored.scrollY);
  }, []);

  // Clicking "Market" in the nav while already on the market lands on a bare /market: start over with no game chosen.
  useEffect(() => {
    if (searchParams.get('game') || !game) return;
    requestSeq.current += 1; // drop any response still on its way
    latest.current.search = '';
    setGame('');
    setListings([]);
    setRarities([]);
    setQ('');
    setCondition('');
    setRarity('');
    setMinPrice('');
    setMaxPrice('');
    setSort('price_desc');
    setPage(1);
    setTotal(0);
    setFiltersOpen(false);
    setLoading(false);
    setError('');
    setNotice('');
  }, [searchParams]);

  useEffect(() => {
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      const { search, listings: shown, page: shownPage, total: shownTotal } = latest.current;
      if (search && shown.length > 0) {
        saveMarketSnapshot({ search, listings: shown, page: shownPage, total: shownTotal, scrollY: scrollY.current });
      }
    };
  }, []);

  useEffect(() => {
    if (game && !restored) void load({ game, q, condition, rarity, minPrice, maxPrice, sort });
  }, []);

  useEffect(() => {
    if (!game) return;
    setRarities([]);
    api.get<ApiSuccess<string[]>>('/api/catalog/rarities', { params: { game } })
      .then((response) => setRarities(response.data.data))
      .catch(() => undefined);
  }, [game]);

  function selectGame(next: CardGame) {
    setGame(next);
    setListings([]);
    setQ('');
    setCondition('');
    setRarity('');
    setMinPrice('');
    setMaxPrice('');
    setSort('price_desc');
    setPage(1);
    setTotal(0);
    setFiltersOpen(false);
    window.scrollTo(0, 0);
    void load({ game: next });
  }

  async function load(next: MarketQuery) {
    const nextPage = next.page ?? 1;
    const search = toSearch(next);
    if (nextPage === 1) {
      latest.current.search = search;
      setSearchParams(search, { replace: true });
    }
    const seq = ++requestSeq.current;
    setError('');
    setLoading(true);
    try {
      const response = await api.get<ApiSuccess<Listing[]>>('/api/listings', {
        params: {
          q: next.q || undefined,
          condition: next.condition || undefined,
          rarity: next.rarity || undefined,
          minPrice: next.minPrice || undefined,
          maxPrice: next.maxPrice || undefined,
          sort: next.sort ?? 'price_desc',
          game: next.game,
          page: nextPage,
          limit: 36,
        },
      });
      if (seq !== requestSeq.current) return;
      setListings((current) => (nextPage > 1 ? [...current, ...response.data.data] : response.data.data));
      setPage(nextPage);
      setTotal(response.data.meta?.total ?? response.data.data.length);
    } catch (loadError) {
      if (seq !== requestSeq.current) return;
      setError(errorMessage(loadError));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  async function sendReport(event: FormEvent) {
    event.preventDefault();
    if (!reporting) return;
    setBusy(true);
    setError('');
    try {
      const report = { listingId: reporting.listingId, reason, description };
      await api.post('/api/reports', report, reportAction.headers(report));
      reportAction.done();
      setNotice(t.common.reportFiled);
      setReporting(null);
      setDescription('');
    } catch (reportError) {
      setError(errorMessage(reportError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{t.market.eyebrow}</p>
      <h1 className="display text-5xl">{t.market.title}</h1>
      <p className="mt-2 max-w-2xl text-[#5c534b]">{t.market.intro}</p>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        {GAMES.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-label={t.games[item.id]}
            aria-pressed={game === item.id}
            className={`group grid h-36 place-items-center rounded-3xl border bg-gradient-to-b from-white to-[#f7f3ec] p-6 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md ${game === item.id ? 'border-[#9a6b2f] ring-2 ring-[#9a6b2f]' : 'border-[#1c1915]/10'} ${game && game !== item.id ? 'opacity-60 hover:opacity-100' : ''}`}
            onClick={() => {
              if (item.id !== game) selectGame(item.id);
            }}
          >
            <img src={`/games/${item.id}.png?v=${LOGO_VERSION}`} alt={t.games[item.id]} className={`max-w-full object-contain mix-blend-multiply ${item.size} ${item.shift}`} />
          </button>
        ))}
      </div>
      <p className="mt-6 max-w-3xl text-sm text-[#6d645b]">{t.market.commissionNote}</p>
      {game ? (
        <button
          type="button"
          aria-expanded={filtersOpen}
          className={`mt-5 rounded-full px-4 py-2 text-sm ${filtersOpen ? 'bg-[#1c1915] text-white' : 'border border-[#1c1915]/15 bg-white'}`}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          {t.common.filters}
        </button>
      ) : null}
      {game && filtersOpen ? (
        <form className="mt-3 grid gap-3 rounded-3xl bg-white/80 p-4 md:grid-cols-5" onSubmit={(event) => { event.preventDefault(); void load({ game, q, condition, rarity, minPrice, maxPrice, sort }); }}>
          <div className="relative">
            <input className="w-full rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2 pr-9" placeholder={t.market.namePlaceholder} value={q} onChange={(event) => setQ(event.target.value)} />
            {q ? (
              <button
                type="button"
                aria-label={t.common.clearSearch}
                className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-lg leading-none text-[#6d645b] hover:bg-[#1c1915]/5"
                onClick={() => {
                  setQ('');
                  void load({ game, q: '', condition, rarity, minPrice, maxPrice, sort });
                }}
              >
                ×
              </button>
            ) : null}
          </div>
          <select className="rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" value={condition} onChange={(event) => setCondition(event.target.value)}>
            <option value="">{t.common.anyCondition}</option>
            {CONDITIONS.map((item) => <option key={item} value={item}>{labelize(item)}</option>)}
          </select>
          <select className="rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" value={rarity} onChange={(event) => setRarity(event.target.value)}>
            <option value="">{t.common.anyRarity}</option>
            {rarities.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <input className="rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" placeholder={t.common.minPrice} value={minPrice} onChange={(event) => setMinPrice(event.target.value)} />
          <input className="rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" placeholder={t.common.maxPrice} value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} />
          <div className="flex flex-wrap gap-2 md:col-span-5">
            <button className="rounded-full bg-[#1c1915] px-4 py-2 text-white" type="submit">{t.common.applyFilters}</button>
            <button
              className="rounded-full border border-[#1c1915]/15 bg-white px-4 py-2"
              type="button"
              onClick={() => {
                setQ('');
                setCondition('');
                setRarity('');
                setMinPrice('');
                setMaxPrice('');
                void load({ game, sort });
              }}
            >
              {t.common.clearFilters}
            </button>
          </div>
        </form>
      ) : null}
      {game ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[#6d645b]">{listings.length > 0 && total > 0 ? t.market.count(listings.length, total) : ''}</p>
          <select
            aria-label={t.market.sortLabel}
            className="rounded-full border border-[#1c1915]/15 bg-white px-4 py-2"
            value={sort}
            onChange={(event) => {
              const nextSort = event.target.value as PriceSort;
              setSort(nextSort);
              void load({ game, q, condition, rarity, minPrice, maxPrice, sort: nextSort });
            }}
          >
            {PRICE_SORTS.map((id) => <option key={id} value={id}>{t.sorts[id]}</option>)}
          </select>
        </div>
      ) : null}
      {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
      {notice ? <p className="mt-3 text-sm text-[#1d6b58]">{notice}</p> : null}
      {game && loading && listings.length === 0 ? <p className="mt-6 text-sm text-[#6d645b]">{t.market.loading}</p> : null}
      {game && !loading && listings.length === 0 && !error ? <p className="mt-6 text-sm text-[#6d645b]">{t.market.empty}</p> : null}
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {listings.map((listing) => (
          <article key={listing.listingId} className="grid grid-cols-[110px_minmax(0,1fr)] gap-4 rounded-3xl border border-[#1c1915]/10 bg-white/80 p-4">
            <Link to={`/market/${listing.listingId}`} state={{ fromMarket: true }} onClick={() => { scrollY.current = window.scrollY; }}>
              <CardFace src={listing.inspectionPhotos[0] || listing.baseImageUrl} alt={listing.cardName} />
            </Link>
            <div>
              <Link to={`/market/${listing.listingId}`} state={{ fromMarket: true }} onClick={() => { scrollY.current = window.scrollY; }} className="display text-2xl hover:underline">{listing.cardName}</Link>
              <p className="text-sm text-[#6d645b]">{printingLine(listing)} · {labelize(listing.condition)}{listing.isGraded ? ` · ${t.common.graded}` : ''}</p>
              <p className="mt-2 text-xl">{uah(listing.askingPriceUAH)}</p>
              <p className="text-xs text-[#6d645b]">{t.common.marketLine(uah(listing.latestPriceUAH), percent(listing.priceChangePercent), listing.sellerName, listing.sellerSalesCount)}</p>
              <p className="mt-1 text-xs text-[#6d645b]">{t.common.feeLine(uah(listing.feeUAH), uah(listing.sellerNetProceedsUAH))}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {user?.roleType === 'RegisteredUser' && user.id !== listing.sellerId ? (
                  <button type="button" className="rounded-full bg-[#1d6b58] px-3 py-1 text-sm text-white" onClick={() => setBuying(listing)}>{t.common.buyIntoEscrow}</button>
                ) : null}
                {user?.roleType === 'RegisteredUser' && user.id !== listing.sellerId ? (
                  <button type="button" className="rounded-full border border-[#1c1915]/20 px-3 py-1 text-sm" onClick={() => setReporting(listing)}>{t.common.report}</button>
                ) : null}
                {!user ? <Link className="text-sm underline" to="/auth">{t.market.signInToBuy}</Link> : null}
              </div>
            </div>
          </article>
        ))}
      </div>
      {game && listings.length > 0 && listings.length < total ? (
        <button
          type="button"
          className="mt-6 rounded-full border border-[#1c1915]/15 bg-white px-5 py-3 text-sm"
          disabled={loading}
          onClick={() => void load({ game, q, condition, rarity, minPrice, maxPrice, sort, page: page + 1 })}
        >
          {loading ? t.common.loading : t.common.showMore}
        </button>
      ) : null}
      {buying ? (
        <CheckoutModal
          listingId={buying.listingId}
          cardName={buying.cardName}
          askingPriceUAH={buying.askingPriceUAH}
          feeUAH={buying.feeUAH}
          onClose={() => setBuying(null)}
          onDone={() => { if (game) void load({ game, q, condition, rarity, minPrice, maxPrice, sort }); }}
        />
      ) : null}
      {reporting ? (
        <form className="fixed inset-0 z-40 flex items-center justify-center bg-[#1c1915]/40 p-4" onSubmit={(event) => void sendReport(event)}>
          <div className="w-full max-w-md rounded-3xl bg-[#f7f3ec] p-6">
            <h2 className="display text-3xl">{t.common.reportTitle(reporting.cardName)}</h2>
            <select className="mt-4 w-full rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" value={reason} onChange={(event) => setReason(event.target.value as ReportReason)}>
              {REPORT_REASONS.map((item) => <option key={item} value={item}>{labelize(item)}</option>)}
            </select>
            <textarea className="mt-3 w-full rounded-2xl border border-[#1c1915]/15 px-3 py-2" rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t.common.reportPlaceholder} />
            <div className="mt-4 flex gap-2">
              <button disabled={busy} className="rounded-full bg-[#9c3d2f] px-4 py-2 text-white" type="submit">{t.common.fileReport}</button>
              <button type="button" onClick={() => setReporting(null)}>{t.common.close}</button>
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
}
