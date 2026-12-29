import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS } from '../chartTheme';

/** Charts of recorded cash only: money put in and taken out. No prices, valuations or returns. */

const compact = (locale: string, currency: string) => (v: number) => {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(v / 100);
  } catch {
    return String(Math.round(v / 100));
  }
};

const tooltipStyle = {
  background: 'var(--color-raised)',
  border: '1px solid var(--color-rule)',
  borderRadius: 12,
  fontSize: 12,
  color: 'var(--color-ink)',
};

interface Common {
  locale: string;
  currency: string;
  money: (c: number) => string;
  hidden: boolean;
}

/** Net contributions to date at each month end. */
export function CumulativeChart({ rows, locale, currency, money, hidden }: Common & { rows: Array<{ label: string; cumulative: number }> }) {
  return (
    <div className="h-48" role="img" aria-label={`Net contributions to date in ${currency}, recorded`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="inv-cum" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-brand)" stopOpacity={0.35} />
              <stop offset="100%" stopColor="var(--color-brand)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={hidden ? 8 : 56} tickFormatter={hidden ? () => '' : compact(locale, currency)} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => [money(Number(v)), 'Net contributed to date']} />
          <Area type="monotone" dataKey="cumulative" stroke="var(--color-brand)" strokeWidth={2} fill="url(#inv-cum)" isAnimationActive />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Money put in each month (yours and from others, stacked) beside money withdrawn. */
export function MonthlyChart({ rows, locale, currency, money, hidden }: Common & { rows: Array<{ label: string; yours: number; fromOthers: number; withdrawn: number }> }) {
  const names: Record<string, string> = { yours: 'Put in by you', fromOthers: 'Put in by others', withdrawn: 'Withdrawn' };
  return (
    <div className="h-48" role="img" aria-label={`Money put in and withdrawn each month in ${currency}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={hidden ? 8 : 56} tickFormatter={hidden ? () => '' : compact(locale, currency)} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [money(Number(v)), names[String(n)] ?? String(n)]} cursor={{ fill: 'var(--color-rule)', opacity: 0.4 }} />
          <Bar dataKey="yours" stackId="in" fill="var(--color-brand)" />
          <Bar dataKey="fromOthers" stackId="in" fill="var(--color-accent)" radius={[4, 4, 0, 0]} />
          <Bar dataKey="withdrawn" fill="var(--color-amber)" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
