import { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Link } from '../components/Link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_SETTINGS } from '../lib/db';
import { accountStatusesFrom, availableCurrencies, goalAllocations, incomeRows, live, REPORT_RANGES, spendingRows, trendBuckets, type ReportRange } from '../lib/selectors';
import { SavingsReport } from '../components/SavingsReport';
import { accountBalances, buildMovements } from '../lib/accounting';
import { summarizeLoans } from '../lib/loans';
import { LoanReport } from '../components/loans/LoanReport';
import { InvestmentReport } from '../components/investments/InvestmentReport';
import { formatMoney, shortDate, shortMonthLabel, todayISO } from '../lib/money';
import { SpendingTrend } from '../components/SpendingTrend';
import { IncomeTrend } from '../components/IncomeTrend';
import { CashFlowChart } from '../components/CashFlowChart';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { SpatialCard } from '../components/ui/SpatialCard';
import { AnimatedNumber } from '../components/ui/AnimatedNumber';
import type { PageProps } from './registry';

const RANGE_KEY = 'ft.reportsRange';

/**
 * Charts over time, on their own page. One range picker drives everything
 * on it, scoped to the same currency lens as the dashboard. The totals and
 * the cash-flow curve are sums of the exact same buckets the stacked charts
 * draw, so all three always agree.
 */
export function Reports({ onChanged, hideBalances }: PageProps) {
  const [range, setRange] = useState<ReportRange>(() => (localStorage.getItem(RANGE_KEY) as ReportRange | null) ?? '12m');
  const [currencyLens, setCurrencyLens] = useState(() => localStorage.getItem('ft.currencyLens') ?? '');

  function setAndPersistRange(r: ReportRange) {
    setRange(r);
    localStorage.setItem(RANGE_KEY, r);
  }

  const data = useLiveQuery(async () => {
    const [accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries, loans, loanEvents, investmentPlatforms, investmentTypes, investmentActivities, savingsGoals, settings] = await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
      db.incomeCategories.toArray(),
      db.expenses.toArray(),
      db.incomes.toArray(),
      db.transfers.toArray(),
      db.recurringEntries.toArray(),
      db.loans.toArray(),
      db.loanEvents.toArray(),
      db.investmentPlatforms.toArray(),
      db.investmentTypes.toArray(),
      db.investmentActivities.toArray(),
      db.savingsGoals.toArray(),
      db.settings.get('settings'),
    ]);
    return { accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries, loans, loanEvents, investmentPlatforms, investmentTypes, investmentActivities, savingsGoals, settings: settings ?? DEFAULT_SETTINGS };
  }, []);

  if (!data) {
    return (
      <div className="mx-auto max-w-[1100px] px-4 pt-6 sm:px-6" aria-busy="true" aria-label="Loading">
        <div className="skeleton mb-5 h-24" />
        <div className="skeleton h-72" />
      </div>
    );
  }

  const { settings } = data;
  const { locale } = settings;
  const liveCategories = live(data.categories).sort((a, b) => a.order - b.order);
  const liveIncomeCategories = live(data.incomeCategories).sort((a, b) => a.order - b.order);
  const currencies = availableCurrencies(data.accounts, settings.currency);
  const currency = currencies.includes(currencyLens) ? currencyLens : settings.currency;

  const today = todayISO();
  // Same accounting rules as the dashboard: earned income only, spending net of refunds.
  const movements = buildMovements(data, settings.currency);
  const spendRows = spendingRows(movements, currency);
  const earnRows = incomeRows(movements, currency);
  const spend = trendBuckets(spendRows, range, today, () => 'total');
  const earn = trendBuckets(earnRows, range, today, () => 'total');
  const key = spend.granularity === 'day' ? 'date' : 'month';
  const flow = spend.data.map((row, i) => ({
    bucket: String(row[key]),
    Spending: Number(row.total ?? 0),
    Income: Number(earn.data[i]?.total ?? 0),
  }));
  // Bucket values are dollars (as the charts use them); totals go back to integer cents.
  const totalSpend = Math.round(flow.reduce((t, r) => t + r.Spending, 0) * 100);
  const totalIncome = Math.round(flow.reduce((t, r) => t + r.Income, 0) * 100);
  const tickFormatter = (v: string) => (spend.granularity === 'day' ? shortDate(v, locale) : shortMonthLabel(v, locale));
  const rangeLabel = REPORT_RANGES.find((r) => r.key === range)?.label ?? range;
  const loanSummaries = summarizeLoans(data, today);
  const loanMonths = range === '6m' ? 6 : range === 'year' ? Number(today.slice(5, 7)) : 12;
  // The exact span the charts and totals cover, so the period is never ambiguous.
  const first = spend.data[0]?.[key];
  const last = spend.data[spend.data.length - 1]?.[key];
  const fmtBucket = (v: unknown) => (spend.granularity === 'day' ? shortDate(String(v), locale) : shortMonthLabel(String(v), locale));
  const periodText = first && last ? (first === last ? fmtBucket(first) : `${fmtBucket(first)} to ${fmtBucket(last)}`) : rangeLabel;
  // Same "To savings" rule as the dashboard, over the same buckets as the charts.
  const savingRows = movements.filter((mv) => mv.currency === currency && mv.savings !== 0).map((mv) => ({ date: mv.date, amount: mv.savings, deleted: false }));
  const savedInPeriod = Math.round(trendBuckets(savingRows, range, today, () => 'total').data.reduce((t, r) => t + Number(r.total ?? 0), 0) * 100);
  const liveGoals = live(data.savingsGoals).sort((a, b) => a.order - b.order);
  const goalShares = goalAllocations(liveGoals, accountStatusesFrom(data.accounts, movements));

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-6 pt-4 sm:px-6">
      <div className="intro-rise mb-6 flex flex-wrap items-end justify-between gap-4" style={{ ['--i' as string]: 0 }}>
        <div>
          <div className="eyebrow mb-2">Analytics · {currency} · {periodText}</div>
          <h1 className="font-display text-[34px] font-semibold leading-none tracking-[-0.035em] text-ink sm:text-[42px]">Reports</h1>
          <p className="mt-2 max-w-[56ch] text-[13.5px] text-faint">Earned income and spending over time, after refunds. Transfers and card payments are left out. Reports use your selected currency.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/review" className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px]">
            <ClipboardCheck size={14} aria-hidden="true" /> Monthly review
          </Link>
          <SegmentedControl ariaLabel="Report range" size="xs" options={REPORT_RANGES.map((r) => ({ value: r.key, label: r.label }))} value={range} onChange={setAndPersistRange} />
          {currencies.length > 1 && (
            <SegmentedControl
              ariaLabel="Currency"
              size="xs"
              options={currencies.map((c) => ({ value: c, label: c }))}
              value={currency}
              onChange={(c) => {
                setCurrencyLens(c);
                localStorage.setItem('ft.currencyLens', c);
              }}
            />
          )}
        </div>
      </div>

      <div className="intro-rise mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3" style={{ ['--i' as string]: 1 }}>
        {[
          { label: `Income · ${rangeLabel}`, value: totalIncome, tone: 'text-under', signed: false },
          { label: `Spending · ${rangeLabel}`, value: totalSpend, tone: 'text-ink', signed: false },
          { label: `Income − spending · ${rangeLabel}`, value: totalIncome - totalSpend, tone: totalIncome - totalSpend < 0 ? 'text-over' : 'text-ink', signed: true },
        ].map((t, i) => (
          <SpatialCard key={t.label} tilt={3} className="p-5">
            <div className="eyebrow">{t.label}</div>
            <AnimatedNumber
              value={t.value}
              resetKey={`${currency}-${range}`}
              hidden={hideBalances}
              delay={150 + i * 80}
              format={(c) => formatMoney(c, { currency, locale, signed: t.signed })}
              className={`figure mt-3 block text-[28px] ${t.tone}`}
            />
          </SpatialCard>
        ))}
      </div>

      <div className="intro-rise" style={{ ['--i' as string]: 2 }}>
        <CashFlowChart
          data={flow}
          dateKey="bucket"
          tickFormatter={tickFormatter}
          currency={currency}
          locale={locale}
          hideBalances={hideBalances}
          animationKey={`${range}-${currency}`}
        />
      </div>

      <div className="intro-rise grid gap-x-5 lg:grid-cols-2" style={{ ['--i' as string]: 3 }}>
        <SpendingTrend
          rows={spendRows}
          categories={liveCategories}
          currency={currency}
          range={range}
          settings={settings}
          hideBalances={hideBalances}
        />
        <IncomeTrend
          rows={earnRows}
          categories={liveCategories}
          incomeCategories={liveIncomeCategories}
          currency={currency}
          range={range}
          settings={settings}
          onChanged={onChanged}
          hideBalances={hideBalances}
        />
      </div>

      <div className="intro-rise" style={{ ['--i' as string]: 4 }}>
        <InvestmentReport data={data} currency={currency} months={loanMonths} today={today} locale={locale} hidden={hideBalances} />
        <LoanReport
          summaries={loanSummaries}
          accounts={data.accounts}
          balances={accountBalances(data.accounts, movements)}
          currency={currency}
          months={loanMonths}
          today={today}
          locale={locale}
          hidden={hideBalances}
        />
        <SavingsReport
          saved={savedInPeriod}
          periodLabel={rangeLabel}
          goals={liveGoals}
          allocations={goalShares}
          accounts={data.accounts}
          currency={currency}
          locale={locale}
          hidden={hideBalances}
        />
      </div>
    </div>
  );
}
