import { useMemo } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import type { ISODate } from '../../types';
import { figuresByCurrency, liveActivities, monthlySeries, type InvestmentData } from '../../lib/investments';
import { dispatchCommand } from '../../lib/commands';
import { formatMoney, HIDDEN_AMOUNT, shiftMonth, shortMonthLabel } from '../../lib/money';
import { CardHeader, SpatialCard } from '../ui/SpatialCard';
import { MonthlyChart } from './InvestmentCharts';
import { BarList, makeMoney, RECORDED_NOTE, Stat } from './shared';

/**
 * Investments on the Reports page, in one currency: money put in and taken
 * out over the period, by month and by platform. Recorded cash only, never
 * market value; amounts in other currencies are never added in.
 */
export function InvestmentReport({ data, currency, months: count, today, locale, hidden }: { data: InvestmentData; currency: string; months: number; today: ISODate; locale: string; hidden: boolean }) {
  const acts = useMemo(() => liveActivities(data), [data]);
  if (!acts.length) return null;
  const months = Array.from({ length: count }, (_, i) => shiftMonth(today.slice(0, 7), i - (count - 1)));
  const from = `${months[0]}-01`;
  const inRange = acts.filter((a) => a.currency === currency && a.date >= from && a.date <= today);
  const f = figuresByCurrency(inRange).get(currency);
  const m = (c: number) => (hidden ? HIDDEN_AMOUNT : formatMoney(c, { currency, locale }));
  const series = monthlySeries(acts, currency, months).map((r) => ({ ...r, label: shortMonthLabel(r.month, locale) }));
  const byPlatform = data.investmentPlatforms
    .filter((p) => !p.deleted && p.currency === currency)
    .map((p) => ({ key: p.id, label: p.name, color: p.color, icon: p.icon, amount: figuresByCurrency(inRange.filter((a) => a.platformId === p.id)).get(currency)?.putIn ?? 0 }))
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const others = [...new Set(acts.map((a) => a.currency))].filter((c) => c !== currency);
  return (
    <SpatialCard aria-labelledby="investment-report-title" className="mt-5 p-5 sm:p-6">
      <CardHeader
        id="investment-report-title"
        eyebrow={`Investments · ${currency}`}
        title="Investment contributions"
        action={
          <button type="button" className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]" onClick={() => dispatchCommand({ type: 'investment', action: 'all' })}>
            <ChartNoAxesCombined size={13} aria-hidden="true" /> All investments
          </button>
        }
      />
      <p className="mt-1 text-[12px] text-faint">{RECORDED_NOTE}</p>
      {!f ? (
        <p className="mt-3 text-[13px] text-faint">Nothing recorded in {currency} in this period.{others.length ? ` Switch the currency above to see ${others.join(', ')}.` : ''}</p>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Money put in" value={m(f.putIn)} />
            <Stat label="From others" value={m(f.fromOthers)} hint="Employer matches and other contributions." />
            <Stat label="Withdrawn" value={m(f.withdrawn)} hint="Not income." />
            <Stat label="Net contributions" value={m(f.net)} hint="Put in minus withdrawn. Not market value." />
          </dl>
          <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
            <MonthlyChart rows={series} locale={locale} currency={currency} money={m} hidden={hidden} />
            <div>
              <h3 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">Put in by platform</h3>
              <BarList rows={byPlatform} money={makeMoney(locale, hidden)} currency={currency} />
            </div>
          </div>
        </>
      )}
    </SpatialCard>
  );
}
