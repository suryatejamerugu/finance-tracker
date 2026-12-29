import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Cents, InterestConvention, Loan, LoanStatus, LoanType } from '../../types';
import { INTEREST_CONVENTIONS, LOAN_STATUSES, LOAN_TYPES } from '../../types';
import { CONVENTION_LABELS, LOAN_STATUS_LABELS, LOAN_TYPE_META, addMonths, type LoanFrequency } from '../../lib/loans';
import { createLoan, setLoanSchedule, updateLoan, type LoanInput, type ScheduleInput } from '../../lib/loanStore';
import { parseAmount, todayISO } from '../../lib/money';
import { CURRENCIES } from '../../lib/currency';
import { PALETTE } from '../../lib/colors';
import { FREQUENCY_LABELS } from '../../lib/recurrence';
import { Sheet } from '../Sheet';
import { IconPicker } from '../Pickers';
import { SegmentedControl } from '../ui/SegmentedControl';
import { centsToInput, ErrorText, Field, FIELD, MoneyInput, optionalCents, PRIMARY, SECONDARY, type LoanUIData } from './shared';

const FREQS: LoanFrequency[] = ['monthly', 'biweekly', 'weekly', 'quarterly', 'yearly', 'every_n_months', 'once'];

/**
 * Create or edit a loan. Only the essentials are required; everything else
 * sits under "More details" and can be added later. Opening an existing
 * loan asks for today's balance and its date, never its whole history.
 */
export function LoanFormSheet({
  data,
  editing,
  attachAccountId,
  defaultCurrency,
  onClose,
  onSaved,
}: {
  data: LoanUIData;
  editing: Loan | null;
  /** Add details to this loan account already in the wallet. */
  attachAccountId?: string | null;
  defaultCurrency: string;
  onClose: () => void;
  onSaved: (loanId: string) => void;
}) {
  const accounts = data.accounts.filter((a) => !a.deleted).sort((a, b) => a.order - b.order);
  const editAccount = editing ? accounts.find((a) => a.id === editing.accountId) : null;
  const attach = !editing && attachAccountId ? accounts.find((a) => a.id === attachAccountId) : null;
  const baseAccount = editAccount ?? attach ?? null;
  const schedule = editing?.recurringId ? data.recurringEntries.find((r) => r.id === editing.recurringId && !r.deleted) : null;
  const rates = editing ? data.loanEvents.filter((e) => e.loanId === editing.id && !e.deleted && e.type === 'rate').sort((a, b) => a.date.localeCompare(b.date)) : [];
  const cats = data.categories.filter((c) => !c.deleted).sort((a, b) => a.order - b.order);
  const debtCat = cats.find((c) => c.kind === 'debt');

  const [origin, setOrigin] = useState<'new' | 'existing'>(editing?.origin ?? (attach ? 'existing' : 'existing'));
  const [name, setName] = useState(baseAccount?.name ?? '');
  const [loanType, setLoanType] = useState<LoanType>(editing?.loanType ?? 'student');
  const [lender, setLender] = useState(editing?.lender ?? '');
  const [currency, setCurrency] = useState(baseAccount?.currency ?? defaultCurrency);
  const [icon, setIcon] = useState<string | null>(baseAccount?.icon ?? null);
  const [color, setColor] = useState<string | null>(baseAccount?.color ?? null);

  // Existing loan opening figures.
  const [outstanding, setOutstanding] = useState('');
  const [asOf, setAsOf] = useState(todayISO());
  const [accruedInterest, setAccruedInterest] = useState(centsToInput(editing?.accrued?.interest));
  const [accruedFees, setAccruedFees] = useState(centsToInput(editing?.accrued?.fees));
  const [borrowedBefore, setBorrowedBefore] = useState(centsToInput(editing?.borrowedBefore));
  const [histPrincipal, setHistPrincipal] = useState(centsToInput(editing?.history?.principalRepaid));
  const [histInterest, setHistInterest] = useState(centsToInput(editing?.history?.interestPaid));

  // New loan: first disbursement.
  const [disbAmount, setDisbAmount] = useState('');
  const [disbDate, setDisbDate] = useState(todayISO());
  const [disbTo, setDisbTo] = useState<string>('');
  const [disbArrived, setDisbArrived] = useState('');
  const [recipient, setRecipient] = useState('');

  const [approved, setApproved] = useState(centsToInput(editing?.approvedAmount));
  const [startDate, setStartDate] = useState(editing?.startDate ?? '');
  const [rate, setRate] = useState(rates.length ? String(rates[rates.length - 1].rate) : '');
  const [rateType, setRateType] = useState<'fixed' | 'floating'>(editing?.rateType ?? 'fixed');
  const [fixedUntil, setFixedUntil] = useState(editing?.fixedUntil ?? '');
  const [benchmark, setBenchmark] = useState(editing?.benchmark ?? '');
  const [spread, setSpread] = useState(editing?.spread != null ? String(editing.spread) : '');
  const [reviewDate, setReviewDate] = useState(editing?.reviewDate ?? '');
  const [resetDate, setResetDate] = useState(editing?.resetDate ?? '');
  const [convention, setConvention] = useState<InterestConvention>(editing?.convention ?? 'monthly');
  const [termMonths, setTermMonths] = useState(editing?.termMonths != null ? String(editing.termMonths) : '');
  const [maturity, setMaturity] = useState(editing?.maturityDate ?? '');
  const [status, setStatus] = useState<LoanStatus>(editing?.status ?? 'active');
  const [tracking, setTracking] = useState<'estimate' | 'manual'>(editing?.tracking ?? 'estimate');
  const [accountRef, setAccountRef] = useState('');
  const [reminderDays, setReminderDays] = useState(String(editing?.reminderDays ?? 3));
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [categoryId, setCategoryId] = useState<string>(editing ? (editing.categoryId ?? '') : (debtCat?.id ?? ''));

  const existingSchedule = !!schedule || (!editing && !!attach && data.recurringEntries.some((r) => !r.deleted && r.type === 'transfer' && r.toAccountId === attach.id));
  // Off until asked for: only the name and the balance are required to add a loan.
  const [scheduleOn, setScheduleOn] = useState(editing ? !!schedule : false);
  const [payAmount, setPayAmount] = useState(centsToInput(schedule?.amount));
  const [frequency, setFrequency] = useState<LoanFrequency>((schedule?.frequency as LoanFrequency) ?? 'monthly');
  const [intervalMonths, setIntervalMonths] = useState(String(schedule?.intervalMonths ?? 2));
  const [nextDate, setNextDate] = useState(schedule?.anchorDate && schedule.anchorDate >= todayISO() ? schedule.anchorDate : addMonths(todayISO(), 1));
  const [payFrom, setPayFrom] = useState<string>(editing ? (editing.defaultAccountId ?? '') : '');

  const [more, setMore] = useState(!!editing);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const meta = LOAN_TYPE_META[loanType];
  const shownColor = color ?? meta.color;
  const shownIcon = icon ?? meta.icon;
  const cashAccounts = accounts.filter((a) => a.type !== 'loan');
  const disbAccount = accounts.find((a) => a.id === disbTo);
  const lockedCurrency = !!baseAccount;
  const title = editing ? `Edit ${editAccount?.name ?? 'loan'}` : attach ? `Loan details for ${attach.name}` : 'New loan';

  const currencies = useMemo(() => {
    const set = new Set([currency, defaultCurrency, ...accounts.map((a) => a.currency), ...CURRENCIES.map((c) => c.code)]);
    return [...set];
  }, [currency, defaultCurrency, accounts]);

  function readNumber(v: string, what: string, opts: { min?: number; max?: number; int?: boolean } = {}): number | null {
    if (!v.trim()) return null;
    const n = Number(v.replace(/[%\s,]/g, ''));
    if (!Number.isFinite(n) || (opts.min != null && n < opts.min) || (opts.max != null && n > opts.max) || (opts.int && !Number.isInteger(n))) throw new Error(`Check the ${what}.`);
    return n;
  }
  function readCents(v: string, what: string): Cents | null {
    const c = optionalCents(v);
    if (c === undefined) throw new Error(`Enter the ${what} as an amount like 1250.40.`);
    return c;
  }

  async function save(close: () => void) {
    setError(null);
    try {
      const scheduleInput: ScheduleInput | null = scheduleOn
        ? {
            amount: (() => {
              const c = readCents(payAmount, 'regular payment');
              if (!c) throw new Error('Enter the regular payment, or turn off the schedule.');
              return c;
            })(),
            frequency,
            intervalMonths: frequency === 'every_n_months' ? readNumber(intervalMonths, 'number of months', { min: 2, max: 24, int: true }) : null,
            nextDate,
            fromAccountId: payFrom || null,
          }
        : null;
      if (scheduleOn && !nextDate) throw new Error('Pick the next payment date.');
      const common: Partial<LoanInput> = {
        name,
        loanType,
        lender,
        icon: shownIcon,
        color: shownColor,
        approvedAmount: readCents(approved, 'approved amount'),
        borrowedBefore: readCents(borrowedBefore, 'original amount'),
        historyPrincipalRepaid: readCents(histPrincipal, 'principal repaid before'),
        historyInterestPaid: readCents(histInterest, 'interest paid before'),
        accruedInterest: readCents(accruedInterest, 'interest owed'),
        accruedFees: readCents(accruedFees, 'fees owed'),
        startDate: startDate || null,
        rateType,
        fixedUntil: rateType === 'fixed' ? fixedUntil || null : null,
        benchmark: rateType === 'floating' ? benchmark : '',
        spread: rateType === 'floating' ? readNumber(spread, 'spread', { min: -50, max: 50 }) : null,
        reviewDate: reviewDate || null,
        resetDate: rateType === 'floating' ? resetDate || null : null,
        convention,
        termMonths: readNumber(termMonths, 'term', { min: 1, max: 600, int: true }),
        maturityDate: maturity || null,
        categoryId: categoryId || null,
        status,
        tracking,
        notes,
        reminderDays: readNumber(reminderDays, 'reminder days', { min: 0, max: 30, int: true }) ?? 3,
        ...(accountRef.trim() ? { accountRef } : {}),
      };
      setBusy(true);
      if (editing) {
        await updateLoan(editing.id, { ...common, asOf: editing.accrued?.asOf ?? todayISO() });
        const sameSchedule =
          schedule && scheduleInput && schedule.amount === scheduleInput.amount && schedule.frequency === scheduleInput.frequency && schedule.anchorDate === scheduleInput.nextDate && (schedule.accountId ?? '') === (scheduleInput.fromAccountId ?? '') && (schedule.intervalMonths ?? null) === (scheduleInput.intervalMonths ?? null);
        if (!sameSchedule && (scheduleInput || schedule)) await setLoanSchedule(editing.id, scheduleInput);
        onSaved(editing.id);
      } else {
        const rateValue = readNumber(rate, 'interest rate', { min: 0, max: 100 });
        const disb = origin === 'new' ? readCents(disbAmount, 'amount disbursed') : null;
        const arrived = disbAccount && disbAccount.currency !== currency ? readCents(disbArrived, 'amount that arrived') : null;
        if (disb && disbAccount && disbAccount.currency !== currency && !arrived) throw new Error(`Enter how much arrived in ${disbAccount.currency}.`);
        const id = await createLoan({
          ...(common as LoanInput),
          currency,
          origin: attach ? 'existing' : origin,
          accountId: attach?.id ?? null,
          outstanding: origin === 'existing' && !attach ? (parseAmount(outstanding) ?? undefined) : undefined,
          asOf: origin === 'existing' && !attach ? asOf : (startDate || todayISO()),
          rate: rateValue,
          schedule: scheduleInput,
          disbursements: disb ? [{ date: disbDate, amount: disb, toAccountId: disbTo || null, recipient, toAmount: arrived }] : [],
        });
        onSaved(id);
      }
      close();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    }
  }

  return (
    <Sheet onClose={onClose} ariaLabel={title} variant="sheet" surfaceClassName="flex w-full max-w-xl flex-col max-h-[94dvh]">
      {(close) => (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void save(close);
          }}
        >
          <div className="px-6 pb-2 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
            <p className="mt-1 text-[13px] text-faint">
              {editing
                ? 'Changes here never change past payments. To correct the balance, compare it with a lender statement.'
                : 'Only the name and what you owe are needed. You can add the rest later.'}
            </p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            {!editing && !attach && (
              <SegmentedControl
                ariaLabel="Which kind of loan"
                fullWidth
                size="md"
                value={origin}
                onChange={setOrigin}
                options={[
                  { value: 'existing', label: 'Already repaying' },
                  { value: 'new', label: 'A new loan' },
                ]}
              />
            )}
            {!editing && !attach && (
              <p className="-mt-2 text-[11.5px] leading-snug text-faint">
                {origin === 'existing'
                  ? 'Start from what you owe today. Nothing is added for the past: no deposit of the original amount and no made-up payments. You can link past payments later.'
                  : 'Track it from the start. Add each disbursement as it happens, to your bank or straight to a school or seller.'}
              </p>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Name" className="sm:col-span-2">
                <input className={FIELD} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Grad school loan" maxLength={80} required autoFocus={!editing} />
              </Field>
              <Field label="Type">
                <select className={FIELD} value={loanType} onChange={(e) => setLoanType(e.target.value as LoanType)}>
                  {LOAN_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {LOAN_TYPE_META[t].label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Lender">
                <input className={FIELD} value={lender} onChange={(e) => setLender(e.target.value)} placeholder="Bank, servicer or person" maxLength={80} />
              </Field>
              <Field label="Currency" hint={lockedCurrency ? 'Set by the loan’s account.' : undefined}>
                <select className={FIELD} value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={lockedCurrency}>
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Interest rate (% a year)" hint={editing ? 'To change the rate from a date, use Update rate in the loan’s details.' : undefined}>
                <input className={`${FIELD} num`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="For example: 6.8" disabled={!!editing} />
              </Field>
            </div>

            {!editing && !attach && origin === 'existing' && (
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-rule bg-raised/30 p-4 sm:grid-cols-2">
                <Field label="Principal you owe now" hint="From your latest statement or the lender’s site.">
                  <MoneyInput value={outstanding} onChange={setOutstanding} currency={currency} ariaLabel="Principal you owe now" />
                </Field>
                <Field label="As of" hint="Payments on or before this date are already in that balance.">
                  <input type="date" className={FIELD} value={asOf} max={todayISO()} onChange={(e) => setAsOf(e.target.value)} required />
                </Field>
                <Field label="Unpaid interest (optional)">
                  <MoneyInput value={accruedInterest} onChange={setAccruedInterest} currency={currency} ariaLabel="Unpaid interest" />
                </Field>
                <Field label="Unpaid fees (optional)">
                  <MoneyInput value={accruedFees} onChange={setAccruedFees} currency={currency} ariaLabel="Unpaid fees" />
                </Field>
                <Field label="Amount originally borrowed (optional)" hint="Lets the app show how much is repaid." className="sm:col-span-2">
                  <MoneyInput value={borrowedBefore} onChange={setBorrowedBefore} currency={currency} ariaLabel="Amount originally borrowed" />
                </Field>
              </div>
            )}

            {attach && (
              <p className="rounded-2xl border border-rule bg-raised/30 p-3 text-[12.5px] text-muted">
                The balance and history of {attach.name} stay exactly as they are in your wallet. This adds the lender, rate and schedule.
              </p>
            )}

            {!editing && !attach && origin === 'new' && (
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-rule bg-raised/30 p-4 sm:grid-cols-2">
                <Field label="Disbursed so far (optional)" hint="Leave empty if nothing has been paid out yet.">
                  <MoneyInput value={disbAmount} onChange={setDisbAmount} currency={currency} ariaLabel="Disbursed so far" />
                </Field>
                <Field label="Date">
                  <input type="date" className={FIELD} value={disbDate} onChange={(e) => setDisbDate(e.target.value)} />
                </Field>
                <Field label="Where did it go?" className="sm:col-span-2" hint="Only money that landed in your account raises that account’s balance. It is never counted as income.">
                  <select className={FIELD} value={disbTo} onChange={(e) => setDisbTo(e.target.value)}>
                    <option value="">Paid straight to someone else (school, seller…)</option>
                    {cashAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        Into {a.name} ({a.currency})
                      </option>
                    ))}
                  </select>
                </Field>
                {!disbTo && (
                  <Field label="Paid to" className="sm:col-span-2">
                    <input className={FIELD} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="For example: State University" maxLength={120} />
                  </Field>
                )}
                {disbAccount && disbAccount.currency !== currency && (
                  <Field label={`Amount that arrived in ${disbAccount.currency}`} className="sm:col-span-2">
                    <MoneyInput value={disbArrived} onChange={setDisbArrived} currency={disbAccount.currency} ariaLabel="Amount that arrived" />
                  </Field>
                )}
                <Field label="Start date (optional)">
                  <input type="date" className={FIELD} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </Field>
                <Field label="Approved amount (optional)" hint="Can be more than what’s been paid out.">
                  <MoneyInput value={approved} onChange={setApproved} currency={currency} ariaLabel="Approved amount" />
                </Field>
              </div>
            )}

            <div className="rounded-2xl border border-rule p-4">
              <label className="flex items-center justify-between gap-3">
                <span>
                  <span className="block text-[13.5px] font-medium text-ink">Repayment schedule</span>
                  <span className="block text-[11.5px] text-faint">
                    {existingSchedule && !editing ? 'A schedule into this account already exists and will be used.' : 'Shows payments due in Upcoming. Nothing is paid automatically.'}
                  </span>
                </span>
                <input type="checkbox" checked={scheduleOn} onChange={(e) => setScheduleOn(e.target.checked)} aria-label="Repayment schedule" className="h-4 w-4" />
              </label>
              {scheduleOn && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Regular payment">
                    <MoneyInput value={payAmount} onChange={setPayAmount} currency={currency} ariaLabel="Regular payment" />
                  </Field>
                  <Field label="How often">
                    <select className={FIELD} value={frequency} onChange={(e) => setFrequency(e.target.value as LoanFrequency)}>
                      {FREQS.map((f) => (
                        <option key={f} value={f}>
                          {f === 'every_n_months' ? 'Every few months' : FREQUENCY_LABELS[f]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {frequency === 'every_n_months' && (
                    <Field label="Every how many months">
                      <input className={`${FIELD} num`} inputMode="numeric" value={intervalMonths} onChange={(e) => setIntervalMonths(e.target.value)} />
                    </Field>
                  )}
                  <Field label={frequency === 'once' ? 'Due date' : 'Next payment date'}>
                    <input type="date" className={FIELD} value={nextDate} onChange={(e) => setNextDate(e.target.value)} required />
                  </Field>
                  <Field label="Usually paid from">
                    <select className={FIELD} value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>
                      <option value="">An account not tracked here</option>
                      {cashAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.currency})
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              )}
            </div>

            <Field label="Budget category for repayments" hint="The whole payment counts toward this budget. Only interest and fees count as spending.">
              <select className={FIELD} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">None</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>

            <button type="button" onClick={() => setMore((m) => !m)} className="inline-flex items-center gap-1 text-[13px] font-medium text-brand" aria-expanded={more}>
              <ChevronDown size={15} className={`transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true" /> More details
            </button>

            {more && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Rate type">
                    <SegmentedControl ariaLabel="Rate type" fullWidth value={rateType} onChange={setRateType} options={[{ value: 'fixed', label: 'Fixed' }, { value: 'floating', label: 'Floating' }]} />
                  </Field>
                  {rateType === 'fixed' ? (
                    <Field label="Fixed until (optional)">
                      <input type="date" className={FIELD} value={fixedUntil} onChange={(e) => setFixedUntil(e.target.value)} />
                    </Field>
                  ) : (
                    <Field label="Benchmark (optional)" hint="Only a label. The app never changes your rate from market data.">
                      <input className={FIELD} value={benchmark} onChange={(e) => setBenchmark(e.target.value)} placeholder="For example: Repo rate, SOFR" maxLength={60} />
                    </Field>
                  )}
                  {rateType === 'floating' && (
                    <>
                      <Field label="Spread (percentage points)">
                        <input className={`${FIELD} num`} inputMode="decimal" value={spread} onChange={(e) => setSpread(e.target.value)} placeholder="For example: 2.75" />
                      </Field>
                      <Field label="Next reset date">
                        <input type="date" className={FIELD} value={resetDate} onChange={(e) => setResetDate(e.target.value)} />
                      </Field>
                    </>
                  )}
                  <Field label="Next rate review">
                    <input type="date" className={FIELD} value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} />
                  </Field>
                  <Field label="How interest is worked out" hint="Used for estimates only.">
                    <select className={FIELD} value={convention} onChange={(e) => setConvention(e.target.value as InterestConvention)}>
                      {INTEREST_CONVENTIONS.map((c) => (
                        <option key={c} value={c}>
                          {CONVENTION_LABELS[c]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Term (months)">
                    <input className={`${FIELD} num`} inputMode="numeric" value={termMonths} onChange={(e) => setTermMonths(e.target.value)} placeholder="For example: 120" />
                  </Field>
                  <Field label="Maturity date">
                    <input type="date" className={FIELD} value={maturity} onChange={(e) => setMaturity(e.target.value)} />
                  </Field>
                  {(editing || origin === 'existing') && (
                    <>
                      {editing && (
                        <Field label="Amount originally borrowed">
                          <MoneyInput value={borrowedBefore} onChange={setBorrowedBefore} currency={currency} ariaLabel="Amount originally borrowed" />
                        </Field>
                      )}
                      <Field label="Approved amount">
                        <MoneyInput value={approved} onChange={setApproved} currency={currency} ariaLabel="Approved amount" />
                      </Field>
                      <Field label="Principal repaid before tracking" hint="Optional. Shown apart from what you track here.">
                        <MoneyInput value={histPrincipal} onChange={setHistPrincipal} currency={currency} ariaLabel="Principal repaid before tracking" />
                      </Field>
                      <Field label="Interest paid before tracking" hint="Optional.">
                        <MoneyInput value={histInterest} onChange={setHistInterest} currency={currency} ariaLabel="Interest paid before tracking" />
                      </Field>
                      {editing && (
                        <>
                          <Field label="Unpaid interest (lender figure)">
                            <MoneyInput value={accruedInterest} onChange={setAccruedInterest} currency={currency} ariaLabel="Unpaid interest" />
                          </Field>
                          <Field label="Unpaid fees (lender figure)">
                            <MoneyInput value={accruedFees} onChange={setAccruedFees} currency={currency} ariaLabel="Unpaid fees" />
                          </Field>
                        </>
                      )}
                      {!editing && (
                        <Field label="Start date">
                          <input type="date" className={FIELD} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                        </Field>
                      )}
                    </>
                  )}
                  <Field label="Status">
                    <select className={FIELD} value={status} onChange={(e) => setStatus(e.target.value as LoanStatus)}>
                      {LOAN_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {LOAN_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Estimates">
                    <SegmentedControl ariaLabel="Estimates" fullWidth value={tracking} onChange={setTracking} options={[{ value: 'estimate', label: 'Show' }, { value: 'manual', label: 'Recorded only' }]} />
                  </Field>
                  <Field label="Account number, last 4 only" hint={editing?.accountRef ? `Saved: ${editing.accountRef}. Type a new one to replace it.` : 'Optional. Anything longer is cut to the last 4 characters. Never enter passwords or full numbers.'}>
                    <input className={FIELD} value={accountRef} onChange={(e) => setAccountRef(e.target.value.slice(-4))} placeholder="1234" maxLength={4} autoComplete="off" />
                  </Field>
                  <Field label="Remind me this many days before">
                    <input className={`${FIELD} num`} inputMode="numeric" value={reminderDays} onChange={(e) => setReminderDays(e.target.value)} />
                  </Field>
                </div>
                <Field label="Notes">
                  <textarea className={`${FIELD} min-h-[72px]`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
                </Field>
                <div>
                  <span className="mb-1.5 block text-[12.5px] text-muted">Color</span>
                  <div className="flex flex-wrap gap-1.5">
                    {PALETTE.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => setColor(swatch)}
                        aria-label={`Use color ${swatch}`}
                        aria-pressed={shownColor === swatch}
                        className="h-6 w-6 shrink-0 rounded-full transition-transform hover:scale-110"
                        style={{ background: swatch, boxShadow: shownColor === swatch ? `0 0 0 2px var(--color-raised), 0 0 0 4px ${swatch}` : 'none' }}
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <span className="mb-1.5 block text-[12.5px] text-muted">Icon</span>
                  <IconPicker value={shownIcon} onChange={setIcon} color={shownColor} />
                </div>
              </div>
            )}
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className={PRIMARY}>
              {editing ? 'Save changes' : 'Add loan'}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

