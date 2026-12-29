import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS } from '../chartTheme';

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

/** Principal owed over time (recorded, month ends). */
export function PrincipalTrend({ points, color, locale, currency, money, hidden }: { points: Array<{ label: string; owed: number | null }>; color: string; locale: string; currency: string; money: (c: number) => string; hidden: boolean }) {
  const id = `pt-${color.replace(/[^a-z0-9]/gi, '')}`;
  return (
    <div className="h-44" role="img" aria-label="Principal owed at the end of each month">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={hidden ? 8 : 56} tickFormatter={hidden ? () => '' : compact(locale, currency)} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => [money(Number(v)), 'Principal owed']} />
          <Area type="monotone" dataKey="owed" stroke={color} strokeWidth={2} fill={`url(#${id})`} connectNulls={false} isAnimationActive />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Payments per month, stacked principal / interest / fees, with unsplit payments separate. */
export function PaymentsByMonth({
  rows,
  locale,
  currency,
  money,
  hidden,
}: {
  rows: Array<{ label: string; principal: number; interest: number; fees: number; unsplit: number }>;
  locale: string;
  currency: string;
  money: (c: number) => string;
  hidden: boolean;
}) {
  const names: Record<string, string> = { principal: 'Principal', interest: 'Interest', fees: 'Fees', unsplit: 'Split not recorded' };
  return (
    <div className="h-44" role="img" aria-label="Loan payments each month, split into principal, interest and fees">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={hidden ? 8 : 56} tickFormatter={hidden ? () => '' : compact(locale, currency)} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [money(Number(v)), names[String(n)] ?? String(n)]} cursor={{ fill: 'var(--color-rule)', opacity: 0.4 }} />
          <Bar dataKey="principal" stackId="p" fill="var(--color-brand)" radius={[0, 0, 0, 0]} />
          <Bar dataKey="interest" stackId="p" fill="var(--color-amber)" />
          <Bar dataKey="fees" stackId="p" fill="var(--color-over)" />
          <Bar dataKey="unsplit" stackId="p" fill="var(--color-faint)" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Two estimated balance paths over time: the current plan and a what-if. */
export function ScenarioChart({
  base,
  scenario,
  locale,
  currency,
  money,
  hidden,
}: {
  base: Array<{ date: string; balance: number }>;
  scenario: Array<{ date: string; balance: number }>;
  locale: string;
  currency: string;
  money: (c: number) => string;
  hidden: boolean;
}) {
  const map = new Map<string, { date: string; current?: number; whatIf?: number }>();
  for (const r of base) map.set(r.date, { ...(map.get(r.date) ?? { date: r.date }), current: r.balance });
  for (const r of scenario) map.set(r.date, { ...(map.get(r.date) ?? { date: r.date }), whatIf: r.balance });
  const data = [...map.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ ...d, label: d.date.slice(0, 7) }));
  return (
    <div className="h-52" role="img" aria-label="Estimated principal over time, current plan compared with the what-if">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={hidden ? 8 : 56} tickFormatter={hidden ? () => '' : compact(locale, currency)} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [money(Number(v)), n === 'current' ? 'Current plan' : 'What if']} />
          <Line type="monotone" dataKey="current" stroke="var(--color-faint)" strokeWidth={2} dot={false} connectNulls />
          <Line type="monotone" dataKey="whatIf" stroke="var(--color-brand)" strokeWidth={2.5} dot={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Rate history as a step line. */
export function RateChart({ points, today }: { points: Array<{ date: string; rate: number }>; today?: string }) {
  const data = points.map((p) => ({ ...p, label: p.date.slice(0, 7) }));
  // Carry the current rate to today so the last step has a length.
  const last = points[points.length - 1];
  if (last && today && today > last.date) data.push({ date: today, rate: last.rate, label: today.slice(0, 7) });
  const rates = points.map((p) => p.rate);
  const lo = Math.floor(Math.min(...rates) - 0.5);
  const hi = Math.ceil(Math.max(...rates) + 0.5);
  return (
    <div className="h-36" role="img" aria-label="Interest rate history">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={48} tickFormatter={(v) => `${Number(Number(v).toFixed(2))}%`} domain={[lo, hi]} tickCount={Math.min(6, hi - lo + 1)} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v}%`, 'Rate']} />
          <Line type="stepAfter" dataKey="rate" stroke="var(--color-accent)" strokeWidth={2.5} dot={{ r: 3 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
