import { useMemo, useState } from 'react';
import { ArrowRight, Info, Sparkles } from 'lucide-react';
import type { LoanPaymentType, PayerTerms } from '../../types';
import { LOAN_PAYMENT_TYPES, PAYER_TERMS } from '../../types';
import { PAYER_TERMS_LABELS, PAYMENT_TYPE_LABELS, suggestSplit, type LoanSummary } from '../../lib/loans';
import { logLoanPayment, updateLoanPayment, type PaymentInput } from '../../lib/loanStore';
import { parseAmount, todayISO } from '../../lib/money';
import { Sheet } from '../Sheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { centsToInput, dateLabel, ErrorText, Field, FIELD, MoneyInput, optionalCents, PRIMARY, SECONDARY, type LoanUIData } from './shared';

type Source = PaymentInput['source'];

/**
 * Log (or edit) a loan payment. Principal, interest and fees are kept
 * apart; when the split isn't known yet the payment is saved anyway and
 * flagged. The preview shows exactly what will change before saving.
 */
export function LogPaymentSheet({
  data,
  summaries,
  loanId: initialLoanId,
  dueDate: initialDue,
  editingId,
  money,
  locale,
  onClose,
  onSaved,
}: {
  data: LoanUIData;
  summaries: LoanSummary[];
  loanId: string | null;
  dueDate?: string | null;
  /** Edit this payment (a transfer into the loan). */
  editingId?: string | null;
  money: (c: number, currency: string) => string;
  locale: string;
  onClose: () => void;
  onSaved: (result: 'logged' | 'already-logged' | 'updated') => void;
}) {
  const editing = editingId ? data.transfers.find((t) => t.id === editingId) : null;
  const choices = summaries.filter((s) => s.loan.status !== 'archived' || s.loan.id === initialLoanId);
  const [loanId, setLoanId] = useState(initialLoanId ?? choices[0]?.loan.id ?? '');
  const s = summaries.find((x) => x.loan.id === loanId) ?? null;
  const currency = s?.currency ?? 'USD';
  const accounts = data.accounts.filter((a) => !a.deleted && a.type !== 'loan').sort((a, b) => a.order - b.order);

  const openDue = s ? [...s.overdue, ...s.upcoming.slice(0, 4)] : [];
  const [dueDate, setDueDate] = useState<string>(editing?.occurrence ?? initialDue ?? (editing ? '' : (s?.next?.dueDate ?? '')));
  const due = openDue.find((d) => d.dueDate === dueDate);

  const [date, setDate] = useState(editing?.date ?? todayISO());
  const [amount, setAmount] = useState(centsToInput(editing?.amount ?? due?.amount ?? s?.payment ?? null));
  const [source, setSource] = useState<Source>(editing ? (editing.fromAccountId ? 'tracked' : editing.funding === 'third_party' ? 'third_party' : 'untracked') : s?.loan.defaultAccountId ? 'tracked' : accounts.length ? 'tracked' : 'untracked');
  const [fromId, setFromId] = useState(editing?.fromAccountId ?? s?.loan.defaultAccountId ?? accounts.find((a) => a.currency === currency)?.id ?? accounts[0]?.id ?? '');
  const [payer, setPayer] = useState(editing?.payer ?? '');
  const [payerTerms, setPayerTerms] = useState<PayerTerms | ''>(editing?.payerTerms ?? '');
  const [credited, setCredited] = useState(centsToInput(editing?.toAmount));
  const [fxFee, setFxFee] = useState(centsToInput(editing?.fxFee));
  const [fxRate, setFxRate] = useState(editing?.fxRate ? String(editing.fxRate) : '');
  const [splitKnown, setSplitKnown] = useState(editing ? editing.interest != null || editing.fees != null : true);
  const [interest, setInterest] = useState(centsToInput(editing?.interest));
  const [fees, setFees] = useState(centsToInput(editing?.fees));
  const [suggested, setSuggested] = useState(false);
  const [paymentType, setPaymentType] = useState<LoanPaymentType>(editing?.paymentType ?? 'regular');
  const [reference, setReference] = useState(editing?.reference ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const from = source === 'tracked' ? accounts.find((a) => a.id === fromId) : undefined;
  const cross = !!from && from.currency !== currency;
  const sent = parseAmount(amount);
  const creditedCents = cross ? parseAmount(credited) : sent;
  const interestCents = splitKnown ? (optionalCents(interest) ?? 0) : null;
  const feesCents = splitKnown ? (optionalCents(fees) ?? 0) : null;
  const principal = creditedCents != null && splitKnown ? creditedCents - (interestCents ?? 0) - (feesCents ?? 0) : null;
  const category = s?.loan.categoryId ? data.categories.find((c) => c.id === s.loan.categoryId) : null;
  const opening = s?.account.openingDate ?? null;

  const preview = useMemo(() => {
    if (!s || sent == null || sent <= 0 || creditedCents == null || creditedCents <= 0) return [];
    const lines: Array<{ text: string; tone?: 'muted' | 'over' | 'under' }> = [];
    if (source === 'tracked' && from) {
      lines.push({ text: from.type === 'credit_card' ? `${from.name}: you owe ${money(sent, from.currency)} more` : `${from.name}: ${money(-sent, from.currency)}` });
    }
    if (principal != null) lines.push({ text: `${s.account.name}: principal down ${money(principal, currency)}`, tone: 'under' });
    else lines.push({ text: `${s.account.name}: down ${money(creditedCents, currency)} for now, marked as needing a split`, tone: 'muted' });
    if (source === 'third_party') {
      lines.push({ text: 'Your accounts, budget, spending and income: unchanged' });
    } else {
      const charges = (interestCents ?? 0) + (feesCents ?? 0) + (cross ? (optionalCents(fxFee) ?? 0) : 0);
      if (charges > 0) lines.push({ text: `Interest and fees counted as spending: ${cross ? `${money((interestCents ?? 0) + (feesCents ?? 0), currency)} + ${money(optionalCents(fxFee) ?? 0, from!.currency)} transfer fee` : money(charges, currency)}` });
      if (category) lines.push({ text: `${category.name} budget: ${money(sent, from?.currency ?? currency)} used` });
      lines.push({ text: 'Income: unchanged. Principal is not spending.', tone: 'muted' });
    }
    return lines;
  }, [s, sent, creditedCents, source, from, principal, interestCents, feesCents, cross, fxFee, category, currency, money]);

  function suggest() {
    if (!s || creditedCents == null) return;
    const sug = suggestSplit(s, date, creditedCents);
    if (!sug) {
      setError('Add an interest rate to this loan to get a suggested split.');
      return;
    }
    setSplitKnown(true);
    setInterest(centsToInput(sug.interest));
    setFees('');
    setSuggested(true);
  }

  async function save(close: () => void) {
    setError(null);
    if (!s) return setError('Choose a loan.');
    if (sent == null || sent <= 0) return setError('Enter the payment amount.');
    if (cross && (creditedCents == null || creditedCents <= 0)) return setError(`Enter the amount credited to the loan in ${currency}.`);
    if (splitKnown && (optionalCents(interest) === undefined || optionalCents(fees) === undefined)) return setError('Check the interest and fees amounts.');
    if (principal != null && principal < 0) return setError('Interest and fees can’t be more than the payment.');
    const input: PaymentInput = {
      loanId: s.loan.id,
      date,
      amount: sent,
      source,
      fromAccountId: source === 'tracked' ? fromId : null,
      interest: interestCents,
      fees: feesCents,
      toAmount: cross ? creditedCents : null,
      fxFee: cross ? (optionalCents(fxFee) ?? null) : null,
      fxRate: cross && fxRate.trim() ? Number(fxRate) : null,
      payer: source === 'third_party' ? payer : '',
      payerTerms: source === 'third_party' && payerTerms ? payerTerms : null,
      paymentType,
      reference,
      note,
      dueDate: dueDate || null,
      name: editing?.name,
    };
    setBusy(true);
    try {
      if (editing) {
        await updateLoanPayment(editing.id, input);
        onSaved('updated');
      } else {
        onSaved(await logLoanPayment(input));
      }
      close();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    }
  }

  const title = editing ? 'Edit loan payment' : 'Log a loan payment';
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
            <p className="mt-1 text-[13px] text-faint">Record what was actually paid. The scheduled amount and date can differ.</p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            {choices.length === 0 ? (
              <p className="text-[13px] text-faint">Add a loan first.</p>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Loan">
                    <select className={FIELD} value={loanId} onChange={(e) => setLoanId(e.target.value)} disabled={!!editing}>
                      {choices.map((c) => (
                        <option key={c.loan.id} value={c.loan.id}>
                          {c.account.name} ({c.currency})
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="For the payment due">
                    <select className={FIELD} value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={!!editing?.occurrence}>
                      <option value="">Not a scheduled payment</option>
                      {editing?.occurrence && <option value={editing.occurrence}>{dateLabel(editing.occurrence, locale, true)}</option>}
                      {openDue.map((d) => (
                        <option key={d.dueDate} value={d.dueDate}>
                          {dateLabel(d.effectiveDate, locale, true)}
                          {d.status === 'overdue' ? ' (overdue)' : d.status === 'due today' ? ' (today)' : ''} · {money(d.amount, currency)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Date paid" hint={opening ? `Must be after ${dateLabel(opening, locale, true)}, the opening balance date.` : undefined}>
                    <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} min={opening ? undefined : undefined} required />
                  </Field>
                  <Field label={cross ? `Amount sent (${from?.currency})` : 'Amount paid'}>
                    <MoneyInput value={amount} onChange={setAmount} currency={cross ? from!.currency : currency} ariaLabel="Amount paid" autoFocus />
                  </Field>
                </div>

                <div>
                  <span className="mb-1.5 block text-[12.5px] text-muted">Paid from</span>
                  <SegmentedControl
                    ariaLabel="Paid from"
                    fullWidth
                    value={source}
                    onChange={setSource}
                    options={[
                      { value: 'tracked', label: 'My account' },
                      { value: 'untracked', label: 'Not tracked here', title: 'Your own account that isn’t in this app' },
                      { value: 'third_party', label: 'Someone else' },
                    ]}
                  />
                </div>

                {source === 'tracked' && (
                  <Field label="Account">
                    <select className={FIELD} value={fromId} onChange={(e) => setFromId(e.target.value)}>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.currency})
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {source === 'untracked' && <p className="-mt-1 text-[11.5px] text-faint">The loan goes down and the payment counts in your totals, but no tracked balance changes.</p>}
                {source === 'third_party' && (
                  <div className="grid grid-cols-1 gap-3 rounded-2xl border border-rule bg-raised/30 p-4 sm:grid-cols-2">
                    <Field label="Who paid (optional)">
                      <input className={FIELD} value={payer} onChange={(e) => setPayer(e.target.value)} placeholder="For example: Mom" maxLength={80} />
                    </Field>
                    <Field label="What was it? (optional)" hint="Just a note. No income or new debt is created.">
                      <select className={FIELD} value={payerTerms} onChange={(e) => setPayerTerms(e.target.value as PayerTerms | '')}>
                        <option value="">Not specified</option>
                        {PAYER_TERMS.map((t) => (
                          <option key={t} value={t}>
                            {PAYER_TERMS_LABELS[t]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <p className="text-[11.5px] text-faint sm:col-span-2">Only the loan goes down. It isn’t your income, spending or budget use. If you owe them, add that as a separate loan.</p>
                  </div>
                )}

                {cross && (
                  <div className="grid grid-cols-1 gap-3 rounded-2xl border border-rule bg-raised/30 p-4 sm:grid-cols-2">
                    <Field label={`Credited to the loan (${currency})`} hint="From the lender’s receipt. No exchange rate is assumed.">
                      <MoneyInput value={credited} onChange={setCredited} currency={currency} ariaLabel="Amount credited to the loan" />
                    </Field>
                    <Field label={`Transfer fee (${from!.currency})`} hint="Included in the amount sent.">
                      <MoneyInput value={fxFee} onChange={setFxFee} currency={from!.currency} ariaLabel="Transfer fee" />
                    </Field>
                    <Field label="Exchange rate given (optional)" hint={sent && creditedCents ? `Works out to about ${(creditedCents / Math.max(1, sent - (optionalCents(fxFee) ?? 0))).toFixed(4)} ${currency} per ${from!.currency}.` : undefined}>
                      <input className={`${FIELD} num`} inputMode="decimal" value={fxRate} onChange={(e) => setFxRate(e.target.value)} placeholder="For example: 83.12" />
                    </Field>
                  </div>
                )}

                <div className="rounded-2xl border border-rule p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13.5px] font-medium text-ink">Principal, interest and fees</span>
                    <SegmentedControl
                      ariaLabel="Is the split known"
                      size="xs"
                      value={splitKnown ? 'known' : 'unknown'}
                      onChange={(v) => setSplitKnown(v === 'known')}
                      options={[
                        { value: 'known', label: 'I know the split' },
                        { value: 'unknown', label: 'Not sure yet' },
                      ]}
                    />
                  </div>
                  {splitKnown ? (
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <Field label="Interest">
                        <MoneyInput
                          value={interest}
                          onChange={(v) => {
                            setInterest(v);
                            setSuggested(false);
                          }}
                          currency={currency}
                          ariaLabel="Interest"
                        />
                      </Field>
                      <Field label="Fees">
                        <MoneyInput value={fees} onChange={setFees} currency={currency} ariaLabel="Fees" />
                      </Field>
                      <div>
                        <span className="mb-1 block text-[12.5px] text-muted">Principal</span>
                        <div className={`num rounded-lg border border-dashed border-rule px-3 py-2 text-[15px] ${principal != null && principal < 0 ? 'text-over' : 'text-ink'}`} aria-live="polite">
                          {principal != null ? money(principal, currency) : '—'}
                        </div>
                      </div>
                      <p className="flex items-start gap-1.5 text-[11.5px] text-faint sm:col-span-3">
                        <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                        {suggested
                          ? 'Suggested from the rate and balance. It’s an estimate: check it against your lender’s receipt.'
                          : 'Your lender’s receipt or statement shows the split. Principal is what’s left after interest and fees.'}
                      </p>
                    </div>
                  ) : (
                    <p className="mt-2 text-[12px] text-faint">The payment is saved and the loan is marked as needing a split. Until then, the principal shown is unconfirmed.</p>
                  )}
                  <button type="button" onClick={suggest} className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-brand">
                    <Sparkles size={12} aria-hidden="true" /> Suggest a split from the rate
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Type of payment">
                    <select className={FIELD} value={paymentType} onChange={(e) => setPaymentType(e.target.value as LoanPaymentType)}>
                      {LOAN_PAYMENT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {PAYMENT_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Reference (optional)">
                    <input className={FIELD} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Confirmation number" maxLength={80} autoComplete="off" />
                  </Field>
                  <Field label="Note (optional)" className="sm:col-span-2">
                    <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                  </Field>
                </div>

                {preview.length > 0 && (
                  <div className="rounded-2xl border border-brand/30 bg-brand-soft/40 p-4" aria-live="polite">
                    <h3 className="mb-1.5 text-[12.5px] font-medium text-ink">What this changes</h3>
                    <ul className="space-y-1 text-[12.5px]">
                      {preview.map((l, i) => (
                        <li key={i} className={`flex items-start gap-1.5 ${l.tone === 'under' ? 'text-under' : l.tone === 'muted' ? 'text-faint' : 'text-muted'}`}>
                          <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                          <span className="num">{l.text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !s} className={PRIMARY}>
              {editing ? 'Save payment' : 'Log payment'}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
