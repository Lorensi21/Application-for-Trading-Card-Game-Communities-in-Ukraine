import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage, idempotentAction } from '../api/client';
import { BackLink } from '../components/BackLink';
import { CardFace } from '../components/CardFace';
import { CheckoutModal } from '../components/CheckoutModal';
import { PriceTrendPanel } from '../components/PriceTrendPanel';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { labelize, percent, printingLine, uah } from '../lib/format';
import { REPORT_REASONS, type ApiSuccess, type CardDetail, type Listing, type ReportReason } from '../types';
import { forgetMarketResults } from '../lib/marketSnapshot';

export function ListingPage() {
  const reportAction = useRef(idempotentAction()).current;
  const unlistAction = useRef(idempotentAction()).current;
  const [confirmUnlist, setConfirmUnlist] = useState(false);
  const { listingId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const cameFromMarket = Boolean((location.state as { fromMarket?: boolean } | null)?.fromMarket);
  const { user } = useAuth();
  const { t } = useI18n();
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [buying, setBuying] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<ReportReason>('Fraud_Suspicion');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  // The card's market price history, so the buyer can judge the asking price without leaving the listing.
  const [trend, setTrend] = useState<CardDetail['marketTrend'] | null>(null);
  const [trendError, setTrendError] = useState(false);
  const cardId = listing?.cardId;

  useEffect(() => {
    // Opened from far down the market list: start at the top, where the back link and the price are.
    window.scrollTo(0, 0);
    setListing(null);
    setError('');
    api.get<ApiSuccess<Listing>>(`/api/listings/${listingId}`)
      .then((response) => setListing(response.data.data))
      .catch((loadError) => setError(errorMessage(loadError)));
  }, [listingId]);

  useEffect(() => {
    if (!cardId) return;
    setTrend(null);
    setTrendError(false);
    api.get<ApiSuccess<CardDetail>>(`/api/catalog/cards/${encodeURIComponent(cardId)}`)
      .then((response) => setTrend(response.data.data.marketTrend))
      .catch(() => setTrendError(true));
  }, [cardId]);

  async function sendReport(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const report = { listingId, reason, description };
      await api.post('/api/reports', report, reportAction.headers(report));
      reportAction.done();
      setNotice(t.common.reportFiled);
      setReporting(false);
      setDescription('');
    } catch (reportError) {
      setError(errorMessage(reportError));
    } finally {
      setBusy(false);
    }
  }

  if (!listing && !error) return <p className="text-sm text-[#6d645b]">{t.listing.loading}</p>;
  if (!listing) return <p className="text-sm text-[#9c3d2f]">{error}</p>;

  const canAct = user?.roleType === 'RegisteredUser' && user.id !== listing.sellerId && listing.status === 'Active';
  const ownActive = user?.id === listing.sellerId && listing.status === 'Active';

  async function unlist() {
    setError('');
    try {
      const target = { listingId };
      const result = await api.post<ApiSuccess<Listing>>(`/api/listings/${listingId}/cancel`, undefined, unlistAction.headers(target));
      unlistAction.done();
      forgetMarketResults();
      setConfirmUnlist(false);
      setListing(result.data.data);
      setNotice(t.common.unlisted);
    } catch (unlistError) {
      setError(errorMessage(unlistError));
    }
  }

  return (
    <div>
      <div className="grid gap-8 lg:grid-cols-[280px_minmax(0,1fr)]">
        <CardFace src={listing.inspectionPhotos[0] || listing.baseImageUrl} alt={listing.cardName} />
        <div>
          <BackLink
            to="/market"
            label={t.listing.back}
            onClick={(event) => {
              // Going back in history returns to the exact market view (game, filters, loaded pages, scroll).
              if (cameFromMarket) {
                event.preventDefault();
                navigate(-1);
              }
            }}
          />
          <p className="mt-4 text-xs uppercase tracking-[0.16em] text-[#9a6b2f]">{labelize(listing.status)}</p>
          <h1 className="display mt-1 text-5xl">{listing.cardName}</h1>
          <p className="mt-2 text-[#5c534b]">{printingLine(listing)} · {labelize(listing.condition)}{listing.isGraded ? ` · ${t.common.graded}` : ''}</p>
          <p className="mt-4 text-3xl">{uah(listing.askingPriceUAH)}</p>
          <p className="mt-1 text-sm text-[#6d645b]">{t.common.marketLine(uah(listing.latestPriceUAH), percent(listing.priceChangePercent), listing.sellerName, listing.sellerSalesCount)}</p>
          <p className="mt-1 text-sm text-[#6d645b]">{t.common.feeLine(uah(listing.feeUAH), uah(listing.sellerNetProceedsUAH))}</p>
          {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
          {notice ? <p className="mt-3 text-sm text-[#1d6b58]">{notice}</p> : null}
          {canAct ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="rounded-full bg-[#1d6b58] px-4 py-2 text-sm text-white" onClick={() => setBuying(true)}>{t.common.buyIntoEscrow}</button>
              <button type="button" className="rounded-full border border-[#1c1915]/20 px-4 py-2 text-sm" onClick={() => setReporting(true)}>{t.common.report}</button>
            </div>
          ) : null}
          {ownActive ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
              {confirmUnlist ? (
                <>
                  {t.common.unlistConfirm}
                  <button type="button" className="rounded-full bg-[#9c3d2f] px-4 py-2 text-white" onClick={() => void unlist()}>{t.common.unlistYes}</button>
                  <button type="button" className="underline" onClick={() => setConfirmUnlist(false)}>{t.common.unlistNo}</button>
                </>
              ) : (
                <button type="button" className="rounded-full border border-[#1c1915]/20 px-4 py-2" onClick={() => setConfirmUnlist(true)}>{t.common.unlist}</button>
              )}
            </div>
          ) : null}
          {listing.status !== 'Active' ? <p className="mt-4 text-sm text-[#6d645b]">{t.listing.noLongerForSale}</p> : null}
          {trend ? <PriceTrendPanel points={trend} className="mt-6" /> : null}
          {trendError ? <p className="mt-6 text-sm text-[#6d645b]">{t.listing.trendUnavailable}</p> : null}
          <Link to={`/catalog/${encodeURIComponent(listing.cardId)}`} className="mt-3 inline-block text-sm text-[#7a521f] underline-offset-2 hover:underline">
            {t.listing.openInCatalog}
          </Link>
        </div>
      </div>
      {buying ? (
        <CheckoutModal
          listingId={listingId}
          cardName={listing.cardName}
          askingPriceUAH={listing.askingPriceUAH}
          feeUAH={listing.feeUAH}
          onClose={() => setBuying(false)}
          onDone={() => {
            forgetMarketResults();
            api.get<ApiSuccess<Listing>>(`/api/listings/${listingId}`).then((response) => setListing(response.data.data)).catch(() => undefined);
          }}
        />
      ) : null}
      {reporting ? (
        <form className="fixed inset-0 z-40 flex items-center justify-center bg-[#1c1915]/40 p-4" onSubmit={(event) => void sendReport(event)}>
          <div className="w-full max-w-md rounded-3xl bg-[#f7f3ec] p-6">
            <h2 className="display text-3xl">{t.common.reportTitle(listing.cardName)}</h2>
            <select className="mt-4 w-full rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" value={reason} onChange={(event) => setReason(event.target.value as ReportReason)}>
              {REPORT_REASONS.map((item) => <option key={item} value={item}>{labelize(item)}</option>)}
            </select>
            <textarea className="mt-3 w-full rounded-2xl border border-[#1c1915]/15 px-3 py-2" rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t.common.reportPlaceholder} />
            <div className="mt-4 flex gap-2">
              <button disabled={busy} className="rounded-full bg-[#9c3d2f] px-4 py-2 text-white" type="submit">{t.common.fileReport}</button>
              <button type="button" onClick={() => setReporting(false)}>{t.common.close}</button>
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
}
