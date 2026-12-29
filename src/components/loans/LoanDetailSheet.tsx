import { useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, Archive, CalendarClock, CalendarDays, Check, Download, FileText, HandCoins, Link2, MoreHorizontal, Pencil, Percent, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { Loan } from '../../types';
import {
  balanceTrend,
  isOpenStatus,
  LOAN_STATUS_LABELS,
  LOAN_TYPE_META,
  loanCalendar,
  paymentsByMonth,
  paymentsByYear,
  statementCsv,
  suggestMatches,
  type LoanSummary,
} from '../../lib/loans';
import { deleteLoan, dismissMatch, setLoanStatus } from '../../lib/loanStore';
import { LinkTransactionsSheet } from './PastPayments';
import { shiftMonth, shortMonthLabel, todayISO } from '../../lib/money';
import { Sheet } from '../Sheet';
import { ProgressRing } from '../ui/ProgressRing';
import { SegmentedControl } from '../ui/SegmentedControl';
import { PaymentsByMonth, PrincipalTrend } from './LoanCharts';
import { HistoryTab, RatesTab, ScheduleTab, SimulatorTab, StatementTab } from './LoanTabs';
import { DisbursementDialog, ChargeDialog, RateDialog, RefinanceDialog } from './LoanDialogs';
import { dateLabel, downloadText, ErrorText, EstimateTag, LoanIcon, PRIMARY, SMALL, type LoanUIData } from './shared';

export type DetailTab = 'overview' | 'history' | 'schedule' | 'rates' | 'whatif' | 'statement';

/**
 * Everything about one loan: recorded figures first, estimates labeled as
 * such, then the payment history, schedule, rates, a what-if simulator and
 * lender statements. Opened from the Loans card or the command menu.
 */
export default function LoanDetailSheet({
  summary,
  summaries,
  data,
  locale,
  hidden,
  money,
  initialTab = 'overview',
  onClose,
  onPay,
  onEditPayment,
  onEdit,
  onExportPdf,
  onChanged,
}: {
  summary: LoanSummary;
  summaries: LoanSummary[];
  data: LoanUIData;
  locale: string;
  hidden: boolean;
  money: (c: number, currency: string) => string;
  initialTab?: DetailTab;
  onClose: () => void;
  onPay: (loanId: string, dueDate?: string) => void;
  onEditPayment: (loanId: string, transferId: string) => void;
  onEdit: (loan: Loan) => void;
  onExportPdf: (loanId: string) => void;
  onChanged: () => void;
}) {
  const s = summary;
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [dialog, setDialog] = useState<null | 'disburse' | 'rate' | 'charge' | 'refinance'>(null);
  const [menu, setMenu] = useState(false);
  const [linkSheet, setLinkSheet] = useState<{ preselect?: string[] } | null>(null);
  const [chartRange, setChartRange] = useState<'12m' | 'years'>('12m');
  const [error, setError] = useState<string | null>(null);
  const m = (c: number) => money(c, s.currency);
  const meta = LOAN_TYPE_META[s.loan.loanType];
  const today = todayISO();

  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => shiftMonth(today.slice(0, 7), i - 11)), [today]);
  const trend = balanceTrend(s, months).map((p) => ({ label: shortMonthLabel(p.month, locale), owed: p.owed }));
  const byMonth = paymentsByMonth([s], months, s.currency).map((r) => ({ ...r, label: shortMonthLabel(r.month, locale) }));
  const byYear = paymentsByYear([s], s.currency).map((r) => ({ ...r, label: r.year }));
  const olderPayments = s.ledger.some((r) => r.kind === 'payment' && r.date.slice(0, 7) < months[0]);
  const range = olderPayments ? chartRange : '12m';
  const chartRows = range === 'years' ? byYear : byMonth;
  const hasPayments = chartRows.some((r) => r.principal + r.interest + r.fees + r.unsplit > 0);
  const allMatches = useMemo(() => suggestMatches(s, data, data.settings.currency), [s, data]);
  const matches = allMatches.slice(0, 5);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    }
  }

  function exportCsv() {
    downloadText(`${s.account.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-statement.csv`, statementCsv(s, s.ledger), 'text/csv');
  }
  function exportIcs() {
    const items = s.upcoming.slice(0, 12).map((u) => ({
      uid: `${s.loan.id}-${u.dueDate}`,
      date: u.effectiveDate,
      title: `${s.account.name} payment`,
      description: `Scheduled payment of ${money(u.amount, s.currency)}${s.loan.lender ? ` to ${s.loan.lender}` : ''}.`,
    }));
    downloadText(`${s.account.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-due-dates.ics`, loanCalendar(items), 'text/calendar');
  }

  const L = s.lifetime;
  const principalPaid = L.all.principal;
  const interestPaid = L.all.interest + L.all.fees;
  const paidTotal = principalPaid + interestPaid + L.all.unallocated;

  return (
    <Sheet onClose={onClose} ariaLabel={`${s.account.name} loan details`} variant="sheet" surfaceClassName="flex w-full max-w-5xl flex-col h-[94dvh] sm:h-[90dvh]">
      {(close) => (
        <>
          <div className="flex items-start gap-3 px-5 pb-3 pt-5 sm:px-6">
            <LoanIcon account={s.account} loan={s.loan} size={44} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[18px] font-semibold text-ink" title={s.account.name}>
                {s.account.name}
              </h2>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-faint">
                <span>{meta.label}</span>
                {s.loan.lender && <span>· {s.loan.lender}</span>}
                {s.loan.accountRef && <span>· {s.loan.accountRef}</span>}
                <span className={`rounded-full px-2 py-px text-[11px] font-medium ${isOpenStatus(s.loan.status) ? 'bg-brand-soft text-brand' : 'bg-raised text-muted'}`}>{LOAN_STATUS_LABELS[s.loan.status]}</span>
                {s.rate != null && (
                  <span className="inline-flex items-center gap-0.5 rounded-full border border-rule px-2 py-px text-[11px] text-muted">
                    <Percent size={10} aria-hidden="true" /> {s.rate}% {s.loan.rateType}
                  </span>
                )}
              </p>
            </div>
            <button type="button" onClick={close} className="rounded-full p-2 text-faint hover:text-ink" aria-label="Close">
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 px-5 pb-3 sm:px-6">
            <button type="button" onClick={() => onPay(s.loan.id, s.next?.dueDate)} className={`${PRIMARY} inline-flex items-center gap-1.5 py-1.5 text-[12.5px]`}>
              <HandCoins size={14} aria-hidden="true" /> Log payment
            </button>
            <button type="button" onClick={() => setDialog('disburse')} className={SMALL}>
              <Plus size={13} aria-hidden="true" /> Disbursement
            </button>
            <button type="button" onClick={() => setDialog('rate')} className={SMALL}>
              <Percent size={13} aria-hidden="true" /> Update rate
            </button>
            <button type="button" onClick={() => onEdit(s.loan)} className={SMALL}>
              <Pencil size={13} aria-hidden="true" /> Edit
            </button>
            <div className="relative">
              <button type="button" onClick={() => setMenu((v) => !v)} className={SMALL} aria-expanded={menu} aria-haspopup="menu">
                <MoreHorizontal size={14} aria-hidden="true" /> More
              </button>
              {menu && (
                <div role="menu" className="glass-strong absolute left-0 top-full z-20 mt-1 w-60 rounded-2xl p-1.5 text-[13px] shadow-card sm:left-auto sm:right-0" onClick={() => setMenu(false)}>
                  <MenuItem icon={<Plus size={14} />} onClick={() => setDialog('charge')}>Interest or fee added to balance</MenuItem>
                  <MenuItem icon={<FileText size={14} />} onClick={() => onExportPdf(s.loan.id)}>Export PDF statement</MenuItem>
                  <MenuItem icon={<Download size={14} />} onClick={exportCsv}>Export CSV statement</MenuItem>
                  <MenuItem icon={<CalendarDays size={14} />} onClick={exportIcs} disabled={!s.upcoming.length}>Download due dates (.ics)</MenuItem>
                  <MenuItem icon={<RefreshCw size={14} />} onClick={() => setDialog('refinance')} disabled={!isOpenStatus(s.loan.status)}>Refinance into a new loan</MenuItem>
                  {s.loan.status !== 'paid_off' && <MenuItem icon={<Check size={14} />} onClick={() => void run(() => setLoanStatus(s.loan.id, 'paid_off'))}>Mark as paid off</MenuItem>}
                  {s.loan.status !== 'archived' ? (
                    <MenuItem icon={<Archive size={14} />} onClick={() => void run(() => setLoanStatus(s.loan.id, 'archived'))}>Archive (keeps history)</MenuItem>
                  ) : (
                    <MenuItem icon={<Archive size={14} />} onClick={() => void run(() => setLoanStatus(s.loan.id, 'active'))}>Restore from archive</MenuItem>
                  )}
                  <MenuItem
                    icon={<Trash2 size={14} />}
                    danger
                    onClick={() => {
                      const typed = window.prompt(
                        `This removes the loan details for "${s.account.name}" (rate, schedule, statements, historical and linked payments). Its account and every transaction stay in your wallet and history.${s.ledger.some((r) => r.record !== 'ledger' && !r.beforeOpening) ? ' Historical payments that lowered the balance stop counting, so the balance goes back up; Undo restores them.' : ''}\n\nType the loan's name to confirm.`,
                      );
                      if (typed == null) return;
                      if (typed.trim() !== s.account.name.trim()) {
                        setError('The name didn’t match, so nothing was removed.');
                        return;
                      }
                      void run(async () => {
                        await deleteLoan(s.loan.id);
                        close();
                      });
                    }}
                  >
                    Remove loan details…
                  </MenuItem>
                </div>
              )}
            </div>
          </div>

          <div className="px-5 pb-2 sm:px-6">
            <div className="-mx-1 overflow-x-auto px-1 pb-1">
              <SegmentedControl
                ariaLabel="Loan sections"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'overview', label: 'Overview' },
                  { value: 'history', label: 'Payments' },
                  { value: 'schedule', label: 'Schedule' },
                  { value: 'rates', label: 'Rates' },
                  { value: 'whatif', label: 'What if' },
                  { value: 'statement', label: 'Statement' },
                ]}
              />
            </div>
            <ErrorText>{error}</ErrorText>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 sm:px-6">
            {tab === 'overview' && (
              <div className="space-y-5 pt-2">
                <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-center">
                  <div className="flex justify-center">
                    <ProgressRing value={s.progress ?? 0} size={132} stroke={11} tone={s.outstanding <= 0 ? 'under' : 'brand'} label={s.progress != null ? `${Math.round(s.progress * 100)}% of principal repaid` : 'Progress not available'}>
                      <span className="flex flex-col items-center">
                        <span className="num text-[22px] font-semibold text-ink">{s.progress != null ? `${Math.round(s.progress * 100)}%` : '—'}</span>
                        <span className="text-[10.5px] text-faint">{s.progress != null ? 'repaid' : 'not enough data'}</span>
                      </span>
                    </ProgressRing>
                  </div>
                  <div className="space-y-2">
                    <div>
                      <div className="text-[12px] text-faint">{s.unconfirmed.count ? 'Principal owed (unconfirmed)' : 'Principal owed'}</div>
                      <div className="num text-[28px] font-semibold leading-tight text-ink">{m(Math.max(0, s.outstanding))}</div>
                      {s.outstanding < 0 && <div className="text-[12px] text-amber">Overpaid by {m(-s.outstanding)}</div>}
                    </div>
                    {s.totalOwed.includesAccrued && (
                      <div className="text-[12.5px] text-muted">
                        Known total owed <span className="num font-medium text-ink">{m(s.totalOwed.amount)}</span> including unpaid interest and fees reported {dateLabel(s.totalOwed.asOf, locale, true)}
                      </div>
                    )}
                    {s.progress == null && <p className="text-[12px] text-faint">{s.progressNote}</p>}
                    {s.next && (
                      <div className={`inline-flex items-center gap-1.5 text-[13px] ${s.next.status === 'overdue' ? 'text-over' : 'text-muted'}`}>
                        {s.next.status === 'overdue' ? <AlertCircle size={14} aria-hidden="true" /> : <CalendarClock size={14} aria-hidden="true" />}
                        {s.next.status === 'overdue' ? 'Overdue since' : s.next.status === 'due today' ? 'Due today,' : 'Next payment'} {s.next.status !== 'due today' && dateLabel(s.next.effectiveDate, locale, true)} · <span className="num">{m(s.next.amount)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {s.reminders.length > 0 && (
                  <ul className="space-y-1.5">
                    {s.reminders.map((r) => (
                      <li key={r.key} className={`flex items-start gap-2 rounded-xl px-3 py-2 text-[12.5px] ${r.tone === 'over' ? 'bg-over-soft text-over' : r.tone === 'amber' ? 'bg-amber-soft text-ink' : 'bg-raised/50 text-muted'}`}>
                        {r.tone === 'neutral' ? <CalendarClock size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />}
                        <span className="flex-1">{r.text}</span>
                        {r.action === 'pay' && (
                          <button type="button" className="shrink-0 font-medium underline" onClick={() => onPay(s.loan.id, r.key.split(':')[1])}>
                            Log
                          </button>
                        )}
                        {r.action === 'split' && (
                          <button type="button" className="shrink-0 font-medium underline" onClick={() => setTab('history')}>
                            Review
                          </button>
                        )}
                        {r.action === 'reconcile' && (
                          <button type="button" className="shrink-0 font-medium underline" onClick={() => setTab('statement')}>
                            Compare
                          </button>
                        )}
                        {r.action === 'rate' && (
                          <button type="button" className="shrink-0 font-medium underline" onClick={() => setDialog('rate')}>
                            Update
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl border border-rule p-4 text-[12.5px] sm:grid-cols-3">
                  <Fig label="Approved amount" value={s.loan.approvedAmount != null ? m(s.loan.approvedAmount) : 'Not set'} />
                  <Fig label={s.loan.origin === 'existing' && s.tracked.disbursements === 0 ? 'Originally borrowed' : 'Disbursed'} value={s.disbursed != null ? m(s.disbursed) : 'Not known'} hint={s.loan.origin === 'existing' && s.loan.borrowedBefore == null ? 'Add the original amount in Edit' : undefined} />
                  {s.account.openingDate ? (
                    <>
                      <Fig label="Recorded before tracking" value={m(L.before.paid)} hint={L.before.payments ? `${L.before.payments} ${L.before.payments === 1 ? 'payment' : 'payments'} entered or linked` : 'Add or link older payments in Payments'} />
                      <Fig label="Paid since tracking" value={m(L.since.paid)} hint={`${L.since.payments} ${L.since.payments === 1 ? 'payment' : 'payments'}`} />
                    </>
                  ) : (
                    <Fig label="Paid so far" value={m(L.all.paid)} hint={`${L.all.payments} ${L.all.payments === 1 ? 'payment' : 'payments'}`} />
                  )}
                  <Fig label="Principal repaid (recorded)" value={m(L.all.principal)} />
                  <Fig label="Interest paid (recorded)" value={m(L.all.interest)} />
                  <Fig label="Fees paid (recorded)" value={m(L.all.fees)} />
                  {L.all.unallocated > 0 && <Fig label="Not assigned yet" value={m(L.all.unallocated)} hint="Payments with part of the split not known" />}
                  {s.tracked.paidByOthers > 0 && <Fig label="Paid by others" value={m(s.tracked.paidByOthers)} hint="Not counted as your spending" />}
                  {s.tracked.charged > 0 && <Fig label="Added to balance" value={m(s.tracked.charged)} hint="Capitalized interest, fees, adjustments" />}
                  <Fig label="Rate now" value={s.rate != null ? `${s.rate}% ${s.loan.rateType}` : 'Not set'} hint={s.loan.rateType === 'floating' && s.loan.benchmark ? `${s.loan.benchmark}${s.loan.spread != null ? ` + ${s.loan.spread}` : ''}` : undefined} />
                  <Fig label="Regular payment" value={s.payment ? m(s.payment) : 'Not set'} />
                  <Fig label="Maturity" value={s.loan.maturityDate ? dateLabel(s.loan.maturityDate, locale, true) : 'Not set'} />
                  <Fig
                    label={
                      <>
                        Payoff <EstimateTag />
                      </>
                    }
                    value={s.payoff?.payoffDate ? dateLabel(s.payoff.payoffDate, locale, true) : s.payoff?.neverPaysOff ? 'Not at this payment' : '—'}
                    hint={s.payoff && !s.payoff.neverPaysOff ? `${m(s.payoff.totalInterest)} more interest, ${s.payoff.periods} payments` : s.payoffNote}
                  />
                </dl>

                {(s.loan.history?.principalRepaid != null || s.loan.history?.interestPaid != null || s.account.openingDate) && (
                  <p className="rounded-2xl bg-raised/40 p-3 text-[12px] text-muted">
                    {s.account.openingDate && (
                      <>
                        Tracking started from the balance of {m(Math.max(0, -s.account.initialAmount))} on {dateLabel(s.account.openingDate, locale, true)}. Lifetime figures include only payments recorded, entered or linked here
                        {L.before.payments ? `, including ${L.before.payments} from before that date` : ''}. Earlier payments that aren’t added aren’t estimated.{' '}
                      </>
                    )}
                    {s.loan.history?.principalRepaid != null && <>You also noted {m(s.loan.history.principalRepaid)} of principal repaid before tracking (not included above). </>}
                    {s.loan.history?.interestPaid != null && <>Interest paid before tracking, as you noted: {m(s.loan.history.interestPaid)}.</>}
                  </p>
                )}

                {paidTotal > 0 && (
                  <div>
                    <h3 className="mb-1.5 text-[13px] font-medium text-ink">Where payments went</h3>
                    <div className="flex h-3 overflow-hidden rounded-full bg-rule" role="img" aria-label={`Principal ${m(principalPaid)}, interest and fees ${m(interestPaid)}, not assigned ${m(L.all.unallocated)}`}>
                      <div className="h-full bg-brand" style={{ width: `${(principalPaid / paidTotal) * 100}%` }} />
                      <div className="h-full bg-amber" style={{ width: `${(interestPaid / paidTotal) * 100}%` }} />
                      <div className="h-full bg-faint/60" style={{ width: `${(L.all.unallocated / paidTotal) * 100}%` }} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[11.5px] text-muted">
                      <span>
                        <span className="mr-1 inline-block h-2 w-2 rounded-full bg-brand" /> Principal {m(principalPaid)}
                      </span>
                      <span>
                        <span className="mr-1 inline-block h-2 w-2 rounded-full bg-amber" /> Interest and fees {m(interestPaid)}
                      </span>
                      {L.all.unallocated > 0 && (
                        <span>
                          <span className="mr-1 inline-block h-2 w-2 rounded-full bg-faint/60" /> Not assigned {m(L.all.unallocated)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid gap-5 lg:grid-cols-2">
                  <div>
                    <h3 className="mb-1 text-[13px] font-medium text-ink">Principal owed, last 12 months</h3>
                    <PrincipalTrend points={trend} color={s.account.color} locale={locale} currency={s.currency} money={m} hidden={hidden} />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <h3 className="text-[13px] font-medium text-ink">{range === 'years' ? 'Payments by year' : 'Payments by month'}</h3>
                      {olderPayments && (
                        <SegmentedControl
                          ariaLabel="Payments chart range"
                          size="xs"
                          value={range}
                          onChange={setChartRange}
                          options={[
                            { value: '12m', label: '12 months' },
                            { value: 'years', label: 'All years' },
                          ]}
                        />
                      )}
                    </div>
                    {hasPayments ? <PaymentsByMonth rows={chartRows} locale={locale} currency={s.currency} money={m} hidden={hidden} /> : <p className="py-10 text-center text-[12.5px] text-faint">No payments in the last 12 months.</p>}
                  </div>
                </div>

                {s.upcoming.length > 0 && (
                  <div>
                    <h3 className="mb-2 text-[13px] font-medium text-ink">Coming up</h3>
                    <ol className="relative space-y-2 border-l border-rule pl-4">
                      {[...s.overdue, ...s.upcoming].slice(0, 6).map((u) => (
                        <li key={u.dueDate} className="relative text-[12.5px]">
                          <span className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ${u.status === 'overdue' ? 'bg-over' : u.status === 'due today' ? 'bg-amber' : 'bg-brand'}`} aria-hidden="true" />
                          <span className="flex items-center justify-between gap-2">
                            <span className={u.status === 'overdue' ? 'text-over' : 'text-muted'}>
                              {dateLabel(u.effectiveDate, locale, true)}
                              {u.effectiveDate !== u.dueDate && <span className="text-faint"> (moved from {dateLabel(u.dueDate, locale)})</span>}
                              {u.status === 'overdue' && ' · overdue'}
                            </span>
                            <span className="num text-ink">{m(u.amount)}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {matches.length > 0 && (
                  <div className="rounded-2xl border border-rule p-4">
                    <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                      <Link2 size={14} aria-hidden="true" /> Possible past payments
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-faint">These look like payments on this loan. Linking records one in the loan’s history; the transaction itself, your balances and budgets don’t change. Nothing is linked unless you choose to.</p>
                    <ul className="mt-2 space-y-1.5">
                      {matches.map((mt) => (
                        <li key={`${mt.table}:${mt.id}`} className="flex flex-wrap items-center gap-2 rounded-xl px-2 py-1.5 text-[12.5px] hover:bg-raised/40">
                          <span className="num w-20 shrink-0 text-faint">{dateLabel(mt.date, locale, true)}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ink">{mt.name}</span>
                            <span className="block text-[11px] text-faint">
                              {mt.reasons.join(' · ')}
                              {mt.beforeOpening && ' · already in the opening balance, so the balance won’t change'}
                            </span>
                          </span>
                          <span className="num shrink-0 text-ink">{mt.currency === s.currency ? m(mt.amount) : money(mt.amount, mt.currency)}</span>
                          <span className="flex shrink-0 gap-1">
                            <button type="button" className="rounded-full border border-rule px-2.5 py-0.5 text-[11.5px] text-brand hover:border-brand" onClick={() => setLinkSheet({ preselect: [`${mt.table}:${mt.id}`] })}>
                              Link…
                            </button>
                            <button type="button" className="rounded-full px-2 py-0.5 text-[11.5px] text-faint hover:text-ink" onClick={() => void run(() => dismissMatch(s.loan.id, `${mt.table}:${mt.id}`))}>
                              Not this
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                    {allMatches.length > 1 && (
                      <button type="button" className={`${SMALL} mt-2`} onClick={() => setLinkSheet({ preselect: allMatches.map((x) => `${x.table}:${x.id}`) })}>
                        <Link2 size={13} aria-hidden="true" /> Review all {allMatches.length} together
                      </button>
                    )}
                  </div>
                )}

                {s.loan.notes && <p className="whitespace-pre-wrap rounded-2xl bg-raised/40 p-3 text-[12.5px] text-muted">{s.loan.notes}</p>}
              </div>
            )}
            {tab === 'history' && <HistoryTab s={s} summaries={summaries} data={data} locale={locale} money={m} onPay={() => onPay(s.loan.id, s.next?.dueDate)} onEditPayment={(id) => onEditPayment(s.loan.id, id)} onChanged={onChanged} />}
            {tab === 'schedule' && <ScheduleTab s={s} data={data} locale={locale} money={m} onPay={(due) => onPay(s.loan.id, due)} onEdit={() => onEdit(s.loan)} onChanged={onChanged} onIcs={exportIcs} />}
            {tab === 'rates' && <RatesTab s={s} locale={locale} money={m} onAdd={() => setDialog('rate')} onChanged={onChanged} />}
            {tab === 'whatif' && <SimulatorTab s={s} locale={locale} money={m} hidden={hidden} />}
            {tab === 'statement' && <StatementTab s={s} locale={locale} money={m} onChanged={onChanged} />}
          </div>

          {linkSheet && (
            <LinkTransactionsSheet
              s={s}
              data={data}
              money={m}
              locale={locale}
              preselect={linkSheet.preselect}
              onClose={() => setLinkSheet(null)}
              onLinked={() => {
                onChanged();
                setTab('history');
              }}
            />
          )}
          {dialog === 'disburse' && <DisbursementDialog s={s} data={data} onClose={() => setDialog(null)} onSaved={onChanged} />}
          {dialog === 'rate' && <RateDialog s={s} onClose={() => setDialog(null)} onSaved={onChanged} />}
          {dialog === 'charge' && <ChargeDialog s={s} onClose={() => setDialog(null)} onSaved={onChanged} />}
          {dialog === 'refinance' && <RefinanceDialog s={s} data={data} summaries={summaries} onClose={() => setDialog(null)} onSaved={onChanged} />}
        </>
      )}
    </Sheet>
  );
}

function Fig({ label, value, hint }: { label: React.ReactNode; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-faint">{label}</dt>
      <dd className="num mt-0.5 truncate text-[14px] font-medium text-ink">{value}</dd>
      {hint && <dd className="mt-0.5 text-[11px] leading-snug text-faint">{hint}</dd>}
    </div>
  );
}

function MenuItem({ icon, children, onClick, danger, disabled }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left disabled:opacity-40 ${danger ? 'text-over hover:bg-over-soft' : 'text-ink hover:bg-raised/60'}`}>
      <span className="shrink-0 text-faint" aria-hidden="true">
        {icon}
      </span>
      {children}
    </button>
  );
}
