import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { HIDDEN_AMOUNT } from '../lib/money';
import { AXIS, chartTooltip } from './chartTheme';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';
import { BarChart3 } from 'lucide-react';

/**
 * Income against spending over the selected range, as two smooth gradient
 * areas. The values are the same bucket totals the stacked charts below are
 * built from — this is just the summed view of them.
 */
export function CashFlowChart({
  data,
  dateKey,
  tickFormatter,
  currency,
  locale,
  hideBalances,
  animationKey,
}: {
  data: Array<{ bucket: string; Income: number; Spending: number }>;
  dateKey: 'bucket';
  tickFormatter: (v: string) => string;
  currency: string;
  locale: string;
  hideBalances?: boolean;
  /** Changing this replays the reveal (range or currency switched). */
  animationKey: string;
}) {
  const empty = data.every((d) => d.Income === 0 && d.Spending === 0);
  return (
    <SpatialCard aria-labelledby="cashflow-title" className="mb-5 p-5 sm:p-6">
      <CardHeader
        id="cashflow-title"
        eyebrow="Over time"
        title="Income vs spending"
        action={
          <span className="flex items-center gap-3 text-[11.5px] text-muted">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-under shadow-[0_0_8px_var(--color-under)]" aria-hidden="true" />
              Income
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]" aria-hidden="true" />
              Spending
            </span>
          </span>
        }
      />
      {empty ? (
        <EmptyState icon={<BarChart3 size={18} />}>No income or spending in this range yet.</EmptyState>
      ) : (
        <div className="mt-4" key={animationKey}>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={data} margin={{ left: 0, right: 8, top: 10, bottom: 0 }}>
              <defs>
                <linearGradient id="cf-income" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-under)" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="var(--color-under)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="cf-spend" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-accent)" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="var(--color-accent)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--color-rule)" vertical={false} strokeDasharray="3 5" />
              <XAxis dataKey={dateKey} tick={AXIS} axisLine={false} tickLine={false} tickFormatter={tickFormatter} minTickGap={16} />
              <YAxis tick={AXIS} axisLine={false} tickLine={false} width={52} tickFormatter={hideBalances ? () => HIDDEN_AMOUNT : undefined} />
              <Tooltip {...chartTooltip(currency, locale, hideBalances)} labelFormatter={(l) => tickFormatter(String(l))} />
              <Area type="monotone" dataKey="Income" stroke="var(--color-under)" strokeWidth={2.2} fill="url(#cf-income)" animationDuration={1300} animationEasing="ease-out" activeDot={{ r: 5, strokeWidth: 0 }} />
              <Area type="monotone" dataKey="Spending" stroke="var(--color-accent)" strokeWidth={2.2} fill="url(#cf-spend)" animationDuration={1300} animationBegin={150} animationEasing="ease-out" activeDot={{ r: 5, strokeWidth: 0 }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </SpatialCard>
  );
}
