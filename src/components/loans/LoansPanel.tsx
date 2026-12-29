import { AlertCircle, CalendarClock, ChevronRight, HandCoins, Landmark, Plus } from 'lucide-react';
import type { Account } from '../../types';
import { isOpenStatus, owedByCurrency, type LoanSummary } from '../../lib/loans';
import { CardHeader, EmptyState, SpatialCard } from '../ui/SpatialCard';
import { dateLabel, LoanIcon, SMALL } from './shared';

/** How many loans the dashboard card lists before "View all loans". */
export const PANEL_LIMIT = 3;

/** Most urgent first: overdue, then the soonest due, then the user's order. */
export function byUrgency(a: LoanSummary, b: LoanSummary) {
  const rank = (s: LoanSummary) => (s.overdue.length ? 0 : s.next ? 1 : 2);
  return rank(a) - rank(b) || (a.next?.effectiveDate ?? '9999').localeCompare(b.next?.effectiveDate ?? '9999') || a.loan.order - b.loan.order;
}

/**
 * The dashboard's Loans card: what is owed (per currency, never summed
 * across currencies), the few loans that need attention soonest, and the
 * next step for each. Sized to its content.
 */
export function LoansPanel({
  summaries,
  unlinked,
  locale,
  money,
  onNew,
  onOpen,
  onPay,
  onViewAll,
  onAttach,
}: {
  summaries: LoanSummary[];
  /** Loan accounts in the wallet that have no loan details yet. */
  unlinked: Account[];
  locale: string;
  money: (c: number, currency: string) => string;
  onNew: () => void;
  onOpen: (loanId: string) => void;
  onPay: (loanId: string, dueDate?: string) => void;
  onViewAll: () => void;
  onAttach: (accountId: string) => void;
}) {
  const open = summaries.filter((s) => isOpenStatus(s.loan.status));
  const totals = owedByCurrency(open);
  const shown = [...open].sort(byUrgency).slice(0, PANEL_LIMIT);
  const overdue = open.reduce((n, s) => n + s.overdue.length, 0);
  const hidden = summaries.length - shown.length;
  // In-app reminders, most pressing first. They show while the app is open; nothing is sent elsewhere.
  const tone = { over: 0, amber: 1, neutral: 2 } as const;
  const attention = open
    .flatMap((s) => s.reminders.filter((r) => r.key !== 'reconcile' && !r.key.startsWith('overdue:')).map((r) => ({ s, r })))
    .sort((a, b) => tone[a.r.tone] - tone[b.r.tone] || (a.r.date ?? '9999').localeCompare(b.r.date ?? '9999'))
    .slice(0, 2);

  return (
    <SpatialCard aria-labelledby="loans-title" className="flex flex-col p-5 sm:p-6">
      <CardHeader
        id="loans-title"
        eyebrow="Loans"
        title="Loans and repayments"
        action={
          <button type="button" onClick={onNew} className={SMALL}>
            <Plus size={13} aria-hidden="true" /> New loan
          </button>
        }
      />

      {summaries.length === 0 ? (
        <EmptyState
          icon={<Landmark size={18} />}
          action={
            unlinked.length ? (
              <button type="button" onClick={() => onAttach(unlinked[0].id)} className="press mt-1 inline-flex items-center gap-1.5 rounded-full bg-brand-gradient px-4 py-2 text-[12.5px] font-medium text-on-cta">
                Add details to {unlinked[0].name}
              </button>
            ) : (
              <button type="button" onClick={onNew} className="press mt-1 inline-flex items-center gap-1.5 rounded-full bg-brand-gradient px-4 py-2 text-[12.5px] font-medium text-on-cta">
                <Plus size={14} aria-hidden="true" /> Add a loan
              </button>
            )
          }
        >
          {unlinked.length
            ? `${unlinked[0].name} is in your wallet. Add its rate and schedule to see payments due, interest and payoff estimates.`
            : 'Track a student loan, mortgage or any other loan: what you owe, payments due and how interest adds up.'}
        </EmptyState>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px]">
            <span className="text-muted">
              <span className="num font-semibold text-ink">{open.length}</span> active
            </span>
            {totals.map((t) => (
              <span key={t.currency} className="text-muted">
                <span className="num font-semibold text-ink">{money(t.amount, t.currency)}</span> owed
              </span>
            ))}
            {overdue > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-over-soft px-2 py-0.5 text-[11.5px] font-medium text-over">
                <AlertCircle size={12} aria-hidden="true" /> {overdue} overdue
              </span>
            )}
          </div>

          {attention.length > 0 && (
            <ul className="mt-3 space-y-1" aria-label="Loan reminders">
              {attention.map(({ s, r }) => (
                <li key={`${s.loan.id}-${r.key}`}>
                  <button
                    type="button"
                    onClick={() => onOpen(s.loan.id)}
                    className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12px] ${r.tone === 'amber' ? 'bg-amber-soft/60 text-amber' : 'bg-raised/40 text-muted'}`}
                  >
                    <CalendarClock size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="font-medium">{s.account.name}:</span> {r.text}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <ul className="-mx-2 mt-3 space-y-1">
            {shown.map((s, i) => (
              <LoanRow key={s.loan.id} s={s} i={i} locale={locale} money={money} onOpen={onOpen} onPay={onPay} />
            ))}
            {shown.length === 0 && <li className="px-2 py-3 text-[12.5px] text-faint">No active loans. Paid-off and archived loans are under View all loans.</li>}
          </ul>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3">
            <button type="button" onClick={onViewAll} className="press inline-flex items-center gap-1 rounded-full px-1 text-[12.5px] font-medium text-brand hover:underline">
              View all loans{hidden > 0 ? ` (${summaries.length})` : ''} <ChevronRight size={14} aria-hidden="true" />
            </button>
            {unlinked.length > 0 && (
              <button type="button" onClick={() => onAttach(unlinked[0].id)} className="text-[11.5px] text-faint hover:text-brand">
                Add details to {unlinked[0].name}
              </button>
            )}
          </div>
        </>
      )}
    </SpatialCard>
  );
}

function LoanRow({
  s,
  i,
  locale,
  money,
  onOpen,
  onPay,
}: {
  s: LoanSummary;
  i: number;
  locale: string;
  money: (c: number, currency: string) => string;
  onOpen: (id: string) => void;
  onPay: (id: string, dueDate?: string) => void;
}) {
  const pct = s.progress == null ? null : Math.round(s.progress * 100);
  const next = s.next;
  return (
    <li className="stagger-in group rounded-2xl px-2 py-2.5 hover:bg-raised/35" style={{ ['--i' as string]: i }}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => onOpen(s.loan.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Open ${s.account.name}`}>
          <LoanIcon account={s.account} loan={s.loan} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[14px] font-medium text-ink" title={s.account.name}>
                {s.account.name}
              </span>
              <span className="num shrink-0 text-[13.5px] font-semibold text-ink">{money(Math.max(0, s.outstanding), s.currency)}</span>
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-faint">
              <span className="truncate">{s.loan.lender || 'Lender not set'}</span>
              <span className="shrink-0">{s.unconfirmed.count ? 'principal unconfirmed' : 'principal owed'}</span>
            </span>
          </span>
        </button>
      </div>
      <div className="mt-2 pl-[52px]">
        {pct != null ? (
          <div className="flex items-center gap-2">
            <div className="h-[6px] flex-1 overflow-hidden rounded-full bg-rule" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${s.account.name}: ${pct}% of principal repaid`}>
              <div
                className="h-full rounded-full transition-[width] duration-1000 ease-[var(--ease-out-expo)]"
                style={{ width: `${pct}%`, background: `linear-gradient(90deg, color-mix(in srgb, ${s.account.color} 70%, var(--color-accent)), ${s.account.color})` }}
              />
            </div>
            <span className="num shrink-0 text-[11.5px] text-muted">{pct}% repaid</span>
          </div>
        ) : (
          <p className="text-[11.5px] text-faint" title={s.progressNote}>
            {s.unconfirmed.count ? `${s.unconfirmed.count} ${s.unconfirmed.count === 1 ? 'payment needs' : 'payments need'} a split` : 'Progress needs the original amount'}
          </p>
        )}
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px]">
          {next ? (
            <span className={`inline-flex min-w-0 items-center gap-1.5 ${next.status === 'overdue' ? 'text-over' : next.status === 'due today' ? 'text-amber' : 'text-muted'}`}>
              {next.status === 'overdue' ? <AlertCircle size={13} aria-hidden="true" /> : <CalendarClock size={13} aria-hidden="true" />}
              <span className="truncate">
                {next.status === 'overdue' ? 'Overdue since ' : next.status === 'due today' ? 'Due today' : 'Next '}
                {next.status !== 'due today' && dateLabel(next.effectiveDate, locale)} · <span className="num">{money(next.amount, s.currency)}</span>
              </span>
            </span>
          ) : (
            <span className="text-faint">{s.loan.recurringId ? 'Nothing due soon' : 'No schedule set'}</span>
          )}
          <button type="button" onClick={() => onPay(s.loan.id, next?.dueDate)} className="press inline-flex shrink-0 items-center gap-1 rounded-full border border-rule px-2.5 py-1 text-[11.5px] text-muted hover:border-brand hover:text-brand" aria-label={`Log a payment for ${s.account.name}`}>
            <HandCoins size={12} aria-hidden="true" /> Log payment
          </button>
        </div>
      </div>
    </li>
  );
}
