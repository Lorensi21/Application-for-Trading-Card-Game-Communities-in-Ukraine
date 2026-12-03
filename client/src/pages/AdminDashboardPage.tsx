import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, idempotentAction } from '../api/client';
import { CardFace } from '../components/CardFace';
import { CardSearchPicker } from '../components/CardSearchPicker';
import { useAuth } from '../context/AuthContext';
import { currentMessages, useI18n } from '../i18n';
import { dateTime, labelize, mediaUrl, percent, printingLine, uah } from '../lib/format';
import type { AdminAlert, AdminOverview, ApiSuccess, CardSummary, Listing, PublicUser, Report } from '../types';

const filedAt = dateTime;

export function AdminDashboardPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const level = user?.adminLevel;
  const canEdit = level === 'Administrator' || level === 'Super_Admin';
  const canBan = level === 'Super_Admin';
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [alerts, setAlerts] = useState<AdminAlert[]>([]);
  const [overrideCard, setOverrideCard] = useState<CardSummary | null>(null);
  const [price, setPrice] = useState('');
  const [searchParams] = useSearchParams();
  const [newCard, setNewCard] = useState({ cardId: '', setCode: 'base1', cardName: '', rarity: 'Promo', hitPoints: '60', manaCost: '1', priceUAH: '' });
  // One idempotency key per admin intent, so a retried click is replayed by the server instead of applied twice.
  const actions = useRef({
    resolve: idempotentAction(),
    ban: idempotentAction(),
    unban: idempotentAction(),
    remove: idempotentAction(),
    price: idempotentAction(),
  }).current;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reportFilter, setReportFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);
  const [listingQuery, setListingQuery] = useState('');

  async function load() {
    try {
      const [home, reportRows, userRows, listingRows, alertRows] = await Promise.all([
        api.get<ApiSuccess<AdminOverview>>('/api/admin/overview'),
        api.get<ApiSuccess<Report[]>>('/api/reports'),
        api.get<ApiSuccess<PublicUser[]>>('/api/admin/users'),
        api.get<ApiSuccess<Listing[]>>('/api/admin/listings'),
        api.get<ApiSuccess<typeof alerts>>('/api/admin/alerts'),
      ]);
      setOverview(home.data.data);
      setReports(reportRows.data.data);
      setUsers(userRows.data.data);
      setListings(listingRows.data.data);
      setAlerts(alertRows.data.data);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function resolve(reportId: string, action: 'dismiss' | 'remove_listing', response: string) {
    setError('');
    try {
      const body = { action, response };
      await api.post(`/api/reports/${reportId}/resolve`, body, actions.resolve.headers({ reportId, ...body }));
      actions.resolve.done();
      setNotice(action === 'remove_listing' ? t.admin.noticeRemoved : t.admin.noticeKept);
      await load();
    } catch (resolveError) {
      setError(errorMessage(resolveError));
    }
  }

  async function ban(userId: string) {
    setError('');
    try {
      const result = await api.post<ApiSuccess<{ cancelledListings: number; refundedOrders: number }>>(
        `/api/admin/users/${userId}/ban`,
        undefined,
        actions.ban.headers({ userId }),
      );
      actions.ban.done();
      setNotice(t.admin.noticeBanned(result.data.data.cancelledListings, result.data.data.refundedOrders));
      await load();
    } catch (banError) {
      setError(errorMessage(banError));
    }
  }

  async function unban(userId: string) {
    setError('');
    try {
      await api.post(`/api/admin/users/${userId}/unban`, undefined, actions.unban.headers({ userId }));
      actions.unban.done();
      setNotice(t.admin.noticeUnbanned);
      await load();
    } catch (unbanError) {
      setError(errorMessage(unbanError));
    }
  }

  async function removeListing(listingId: string, reason: string) {
    setError('');
    try {
      await api.delete(`/api/admin/listings/${listingId}`, { data: { reason }, ...actions.remove.headers({ listingId, reason }) });
      actions.remove.done();
      setNotice(t.admin.noticeListingRemoved);
      await load();
    } catch (removeError) {
      setError(errorMessage(removeError));
    }
  }

  function chooseOverrideCard(card: CardSummary | null) {
    setOverrideCard(card);
    setPrice(card?.latestPriceUAH != null ? String(card.latestPriceUAH) : '');
  }

  // "Override price" on a card page opens the desk with that card already picked (/admin?card=<id>).
  useEffect(() => {
    const preset = searchParams.get('card');
    if (!preset) return;
    api.get<ApiSuccess<CardSummary>>(`/api/catalog/cards/${encodeURIComponent(preset)}`)
      .then((response) => chooseOverrideCard(response.data.data))
      .catch((loadError) => setError(errorMessage(loadError)));
  }, [searchParams]);

  async function overridePrice(event: FormEvent) {
    event.preventDefault();
    if (!overrideCard) return;
    setError('');
    try {
      const cardId = overrideCard.cardId;
      const body = { priceUAH: Number(price) };
      const result = await api.post<ApiSuccess<CardSummary>>(
        `/api/admin/cards/${encodeURIComponent(cardId)}/price`,
        body,
        actions.price.headers({ cardId, ...body }),
      );
      actions.price.done();
      setOverrideCard(result.data.data);
      setNotice(t.admin.noticePrice);
    } catch (priceError) {
      setError(errorMessage(priceError));
    }
  }

  async function addCard(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      await api.post('/api/admin/cards', {
        ...newCard,
        hitPoints: Number(newCard.hitPoints),
        manaCost: Number(newCard.manaCost),
        // Optional starting price; without one the card shows no value until a sync finds a market price.
        priceUAH: newCard.priceUAH.trim() ? Number(newCard.priceUAH) : undefined,
      });
      setNotice(t.admin.noticeCard);
    } catch (addError) {
      setError(errorMessage(addError));
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{level ? labelize(level) : ''}</p>
        <h1 className="display text-5xl">{t.admin.title}</h1>
      </div>
      {error ? <p className="text-sm text-[#9c3d2f]">{error}</p> : null}
      {notice ? <p className="text-sm text-[#1d6b58]">{notice}</p> : null}
      {overview ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            [t.admin.stats.collectors, String(overview.collectors)],
            [t.admin.stats.activeListings, String(overview.activeListings)],
            [t.admin.stats.openReports, String(overview.openReports)],
            [t.admin.stats.lockedEscrow, uah(overview.lockedVolumeUAH)],
            [t.admin.stats.commissionEarned, uah(overview.commissionEarnedUAH)],
            [t.admin.stats.recentAlerts, String(overview.recentAlerts)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-3xl bg-white/80 p-4">
              <p className="text-xs uppercase tracking-[0.14em] text-[#6d645b]">{label}</p>
              <p className="display mt-2 text-2xl">{value}</p>
            </div>
          ))}
        </div>
      ) : null}

      <ReportsDesk
        reports={reports}
        filter={reportFilter}
        onFilter={setReportFilter}
        selectedId={selectedReportId}
        onSelect={setSelectedReportId}
        onResolve={resolve}
      />

      <ListingsDesk
        listings={listings}
        query={listingQuery}
        onQuery={setListingQuery}
        selectedId={selectedListingId}
        onSelect={setSelectedListingId}
        onRemove={removeListing}
      />

      <section>
        <h2 className="display text-3xl">{t.admin.accounts}</h2>
        <div className="mt-3 space-y-2">
          {users.map((account) => (
            <div key={account.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/80 px-4 py-3">
              <span>@{account.userName} · {account.email} · {labelize(account.roleType)}{account.adminLevel ? ` · ${labelize(account.adminLevel)}` : ''}{account.isBanned ? t.admin.bannedTag : ''}</span>
              {canBan && !account.isBanned && account.adminLevel !== 'Super_Admin' ? (
                <button type="button" className="text-sm underline" onClick={() => void ban(account.id)}>{t.admin.ban}</button>
              ) : null}
              {canBan && account.isBanned ? (
                <button type="button" className="text-sm underline" onClick={() => void unban(account.id)}>{t.admin.unban}</button>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      {canEdit ? (
        <section className="grid gap-6 lg:grid-cols-2">
          <form className="rounded-3xl bg-white/80 p-5" onSubmit={(event) => void overridePrice(event)}>
            <h2 className="display text-2xl">{t.admin.overrideTitle}</h2>
            <CardSearchPicker selected={overrideCard} onSelect={chooseOverrideCard} />
            <input className="mt-3 w-full rounded-2xl border px-3 py-2" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} placeholder={t.admin.pricePlaceholder} aria-label={t.admin.pricePlaceholder} />
            <button className="mt-3 rounded-full bg-[#1c1915] px-4 py-2 text-white disabled:opacity-40" type="submit" disabled={!overrideCard || !price.trim()}>{t.admin.writePrice}</button>
          </form>
          <form className="rounded-3xl bg-white/80 p-5" onSubmit={(event) => void addCard(event)}>
            <h2 className="display text-2xl">{t.admin.addCardTitle}</h2>
            {(['cardId', 'setCode', 'cardName', 'rarity', 'hitPoints', 'manaCost', 'priceUAH'] as const).map((field) => (
              <input key={field} className="mt-3 w-full rounded-2xl border px-3 py-2" value={newCard[field]} placeholder={t.admin.fields[field]} aria-label={t.admin.fields[field]} onChange={(event) => setNewCard({ ...newCard, [field]: event.target.value })} />
            ))}
            <button className="mt-3 rounded-full bg-[#1c1915] px-4 py-2 text-white" type="submit">{t.admin.addToCatalog}</button>
          </form>
        </section>
      ) : (
        <p className="text-sm text-[#6d645b]">{t.admin.editorsOnly}</p>
      )}

      {alerts.length > 0 ? (
        <section>
          <h2 className="display text-3xl">{t.admin.alerts.title}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {alerts.map((alert) => (
              <li key={alert.id} className="rounded-2xl bg-white/80 px-4 py-3">
                <span className="text-[#6d645b]">{alert.createdAt ? filedAt(alert.createdAt) : ''}</span>{' '}
                <span>{alertText(alert)}</span>
                {alert.times > 1 ? <span className="ml-2 text-[#6d645b]">{t.admin.alerts.times(alert.times)}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** What an alert is about, in the current language: built from its type and the order or card it points at. */
function alertText(alert: AdminAlert): string {
  const t = currentMessages().admin.alerts;
  const subject = [alert.trackingNumber, alert.cardName, alert.amountUAH != null ? uah(alert.amountUAH) : null].filter(Boolean).join(' · ');
  if (alert.alertType === 'STALE_ESCROW') {
    const state =
      alert.escrowStatus && alert.escrowStatus !== 'Funds_Locked'
        ? t.closed(labelize(alert.escrowStatus))
        : alert.shippingStatus === 'On_The_Way'
          ? t.waitingDelivery
          : t.waitingDispatch;
    return `${t.stale}: ${subject} — ${state}`;
  }
  if (alert.alertType === 'AUTO_REFUND') {
    const reason = typeof alert.payload?.reason === 'string' ? t.refundReasons[alert.payload.reason] : undefined;
    return `${t.autoRefund}: ${subject}${reason ? ` — ${reason}` : ''}`;
  }
  if (alert.alertType === 'PRICE_OVERRIDE' && typeof alert.payload?.priceUAH === 'number') {
    return `${t.priceOverride}: ${alert.cardName ?? String(alert.payload.cardId ?? '')} → ${uah(alert.payload.priceUAH)}`;
  }
  return alert.message;
}

function ReportsDesk({
  reports,
  filter,
  onFilter,
  selectedId,
  onSelect,
  onResolve,
}: {
  reports: Report[];
  filter: 'open' | 'resolved' | 'all';
  onFilter: (filter: 'open' | 'resolved' | 'all') => void;
  selectedId: string | null;
  onSelect: (reportId: string) => void;
  onResolve: (reportId: string, action: 'dismiss' | 'remove_listing', response: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [reply, setReply] = useState('');
  const visible = reports.filter((report) => {
    if (filter === 'open') return !report.isResolved;
    if (filter === 'resolved') return report.isResolved;
    return true;
  });
  const selected = visible.find((report) => report.reportId === selectedId) ?? visible[0] ?? null;
  useEffect(() => {
    setReply('');
  }, [selected?.reportId]);
  const openCount = reports.filter((report) => !report.isResolved).length;
  const photos = selected ? [...new Set(selected.inspectionPhotos.filter(Boolean))] : [];
  const keepNote = selected ? t.admin.reports.keepNote(selected.cardName, labelize(selected.condition)) : '';
  const removeNote = selected ? t.admin.reports.removeNote(selected.cardName) : '';

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="display text-3xl">{t.admin.reports.title}</h2>
          <p className="mt-1 text-sm text-[#6d645b]">{t.admin.reports.counts(openCount, reports.length)}</p>
        </div>
        <div className="flex gap-2">
          {(['open', 'resolved', 'all'] as const).map((item) => (
            <button
              key={item}
              type="button"
              className={`rounded-full px-3 py-1 text-sm ${filter === item ? 'bg-[#1c1915] text-white' : 'border border-[#1c1915]/15'}`}
              onClick={() => onFilter(item)}
            >
              {t.admin.reports.filters[item]}
            </button>
          ))}
        </div>
      </div>
      {visible.length === 0 ? <p className="mt-3 text-sm text-[#6d645b]">{t.admin.reports.empty}</p> : null}
      {visible.length > 0 && selected ? (
        <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
          <div className="max-h-[40rem] space-y-2 overflow-y-auto pr-1">
            {visible.map((report) => {
              const active = report.reportId === selected.reportId;
              return (
                <button
                  key={report.reportId}
                  type="button"
                  onClick={() => onSelect(report.reportId)}
                  className={`w-full rounded-2xl px-3 py-3 text-left ${active ? 'bg-[#1c1915] text-[#f4efe6]' : 'bg-white/80'}`}
                >
                  <p className="font-medium">{report.cardName}</p>
                  <p className={`text-xs ${active ? 'text-[#f4efe6]/75' : 'text-[#6d645b]'}`}>
                    {labelize(report.reason)} · {report.isResolved ? t.admin.reports.resolved : t.admin.reports.open} · {filedAt(report.createdAt)}
                  </p>
                </button>
              );
            })}
          </div>
          <article className="rounded-3xl bg-white/80 p-4">
            <div className="flex gap-4">
              <div className="w-28 shrink-0">
                <CardFace src={selected.baseImageUrl} alt={selected.cardName} />
              </div>
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-[0.14em] text-[#9a6b2f]">
                  {selected.isResolved ? t.admin.reports.resolved : t.admin.reports.open} · {labelize(selected.reason)}
                </p>
                <h3 className="display text-2xl">{selected.cardName}</h3>
                <p className="text-sm text-[#6d645b]">{printingLine(selected)}</p>
                <p className="mt-2 text-sm">{t.admin.reports.askLine(uah(selected.askingPriceUAH), uah(selected.latestPriceUAH))}</p>
                <p className="text-sm text-[#5c534b]">
                  {labelize(selected.condition)}{selected.isGraded ? ` · ${t.common.graded}` : ''} · {t.admin.reports.listingStatus(labelize(selected.listingStatus))}
                </p>
                <p className="text-sm text-[#5c534b]">{t.admin.reports.seller(selected.sellerName)}</p>
                <p className="mt-1 text-xs text-[#6d645b]">
                  {t.admin.reports.timeline(filedAt(selected.listedAt), filedAt(selected.createdAt), selected.reporterName, selected.completedAt ? filedAt(selected.completedAt) : null)}
                </p>
              </div>
            </div>
            <p className="mt-4 text-sm leading-6 text-[#1c1915]">{selected.description}</p>
            <p className="mt-3 text-sm">
              <Link className="underline" to={`/market/${selected.listingId}`}>{t.common.openListing}</Link>
            </p>
            {photos.length > 0 ? (
              <div className="mt-4 flex gap-2 overflow-x-auto">
                {photos.map((photo) => (
                  <img key={photo} src={mediaUrl(photo)} alt="" className="h-28 w-20 shrink-0 rounded-xl object-cover" />
                ))}
              </div>
            ) : null}
            {selected.adminResponse ? (
              <p className="mt-4 rounded-2xl bg-[#f7f3ec] px-3 py-2 text-sm leading-6">{t.admin.reports.noteTo(selected.reporterName)} {selected.adminResponse}</p>
            ) : null}
            {!selected.isResolved ? (
              <div className="mt-4 space-y-2">
                <label className="block text-sm text-[#5c534b]" htmlFor="report-reply">{t.admin.reports.noteFor(selected.reporterName)}</label>
                <textarea id="report-reply" className="w-full rounded-2xl border border-[#1c1915]/15 px-3 py-2 text-sm" rows={3} value={reply} onChange={(event) => setReply(event.target.value)} placeholder={t.admin.reports.replyPlaceholder} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="rounded-full border px-3 py-1 text-xs" onClick={() => setReply(keepNote)}>{t.admin.reports.keepTemplateButton}</button>
                  <button type="button" className="rounded-full border px-3 py-1 text-xs" onClick={() => setReply(removeNote)}>{t.admin.reports.removeTemplateButton}</button>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="rounded-full border px-3 py-1 text-sm disabled:opacity-40" disabled={reply.trim().length < 10} onClick={() => void onResolve(selected.reportId, 'dismiss', reply.trim()).then(() => setReply(''))}>{t.admin.reports.keep}</button>
                  <button type="button" className="rounded-full bg-[#9c3d2f] px-3 py-1 text-sm text-white disabled:opacity-40" disabled={reply.trim().length < 10} onClick={() => void onResolve(selected.reportId, 'remove_listing', reply.trim()).then(() => setReply(''))}>{t.admin.reports.remove}</button>
                </div>
              </div>
            ) : null}
          </article>
        </div>
      ) : null}
    </section>
  );
}

function ListingsDesk({
  listings,
  query,
  onQuery,
  selectedId,
  onSelect,
  onRemove,
}: {
  listings: Listing[];
  query: string;
  onQuery: (query: string) => void;
  selectedId: string | null;
  onSelect: (listingId: string) => void;
  onRemove: (listingId: string, reason: string) => Promise<void>;
}) {
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? listings.filter((listing) => `${listing.cardName} ${listing.sellerName} ${listing.setName}`.toLowerCase().includes(needle))
    : listings;
  const selected = visible.find((listing) => listing.listingId === selectedId) ?? visible[0] ?? null;
  const { t } = useI18n();
  const [reason, setReason] = useState('');

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="display text-3xl">{t.admin.listings.title}</h2>
          <p className="mt-1 text-sm text-[#6d645b]">{t.admin.listings.latest(listings.length)}</p>
        </div>
        <input className="rounded-full border border-[#1c1915]/15 bg-white px-4 py-2 text-sm" value={query} onChange={(event) => onQuery(event.target.value)} placeholder={t.admin.listings.findPlaceholder} />
      </div>
      {visible.length === 0 ? <p className="mt-3 text-sm text-[#6d645b]">{t.admin.listings.noMatch}</p> : null}
      {selected ? (
        <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
          <div className="max-h-[40rem] space-y-2 overflow-y-auto pr-1">
            {visible.map((listing) => {
              const active = listing.listingId === selected.listingId;
              return (
                <button
                  key={listing.listingId}
                  type="button"
                  onClick={() => onSelect(listing.listingId)}
                  className={`w-full rounded-2xl px-3 py-3 text-left ${active ? 'bg-[#1c1915] text-[#f4efe6]' : 'bg-white/80'}`}
                >
                  <p className="font-medium">{listing.cardName}</p>
                  <p className={`text-xs ${active ? 'text-[#f4efe6]/75' : 'text-[#6d645b]'}`}>{uah(listing.askingPriceUAH)} · @{listing.sellerName}</p>
                </button>
              );
            })}
          </div>
          <article className="rounded-3xl bg-white/80 p-4">
            <div className="flex gap-4">
              <div className="w-28 shrink-0">
                <CardFace src={selected.inspectionPhotos[0] || selected.baseImageUrl} alt={selected.cardName} />
              </div>
              <div className="min-w-0">
                <h3 className="display text-2xl">{selected.cardName}</h3>
                <p className="text-sm text-[#6d645b]">{printingLine(selected)}</p>
                <p className="mt-2 text-sm">{t.admin.listings.priceLine(uah(selected.askingPriceUAH), uah(selected.latestPriceUAH), percent(selected.priceChangePercent))}</p>
                <p className="text-sm text-[#5c534b]">{labelize(selected.condition)}{selected.isGraded ? ` · ${t.common.graded}` : ''} · {labelize(selected.status)}</p>
                <p className="text-sm text-[#5c534b]">{t.admin.listings.seller(selected.sellerName, selected.sellerSalesCount)}</p>
                <p className="text-xs text-[#6d645b]">{t.admin.listings.listedLine(filedAt(selected.listedAt), uah(selected.feeUAH), uah(selected.sellerNetProceedsUAH))}</p>
              </div>
            </div>
            <p className="mt-4 text-sm">
              <Link className="underline" to={`/market/${selected.listingId}`}>{t.common.openListing}</Link>
            </p>
            {selected.inspectionPhotos.length > 0 ? (
              <div className="mt-4 flex gap-2 overflow-x-auto">
                {selected.inspectionPhotos.map((photo) => (
                  <img key={photo} src={mediaUrl(photo)} alt="" className="h-28 w-20 shrink-0 rounded-xl object-cover" />
                ))}
              </div>
            ) : null}
            <label className="mt-4 block text-sm">
              {t.admin.listings.reasonLabel(selected.sellerName)}
              <textarea
                className="mt-1 w-full rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2 text-sm"
                rows={3}
                maxLength={1000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={t.admin.listings.reasonPlaceholder}
              />
            </label>
            <button
              type="button"
              className="mt-2 rounded-full bg-[#9c3d2f] px-3 py-1 text-sm text-white disabled:opacity-40"
              disabled={reason.trim().length < 10}
              onClick={() => void onRemove(selected.listingId, reason.trim()).then(() => setReason(''))}
            >
              {t.admin.listings.remove}
            </button>
            {reason.trim().length < 10 ? <span className="ml-2 text-xs text-[#6d645b]">{t.admin.listings.min10}</span> : null}
          </article>
        </div>
      ) : null}
    </section>
  );
}
