import { PiggyBank } from 'lucide-react';
import type { Account, Cents, SavingsGoal } from '../types';
import { formatMoney, HIDDEN_AMOUNT } from '../lib/money';
import { goalProgress } from '../lib/selectors';
import { dispatchCommand } from '../lib/commands';
import { CardHeader, SpatialCard } from './ui/SpatialCard';

/**
 * Savings on the Reports page: what was moved to savings in the period (the
 * same "To savings" rule as the dashboard and the monthly review), and where
 * each savings goal stands today. Goals in other currencies are listed
 * under the currency switch, never added in.
 */
export function SavingsReport({
  saved,
  periodLabel,
  goals,
  allocations,
  accounts,
  currency,
  locale,
  hidden,
}: {
  /** Cents moved to savings in the period, in `currency`. */
  saved: Cents;
  periodLabel: string;
  goals: SavingsGoal[];
  allocations: Map<string, Cents>;
  accounts: Account[];
  currency: string;
  locale: string;
  hidden: boolean;
}) {
  const inCurrency = goals.filter((g) => g.currency === currency);
  if (saved === 0 && inCurrency.length === 0) return null;
  const m = (c: number) => (hidden ? HIDDEN_AMOUNT : formatMoney(c, { currency, locale }));
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  return (
    <SpatialCard aria-labelledby="savings-report-title" className="mt-5 p-5 sm:p-6">
      <CardHeader
        id="savings-report-title"
        eyebrow={`Savings · ${currency}`}
        title="Savings"
        action={
          <button type="button" className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]" onClick={() => dispatchCommand({ type: 'section', id: 'goals' })}>
            <PiggyBank size={13} aria-hidden="true" /> Savings goals
          </button>
        }
      />
      <dl className="mt-4">
        <dt className="text-[11px] uppercase tracking-[0.12em] text-faint">Moved to savings · {periodLabel}</dt>
        <dd className="figure mt-1 text-[24px] text-ink">{m(saved)}</dd>
        <dd className="mt-0.5 text-[11.5px] text-faint">Transfers into savings and investment accounts, and spending in savings categories.</dd>
      </dl>
      {inCurrency.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">Goals today</h3>
          <ul className="space-y-2.5">
            {inCurrency.map((g) => {
              const have = g.accountId ? (allocations.get(g.id) ?? 0) : g.savedAmount;
              const pct = goalProgress(have, g.targetAmount);
              return (
                <li key={g.id}>
                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate text-ink" title={g.name}>
                      {g.name}
                      {g.accountId && accountName.get(g.accountId) && <span className="ml-1.5 text-[11.5px] text-faint">{accountName.get(g.accountId)}</span>}
                    </span>
                    <span className="num shrink-0 text-muted">
                      {m(have)} of {m(g.targetAmount)} · {Math.round(pct)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-rule" aria-hidden="true">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: g.color }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </SpatialCard>
  );
}
