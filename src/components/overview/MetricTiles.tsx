import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import type { MonthSummary } from '../../lib/selectors';
import { formatMoney, HIDDEN_AMOUNT, monthProgress, shortMonthLabel } from '../../lib/money';
import type { ISOMonth } from '../../types';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { ProgressRing } from '../ui/ProgressRing';
import { Sparkline } from '../ui/Sparkline';
import { SpatialCard } from '../ui/SpatialCard';
import { InfoTip } from '../ui/InfoTip';
import { compareToPrevious } from '../../lib/compare';

export interface Fmt {
  currency: string;
  locale: string;
  hidden: boolean;
}

/**
 * Month-over-month change as a chip (lib/compare.ts decides the form). A
 * percentage when it means something; otherwise the amount of change, which
 * is hidden along with every other figure when balances are hidden.
 * `goodWhenUp` decides the color: rising income is good, rising spending isn't.
 */
function DeltaChip({ current, previous, goodWhenUp, fmt }: { current: number; previous: number; goodWhenUp: boolean; fmt: Fmt }) {
  const c = compareToPrevious(current, previous);
  if (c.mode === 'none') return <span className="text-[11.5px] text-faint">No activity either month</span>;
  if (c.mode === 'new') return <span className="text-[11.5px] text-faint" title="Nothing last month to compare with">New this month</span>;
  const good = c.dir === 'flat' ? null : (c.dir === 'up') === goodWhenUp;
  const Icon = c.dir === 'up' ? ArrowUpRight : c.dir === 'down' ? ArrowDownRight : Minus;
  const text =
    c.mode === 'percent'
      ? c.lessThanOne
        ? '<1%'
        : `${c.pct}%`
      : fmt.hidden
        ? c.dir === 'flat'
          ? 'Same'
          : c.dir === 'up'
            ? 'Up'
            : 'Down'
        : formatMoney(Math.abs(c.diff), { currency: fmt.currency, locale: fmt.locale });
  const words = c.dir === 'up' ? 'more than' : c.dir === 'down' ? 'less than' : 'the same as';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
        good === null ? 'bg-raised/60 text-muted' : good ? 'bg-under-soft text-under' : 'bg-over-soft text-over'
      }`}
      title={c.mode === 'amount' ? 'Change from last month (a percentage would be misleading here)' : 'Change from last month'}
    >
      <Icon size={12} strokeWidth={2.4} aria-hidden="true" />
      <span className="num">{text}</span>
      <span className="sr-only"> {words} last month</span>
    </span>
  );
}

function monthLabels(month: ISOMonth, count: number, locale: string): string[] {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(y, m - 1 - (count - 1 - i), 1);
    return shortMonthLabel(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, locale);
  });
}

/**
 * The hero tile: this month's income minus spending, large, with its real
 * six-month history and how this month's income split between spending and
 * what was kept. Below it, the separate cash view — money that actually
 * entered and left your cash accounts — because the two differ whenever a
 * card is used (purchase now, payment later). Definitions live in
 * lib/accounting.ts; this only displays them.
 */
export function NetFlowHero({
  summary,
  netHistory,
  month,
  fmt,
  className = '',
}: {
  summary: MonthSummary;
  /** Net (income − spending) per month, oldest first, ending at `month`. */
  netHistory: number[];
  month: ISOMonth;
  fmt: Fmt;
  className?: string;
}) {
  const { currency, locale, hidden } = fmt;
  const money = (c: number) => formatMoney(c, { currency, locale, signed: true });
  const positive = summary.net >= 0;
  const flow = summary.income + summary.spent;
  const incomeShare = flow > 0 ? summary.income / flow : 0;
  // The share of income that spending used. Deliberately not called a savings
  // rate: what was actually saved is the separate "To savings" figure below.
  const spendShare = summary.income > 0 ? Math.round((summary.spent / summary.income) * 100) : null;
  const labels = monthLabels(month, netHistory.length, locale);
  const prevNet = summary.incomePrev - summary.spentPrev;

  return (
    <SpatialCard glow tilt={2.5} data-section="overview" aria-labelledby="net-title" className={`intro-rise flex flex-col p-5 sm:p-7 ${className}`} style={{ ['--i' as string]: 0 }}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <div className="eyebrow">Income − spending</div>
          <h2 id="net-title" className="sr-only">
            Income minus spending
          </h2>
          <InfoTip label="What income minus spending means">
            <strong className="text-ink">Income</strong> is earned money only. Transfers, refunds, rewards, loans and
            credit limit changes are not income. <strong className="text-ink">Spending</strong> is purchases, interest and fees,
            minus refunds and reimbursements, counted when you buy. Paying a card later is not counted again. Cash moving in and
            out of your bank accounts is shown separately below.
          </InfoTip>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
            positive ? 'border-under/30 bg-under-soft text-under' : 'border-over/30 bg-over-soft text-over'
          }`}
        >
          {positive ? <TrendingUp size={13} aria-hidden="true" /> : <TrendingDown size={13} aria-hidden="true" />}
          {positive ? 'Surplus' : 'Deficit'}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-2">
        <AnimatedNumber
          value={summary.net}
          format={money}
          hidden={hidden}
          resetKey={currency}
          delay={200}
          className={`figure text-[44px] sm:text-[58px] lg:text-[64px] ${positive ? 'text-ink' : 'text-over'}`}
        />
        <div className="pb-2">
          <DeltaChip current={summary.net} previous={prevNet} goodWhenUp fmt={fmt} />
        </div>
      </div>

      <div className="mt-5 flex-1">
        <Sparkline
          values={netHistory}
          height={86}
          color={positive ? 'var(--color-under)' : 'var(--color-over)'}
          baselineZero={false}
          label={`Income minus spending over the last ${netHistory.length} months`}
        />
        <div className="mt-1.5 flex justify-between text-[10.5px] text-faint" aria-hidden="true">
          {labels.map((l, i) => (
            <span key={`${l}-${i}`} className={i === labels.length - 1 ? 'font-medium text-muted' : ''}>
              {l}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-5 border-t border-rule pt-4">
        <div className="mb-2 flex items-baseline justify-between gap-3 text-[12px]">
          <span className="text-muted">
            Income <span className="num font-medium text-under">{hidden ? HIDDEN_AMOUNT : formatMoney(summary.income, { currency, locale })}</span>
            <span className="mx-2 text-faint">·</span>
            Spending <span className="num font-medium text-ink">{hidden ? HIDDEN_AMOUNT : formatMoney(summary.spent, { currency, locale })}</span>
          </span>
          {spendShare !== null && (
            <span className="text-faint">
              Spending was{' '}
              <span className={`num font-semibold ${spendShare <= 100 ? 'text-under' : 'text-over'}`}>{spendShare}%</span> of income
            </span>
          )}
        </div>
        <div className="flex h-2 overflow-hidden rounded-full bg-rule" aria-hidden="true">
          <div className="h-full bg-gradient-to-r from-under/70 to-under transition-[width] duration-1000 ease-[var(--ease-out-expo)]" style={{ width: `${incomeShare * 100}%` }} />
          <div className="h-full bg-gradient-to-r from-over/60 to-over/90 transition-[width] duration-1000 ease-[var(--ease-out-expo)]" style={{ width: `${(1 - incomeShare) * 100}%` }} />
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px] sm:grid-cols-4">
          <Fact label="Net cash" value={summary.netCash} fmt={fmt} signed tone={summary.netCash >= 0 ? 'under' : 'over'}
            tip="Money that actually entered your cash accounts minus money that left them. Moving money between your own bank accounts doesn't count; a card purchase counts when you pay the card." />
          <Fact label="Cash in" value={summary.cashIn} fmt={fmt} />
          <Fact label="Debt paid" value={summary.debtPayments} fmt={fmt}
            tip="Credit card payments, loan principal repaid, and anything in a debt-repayment budget category." />
          <Fact label="To savings" value={summary.savings} fmt={fmt}
            tip="Transfers into savings or investment accounts, plus anything in a savings budget category. This is what you actually moved to savings, which can differ from income minus spending." />
        </dl>
      </div>
    </SpatialCard>
  );
}

function Fact({ label, value, fmt, signed, tone, tip }: { label: string; value: number; fmt: Fmt; signed?: boolean; tone?: 'under' | 'over'; tip?: string }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-faint">
        {label}
        {tip && <InfoTip label={`About ${label.toLowerCase()}`}>{tip}</InfoTip>}
      </dt>
      <dd className={`num mt-0.5 truncate font-medium ${tone === 'over' ? 'text-over' : tone === 'under' ? 'text-under' : 'text-ink'}`}>
        {fmt.hidden ? HIDDEN_AMOUNT : formatMoney(value, { currency: fmt.currency, locale: fmt.locale, signed })}
      </dd>
    </div>
  );
}

/** Income or Spending: the figure, its trend chip, and six months of real history. */
export function MetricTile({
  kind,
  value,
  previous,
  history,
  fmt,
  index,
  className = '',
}: {
  kind: 'income' | 'spending';
  value: number;
  previous: number;
  history: number[];
  fmt: Fmt;
  index: number;
  className?: string;
}) {
  const isIncome = kind === 'income';
  const color = isIncome ? 'var(--color-under)' : 'var(--color-brand)';
  return (
    <SpatialCard tilt={4} aria-labelledby={`${kind}-title`} className={`intro-rise flex flex-col p-4 sm:p-5 ${className}`} style={{ ['--i' as string]: index }}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-xl ${isIncome ? 'bg-under-soft text-under' : 'bg-brand-soft text-brand'}`}
            aria-hidden="true"
          >
            {isIncome ? <ArrowDownRight size={15} strokeWidth={2.2} /> : <ArrowUpRight size={15} strokeWidth={2.2} />}
          </span>
          <h2 id={`${kind}-title`} className="eyebrow !text-muted">
            {isIncome ? 'Income' : 'Spending'}
          </h2>
          <InfoTip label={isIncome ? 'What counts as income' : 'What counts as spending'}>
            {isIncome
              ? 'Earned income only: salary, dividends and other sources set to “earned income”. Transfers, refunds, rewards, reimbursements, loan money and credit-limit changes are not income.'
              : 'Purchases, interest and fees in spending categories, minus refunds, reimbursements and cashback received this month. Card payments, transfers and debt or savings categories are not spending.'}
          </InfoTip>
        </span>
        <span className="hidden sm:block">
          <DeltaChip current={value} previous={previous} goodWhenUp={isIncome} fmt={fmt} />
        </span>
      </div>
      <AnimatedNumber
        value={value}
        format={(c) => formatMoney(c, { currency: fmt.currency, locale: fmt.locale })}
        hidden={fmt.hidden}
        resetKey={fmt.currency}
        delay={300 + index * 60}
        className={`figure mt-3 block text-[22px] sm:text-[30px] ${isIncome ? 'text-under' : 'text-ink'}`}
      />
      <span className="mt-1.5 sm:hidden">
        <DeltaChip current={value} previous={previous} goodWhenUp={isIncome} fmt={fmt} />
      </span>
      <div className="mt-auto pt-3">
        <Sparkline values={history} height={40} color={color} label={`${isIncome ? 'Income' : 'Spending'} over the last ${history.length} months`} />
      </div>
    </SpatialCard>
  );
}

/**
 * Budget remaining: a ring for how much of this month's budget is used, the
 * amount left (or over), and — for the current month only — what that
 * leaves per remaining day, so the number answers "can I spend today?".
 */
export function BudgetTile({
  summary,
  month,
  fmt,
  onReview,
  className = '',
}: {
  summary: MonthSummary;
  month: ISOMonth;
  fmt: Fmt;
  onReview: () => void;
  className?: string;
}) {
  const { currency, locale, hidden } = fmt;
  const money = (c: number) => formatMoney(c, { currency, locale });
  const hasBudget = summary.budgeted > 0;
  // Only spending in categories that HAVE a budget uses it up — an
  // unbudgeted category can't eat into a budget it was never part of.
  const used = hasBudget ? summary.budgetUsed / summary.budgeted : 0;
  const over = summary.left < 0;
  const tone = !hasBudget ? 'brand' : over ? 'over' : used >= 0.85 ? 'amber' : 'under';
  const { elapsed, total } = monthProgress(month);
  const now = new Date();
  const isCurrent = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}` === month;
  const daysLeft = isCurrent ? total - elapsed + 1 : 0;
  const perDay = isCurrent && summary.left > 0 && daysLeft > 0 ? Math.floor(summary.left / daysLeft) : null;

  return (
    <SpatialCard aria-labelledby="budget-left-title" className={`intro-rise flex items-center gap-4 p-4 sm:gap-6 sm:p-5 ${className}`} style={{ ['--i' as string]: 3 }}>
      <ProgressRing
        value={hasBudget ? used : 0}
        size={112}
        stroke={10}
        tone={tone}
        label={hasBudget ? `${Math.round(used * 100)}% of this month's budget used` : 'No budget set'}
      >
        <span className="figure text-[22px] text-ink">{hasBudget ? `${Math.round(used * 100)}%` : '—'}</span>
        <span className="mt-0.5 text-[10.5px] text-faint">used</span>
      </ProgressRing>

      <div className="min-w-0 flex-1">
        <h2 id="budget-left-title" className="eyebrow">
          Budget {over ? 'overspent' : 'remaining'}
        </h2>
        {hasBudget ? (
          <>
            <AnimatedNumber
              value={Math.abs(summary.left)}
              format={money}
              hidden={hidden}
              resetKey={currency}
              delay={420}
              className={`figure mt-2 block text-[26px] sm:text-[32px] ${over ? 'text-over' : 'text-ink'}`}
            />
            <p className="mt-1.5 text-[12.5px] text-faint">
              {over ? 'over the' : 'left of'} <span className="num text-muted">{hidden ? HIDDEN_AMOUNT : money(summary.budgeted)}</span> budgeted
            </p>
            {perDay !== null && (
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-rule bg-raised/50 px-2.5 py-1 text-[12px] text-muted">
                <Wallet size={13} className="text-brand" aria-hidden="true" />
                <span>
                  ≈ <span className="num font-medium text-ink">{hidden ? HIDDEN_AMOUNT : money(perDay)}</span>/day for {daysLeft}{' '}
                  {daysLeft === 1 ? 'day' : 'days'}
                </span>
              </p>
            )}
            {!isCurrent && <p className="mt-3 text-[12px] text-faint">This month is closed.</p>}
          </>
        ) : (
          <>
            <p className="mt-2 text-[13.5px] text-muted">No budgets set for {currency} yet.</p>
            <button type="button" onClick={onReview} className="btn-glass mt-3 rounded-full px-3.5 py-1.5 text-[12.5px]">
              Set monthly budgets
            </button>
          </>
        )}
      </div>
    </SpatialCard>
  );
}

/** Dismissible notice chip for budget states that need attention. */
export function AlertChip({
  tone,
  children,
  onAction,
  actionLabel,
  onDismiss,
}: {
  tone: 'over' | 'amber';
  children: ReactNode;
  onAction: () => void;
  actionLabel: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className={`stagger-in flex items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-[13px] ${
        tone === 'over' ? 'border-over/25 bg-over-soft text-over' : 'border-amber/25 bg-amber-soft text-amber'
      }`}
    >
      <span className="flex items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 animate-[pulse-ring_1.8s_ease-out_infinite] rounded-full bg-current" aria-hidden="true" />
        {children}
      </span>
      <span className="flex shrink-0 items-center gap-3">
        <button type="button" onClick={onAction} className="p-1 -m-1 font-medium underline-offset-2 hover:underline">
          {actionLabel}
        </button>
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="p-2 -m-2 text-[15px] leading-none opacity-80 hover:opacity-100">
          ×
        </button>
      </span>
    </div>
  );
}
