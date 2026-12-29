import { HandCoins } from 'lucide-react';
import type { Account, Cents, ISODate } from '../../types';
import { balanceTrend, isOpenStatus, owedByCurrency, paymentsByMonth, type LoanSummary } from '../../lib/loans';
import { dispatchCommand } from '../../lib/commands';
import { formatMoney, HIDDEN_AMOUNT, shiftMonth, shortMonthLabel } from '../../lib/money';
import { CardHeader, SpatialCard } from '../ui/SpatialCard';
import { PaymentsByMonth, PrincipalTrend } from './LoanCharts';

/**
 * Loans on the Reports page, in one currency at a time: what is owed now
 * (cards kept apart from loans), payments split into principal and
 * interest over time, total principal owed, and what is due next.
 * Amounts in other currencies are never added in.
 */
export function LoanReport({
  summaries,
  accounts,
  balances,
  currency,
  months: count,
  today,
  locale,
  hidden,
}: {
  summaries: LoanSummary[];
  accounts: Account[];
  balances: Map<string, Cents>;
  currency: string;
  months: number;
  today: ISODate;
  locale: string;
  hidden: boolean;
}) {
  const inCurrency = summaries.filter((s) => s.currency === currency);
  const money = (c: number) => (hidden ? HIDDEN_AMOUNT : formatMoney(c, { currency, locale }));
  const months = Array.from({ length: count }, (_, i) => shiftMonth(today.slice(0, 7), i - (count - 1)));
  const byMonth = paymentsByMonth(inCurrency, months, currency).map((r) => ({ ...r, label: shortMonthLabel(r.month, locale) }));
  const totals = byMonth.reduce((t, r) => ({ principal: t.principal + r.principal, interest: t.interest + r.interest + r.fees, unsplit: t.unsplit + r.unsplit }), { principal: 0, interest: 0, unsplit: 0 });
  const trends = inCurrency.map((s) => balanceTrend(s, months));
  const trend = months.map((month, i) => {
    // Only months where every loan was being tracked: a loan starting to be tracked is not new borrowing.
    const values = trends.map((t) => t[i].owed);
    const complete = values.every((v) => v != null);
    return { label: shortMonthLabel(month, locale), owed: complete ? values.reduce<Cents>((a, b) => a + (b ?? 0), 0) : null };
  });
  const owed = owedByCurrency(inCurrency)[0]?.amount ?? 0;
  const cardDebt = accounts
    .filter((a) => !a.deleted && a.type === 'credit_card' && a.currency === currency)
    .reduce((t, a) => t + Math.max(0, -(balances.get(a.id) ?? 0)), 0);
  const horizon = shiftMonth(today.slice(0, 7), 3);
  const due = inCurrency
    .filter((s) => isOpenStatus(s.loan.status))
    .flatMap((s) => [...s.overdue, ...s.upcoming].map((o) => ({ s, o })))
    .filter(({ o }) => o.effectiveDate.slice(0, 7) < horizon)
    .sort((a, b) => a.o.effectiveDate.localeCompare(b.o.effectiveDate));
  const dueTotal = due.reduce((t, { o }) => t + o.amount, 0);
  const otherCurrencies = owedByCurrency(summaries).filter((r) => r.currency !== currency);

  if (summaries.length === 0) return null;
  return (
    <SpatialCard aria-labelledby="loan-report-title" className="mt-5 p-5 sm:p-6">
      <CardHeader
        id="loan-report-title"
        eyebrow={`Loans · ${currency}`}
        title="Loans and repayments"
        action={
          <button
            type="button"
            className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]"
            onClick={() => {
              dispatchCommand({ type: 'loan', action: 'all' });
            }}
          >
            <HandCoins size={13} aria-hidden="true" /> All loans
          </button>
        }
      />
      {inCurrency.length === 0 ? (
        <p className="mt-3 text-[13px] text-faint">No loans in {currency}. Switch the currency above to see the others.</p>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
            <Tile label="Loan principal owed" value={money(owed)} />
            <Tile label="Card balances owed" value={money(cardDebt)} note="Kept separate from loans" />
            <Tile label="Principal repaid" value={money(totals.principal)} note={`Interest and fees ${money(totals.interest)}`} />
            <Tile label="Due in the next 3 months" value={money(dueTotal)} note={`${due.length} payment${due.length === 1 ? '' : 's'}`} />
          </dl>
          {totals.unsplit > 0 && (
            <p className="mt-3 text-[12px] text-amber">
              {money(totals.unsplit)} of payments in this period have no principal and interest split yet, so the figures above leave them out.
            </p>
          )}
          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <div>
              <h3 className="mb-1 text-[13px] font-medium text-ink">Payments by month</h3>
              <PaymentsByMonth rows={byMonth} locale={locale} currency={currency} money={money} hidden={hidden} />
            </div>
            <div>
              <h3 className="mb-1 text-[13px] font-medium text-ink">Loan principal owed</h3>
              <p className="-mt-0.5 mb-1 text-[11px] text-faint">From the month every loan here was being tracked.</p>
              <PrincipalTrend points={trend} color="var(--color-brand)" locale={locale} currency={currency} money={money} hidden={hidden} />
            </div>
          </div>
          {due.length > 0 && (
            <div className="mt-5">
              <h3 className="mb-1.5 text-[13px] font-medium text-ink">Coming up</h3>
              <ul className="divide-y divide-rule rounded-2xl border border-rule text-[12.5px]">
                {due.slice(0, 8).map(({ s, o }) => (
                  <li key={`${s.loan.id}-${o.dueDate}`} className="grid grid-cols-[minmax(0,1fr)_auto_7.5rem] items-center gap-3 px-3 py-2">
                    <span className="min-w-0 truncate text-ink">{s.account.name}</span>
                    <span className={`shrink-0 ${o.status === 'overdue' ? 'text-over' : 'text-faint'}`}>
                      {new Date(`${o.effectiveDate}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' })}
                      {o.status === 'overdue' ? ' · overdue' : ''}
                    </span>
                    <span className="num text-right text-ink">{money(o.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {otherCurrencies.length > 0 && (
        <p className="mt-4 text-[11.5px] text-faint">
          Also owed: {otherCurrencies.map((r) => (hidden ? `${r.currency} ${HIDDEN_AMOUNT}` : formatMoney(r.amount, { currency: r.currency, locale }))).join(', ')}. Not converted or added to the {currency} figures.
        </p>
      )}
    </SpatialCard>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-rule bg-raised/30 p-3">
      <dt className="text-faint">{label}</dt>
      <dd className="num mt-1 text-[16px] font-semibold text-ink">{value}</dd>
      {note && <dd className="mt-0.5 text-[11px] text-faint">{note}</dd>}
    </div>
  );
}
