import { useEffect, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, errorMessage } from '../api/client';
import { useI18n } from '../i18n';
import { percent, shortDate, uah, uahAxis } from '../lib/format';
import type { ApiSuccess, PortfolioHistory } from '../types';

const RANGES = [7, 30, 90] as const;

/** Actual binder value per day: cards count from the day they were added. `refreshKey` reloads it after the binder changes. */
export function PortfolioValueChart({ refreshKey }: { refreshKey: number }) {
  const { t } = useI18n();
  const [days, setDays] = useState<number>(30);
  const [history, setHistory] = useState<PortfolioHistory | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    api.get<ApiSuccess<PortfolioHistory>>('/api/portfolio/history', { params: { days } })
      .then((response) => { if (active) setHistory(response.data.data); })
      .catch((loadError) => { if (active) setError(errorMessage(loadError)); });
    return () => { active = false; };
  }, [days, refreshKey]);

  const up = (history?.changeUAH ?? 0) >= 0;
  const color = up ? '#1d6b58' : '#9c3d2f';
  const data = (history?.points ?? []).map((point) => ({ day: shortDate(point.date), value: point.valueUAH }));
  const values = data.map((row) => row.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.35, max * 0.01, 1);

  return (
    <section className="mt-6 rounded-3xl border border-[#1c1915]/10 bg-white/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="display text-2xl">{t.valueChart.title}</h2>
          {history && history.endValueUAH > 0 ? (
            <>
              <p className="mt-1 text-sm" style={{ color }}>
                {t.valueChart.change(up, uah(history.changeUAH), t.valueChart.ranges[days])}
              </p>
              {history.marketChangePercent != null && history.marketChangeUAH != null ? (
                <p className="text-sm text-[#5c534b]">
                  {t.valueChart.market(`${history.marketChangeUAH >= 0 ? '+' : ''}${uah(history.marketChangeUAH)}`, percent(history.marketChangePercent))}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t.valueChart.rangeAria}>
          {RANGES.map((range) => (
            <button
              key={range}
              type="button"
              role="tab"
              aria-selected={days === range}
              className={`rounded-full px-4 py-2 text-sm ${days === range ? 'bg-[#1c1915] text-white' : 'border border-[#1c1915]/15 bg-white'}`}
              onClick={() => setDays(range)}
            >
              {t.valueChart.ranges[range]}
            </button>
          ))}
        </div>
      </div>
      {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
      {history && data.length > 0 && max > 0 ? (
        <div className="mt-3 h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 12, right: 12, left: 4, bottom: 4 }}>
              <defs>
                <linearGradient id="portfolioFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.25} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="day" tick={{ fill: '#6d645b', fontSize: 12 }} axisLine={false} tickLine={false} tickMargin={10} padding={{ left: 20, right: 20 }} interval="preserveStartEnd" minTickGap={36} />
              <YAxis tick={{ fill: '#6d645b', fontSize: 12 }} axisLine={false} tickLine={false} width={96} tickMargin={8} domain={[Math.max(0, min - pad), max + pad]} tickFormatter={(value) => uahAxis(Number(value))} />
              <Tooltip formatter={(value) => uah(Number(value))} labelStyle={{ color: '#1c1915' }} />
              <Area type="monotone" dataKey="value" stroke={color} strokeWidth={2.4} fill="url(#portfolioFill)" dot={data.length <= 8 ? { r: 3, fill: '#1c1915' } : false} activeDot={{ r: 4, fill: '#1c1915' }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : history ? (
        <p className="mt-3 text-sm text-[#6d645b]">{t.valueChart.empty}</p>
      ) : null}
      <p className="mt-2 text-xs text-[#6d645b]">
        {t.valueChart.footnote}
        {history?.usesEstimatedPrices ? ` ${t.valueChart.estimatedNote}` : ''}
      </p>
    </section>
  );
}
