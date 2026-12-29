import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, ArrowDownRight, ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, FileDown, History, Minus, SkipForward } from 'lucide-react';
import { db, DEFAULT_SETTINGS } from '../lib/db';
import { availableCurrencies } from '../lib/selectors';
import { buildMovements } from '../lib/accounting';
import { currentMonth, formatMoney, HIDDEN_AMOUNT, monthLabel, shiftMonth, shortDate, todayISO } from '../lib/money';
import { buildMonthlyReview, renderObservation, type MonthlyReview, type Observation } from '../lib/review';
import { iconFor } from '../lib/icons';
import { dispatchCommand } from '../lib/commands';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { CardHeader, EmptyState, SpatialCard } from '../components/ui/SpatialCard';
import type { PageProps } from './registry';
import type { Cents } from '../types';

const ExportPdfDialog = lazy(() => import('../components/ExportPdfDialog').then((m) => ({ default: m.ExportPdfDialog })));

function initialMonth(): string {
  const q = new URLSearchParams(window.location.search).get('month');
  return q && /^\d{4}-\d{2}$/.test(q) && q <= currentMonth() ? q : currentMonth();
}

/**
 * One month at a glance: the same figures as the dashboard, compared with
 * the month before, plus plain observations (lib/review.ts). Works for any
 * past month and each currency; an unfinished month says so.
 */
export function Review({ hideBalances, userLabel }: PageProps) {
  const [month, setMonth] = useState(initialMonth);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [currencyLens, setCurrencyLens] = useState(() => localStorage.getItem('ft.currencyLens') ?? '');

  const data = useLiveQuery(async () => {
    const [accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries, loans, loanEvents, investmentPlatforms, investmentTypes, investmentActivities, settings] = await Promise.all([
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
      db.settings.get('settings'),
    ]);
    return { accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries, loans, loanEvents, investmentPlatforms, investmentTypes, investmentActivities, settings: settings ?? DEFAULT_SETTINGS };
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
  const currencies = availableCurrencies(data.accounts, settings.currency);
  const currency = currencies.includes(currencyLens) ? currencyLens : settings.currency;
  const movements = buildMovements(data, settings.currency);
  const review = buildMonthlyReview(data, movements, month, currency, todayISO());
  const money = (c: Cents, signed = false) => (hideBalances ? HIDDEN_AMOUNT : formatMoney(c, { currency, locale, signed }));
  const isCurrent = month === currentMonth();
  const hasAnything = review.totals.income !== 0 || review.breakdown.gross !== 0 || review.totals.cashIn !== 0 || review.totals.cashOut !== 0;

  function setMonthAndUrl(next: string) {
    setMonth(next);
    const url = new URL(window.location.href);
    url.searchParams.set('month', next);
    history.replaceState(null, '', url.pathname + url.search);
  }

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-6 pt-4 sm:px-6">
      <div className="intro-rise mb-6 flex flex-wrap items-end justify-between gap-4" style={{ ['--i' as string]: 0 }}>
        <div>
          <div className="eyebrow mb-2">Monthly review · {currency}</div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setMonthAndUrl(shiftMonth(month, -1))} aria-label="Previous month" className="btn-glass flex h-9 w-9 items-center justify-center rounded-full">
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <h1 className="font-display text-[30px] font-semibold leading-none tracking-[-0.035em] text-ink sm:text-[38px]">{monthLabel(month, locale)}</h1>
            <button
              type="button"
              onClick={() => setMonthAndUrl(shiftMonth(month, 1))}
              disabled={isCurrent}
              aria-label="Next month"
              className="btn-glass flex h-9 w-9 items-center justify-center rounded-full disabled:opacity-40"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          <p className="mt-2 text-[13px] text-faint">
            {review.complete
              ? 'Complete month, compared with the month before.'
              : `In progress: day ${review.daysElapsed} of ${review.daysInMonth}. Figures will change until the month ends.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <button type="button" onClick={() => setPdfOpen(true)} className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px]">
            <FileDown size={14} aria-hidden="true" /> Export PDF
          </button>
        </div>
      </div>
      {pdfOpen && (
        <Suspense fallback={null}>
          <ExportPdfDialog initialMonth={month} initialCurrency={currency} hideBalances={!!hideBalances} userLabel={userLabel} onClose={() => setPdfOpen(false)} />
        </Suspense>
      )}

      {!hasAnything ? (
        <SpatialCard className="p-6">
          <EmptyState icon={<CircleDashed size={18} />}>Nothing recorded in {currency} for {monthLabel(month, locale)}.</EmptyState>
        </SpatialCard>
      ) : (
        <>
          <Totals review={review} money={money} />
          <div className="intro-rise mt-4 grid gap-4 lg:grid-cols-5" style={{ ['--i' as string]: 2 }}>
            <SpatialCard className="p-5 lg:col-span-3" aria-labelledby="obs-title">
              <CardHeader id="obs-title" title="What stood out" eyebrow={review.complete ? undefined : 'So far'} />
              {review.observations.length === 0 ? (
                <p className="mt-3 text-[13px] text-faint">Nothing unusual this month.</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {review.observations.map((o, i) => (
                    <ObservationRow key={i} o={o} format={(c) => money(c)} />
                  ))}
                </ul>
              )}
            </SpatialCard>
            <SpatialCard className="p-5 lg:col-span-2" aria-labelledby="largest-title">
              <CardHeader id="largest-title" title="Largest expenses" />
              {review.largest.length === 0 ? (
                <p className="mt-3 text-[13px] text-faint">No expenses this month.</p>
              ) : (
                <ol className="mt-3 space-y-2 text-[13px]">
                  {review.largest.map((e) => (
                    <li key={e.id} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-muted" title={e.name}>
                        <span className="num mr-2 text-[11.5px] text-faint">{shortDate(e.date, locale)}</span>
                        {e.name}
                      </span>
                      <span className="num shrink-0 font-medium text-ink">{money(e.amount)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </SpatialCard>
          </div>

          <SpatialCard className="intro-rise mt-4 p-5" style={{ ['--i' as string]: 3 }} aria-labelledby="budget-title">
            <CardHeader id="budget-title" title="Budgets and categories" eyebrow="Compared with last month" />
            <BudgetTable review={review} money={money} />
          </SpatialCard>

          <div className="intro-rise mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2" style={{ ['--i' as string]: 4 }}>
            <SpatialCard className="p-5" aria-labelledby="recurring-title">
              <CardHeader id="recurring-title" title="Recurring this month" />
              {review.recurring.length === 0 ? (
                <p className="mt-3 text-[13px] text-faint">No recurring entries fall in this month.</p>
              ) : (
                <ul className="mt-3 space-y-1.5 text-[13px]">
                  {review.recurring.map(({ entry, dueDate, state }) => {
                    const Icon = iconFor(entry.icon);
                    return (
                      <li key={`${entry.id}-${dueDate}`} className="flex items-center gap-2.5">
                        <Icon size={15} style={{ color: entry.color }} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate text-muted" title={entry.name}>{entry.name}</span>
                        <span className="num text-[11.5px] text-faint">{shortDate(dueDate, locale)}</span>
                        <StateBadge state={state} due={dueDate < todayISO()} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </SpatialCard>
            <SpatialCard className="p-5" aria-labelledby="attention-title">
              <CardHeader
                id="attention-title"
                title="Needs attention"
                action={
                  review.uncategorized.length + review.needsReview.length > 0 ? (
                    <button type="button" onClick={() => dispatchCommand({ type: 'history' })} className="btn-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px]">
                      <History size={13} aria-hidden="true" /> Open full history
                    </button>
                  ) : undefined
                }
              />
              {review.uncategorized.length + review.needsReview.length === 0 ? (
                <p className="mt-3 flex items-center gap-2 text-[13px] text-faint">
                  <CheckCircle2 size={15} className="text-under" aria-hidden="true" /> Every expense has a category, and nothing looks misclassified.
                </p>
              ) : (
                <ul className="mt-3 space-y-2 text-[13px]">
                  {[...review.uncategorized, ...review.needsReview].map((r) => (
                    <li key={`${r.table}:${r.id}`} className="flex items-start gap-2.5">
                      <AlertCircle size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ink" title={r.name}>{r.name}</span>
                        <span className="block text-[11.5px] text-faint">
                          {shortDate(r.date, locale)} · {r.reason}
                        </span>
                      </span>
                      <span className="num shrink-0 text-muted">{money(r.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </SpatialCard>
          </div>
        </>
      )}
    </div>
  );
}

function Totals({ review, money }: { review: MonthlyReview; money: (c: Cents, signed?: boolean) => string }) {
  const { totals: t, prev: p, breakdown } = review;
  const tiles: Array<{ label: string; value: Cents; prev: Cents; signed?: boolean; goodWhenUp: boolean | null; note?: ReactNode }> = [
    { label: 'Income', value: t.income, prev: p.income, goodWhenUp: true },
    {
      label: 'Net spending',
      value: t.spending,
      prev: p.spending,
      goodWhenUp: false,
      note: breakdown.credits > 0 ? `${money(breakdown.gross)} spent, ${money(breakdown.credits)} back` : undefined,
    },
    { label: 'Income − spending', value: t.net, prev: p.net, signed: true, goodWhenUp: true },
    { label: 'Net cash movement', value: t.netCash, prev: p.netCash, signed: true, goodWhenUp: true, note: 'Money in minus money out of bank and cash accounts' },
    { label: 'To savings', value: t.savings, prev: p.savings, goodWhenUp: true },
    { label: 'Debt payments', value: t.debtPayments, prev: p.debtPayments, goodWhenUp: null },
  ];
  return (
    <div className="intro-rise grid grid-cols-2 gap-3 md:grid-cols-3" style={{ ['--i' as string]: 1 }}>
      {tiles.map((tile) => (
        <SpatialCard key={tile.label} tilt={3} className="p-4">
          <div className="eyebrow">{tile.label}</div>
          <div className={`figure mt-2 text-[22px] sm:text-[26px] ${tile.signed && tile.value < 0 ? 'text-over' : 'text-ink'}`}>{money(tile.value, tile.signed)}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-faint">
            <Change value={tile.value} prev={tile.prev} goodWhenUp={tile.goodWhenUp} money={money} signed={tile.signed} complete={review.complete} />
          </div>
          {tile.note && <p className="mt-1 text-[11.5px] text-faint">{tile.note}</p>}
        </SpatialCard>
      ))}
    </div>
  );
}

function Change({ value, prev, goodWhenUp, money, signed, complete }: { value: Cents; prev: Cents; goodWhenUp: boolean | null; money: (c: Cents, s?: boolean) => string; signed?: boolean; complete: boolean }) {
  const diff = value - prev;
  if (prev === 0 && value === 0) return <span>None either month</span>;
  const Icon = diff > 0 ? ArrowUpRight : diff < 0 ? ArrowDownRight : Minus;
  const good = goodWhenUp === null || diff === 0 ? null : (diff > 0) === goodWhenUp;
  return (
    <>
      <span className={`inline-flex items-center gap-0.5 ${good === null || !complete ? '' : good ? 'text-under' : 'text-over'}`}>
        <Icon size={12} aria-hidden="true" />
        <span className="num">{money(Math.abs(diff))}</span>
        <span className="sr-only">{diff > 0 ? 'more' : diff < 0 ? 'less' : 'no change'}</span>
      </span>
      <span>
        vs <span className="num">{money(prev, signed)}</span> last month
      </span>
    </>
  );
}

function ObservationRow({ o, format }: { o: Observation; format: (c: Cents) => string }) {
  const color = o.tone === 'good' ? 'bg-under' : o.tone === 'bad' ? 'bg-over' : 'bg-faint';
  return (
    <li className="flex items-start gap-2.5 text-[13.5px] text-muted">
      <span className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${color}`} aria-hidden="true" />
      <span>{renderObservation(o, format)}</span>
    </li>
  );
}

function StateBadge({ state, due }: { state: 'logged' | 'skipped' | 'open'; due: boolean }) {
  if (state === 'logged')
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-under-soft px-2 py-0.5 text-[11px] text-under">
        <CheckCircle2 size={11} aria-hidden="true" /> Logged
      </span>
    );
  if (state === 'skipped')
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-raised/70 px-2 py-0.5 text-[11px] text-muted">
        <SkipForward size={11} aria-hidden="true" /> Skipped
      </span>
    );
  return <span className={`rounded-full px-2 py-0.5 text-[11px] ${due ? 'bg-amber-soft text-amber' : 'bg-raised/70 text-faint'}`}>{due ? 'Not logged' : 'Upcoming'}</span>;
}

function BudgetTable({ review, money }: { review: MonthlyReview; money: (c: Cents, s?: boolean) => string }) {
  const rows = [...review.categories].sort((a, b) => (b.budget > 0 ? 1 : 0) - (a.budget > 0 ? 1 : 0) || b.spent - a.spent);
  if (rows.length === 0) return <p className="mt-3 text-[13px] text-faint">No category activity this month.</p>;
  return (
    // On phones the table scrolls sideways; tabIndex lets keyboard users scroll it too.
    <div className="mt-3 overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" tabIndex={0} role="region" aria-label="Budget by category">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead>
          <tr className="text-left text-[11.5px] text-faint">
            <th className="pb-2 font-medium">Category</th>
            <th className="pb-2 text-right font-medium">This month</th>
            <th className="pb-2 text-right font-medium">Last month</th>
            <th className="pb-2 text-right font-medium">Budget</th>
            <th className="w-[28%] pb-2 pl-4 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const Icon = iconFor(c.icon);
            const pct = c.budget > 0 ? Math.max(0, c.spent / c.budget) : 0;
            const barColor = c.state === 'over' ? 'var(--color-over)' : c.state === 'near' ? 'var(--color-amber)' : c.color;
            return (
              <tr key={c.id} className="border-t border-rule">
                <td className="py-2 pr-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon size={15} style={{ color: c.color }} aria-hidden="true" />
                    <span className="truncate text-ink" title={c.name}>{c.name}</span>
                    {c.kind !== 'spending' && <span className="rounded-full bg-raised/70 px-1.5 text-[10.5px] text-faint">{c.kind === 'debt' ? 'Debt' : 'Savings'}</span>}
                  </span>
                </td>
                <td className="num py-2 text-right text-ink">{money(c.spent)}</td>
                <td className="num py-2 text-right text-faint">{money(c.spentPrev)}</td>
                <td className="num py-2 text-right text-muted">{c.budget > 0 ? money(c.budget) : <span className="text-faint">None</span>}</td>
                <td className="py-2 pl-4">
                  {c.budget > 0 ? (
                    <span className="flex items-center gap-2">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-rule" aria-hidden="true">
                        <span className="block h-full rounded-full" style={{ width: `${Math.min(100, pct * 100)}%`, background: barColor }} />
                      </span>
                      <span className={`num w-24 text-right text-[11.5px] ${c.state === 'over' ? 'text-over' : 'text-faint'}`}>
                        {c.state === 'over' ? `${money(c.spent - c.budget)} over` : `${Math.round(pct * 100)}% used`}
                      </span>
                    </span>
                  ) : (
                    <span className="text-[11.5px] text-faint">No budget</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
