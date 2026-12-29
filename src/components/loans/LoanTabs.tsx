import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, CalendarDays, CheckCircle2, HandCoins, History, Info, Link2, Pencil, RotateCcw, Search, Trash2, Unlink } from 'lucide-react';
import {
  CONVENTION_LABELS,
  EMPTY_SCENARIO,
  ledgerStatus,
  PAYER_TERMS_LABELS,
  PAYMENT_TYPE_LABELS,
  principalOn,
  simulate,
  statementCsv,
  type LoanFrequency,
  type LoanLedgerRow,
  type LoanSummary,
  type Scenario,
} from '../../lib/loans';
import { addTermsChange, deleteLoanEvent, reconcileLoan, removePastPayment, rescheduleOccurrence, setPaymentSplit, unlinkBatch, unlinkExpense } from '../../lib/loanStore';
import { LinkOneDialog, LinkTransactionsSheet, MovePaymentDialog, PastPaymentSheet } from './PastPayments';
import { setOccurrenceSkipped, setTransferReversed, softDelete } from '../../lib/store';
import { FREQUENCY_LABELS } from '../../lib/recurrence';
import { parseAmount, todayISO } from '../../lib/money';
import { centsToInput, dateLabel, downloadText, ErrorText, EstimateTag, Field, FIELD, FIELD_AUTO, MoneyInput, optionalCents, PRIMARY, SECONDARY, SMALL, type LoanUIData } from './shared';
import { RateChart, ScenarioChart } from './LoanCharts';

type Money = (c: number) => string;

function useRunner(onChanged: () => void) {
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onChanged();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      return false;
    }
  };
  return { error, run };
}

/* --------------------------------- History -------------------------------- */

const KIND_LABEL: Record<LoanLedgerRow['kind'], string> = { payment: 'Payment', disbursement: 'Disbursement', charge: 'Added to balance', adjustment: 'Adjustment' };

function sourceLabel(r: LoanLedgerRow, data: LoanUIData): string {
  if (r.kind === 'disbursement') return r.sourceAccountId ? `To ${data.accounts.find((a) => a.id === r.sourceAccountId)?.name ?? 'an account'}` : r.recipient ? `To ${r.recipient}` : 'Paid out';
  if (r.kind !== 'payment') return '';
  if (r.source === 'third_party') return `Paid by ${r.payer || 'someone else'}${r.payerTerms ? ` (${PAYER_TERMS_LABELS[r.payerTerms].toLowerCase()})` : ''}`;
  if (r.source === 'untracked') return 'Account not tracked here';
  const name = data.accounts.find((a) => a.id === r.sourceAccountId)?.name ?? 'Account';
  if (r.record === 'manual') return `${name} (for the record)`;
  return r.source === 'linked' ? `${name} (linked)` : name;
}

function statusOf(r: LoanLedgerRow): { label: string; tone: string } {
  const label = ledgerStatus(r);
  if (r.txMissing) return { label, tone: 'text-over' };
  if (r.reversed) return { label, tone: 'text-faint line-through' };
  if (label === 'Needs split' || label === 'Needs principal' || label.includes('split not known')) return { label, tone: 'text-amber' };
  if (label === 'In opening balance') return { label, tone: 'text-faint' };
  return { label, tone: 'text-under' };
}

const RECORD_FILTERS = { all: 'All entries', ledger: 'Logged here', manual: 'Entered by hand', link: 'Linked' } as const;

export function HistoryTab({
  s,
  summaries,
  data,
  locale,
  money,
  onPay,
  onEditPayment,
  onChanged,
}: {
  s: LoanSummary;
  summaries: LoanSummary[];
  data: LoanUIData;
  locale: string;
  money: Money;
  onPay: () => void;
  onEditPayment: (id: string) => void;
  onChanged: () => void;
}) {
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState('all');
  const [record, setRecord] = useState<keyof typeof RECORD_FILTERS>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [splitting, setSplitting] = useState<LoanLedgerRow | null>(null);
  const [past, setPast] = useState<{ row: LoanLedgerRow | null } | null>(null);
  const [linking, setLinking] = useState(false);
  const [editLink, setEditLink] = useState<LoanLedgerRow | null>(null);
  const [moving, setMoving] = useState<LoanLedgerRow | null>(null);
  const [linked, setLinked] = useState<{ batch: string; count: number } | null>(null);
  const { error, run } = useRunner(onChanged);
  const L = s.lifetime;

  const years = [...new Set(s.ledger.map((r) => r.date.slice(0, 4)))].sort().reverse();
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const thisMonth = todayISO().slice(0, 7);
    return [...s.ledger]
      .filter((r) => {
        if (period === 'month' && r.date.slice(0, 7) !== thisMonth) return false;
        if (/^\d{4}$/.test(period) && !r.date.startsWith(period)) return false;
        if (period === 'range' && ((from && r.date < from) || (to && r.date > to))) return false;
        if (record !== 'all' && r.record !== record) return false;
        if (!q) return true;
        return [r.name, r.note, r.reference, r.payer, r.recipient, sourceLabel(r, data)].some((v) => v.toLowerCase().includes(q)) || (r.amount / 100).toFixed(2).includes(q);
      })
      .reverse();
  }, [s.ledger, query, period, from, to, record, data]);

  function exportCsv() {
    downloadText(`${s.account.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-history.csv`, statementCsv(s, [...rows].reverse()), 'text/csv');
  }

  async function remove(r: LoanLedgerRow) {
    if (r.record === 'link') {
      if (!window.confirm(`Unlink “${r.name}” from this loan? The transaction stays exactly as it is in your accounts and history.${r.beforeOpening ? '' : ` The principal owed goes back up by ${money(-r.change)}.`}`)) return;
      await run(() => removePastPayment(r.id));
      return;
    }
    if (r.record === 'manual') {
      if (!window.confirm(`Delete this historical payment of ${money(r.amount)} on ${dateLabel(r.date, locale, true)}? No account balance changes.${r.beforeOpening ? '' : ` The principal owed goes back up by ${money(-r.change)}.`} You can undo right after.`)) return;
      await run(() => removePastPayment(r.id));
      return;
    }
    const what = r.kind === 'payment' ? 'payment' : r.kind === 'disbursement' ? 'disbursement' : 'entry';
    if (!window.confirm(`Delete this ${what} of ${money(r.amount)} on ${dateLabel(r.date, locale, true)}? Balances are recalculated without it. You can undo right after.`)) return;
    await run(() => softDelete(r.table, r.id));
  }

  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onPay} className={`${PRIMARY} inline-flex items-center gap-1.5 py-1.5 text-[12.5px]`}>
          <HandCoins size={14} aria-hidden="true" /> Log payment
        </button>
        <button type="button" onClick={() => setPast({ row: null })} className={SMALL}>
          <History size={13} aria-hidden="true" /> Add historical payment
        </button>
        <button type="button" onClick={() => setLinking(true)} className={SMALL}>
          <Link2 size={13} aria-hidden="true" /> Link existing transactions
        </button>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-2xl border border-rule p-3 text-[12px] sm:grid-cols-4" aria-label="Payment totals">
        {s.account.openingDate && (
          <>
            <Stat label={`Recorded before ${dateLabel(s.account.openingDate, locale, true)}`} value={money(L.before.paid)} hint={`${L.before.payments} ${L.before.payments === 1 ? 'payment' : 'payments'}`} />
            <Stat label="Since tracking started" value={money(L.since.paid)} hint={`${L.since.payments} ${L.since.payments === 1 ? 'payment' : 'payments'}`} />
          </>
        )}
        <Stat label="Principal repaid (recorded)" value={money(L.all.principal)} />
        <Stat label="Interest paid (recorded)" value={money(L.all.interest)} />
        <Stat label="Fees paid (recorded)" value={money(L.all.fees)} />
        <Stat label="Not assigned yet" value={money(L.all.unallocated)} hint={L.all.unallocatedCount ? `${L.all.unallocatedCount} ${L.all.unallocatedCount === 1 ? 'payment' : 'payments'}` : undefined} tone={L.all.unallocated ? 'text-amber' : undefined} />
        <Stat label="Principal owed now" value={money(Math.max(0, s.outstanding))} />
        {!s.account.openingDate && <Stat label="Total recorded" value={money(L.all.paid)} hint={`${L.all.payments} ${L.all.payments === 1 ? 'payment' : 'payments'}`} />}
      </dl>
      <p className="-mt-1 text-[11.5px] text-faint">Totals cover only payments recorded, entered or linked here. Earlier payments you haven’t added aren’t estimated.</p>
      {linked && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-under-soft px-3 py-2 text-[12.5px] text-ink">
          <CheckCircle2 size={14} className="text-under" aria-hidden="true" />
          <span className="flex-1">
            Linked {linked.count} {linked.count === 1 ? 'transaction' : 'transactions'}. Your accounts didn’t change.
          </span>
          <button
            type="button"
            className="font-medium underline"
            onClick={() =>
              void run(async () => {
                await unlinkBatch(linked.batch);
                setLinked(null);
              })
            }
          >
            Undo
          </button>
        </p>
      )}
      {L.missing > 0 && (
        <p className="flex gap-2 rounded-xl bg-over-soft px-3 py-2 text-[12px] text-over">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          {L.missing} linked {L.missing === 1 ? 'transaction was' : 'transactions were'} deleted, so {L.missing === 1 ? 'it no longer counts' : 'they no longer count'}. Restore the transaction or unlink it here.
        </p>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="relative min-w-[180px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input className={`${FIELD} pl-8 text-[13.5px]`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search payments" aria-label="Search payments" />
        </label>
        <select className={`${FIELD_AUTO} text-[13.5px]`} value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period">
          <option value="all">All dates</option>
          <option value="month">This month</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
          <option value="range">Date range…</option>
        </select>
        <select className={`${FIELD_AUTO} text-[13.5px]`} value={record} onChange={(e) => setRecord(e.target.value as keyof typeof RECORD_FILTERS)} aria-label="Show">
          {Object.entries(RECORD_FILTERS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        {period === 'range' && (
          <>
            <input type="date" className={`${FIELD_AUTO} text-[13.5px]`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <input type="date" className={`${FIELD_AUTO} text-[13.5px]`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
          </>
        )}
        <button type="button" onClick={exportCsv} className={SMALL}>
          Export CSV
        </button>
      </div>
      <ErrorText>{error}</ErrorText>

      {rows.length === 0 ? (
        <p className="py-10 text-center text-[13px] text-faint">{s.ledger.length ? 'Nothing matches.' : 'No payments yet. Log one, add an older payment by hand, or link transactions you already recorded.'}</p>
      ) : (
        <div className="-mx-1 overflow-x-auto" tabIndex={0} role="region" aria-label="Loan payment history">
          <table className="w-full min-w-[860px] text-[12.5px]">
            <thead>
              <tr className="border-b border-rule text-left text-[11px] uppercase tracking-wide text-faint">
                <th className="px-2 py-2 font-medium">Date</th>
                <th className="px-2 py-2 font-medium">Due</th>
                <th className="px-2 py-2 font-medium">Type</th>
                <th className="px-2 py-2 text-right font-medium">Total</th>
                <th className="px-2 py-2 text-right font-medium">Principal</th>
                <th className="px-2 py-2 text-right font-medium">Interest</th>
                <th className="px-2 py-2 text-right font-medium">Fees</th>
                <th className="px-2 py-2 font-medium">Source</th>
                <th className="px-2 py-2 text-right font-medium">Principal after</th>
                <th className="px-2 py-2 font-medium">Status</th>
                <th className="px-2 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = statusOf(r);
                const t = r.table === 'transfers' ? data.transfers.find((x) => x.id === r.id) : null;
                return (
                  <tr key={r.key} className="border-b border-rule/60 align-top hover:bg-raised/30">
                    <td className="num whitespace-nowrap px-2 py-2 text-muted">{dateLabel(r.date, locale, true)}</td>
                    <td className="num whitespace-nowrap px-2 py-2 text-faint">{r.dueDate ? dateLabel(r.dueDate, locale) : ''}</td>
                    <td className="px-2 py-2">
                      <span className="block text-ink">
                        {r.kind === 'payment' && r.paymentType ? PAYMENT_TYPE_LABELS[r.paymentType] : KIND_LABEL[r.kind]}
                        {r.record === 'manual' && <span className="ml-1 rounded-full bg-raised px-1.5 py-px text-[10px] text-muted">Historical</span>}
                        {r.record === 'link' && <span className="ml-1 rounded-full bg-brand-soft px-1.5 py-px text-[10px] text-brand">Linked</span>}
                      </span>
                      <span className="block max-w-[200px] truncate text-[11px] text-faint" title={[r.name, r.note, r.reference].filter(Boolean).join(' · ')}>
                        {[r.note, r.reference].filter(Boolean).join(' · ') || r.name}
                      </span>
                    </td>
                    <td className="num whitespace-nowrap px-2 py-2 text-right text-ink">
                      {money(r.amount)}
                      {r.sourceAmount != null && r.sourceCurrency && <span className="block text-[11px] text-faint">sent {(r.sourceAmount / 100).toFixed(2)} {r.sourceCurrency}</span>}
                    </td>
                    <td className="num whitespace-nowrap px-2 py-2 text-right text-muted">{r.kind === 'payment' && r.principalConfirmed ? money(r.principal ?? 0) : r.kind === 'payment' ? '?' : ''}</td>
                    <td className="num whitespace-nowrap px-2 py-2 text-right text-muted">{r.interest != null ? money(r.interest) : r.kind === 'payment' ? '?' : ''}</td>
                    <td className="num whitespace-nowrap px-2 py-2 text-right text-muted">{r.fees != null ? money(r.fees) : r.kind === 'payment' ? '?' : ''}</td>
                    <td className="max-w-[170px] truncate px-2 py-2 text-muted" title={sourceLabel(r, data)}>
                      {sourceLabel(r, data)}
                    </td>
                    <td className="num whitespace-nowrap px-2 py-2 text-right text-ink">{r.balanceAfter != null ? money(r.balanceAfter) : ''}</td>
                    <td className={`whitespace-nowrap px-2 py-2 ${st.tone}`}>{st.label}</td>
                    <td className="whitespace-nowrap px-1 py-1.5 text-right">
                      {r.record !== 'ledger' ? (
                        <>
                          <IconBtn label={r.record === 'link' ? 'Edit link' : 'Edit historical payment'} onClick={() => (r.record === 'link' ? setEditLink(r) : setPast({ row: r }))}>
                            <Pencil size={13} />
                          </IconBtn>
                          <IconBtn label="Move to another loan" onClick={() => setMoving(r)}>
                            <ArrowRightLeft size={13} />
                          </IconBtn>
                          {r.record === 'link' ? (
                            <IconBtn label="Unlink (the transaction stays)" onClick={() => void remove(r)}>
                              <Unlink size={13} />
                            </IconBtn>
                          ) : (
                            <IconBtn label="Delete" danger onClick={() => void remove(r)}>
                              <Trash2 size={13} />
                            </IconBtn>
                          )}
                        </>
                      ) : (
                      <>
                      {r.kind === 'payment' && !r.splitKnown && (
                        <button type="button" onClick={() => setSplitting(r)} className="rounded-full border border-amber/50 px-2 py-0.5 text-[11px] text-amber">
                          Add split
                        </button>
                      )}
                      {r.kind === 'payment' && r.splitKnown && r.table === 'expenses' && (
                        <IconBtn label="Edit split" onClick={() => setSplitting(r)}>
                          <Pencil size={13} />
                        </IconBtn>
                      )}
                      {r.kind === 'payment' && r.table === 'transfers' && t && (
                        <IconBtn label="Edit payment" onClick={() => onEditPayment(r.id)}>
                          <Pencil size={13} />
                        </IconBtn>
                      )}
                      {r.table === 'transfers' && (
                        <IconBtn label={r.reversed ? 'Restore payment' : 'Mark as reversed (bounced or refunded)'} onClick={() => void run(() => setTransferReversed(r.id, !r.reversed))}>
                          <RotateCcw size={13} />
                        </IconBtn>
                      )}
                      {r.source === 'linked' && (
                        <IconBtn label="Unlink (back to an ordinary expense)" onClick={() => void run(() => unlinkExpense(r.id))}>
                          <Unlink size={13} />
                        </IconBtn>
                      )}
                      {r.source !== 'linked' && (
                        <IconBtn label="Delete" danger onClick={() => void remove(r)}>
                          <Trash2 size={13} />
                        </IconBtn>
                      )}
                      </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {splitting && <SplitEditor row={splitting} currency={s.currency} money={money} onClose={() => setSplitting(null)} onSaved={onChanged} />}
      {past && <PastPaymentSheet s={s} data={data} money={money} locale={locale} editing={past.row} onClose={() => setPast(null)} onSaved={onChanged} />}
      {linking && (
        <LinkTransactionsSheet
          s={s}
          data={data}
          money={money}
          locale={locale}
          onClose={() => setLinking(false)}
          onLinked={(batch, count) => {
            setLinked({ batch, count });
            onChanged();
          }}
        />
      )}
      {editLink && editLink.txTable && editLink.txId && (
        <LinkOneDialog summaries={summaries} data={data} money={(c) => money(c)} txTable={editLink.txTable} txId={editLink.txId} loanId={s.loan.id} locale={locale} onClose={() => setEditLink(null)} onSaved={onChanged} />
      )}
      {moving && <MovePaymentDialog s={s} summaries={summaries} row={moving} onClose={() => setMoving(null)} onSaved={onChanged} />}
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-faint" title={label}>
        {label}
      </dt>
      <dd className={`num text-[14px] font-medium ${tone ?? 'text-ink'}`}>{value}</dd>
      {hint && <dd className="text-[11px] text-faint">{hint}</dd>}
    </div>
  );
}

function IconBtn({ label, onClick, children, danger }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={`rounded-lg p-1.5 text-faint ${danger ? 'hover:text-over' : 'hover:text-brand'}`}>
      {children}
    </button>
  );
}

function SplitEditor({ row, currency, money, onClose, onSaved }: { row: LoanLedgerRow; currency: string; money: Money; onClose: () => void; onSaved: () => void }) {
  const [interest, setInterest] = useState(centsToInput(row.interest));
  const [fees, setFees] = useState(centsToInput(row.fees));
  const [error, setError] = useState<string | null>(null);
  const i = optionalCents(interest);
  const f = optionalCents(fees);
  const principal = i !== undefined && f !== undefined ? row.amount - (i ?? 0) - (f ?? 0) : null;
  async function save() {
    if (i === undefined || f === undefined) return setError('Check the amounts.');
    try {
      await setPaymentSplit(row.table === 'expenses' ? 'expenses' : 'transfers', row.id, i ?? 0, f ?? 0);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }
  return (
    <div className="rounded-2xl border border-amber/40 bg-amber-soft p-4">
      <h4 className="text-[13px] font-medium text-ink">
        Split the {money(row.amount)} payment on {row.date}
      </h4>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Interest">
          <MoneyInput value={interest} onChange={setInterest} currency={currency} ariaLabel="Interest" autoFocus />
        </Field>
        <Field label="Fees">
          <MoneyInput value={fees} onChange={setFees} currency={currency} ariaLabel="Fees" />
        </Field>
        <div>
          <span className="mb-1 block text-[12.5px] text-muted">Principal</span>
          <div className={`num rounded-lg border border-dashed border-rule px-3 py-2 text-[15px] ${principal != null && principal < 0 ? 'text-over' : 'text-ink'}`}>{principal != null ? money(principal) : '—'}</div>
        </div>
      </div>
      <p className="mt-2 text-[11.5px] text-faint">The principal balance is recalculated from this payment on. Nothing else changes.</p>
      <ErrorText>{error}</ErrorText>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={SECONDARY}>
          Cancel
        </button>
        <button type="button" onClick={() => void save()} className={PRIMARY}>
          Save split
        </button>
      </div>
    </div>
  );
}

/* -------------------------------- Schedule -------------------------------- */

export function ScheduleTab({ s, data, locale, money, onPay, onEdit, onChanged, onIcs }: { s: LoanSummary; data: LoanUIData; locale: string; money: Money; onPay: (due: string) => void; onEdit: () => void; onChanged: () => void; onIcs: () => void }) {
  const entry = s.loan.recurringId ? data.recurringEntries.find((r) => r.id === s.loan.recurringId && !r.deleted) : null;
  const [moving, setMoving] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [all, setAll] = useState(false);
  const [terms, setTerms] = useState(false);
  const { error, run } = useRunner(onChanged);
  const fromName = entry?.accountId ? (data.accounts.find((a) => a.id === entry.accountId)?.name ?? 'Account') : 'An account not tracked here';
  const items = [...s.overdue, ...s.upcoming].slice(0, 8);
  const rows = s.payoff?.rows ?? [];

  if (!entry) {
    return (
      <div className="space-y-3 pt-6 text-center">
        <CalendarDays size={22} className="mx-auto text-faint" aria-hidden="true" />
        <p className="text-[13px] text-faint">No repayment schedule yet. Add one to see payments due and get reminders here.</p>
        <button type="button" onClick={onEdit} className={PRIMARY}>
          Set up a schedule
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rule p-4">
        <div className="text-[12.5px] text-muted">
          <div className="num text-[15px] font-medium text-ink">
            {money(s.payment ?? entry.amount)} · {entry.frequency === 'every_n_months' ? `Every ${entry.intervalMonths ?? 2} months` : FREQUENCY_LABELS[entry.frequency ?? 'monthly']}
          </div>
          <div>From {fromName}{s.loan.maturityDate ? ` · ends ${dateLabel(s.loan.maturityDate, locale, true)}` : ''}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setTerms((v) => !v)} className={SMALL}>
            Change payment or term
          </button>
          <button type="button" onClick={onEdit} className={SMALL}>
            Edit schedule
          </button>
          <button type="button" onClick={onIcs} className={SMALL}>
            <CalendarDays size={13} aria-hidden="true" /> Calendar file
          </button>
        </div>
      </div>
      {terms && <TermsForm s={s} money={money} onClose={() => setTerms(false)} onChanged={onChanged} />}
      <ErrorText>{error}</ErrorText>

      <div>
        <h3 className="mb-2 text-[13px] font-medium text-ink">Payments due</h3>
        {items.length === 0 ? (
          <p className="text-[12.5px] text-faint">Nothing due in the next six months.</p>
        ) : (
          <ul className="space-y-1.5">
            {items.map((u) => (
              <li key={u.dueDate} className="rounded-xl border border-rule px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <span className={`rounded-full px-2 py-px text-[11px] font-medium ${u.status === 'overdue' ? 'bg-over-soft text-over' : u.status === 'due today' ? 'bg-amber-soft text-amber' : 'bg-brand-soft text-brand'}`}>
                    {u.status === 'overdue' ? 'Overdue' : u.status === 'due today' ? 'Due today' : u.effectiveDate !== u.dueDate ? 'Rescheduled' : 'Upcoming'}
                  </span>
                  <span className="num text-ink">{dateLabel(u.effectiveDate, locale, true)}</span>
                  {u.effectiveDate !== u.dueDate && <span className="text-[11px] text-faint">was {dateLabel(u.dueDate, locale)}</span>}
                  <span className="num ml-auto text-ink">{money(u.amount)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => onPay(u.dueDate)} className="rounded-full bg-brand-soft px-2.5 py-0.5 text-[11.5px] font-medium text-brand">
                    Log payment
                  </button>
                  <button type="button" onClick={() => void run(() => setOccurrenceSkipped(entry.id, u.dueDate, true))} className="rounded-full border border-rule px-2.5 py-0.5 text-[11.5px] text-muted">
                    Skip
                  </button>
                  {moving === u.dueDate ? (
                    <span className="flex items-center gap-1">
                      <input type="date" className="rounded-lg border border-rule bg-paper px-2 py-0.5 text-[12px]" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="New due date" />
                      <button
                        type="button"
                        className="rounded-full border border-rule px-2.5 py-0.5 text-[11.5px] text-brand"
                        onClick={() =>
                          void run(async () => {
                            await rescheduleOccurrence(entry.id, u.dueDate, moveTo || null);
                            setMoving(null);
                          })
                        }
                      >
                        Save
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setMoving(u.dueDate);
                        setMoveTo(u.effectiveDate);
                      }}
                      className="rounded-full border border-rule px-2.5 py-0.5 text-[11.5px] text-muted"
                    >
                      {u.effectiveDate !== u.dueDate ? 'Move again' : 'Move date'}
                    </button>
                  )}
                  {u.effectiveDate !== u.dueDate && (
                    <button type="button" onClick={() => void run(() => rescheduleOccurrence(entry.id, u.dueDate, null))} className="text-[11.5px] text-faint underline">
                      Back to {dateLabel(u.dueDate, locale)}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {(entry.skipped ?? []).length > 0 && (
          <p className="mt-2 text-[11.5px] text-faint">
            Skipped:{' '}
            {(entry.skipped ?? []).slice(-4).map((d, i) => (
              <button key={d} type="button" className="underline" onClick={() => void run(() => setOccurrenceSkipped(entry.id, d, false))} title="Un-skip">
                {i ? ', ' : ''}
                {dateLabel(d, locale, true)}
              </button>
            ))}
          </p>
        )}
        {s.partial.length > 0 && (
          <p className="mt-2 text-[12px] text-amber">
            Partly paid:{' '}
            {s.partial.map((p) => `${dateLabel(p.dueDate, locale)} (${money(p.paid)} of ${money(p.scheduled)})`).join(', ')}
          </p>
        )}
      </div>

      <div>
        <h3 className="mb-1 flex items-center text-[13px] font-medium text-ink">
          Repayment plan <EstimateTag />
        </h3>
        {s.payoff ? (
          <>
            <p className="mb-2 text-[11.5px] text-faint">
              From today’s principal at today’s rate, using {CONVENTION_LABELS[s.loan.convention].toLowerCase()}, each payment made in full on time. Your lender’s figures can differ.
            </p>
            <div className="-mx-1 overflow-x-auto" tabIndex={0} role="region" aria-label="Estimated repayment plan">
              <table className="w-full min-w-[520px] text-[12.5px]">
                <thead>
                  <tr className="border-b border-rule text-left text-[11px] uppercase tracking-wide text-faint">
                    <th className="px-2 py-1.5 font-medium">#</th>
                    <th className="px-2 py-1.5 font-medium">Due</th>
                    <th className="px-2 py-1.5 text-right font-medium">Payment</th>
                    <th className="px-2 py-1.5 text-right font-medium">Interest</th>
                    <th className="px-2 py-1.5 text-right font-medium">Principal</th>
                    <th className="px-2 py-1.5 text-right font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {(all ? rows : rows.slice(0, 12)).map((r) => (
                    <tr key={r.n} className="border-b border-rule/50">
                      <td className="num px-2 py-1 text-faint">{r.n}</td>
                      <td className="num px-2 py-1 text-muted">{dateLabel(r.date, locale, true)}</td>
                      <td className="num px-2 py-1 text-right text-ink">{money(r.payment)}</td>
                      <td className="num px-2 py-1 text-right text-muted">{money(r.interest)}</td>
                      <td className="num px-2 py-1 text-right text-muted">{money(r.principal)}</td>
                      <td className="num px-2 py-1 text-right text-ink">{money(r.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > 12 && (
              <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-[12.5px] font-medium text-brand">
                {all ? 'Show fewer' : `Show all ${rows.length} payments`}
              </button>
            )}
            {s.payoff.neverPaysOff && <p className="mt-2 text-[12.5px] text-over">The regular payment doesn’t cover the interest at this rate, so the balance doesn’t go down.</p>}
          </>
        ) : (
          <p className="text-[12.5px] text-faint">{s.payoffNote}</p>
        )}
      </div>
    </div>
  );
}

function TermsForm({ s, money, onClose, onChanged }: { s: LoanSummary; money: Money; onClose: () => void; onChanged: () => void }) {
  const [date, setDate] = useState(todayISO());
  const [payment, setPayment] = useState(centsToInput(s.payment));
  const [term, setTerm] = useState(s.loan.termMonths != null ? String(s.loan.termMonths) : '');
  const [note, setNote] = useState('');
  const { error, run } = useRunner(onChanged);
  return (
    <div className="rounded-2xl border border-rule bg-raised/30 p-4">
      <h4 className="text-[13px] font-medium text-ink">New payment or term</h4>
      <p className="mt-0.5 text-[11.5px] text-faint">Applies to payments due from the date you choose. Earlier payments keep their amounts. Now {s.payment ? money(s.payment) : 'not set'}.</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="From">
          <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="New regular payment">
          <MoneyInput value={payment} onChange={setPayment} currency={s.currency} ariaLabel="New regular payment" />
        </Field>
        <Field label="Remaining term (months)">
          <input className={`${FIELD} num`} inputMode="numeric" value={term} onChange={(e) => setTerm(e.target.value)} />
        </Field>
        <Field label="Note" className="sm:col-span-3">
          <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: EMI reduced after part-payment" maxLength={200} />
        </Field>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={SECONDARY}>
          Cancel
        </button>
        <button
          type="button"
          className={PRIMARY}
          onClick={() =>
            void run(async () => {
              const p = optionalCents(payment);
              if (p === undefined) throw new Error('Check the payment amount.');
              const t = term.trim() ? Number(term) : null;
              if (t != null && (!Number.isInteger(t) || t < 1 || t > 600)) throw new Error('Check the term.');
              await addTermsChange(s.loan.id, date, p, t, note);
              onClose();
            })
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------- Rates --------------------------------- */

export function RatesTab({ s, locale, money, onAdd, onChanged }: { s: LoanSummary; locale: string; money: Money; onAdd: () => void; onChanged: () => void }) {
  const { error, run } = useRunner(onChanged);
  const today = todayISO();
  return (
    <div className="space-y-5 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rule p-4">
        <div className="text-[12.5px] text-muted">
          <div className="num text-[20px] font-semibold text-ink">{s.rate != null ? `${s.rate}%` : 'No rate yet'}</div>
          <div>
            {s.loan.rateType === 'fixed' ? 'Fixed' : 'Floating'}
            {s.loan.rateType === 'fixed' && s.loan.fixedUntil && ` until ${dateLabel(s.loan.fixedUntil, locale, true)}`}
            {s.loan.rateType === 'floating' && s.loan.benchmark && ` · ${s.loan.benchmark}${s.loan.spread != null ? ` + ${s.loan.spread} points` : ''}`}
            {s.loan.reviewDate && ` · review ${dateLabel(s.loan.reviewDate, locale, true)}`}
            {s.loan.resetDate && ` · reset ${dateLabel(s.loan.resetDate, locale, true)}`}
          </div>
        </div>
        <button type="button" onClick={onAdd} className={PRIMARY}>
          Update rate
        </button>
      </div>
      <p className="flex items-start gap-1.5 text-[11.5px] text-faint">
        <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" /> A new rate applies from its date on. Earlier periods keep the rate they had. The app never changes your rate from market data; enter what your lender tells you.
      </p>
      {s.rates.length >= 2 && <RateChart points={s.rates} today={today} />}
      <ErrorText>{error}</ErrorText>
      {s.rates.length > 0 && (
        <ul className="divide-y divide-rule rounded-2xl border border-rule">
          {[...s.rates].reverse().map((r, i) => (
            <li key={r.id} className="flex items-center gap-3 px-4 py-2.5 text-[12.5px]">
              <span className="num w-24 shrink-0 text-muted">{dateLabel(r.date, locale, true)}</span>
              <span className="num w-16 shrink-0 font-medium text-ink">{r.rate}%</span>
              <span className="min-w-0 flex-1 truncate text-faint">{r.note || (i === s.rates.length - 1 ? 'Starting rate' : '')}</span>
              {i === 0 && <span className="rounded-full bg-brand-soft px-2 py-px text-[11px] text-brand">In effect</span>}
              <button
                type="button"
                aria-label={`Delete the ${r.rate}% rate from ${r.date}`}
                className="rounded-lg p-1.5 text-faint hover:text-over"
                onClick={() => {
                  if (window.confirm(`Delete the ${r.rate}% rate from ${r.date}? Estimates will use the rates that remain.`)) void run(() => deleteLoanEvent(r.id));
                }}
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {s.termsChanges.length > 0 && (
        <div>
          <h3 className="mb-1 text-[13px] font-medium text-ink">Payment and term changes</h3>
          <ul className="space-y-1 text-[12px] text-muted">
            {[...s.termsChanges].reverse().map((t) => (
              <li key={t.id}>
                From {dateLabel(t.date, locale, true)}: {t.payment != null ? `payment ${money(t.payment)}` : ''}
                {t.payment != null && t.termMonths != null ? ', ' : ''}
                {t.termMonths != null ? `${t.termMonths} months left` : ''}
                {t.note ? ` · ${t.note}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {s.payment != null && <p className="text-[12px] text-faint">Regular payment now: {money(s.payment)}. Change it from the Schedule tab.</p>}
    </div>
  );
}

/* -------------------------------- Simulator ------------------------------- */

export function SimulatorTab({ s, locale, money, hidden }: { s: LoanSummary; locale: string; money: Money; hidden: boolean }) {
  const today = todayISO();
  const [extra, setExtra] = useState('');
  const [lump, setLump] = useState('');
  const [lumpDate, setLumpDate] = useState(today);
  const [rate, setRate] = useState('');
  const [rateDate, setRateDate] = useState(today);
  const [freq, setFreq] = useState<LoanFrequency | ''>('');
  const [term, setTerm] = useState('');

  const scenario: Scenario = {
    ...EMPTY_SCENARIO,
    extraPerPayment: Math.max(0, parseAmount(extra) ?? 0),
    lumpSum: parseAmount(lump) ? { date: lumpDate, amount: Math.max(0, parseAmount(lump) ?? 0) } : null,
    rateChange: rate.trim() && Number.isFinite(Number(rate)) && Number(rate) >= 0 ? { date: rateDate, rate: Number(rate) } : null,
    frequency: freq || null,
    termMonths: term.trim() && Number(term) > 0 ? Math.round(Number(term)) : null,
  };
  const result = simulate(s, scenario, today);
  if (!result) {
    return (
      <div className="pt-6 text-center text-[13px] text-faint">
        <p>{s.payoffNote || 'Add a rate and a regular payment to try what-ifs.'}</p>
      </div>
    );
  }
  const { baseline, scenario: sc } = result;
  const period = (n: number) => (s.frequency === 'monthly' || !s.frequency ? `${n} ${n === 1 ? 'month' : 'months'}` : `${n} payments`);
  return (
    <div className="space-y-5 pt-2">
      <p className="flex items-start gap-1.5 rounded-2xl bg-raised/40 p-3 text-[12px] text-muted">
        <Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> Try changes here without touching your records. Results are estimates, not a promise from your lender.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Extra with every payment">
          <MoneyInput value={extra} onChange={setExtra} currency={s.currency} ariaLabel="Extra with every payment" />
        </Field>
        <Field label="One-time extra payment">
          <MoneyInput value={lump} onChange={setLump} currency={s.currency} ariaLabel="One-time extra payment" />
        </Field>
        <Field label="Paid on">
          <input type="date" className={FIELD} value={lumpDate} onChange={(e) => setLumpDate(e.target.value)} />
        </Field>
        <Field label="Different rate (%)">
          <input className={`${FIELD} num`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={s.rate != null ? String(s.rate) : ''} />
        </Field>
        <Field label="From">
          <input type="date" className={FIELD} value={rateDate} onChange={(e) => setRateDate(e.target.value)} />
        </Field>
        <Field label="Pay how often">
          <select className={FIELD} value={freq} onChange={(e) => setFreq(e.target.value as LoanFrequency | '')}>
            <option value="">As now</option>
            {(['monthly', 'biweekly', 'weekly', 'quarterly'] as const).map((f) => (
              <option key={f} value={f}>
                {FREQUENCY_LABELS[f]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Finish in (months)" hint="Recalculates the payment.">
          <input className={`${FIELD} num`} inputMode="numeric" value={term} onChange={(e) => setTerm(e.target.value)} />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Outcome title="Current plan" payment={money(result.payment)} payoff={baseline.payoffDate ? dateLabel(baseline.payoffDate, locale, true) : 'Never at this payment'} remaining={period(baseline.periods)} interest={money(baseline.totalInterest)} />
        <Outcome
          title="What if"
          highlight
          payment={scenario.extraPerPayment ? `${money(result.scenarioPayment + scenario.extraPerPayment)} (incl. ${money(scenario.extraPerPayment)} extra)` : money(result.scenarioPayment)}
          payoff={sc.payoffDate ? dateLabel(sc.payoffDate, locale, true) : 'Never at this payment'}
          remaining={period(sc.periods)}
          interest={money(sc.totalInterest)}
          saved={result.interestSaved !== 0 ? `${result.interestSaved > 0 ? 'Saves' : 'Costs'} ${money(Math.abs(result.interestSaved))} in interest${result.periodsSaved > 0 ? `, ${period(result.periodsSaved)} sooner` : ''}` : undefined}
        />
      </div>
      <ScenarioChart base={baseline.rows.map((r) => ({ date: r.date, balance: r.balance }))} scenario={sc.rows.map((r) => ({ date: r.date, balance: r.balance }))} locale={locale} currency={s.currency} money={money} hidden={hidden} />
      <div>
        <h3 className="mb-1 text-[12.5px] font-medium text-ink">Assumptions</h3>
        <ul className="list-disc space-y-0.5 pl-5 text-[11.5px] text-faint">
          {result.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Outcome({ title, payment, payoff, remaining, interest, saved, highlight }: { title: string; payment: string; payoff: string; remaining: string; interest: string; saved?: string; highlight?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 ${highlight ? 'border-brand/40 bg-brand-soft/40' : 'border-rule'}`}>
      <div className="flex items-center text-[12.5px] font-medium text-ink">
        {title} <EstimateTag />
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
        <div>
          <dt className="text-faint">Payment</dt>
          <dd className="num text-ink">{payment}</dd>
        </div>
        <div>
          <dt className="text-faint">Paid off</dt>
          <dd className="num text-ink">{payoff}</dd>
        </div>
        <div>
          <dt className="text-faint">Time left</dt>
          <dd className="num text-ink">{remaining}</dd>
        </div>
        <div>
          <dt className="text-faint">Interest left</dt>
          <dd className="num text-ink">{interest}</dd>
        </div>
      </dl>
      {saved && <p className="mt-2 text-[12.5px] font-medium text-under">{saved}</p>}
    </div>
  );
}

/* -------------------------------- Statement ------------------------------- */

export function StatementTab({ s, locale, money, onChanged }: { s: LoanSummary; locale: string; money: Money; onChanged: () => void }) {
  const [date, setDate] = useState(todayISO());
  const [principal, setPrincipal] = useState('');
  const [interest, setInterest] = useState('');
  const [fees, setFees] = useState('');
  const [total, setTotal] = useState('');
  const [adjust, setAdjust] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('Matched to lender statement');
  const { error, run } = useRunner(onChanged);
  const [saved, setSaved] = useState(false);

  const tracked = principalOn(s, date);
  const p = parseAmount(principal);
  const diff = p != null ? p - tracked : null;
  const history = [...s.statements].reverse();

  async function save() {
    if (p == null || p < 0) return;
    const i = optionalCents(interest);
    const f = optionalCents(fees);
    const t = optionalCents(total);
    if (i === undefined || f === undefined || t === undefined) throw new Error('Check the amounts.');
    if (adjust && !confirmed) throw new Error('Confirm the adjustment first.');
    await reconcileLoan({ loanId: s.loan.id, date, principal: p, interest: i, fees: f, total: t, tracked, adjust, note });
    setSaved(true);
    setPrincipal('');
    setAdjust(false);
    setConfirmed(false);
  }

  return (
    <div className="space-y-4 pt-2">
      <p className="text-[12.5px] text-faint">Compare with a statement from your lender. Nothing changes unless you choose to add an adjustment; past payments are never rewritten.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Statement date">
          <input type="date" className={FIELD} value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
          <span className="mt-1 block text-[11.5px] text-faint">
            Principal here on that date: <span className="num text-muted">{money(tracked)}</span>
          </span>
        </Field>
        <Field label="Principal on the statement">
          <MoneyInput value={principal} onChange={(v) => { setPrincipal(v); setSaved(false); }} currency={s.currency} ariaLabel="Principal on the statement" />
        </Field>
        <Field label="Unpaid interest (optional)">
          <MoneyInput value={interest} onChange={setInterest} currency={s.currency} ariaLabel="Unpaid interest on the statement" />
        </Field>
        <Field label="Fees (optional)">
          <MoneyInput value={fees} onChange={setFees} currency={s.currency} ariaLabel="Fees on the statement" />
        </Field>
        <Field label="Total owed (optional)">
          <MoneyInput value={total} onChange={setTotal} currency={s.currency} ariaLabel="Total owed on the statement" />
        </Field>
      </div>

      {diff != null && (
        <div className="rounded-2xl border border-rule bg-raised/40 p-4">
          <dl className="grid grid-cols-3 gap-3 text-[12px]">
            <div>
              <dt className="text-faint">Tracked here</dt>
              <dd className="num mt-0.5 text-[15px] text-ink">{money(tracked)}</dd>
            </div>
            <div>
              <dt className="text-faint">Lender</dt>
              <dd className="num mt-0.5 text-[15px] text-ink">{money(p!)}</dd>
            </div>
            <div>
              <dt className="text-faint">Difference</dt>
              <dd className={`num mt-0.5 text-[15px] ${diff === 0 ? 'text-under' : 'text-over'}`}>{money(Math.abs(diff))}</dd>
            </div>
          </dl>
          <p className="mt-3 flex items-start gap-2 text-[12.5px] text-muted">
            {diff === 0 ? (
              <>
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-under" aria-hidden="true" /> Matches the lender on {dateLabel(date, locale, true)}.
              </>
            ) : (
              <>
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
                {diff > 0 ? 'The lender shows more principal owed.' : 'The lender shows less principal owed.'} Common reasons: a payment’s interest split, capitalized interest, a missing payment or one dated after the statement.
                {s.unconfirmed.count > 0 && ` ${s.unconfirmed.count} payment${s.unconfirmed.count === 1 ? '' : 's'} still need a split.`}
              </>
            )}
          </p>
          {diff !== 0 && (
            <label className="mt-3 flex items-start gap-2 text-[12.5px] text-muted">
              <input type="checkbox" className="mt-0.5" checked={adjust} onChange={(e) => setAdjust(e.target.checked)} />
              Add one balance adjustment of {money(Math.abs(diff))} on {dateLabel(date, locale, true)} so the tracked principal matches. It shows in the history as an adjustment, not as a payment, income or spending.
            </label>
          )}
          {adjust && (
            <div className="mt-3 space-y-2 rounded-xl border border-amber/40 bg-amber-soft p-3">
              <Field label="Reason">
                <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} maxLength={90} />
              </Field>
              <label className="flex items-start gap-2 text-[12.5px] text-muted">
                <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                I checked the payments and want to add this adjustment.
              </label>
            </div>
          )}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
      {saved && <p className="text-[12.5px] text-under">Statement saved.</p>}
      <div className="flex justify-end">
        <button type="button" disabled={p == null || (adjust && !confirmed)} onClick={() => void run(save)} className={PRIMARY}>
          {adjust ? 'Save and add adjustment' : 'Save statement'}
        </button>
      </div>

      {history.length > 0 && (
        <div>
          <h3 className="mb-1 text-[13px] font-medium text-ink">Statements</h3>
          {history.map((h) => (
            <p key={h.id} className="text-[12px] text-muted">
              {dateLabel(h.date, locale, true)}: lender {h.principal != null ? money(h.principal) : '—'}, tracked {h.tracked != null ? money(h.tracked) : '—'}
              {h.adjustmentId ? ', adjusted' : h.principal === h.tracked ? ', matched' : ', not adjusted'}
              {h.note ? ` · ${h.note}` : ''}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

