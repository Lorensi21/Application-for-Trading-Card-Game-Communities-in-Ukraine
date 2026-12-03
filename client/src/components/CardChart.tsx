import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '../i18n';
import { shortDate, uah, uahAxis } from '../lib/format';
import type { PricePoint } from '../types';

function priceDomain([dataMin, dataMax]: readonly [number, number]): [number, number] {
  const min = Number(dataMin);
  const max = Number(dataMax);
  const span = max - min;
  const pad = span === 0 ? Math.max(Math.abs(max) * 0.04, 0.5) : span * 0.45;
  return [Math.max(0, min - pad), max + pad];
}

export function CardChart({ points }: { points: PricePoint[] }) {
  const { t } = useI18n(); // also re-renders axis labels in the new locale
  const data = [...points].reverse().map((point) => ({
    day: shortDate(point.recordedAt),
    price: point.priceUAH,
  }));
  if (data.length === 0) return <p className="text-sm text-[#6d645b]">{t.card.noHistory}</p>;
  const widest = data.reduce((longest, row) => Math.max(longest, uahAxis(row.price).length), 8);
  const axisWidth = Math.min(168, Math.max(84, Math.ceil(widest * 8) + 12));
  const tickEvery = data.length <= 8 ? 0 : 'preserveStartEnd';
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 12, left: 4, bottom: 4 }}>
          <XAxis
            dataKey="day"
            tick={{ fill: '#6d645b', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickMargin={10}
            padding={{ left: 36, right: 20 }}
            interval={tickEvery}
            minTickGap={data.length <= 8 ? 8 : 36}
          />
          <YAxis
            tick={{ fill: '#6d645b', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={axisWidth}
            tickMargin={8}
            domain={priceDomain}
            tickFormatter={(value) => uahAxis(Number(value))}
          />
          <Tooltip formatter={(value) => uah(Number(value))} labelStyle={{ color: '#1c1915' }} />
          <Line type="monotone" dataKey="price" stroke="#9a6b2f" strokeWidth={2.4} dot={data.length <= 14 ? { r: 3, fill: '#1c1915' } : false} activeDot={{ r: 4, fill: '#1c1915' }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
