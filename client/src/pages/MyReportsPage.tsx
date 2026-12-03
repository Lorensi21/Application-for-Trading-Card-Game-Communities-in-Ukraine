import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { CardFace } from '../components/CardFace';
import { useI18n } from '../i18n';
import { dateTime, labelize, uah } from '../lib/format';
import type { ApiSuccess, Report } from '../types';

type Filter = 'all' | 'waiting' | 'answered';
type Sort = 'newest' | 'oldest' | 'recently_answered';

const time = (value: string | null) => (value ? new Date(value).getTime() : 0);

export function MyReportsPage() {
  const { t } = useI18n();
  const [reports, setReports] = useState<Report[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('newest');

  useEffect(() => {
    api.get<ApiSuccess<Report[]>>('/api/reports/mine')
      .then((response) => setReports(response.data.data))
      .catch((loadError) => setError(errorMessage(loadError)))
      .finally(() => setLoaded(true));
  }, []);

  const counts = {
    all: reports.length,
    waiting: reports.filter((report) => !report.isResolved).length,
    answered: reports.filter((report) => report.isResolved).length,
  };
  const visible = reports
    .filter((report) => (filter === 'all' ? true : filter === 'waiting' ? !report.isResolved : report.isResolved))
    .sort((a, b) => {
      if (sort === 'oldest') return time(a.createdAt) - time(b.createdAt);
      if (sort === 'recently_answered') return time(b.completedAt) - time(a.completedAt) || time(b.createdAt) - time(a.createdAt);
      return time(b.createdAt) - time(a.createdAt);
    });

  return (
    <div>
      <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{t.myReports.eyebrow}</p>
      <h1 className="display text-5xl">{t.myReports.title}</h1>
      <p className="mt-3 max-w-2xl text-sm text-[#5c534b]">{t.myReports.intro}</p>
      {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
      {reports.length > 0 ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label={t.myReports.filterAria}>
            {(['all', 'waiting', 'answered'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={filter === item}
                className={`rounded-full px-4 py-2 text-sm ${filter === item ? 'bg-[#1c1915] text-white' : 'border border-[#1c1915]/15 bg-white'}`}
                onClick={() => setFilter(item)}
              >
                {t.myReports.filters[item]} ({counts[item]})
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            {t.myReports.sortLabel}
            <select
              className="rounded-full border border-[#1c1915]/15 bg-white px-4 py-2"
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
            >
              {(['newest', 'oldest', 'recently_answered'] as const).map((item) => (
                <option key={item} value={item}>{t.myReports.sorts[item]}</option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      <div className="mt-4 space-y-4">
        {loaded && reports.length === 0 && !error ? <p className="text-sm text-[#6d645b]">{t.myReports.empty}</p> : null}
        {reports.length > 0 && visible.length === 0 ? <p className="text-sm text-[#6d645b]">{t.myReports.noneInView}</p> : null}
        {visible.map((report) => (
          <article key={report.reportId} className="grid gap-4 rounded-3xl border border-[#1c1915]/10 bg-white/80 p-4 sm:grid-cols-[96px_minmax(0,1fr)]">
            <CardFace src={report.baseImageUrl} alt={report.cardName} />
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-[#9a6b2f]">{report.isResolved ? t.myReports.answered : t.myReports.waiting} · {labelize(report.reason)}</p>
              <p className="text-xs text-[#6d645b]">
                {t.myReports.filed(dateTime(report.createdAt))}
                {report.completedAt ? ` · ${t.myReports.answeredAt(dateTime(report.completedAt))}` : ''}
              </p>
              <h2 className="display text-2xl">
                <Link className="underline" to={`/market/${report.listingId}`}>{report.cardName}</Link>
              </h2>
              <p className="text-sm text-[#6d645b]">{uah(report.askingPriceUAH)} · @{report.sellerName} · {t.myReports.listingStatus(labelize(report.listingStatus))}</p>
              <p className="mt-2 text-sm leading-6">{report.description}</p>
              {report.adminResponse ? (
                <p className="mt-3 rounded-2xl bg-[#f7f3ec] px-3 py-2 text-sm leading-6">{t.myReports.fromDesk} {report.adminResponse}</p>
              ) : (
                <p className="mt-3 text-sm text-[#6d645b]">{t.myReports.notAnswered}</p>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
