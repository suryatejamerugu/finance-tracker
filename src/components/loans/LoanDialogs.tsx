import { useState, type ReactNode } from 'react';
import { addDisbursement, addLoanCharge, addRateChange, refinanceLoan } from '../../lib/loanStore';
import { addMonths, LOAN_TYPE_META, type LoanSummary } from '../../lib/loans';
import { parseAmount, todayISO } from '../../lib/money';
import { Sheet } from '../Sheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { centsToInput, ErrorText, Field, FIELD, MoneyInput, optionalCents, PRIMARY, SECONDARY, type LoanUIData } from './shared';

export function Dialog({ title, intro, onClose, onSubmit, submit, children }: { title: string; intro?: ReactNode; onClose: () => void; onSubmit: () => Promise<void>; submit: string; children: ReactNode }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet onClose={onClose} ariaLabel={title} variant="sheet" surfaceClassName="flex w-full max-w-md flex-col max-h-[90dvh]">
      {(close) => (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            setBusy(true);
            try {
              await onSubmit();
              close();
            } catch (err) {
              setBusy(false);
              setError(err instanceof Error ? err.message : 'Could not save. Try again.');
            }
          }}
        >
          <div className="px-6 pb-2 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
            {intro && <p className="mt-1 text-[12.5px] text-faint">{intro}</p>}
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 pb-4">
            {children}
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className={PRIMARY}>
              {submit}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function DisbursementDialog({ s, data, onClose, onSaved }: { s: LoanSummary; data: LoanUIData; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [to, setTo] = useState('');
  const [recipient, setRecipient] = useState('');
  const [arrived, setArrived] = useState('');
  const [note, setNote] = useState('');
  const accounts = data.accounts.filter((a) => !a.deleted && a.type !== 'loan').sort((a, b) => a.order - b.order);
  const dest = accounts.find((a) => a.id === to);
  return (
    <Dialog
      title="Add a disbursement"
      intro="Money the lender paid out. It raises what you owe. It is never income, and only money that landed in your account raises that account."
      submit="Add disbursement"
      onClose={onClose}
      onSubmit={async () => {
        const c = parseAmount(amount);
        if (!c || c <= 0) throw new Error('Enter the amount disbursed.');
        const a = dest && dest.currency !== s.currency ? optionalCents(arrived) : null;
        if (a === undefined) throw new Error('Check the amount that arrived.');
        await addDisbursement(s.loan.id, { date, amount: c, toAccountId: to || null, recipient, toAmount: a, note });
        onSaved();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount">
          <MoneyInput value={amount} onChange={setAmount} currency={s.currency} ariaLabel="Amount disbursed" autoFocus />
        </Field>
        <Field label="Date">
          <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label="Where did it go?">
        <select className={FIELD} value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Straight to someone else (school, seller…)</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              Into {a.name} ({a.currency})
            </option>
          ))}
        </select>
      </Field>
      {!to && (
        <Field label="Paid to">
          <input className={FIELD} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="For example: State University" maxLength={120} />
        </Field>
      )}
      {dest && dest.currency !== s.currency && (
        <Field label={`Amount that arrived in ${dest.currency}`}>
          <MoneyInput value={arrived} onChange={setArrived} currency={dest.currency} ariaLabel="Amount that arrived" />
        </Field>
      )}
      <Field label="Note (optional)">
        <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: Spring semester tuition" maxLength={500} />
      </Field>
    </Dialog>
  );
}

export function RateDialog({ s, onClose, onSaved }: { s: LoanSummary; onClose: () => void; onSaved: () => void }) {
  const [rate, setRate] = useState('');
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState('');
  return (
    <Dialog
      title="Update the interest rate"
      intro={`Now ${s.rate != null ? `${s.rate}%` : 'not set'}. The new rate applies from the date you pick; earlier periods keep their rate.`}
      submit="Save rate"
      onClose={onClose}
      onSubmit={async () => {
        const r = Number(rate.replace(/[%\s]/g, ''));
        if (!rate.trim() || !Number.isFinite(r)) throw new Error('Enter the new rate, like 12.')
        await addRateChange(s.loan.id, date, r, note);
        onSaved();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="New rate (% a year)">
          <input className={`${FIELD} num`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="For example: 12" autoFocus />
        </Field>
        <Field label="Effective from">
          <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label="Note (optional)">
        <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: Lender reset after RBI change" maxLength={200} />
      </Field>
    </Dialog>
  );
}

export function ChargeDialog({ s, onClose, onSaved }: { s: LoanSummary; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<'interest' | 'fee'>('interest');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState('');
  return (
    <Dialog
      title="Interest or fee added to the balance"
      intro="For interest the lender capitalized (added to principal) or a fee charged to the loan. It raises what you owe and counts as interest or fee expense."
      submit="Add"
      onClose={onClose}
      onSubmit={async () => {
        const c = parseAmount(amount);
        if (!c || c <= 0) throw new Error('Enter the amount added.');
        await addLoanCharge(s.loan.id, { date, amount: c, kind, note });
        onSaved();
      }}
    >
      <SegmentedControl ariaLabel="What was added" fullWidth value={kind} onChange={setKind} options={[{ value: 'interest', label: 'Interest' }, { value: 'fee', label: 'Fee' }]} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount">
          <MoneyInput value={amount} onChange={setAmount} currency={s.currency} ariaLabel="Amount added" autoFocus />
        </Field>
        <Field label="Date">
          <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label="Note (optional)">
        <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: Interest capitalized after grace period" maxLength={500} />
      </Field>
    </Dialog>
  );
}

export function RefinanceDialog({ s, data, summaries, onClose, onSaved }: { s: LoanSummary; data: LoanUIData; summaries: LoanSummary[]; onClose: () => void; onSaved: () => void }) {
  void summaries;
  const [name, setName] = useState(`${s.account.name} (refinanced)`);
  const [lender, setLender] = useState('');
  const [rate, setRate] = useState('');
  const [date, setDate] = useState(todayISO());
  const [payoff, setPayoff] = useState(centsToInput(Math.max(0, s.outstanding)));
  const [interest, setInterest] = useState('');
  const [payment, setPayment] = useState('');
  const [next, setNext] = useState(addMonths(todayISO(), 1));
  const [from, setFrom] = useState(s.loan.defaultAccountId ?? '');
  const accounts = data.accounts.filter((a) => !a.deleted && a.type !== 'loan');
  return (
    <Dialog
      title={`Refinance ${s.account.name}`}
      intro="Creates the new loan and records that it paid off the old one. Both stay in your history; nothing counts as income."
      submit="Refinance"
      onClose={onClose}
      onSubmit={async () => {
        const p = parseAmount(payoff);
        if (!p || p <= 0) throw new Error('Enter the payoff amount.');
        const i = optionalCents(interest);
        if (i === undefined) throw new Error('Check the interest amount.');
        const pay = optionalCents(payment);
        if (pay === undefined) throw new Error('Check the new payment.');
        const r = rate.trim() ? Number(rate) : null;
        if (r != null && !Number.isFinite(r)) throw new Error('Check the rate.');
        await refinanceLoan(
          s.loan.id,
          {
            name,
            loanType: 'refinanced',
            lender,
            currency: s.currency,
            origin: 'new',
            startDate: date,
            rate: r,
            convention: s.loan.convention,
            categoryId: s.loan.categoryId,
            icon: LOAN_TYPE_META.refinanced.icon,
            color: s.account.color,
            schedule: pay ? { amount: pay, frequency: 'monthly', nextDate: next, fromAccountId: from || null } : null,
          },
          { date, amount: p, interest: i, fees: null },
        );
        onSaved();
      }}
    >
      <Field label="New loan name">
        <input className={FIELD} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="New lender">
          <input className={FIELD} value={lender} onChange={(e) => setLender(e.target.value)} maxLength={80} />
        </Field>
        <Field label="New rate (%)">
          <input className={`${FIELD} num`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
        <Field label="Payoff amount">
          <MoneyInput value={payoff} onChange={setPayoff} currency={s.currency} ariaLabel="Payoff amount" />
        </Field>
        <Field label="Of which interest">
          <MoneyInput value={interest} onChange={setInterest} currency={s.currency} ariaLabel="Interest in the payoff" />
        </Field>
        <Field label="Date">
          <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="New monthly payment">
          <MoneyInput value={payment} onChange={setPayment} currency={s.currency} ariaLabel="New monthly payment" />
        </Field>
        <Field label="First payment">
          <input type="date" className={FIELD} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Paid from">
          <select className={FIELD} value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">Not tracked here</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Dialog>
  );
}
