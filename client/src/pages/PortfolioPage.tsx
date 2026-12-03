import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, idempotentAction } from '../api/client';
import { CardFace } from '../components/CardFace';
import { PhotoPicker } from '../components/PhotoPicker';
import { PortfolioValueChart } from '../components/PortfolioValueChart';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { labelize, printingLine, uah } from '../lib/format';
import { CONDITIONS, type ApiSuccess, type CardCondition, type Portfolio, type PortfolioItem } from '../types';

/** Digits with at most one decimal point and two decimals; a comma is accepted as the point. */
function typedPrice(value: string): string {
  const cleaned = value.replace(',', '.').replace(/[^\d.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  return rest.length > 0 ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
}

export function PortfolioPage() {
  const listAction = useRef(idempotentAction()).current;
  const unlistAction = useRef(idempotentAction()).current;
  const [confirmUnlist, setConfirmUnlist] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const { refresh } = useAuth();
  const { t } = useI18n();
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [error, setError] = useState('');
  const [listingItem, setListingItem] = useState<PortfolioItem | null>(null);
  const [price, setPrice] = useState('100');
  const [useCatalog, setUseCatalog] = useState(true);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [formError, setFormError] = useState('');
  const [sort, setSort] = useState<'newest' | 'price_desc' | 'price_asc'>('newest');
  const [show, setShow] = useState<'all' | 'listed' | 'unlisted'>('all');
  const formRef = useRef<HTMLFormElement>(null);
  /** Photos already stored on the server, so retrying a failed publish does not upload (and orphan) them again. */
  const uploaded = useRef(new Map<File, string>());

  async function load() {
    try {
      const response = await api.get<ApiSuccess<Portfolio>>('/api/portfolio');
      setPortfolio(response.data.data);
      setVersion((value) => value + 1);
      await refresh();
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (listingItem) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [listingItem]);

  /** Takes the card's listing off the marketplace; the card stays in the portfolio and can be listed again. */
  async function unlist(item: PortfolioItem) {
    if (!item.activeListingId) return;
    setError('');
    setNotice('');
    try {
      const target = { listingId: item.activeListingId };
      await api.post(`/api/listings/${item.activeListingId}/cancel`, undefined, unlistAction.headers(target));
      unlistAction.done();
      setConfirmUnlist(null);
      setNotice(t.common.unlisted);
      await load();
    } catch (unlistError) {
      setError(errorMessage(unlistError));
    }
  }

  async function remove(id: string) {
    setError('');
    try {
      await api.delete(`/api/portfolio/items/${id}`);
      await load();
    } catch (removeError) {
      setError(errorMessage(removeError));
    }
  }

  async function changeCondition(item: PortfolioItem, condition: CardCondition) {
    setError('');
    try {
      await api.patch(`/api/portfolio/items/${item.id}`, { condition, isGraded: item.isGraded });
      await load();
    } catch (updateError) {
      setError(errorMessage(updateError));
    }
  }

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!listingItem) return;
    const photos = useCatalog && listingItem.baseImageUrl ? [listingItem.baseImageUrl] : [];
    // The catalog image shows a perfect card; buyers and moderators need at least one photo of this copy.
    if (files.length === 0) {
      setFormError(t.portfolio.needPhoto);
      return;
    }
    const asking = Number(price);
    if (!Number.isFinite(asking) || asking <= 0) {
      setFormError(t.portfolio.needPrice);
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const urls = await Promise.all(
        files.map(async (file) => {
          const known = uploaded.current.get(file);
          if (known) return known;
          const form = new FormData();
          form.append('image', file);
          const stored = await api.post<ApiSuccess<{ url: string }>>('/api/uploads', form);
          uploaded.current.set(file, stored.data.data.url);
          return stored.data.data.url;
        }),
      );
      photos.push(...urls);
      const listing = { portfolioItemId: listingItem.id, askingPriceUAH: Number(price), inspectionPhotos: photos.slice(0, 4) };
      await api.post('/api/listings', listing, listAction.headers(listing));
      listAction.done();
      setListingItem(null);
      setFiles([]);
      uploaded.current.clear();
      await load();
    } catch (publishError) {
      setFormError(errorMessage(publishError));
    } finally {
      setBusy(false);
    }
  }

  if (!portfolio && !error) return <p className="text-sm text-[#6d645b]">{t.portfolio.loading}</p>;
  if (!portfolio) return <p className="text-[#9c3d2f]">{error}</p>;

  const visibleItems = portfolio.items
    .filter((item) => (show === 'all' ? true : show === 'listed' ? item.isListed : !item.isListed))
    .sort((a, b) => (sort === 'price_desc' ? b.valuationUAH - a.valuationUAH : sort === 'price_asc' ? a.valuationUAH - b.valuationUAH : 0));

  return (
    <div>
      <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{t.portfolio.eyebrow}</p>
      <h1 className="display text-5xl">{uah(portfolio.totalPortfolioValue)}</h1>
      <p className="mt-2 text-[#5c534b]">{t.portfolio.summary(portfolio.itemCount)}</p>
      {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
      {notice ? <p className="mt-3 text-sm text-[#1d6b58]">{notice}</p> : null}
      <PortfolioValueChart refreshKey={version} />
      <div className="mt-6 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          {t.portfolio.sortBy}
          <select className="rounded-full border border-[#1c1915]/15 bg-white px-3 py-1.5" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
            <option value="newest">{t.portfolio.newest}</option>
            <option value="price_desc">{t.portfolio.priceDesc}</option>
            <option value="price_asc">{t.portfolio.priceAsc}</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t.portfolio.show}
          <select className="rounded-full border border-[#1c1915]/15 bg-white px-3 py-1.5" value={show} onChange={(event) => setShow(event.target.value as typeof show)}>
            <option value="all">{t.portfolio.all}</option>
            <option value="listed">{t.portfolio.listed}</option>
            <option value="unlisted">{t.portfolio.unlisted}</option>
          </select>
        </label>
        <span className="text-[#6d645b]">{t.portfolio.visible(visibleItems.length, portfolio.items.length)}</span>
      </div>
      <div className="mt-4 grid gap-4">
        {visibleItems.length === 0 ? <p className="text-sm text-[#6d645b]">{t.portfolio.noMatch}</p> : null}
        {visibleItems.map((item) => (
          <article key={item.id} className="grid gap-4 rounded-3xl border border-[#1c1915]/10 bg-white/80 p-4 sm:grid-cols-[96px_minmax(0,1fr)]">
            <CardFace src={item.baseImageUrl} alt={item.cardName} />
            <div>
              <Link to={`/catalog/${item.cardId}`} className="display text-2xl">{item.cardName}</Link>
              <p className="text-sm text-[#6d645b]">{printingLine(item)} · {t.portfolio.itemPrices(uah(item.latestPriceUAH), uah(item.valuationUAH))}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select
                  className="rounded-full border border-[#1c1915]/15 bg-white px-3 py-1 text-sm"
                  value={item.condition}
                  disabled={item.isListed || item.isSold}
                  onChange={(event) => void changeCondition(item, event.target.value as CardCondition)}
                >
                  {CONDITIONS.map((condition) => <option key={condition} value={condition}>{labelize(condition)}</option>)}
                </select>
                {item.isGraded ? <span className="rounded-full bg-[#e4c27a] px-2 py-1 text-xs">{t.portfolio.gradedBadge}</span> : null}
                {item.isListed ? <span className="rounded-full bg-[#1d6b58] px-2 py-1 text-xs text-white">{t.portfolio.listedBadge}</span> : null}
                {item.isSold ? <span className="rounded-full bg-[#1c1915] px-2 py-1 text-xs text-white">{t.portfolio.soldBadge}</span> : null}
                {!item.isListed && !item.isSold ? (
                  <button type="button" className="rounded-full bg-[#9a6b2f] px-3 py-1 text-sm text-white" onClick={() => { setListingItem(item); setFiles([]); setFormError(''); setUseCatalog(true); setPrice(String(Math.max(1, Math.round(item.valuationUAH)))); }}>
                    {t.portfolio.listForSale}
                  </button>
                ) : null}
                {item.isListed && item.activeListingId ? (
                  confirmUnlist === item.id ? (
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      {t.common.unlistConfirm}
                      <button type="button" className="rounded-full bg-[#9c3d2f] px-3 py-1 text-white" onClick={() => void unlist(item)}>{t.common.unlistYes}</button>
                      <button type="button" className="underline" onClick={() => setConfirmUnlist(null)}>{t.common.unlistNo}</button>
                    </span>
                  ) : (
                    <button type="button" className="rounded-full border border-[#1c1915]/20 px-3 py-1 text-sm" onClick={() => setConfirmUnlist(item.id)}>{t.common.unlist}</button>
                  )
                ) : null}
                {!item.isSold && !item.isListed ? (
                  <button type="button" className="text-sm underline" onClick={() => void remove(item.id)}>{t.portfolio.remove}</button>
                ) : null}
              </div>
            </div>
          {listingItem?.id === item.id ? (
            <form ref={formRef} className="rounded-2xl border border-[#9a6b2f]/40 bg-[#fbf7ef] p-5 sm:col-span-2" onSubmit={(event) => void publish(event)}>
              <h2 className="display text-2xl">{t.portfolio.formTitle(listingItem.cardName)}</h2>
              <p className="mt-1 text-sm text-[#5c534b]">{t.portfolio.formIntro}</p>
              <label className="mt-4 block text-sm">
                {t.portfolio.askingPrice}
                <input inputMode="decimal" className="mt-1 w-full max-w-xs rounded-2xl border border-[#1c1915]/15 px-3 py-2" value={price} onChange={(event) => setPrice(typedPrice(event.target.value))} />
              </label>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={useCatalog} onChange={(event) => { setUseCatalog(event.target.checked); setFormError(''); }} />
                {t.portfolio.useCatalog}
              </label>
              <PhotoPicker files={files} onChange={(next) => { setFiles(next); setFormError(''); }} reserved={useCatalog && listingItem.baseImageUrl ? 1 : 0} />
              <p className="mt-3 text-sm text-[#6d645b]">{t.portfolio.dispatchRule}</p>
              {formError ? <p role="alert" className="mt-3 rounded-2xl bg-[#9c3d2f]/10 px-3 py-2 text-sm text-[#9c3d2f]">{formError}</p> : null}
              <div className="mt-4 flex gap-2">
                <button disabled={busy} className="rounded-full bg-[#1c1915] px-4 py-2 text-white" type="submit">{busy ? t.portfolio.publishing : t.portfolio.publish}</button>
                <button type="button" className="rounded-full px-4 py-2" onClick={() => { setListingItem(null); setFiles([]); setFormError(''); }}>{t.common.cancel}</button>
              </div>
            </form>
          ) : null}
          </article>
        ))}
      </div>
    </div>
  );
}
