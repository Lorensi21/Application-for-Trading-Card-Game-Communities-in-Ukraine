import { useState } from 'react';
import { useI18n } from '../i18n';
import type { PricePoint } from '../types';
import { CardChart } from './CardChart';

const TRENDS = [
  { id: 'week', days: 7 },
  { id: 'month', days: 30 },
  { id: 'quarter', days: 90 },
] as const;

/** A card's market price over the last week, month or three months, with tabs to switch between them. */
export function PriceTrendPanel({ points, className = '' }: { points: PricePoint[]; className?: string }) {
  const { t } = useI18n();
  const [trend, setTrend] = useState<(typeof TRENDS)[number]['id']>('week');
  return (
    <div className={`rounded-3xl border border-[#1c1915]/10 bg-white/80 p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="display text-2xl">{t.card.trends[trend].label}</h2>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t.card.trendAria}>
          {TRENDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={trend === item.id}
              className={`rounded-full px-4 py-2 text-sm ${trend === item.id ? 'bg-[#1c1915] text-white' : 'border border-[#1c1915]/15 bg-white'}`}
              onClick={() => setTrend(item.id)}
            >
              {t.card.trends[item.id].short}
            </button>
          ))}
        </div>
      </div>
      <CardChart points={points.slice(0, TRENDS.find((item) => item.id === trend)?.days ?? 7)} />
    </div>
  );
}
