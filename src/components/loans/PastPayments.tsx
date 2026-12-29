import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, Check, History, Info, Link2, Search } from 'lucide-react';
import { paymentParts } from '../../lib/accounting';
import {
  draftProblem,
  linkCandidates,
  linkPreview,
  possibleDuplicates,
  type LinkCandidate,
  type LinkDraft,
  type LoanLedgerRow,
  type LoanSummary,
} from '../../lib/loans';
import { addPastPayment, linkTransactions, reassignPastPayment, updateLink, updatePastPayment, type PastPaymentInput } from '../../lib/loanStore';
import { parseAmount, todayISO } from '../../lib/money';
import { CURRENCIES } from '../../lib/currency';
import { Sheet } from '../Sheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Dialog } from './LoanDialogs';
import { centsToInput, dateLabel, ErrorText, Field, FIELD, MoneyInput, optionalCents, PRIMARY, SECONDARY, SMALL, type LoanUIData } from './shared';

type Money = (c: number) => string;
type Reflected = 'opening' | 'balance';

/** The default treatment: on or before the opening balance date it's already included in it. */
export function defaultReflected(s: Pick<LoanSummary, 'account'>, date: string): Reflected {
  return s.account.openingDate && date <= s.account.openingDate ? 'opening' : 'balance';
}

/** The two ways a past payment can relate to the balance, explained where the user chooses. */
function TreatmentChoice({ value, onChange, s, money, principal, compact, locale = 'en-US' }: { value: Reflected; onChange: (v: Reflected) => void; s: LoanSummary; money: Money; principal: number | null; compact?: boolean; locale?: string }) {
  const opts: Array<{ v: Reflected; title: string; body: string }> = [
    {
      v: 'opening',
      title: 'Already in the opening balance',
      body: s.account.openingDate
        ? `The ${money(Math.max(0, -s.account.initialAmount))} you entered for ${dateLabel(s.account.openingDate, locale, true)} already includes it. It’s added to the history and lifetime totals; the principal owed doesn’t change.`
        : 'It’s added to the history and lifetime totals; the principal owed doesn’t change.',
    },
    {
      v: 'balance',
      title: 'Not reflected in the balance yet',
      body: principal != null && principal > 0 ? `Its principal lowers the principal owed by ${money(principal)}.` : 'Its principal lowers the principal owed. Enter the principal part (or interest and fees) for that.',
    },
  ];
  if (compact)
    return (
      <select className={`${FIELD} text-[13px]`} value={value} onChange={(e) => onChange(e.target.value as Reflected)} aria-label="Balance treatment">
        <option value="opening">In opening balance</option>
        <option value="balance">Lowers the balance</option>
      </select>
    );
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 block text-[12.5px] text-muted">Is it already in the loan’s balance?</legend>
      {opts.map((o) => (
        <label key={o.v} className={`flex cursor-pointer gap-2.5 rounded-xl border p-2.5 text-[12.5px] ${value === o.v ? 'border-brand bg-brand-soft/40' : 'border-rule'}`}>
          <input type="radio" name="reflected" className="mt-0.5 accent-[var(--color-brand)]" checked={value === o.v} onChange={() => onChange(o.v)} />
          <span>
            <span className="block font-medium text-ink">{o.title}</span>
            <span className="block text-faint">{o.body}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Principal / interest / fees inputs where any can be left blank. */
function SplitFields({ currency, principal, interest, fees, setPrincipal, setInterest, setFees, total, money }: { currency: string; principal: string; interest: string; fees: string; setPrincipal: (v: string) => void; setInterest: (v: string) => void; setFees: (v: string) => void; total: number | null; money: Money }) {
  const parts = total != null && total > 0 ? paymentParts(total, optionalCents(principal) ?? null, optionalCents(interest) ?? null, optionalCents(fees) ?? null) : null;
  const over = total != null && (optionalCents(principal) ?? 0) + (optionalCents(interest) ?? 0) + (optionalCents(fees) ?? 0) > total;
  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Principal">
          <MoneyInput currency={currency} value={principal} onChange={setPrincipal} placeholder={parts?.principal != null && !principal ? centsToInput(parts.principal) : 'Not known'} ariaLabel="Principal" />
        </Field>
        <Field label="Interest">
          <MoneyInput currency={currency} value={interest} onChange={setInterest} placeholder={parts?.interest != null && !interest ? centsToInput(parts.interest) : 'Not known'} ariaLabel="Interest" />
        </Field>
        <Field label="Fees, penalties">
          <MoneyInput currency={currency} value={fees} onChange={setFees} placeholder={parts?.fees != null && !fees ? centsToInput(parts.fees) : 'Not known'} ariaLabel="Fees" />
        </Field>
      </div>
      <p className={`mt-1 text-[11.5px] ${over ? 'text-over' : 'text-faint'}`}>
        {over
          ? 'These add up to more than the amount credited.'
          : parts && parts.unallocated > 0
            ? `${money(parts.unallocated)} isn’t assigned yet. It stays “not known”: it isn’t counted as interest or as principal.`
            : parts
              ? 'Fully assigned. A blank part is worked out when it’s the only one left.'
              : 'Leave any part blank if you don’t know it.'}
      </p>
    </div>
  );
}

/* --------------------------- Add / edit by hand --------------------------- */

/**
 * A payment made before the loan was tracked here, entered by hand. It goes
 * on the loan only: the account it came from is noted for the record and
 * never changes, and no spending or budget is added for past months.
 */
export function PastPaymentSheet({ s, data, money, locale, editing, onClose, onSaved }: { s: LoanSummary; data: LoanUIData; money: Money; locale: string; editing?: LoanLedgerRow | null; onClose: () => void; onSaved: () => void }) {
  const ev = editing ? data.loanEvents.find((e) => e.id === editing.id) : null;
  const currency = s.currency;
  const accounts = data.accounts.filter((a) => !a.deleted && a.type !== 'loan').sort((a, b) => a.order - b.order);
  const currencies = [...new Set([currency, ...accounts.map((a) => a.currency), ...CURRENCIES.map((c) => c.code)])];
  const [date, setDate] = useState(ev?.date ?? '');
  const [payCurrency, setPayCurrency] = useState(ev?.sourceCurrency ?? currency);
  const [paid, setPaid] = useState(centsToInput(ev?.sourceAmount));
  const [rate, setRate] = useState(ev?.fxRate ? String(ev.fxRate) : '');
  const [fxFee, setFxFee] = useState(centsToInput(ev?.fxFee));
  const [amount, setAmount] = useState(centsToInput(ev?.amount));
  const [principal, setPrincipal] = useState(centsToInput(ev?.principal));
  const [interest, setInterest] = useState(centsToInput(ev?.interest));
  const [fees, setFees] = useState(centsToInput(ev?.fees));
  const [reflected, setReflected] = useState<Reflected | null>(ev?.reflected ?? null);
  const [source, setSource] = useState<PastPaymentInput['source']>(ev?.source ?? 'tracked');
  const [sourceAccountId, setSourceAccountId] = useState(ev?.sourceAccountId ?? accounts.find((a) => a.currency === currency)?.id ?? accounts[0]?.id ?? '');
  const [payer, setPayer] = useState(ev?.payer ?? '');
  const [reference, setReference] = useState(ev?.reference ?? '');
  const [note, setNote] = useState(ev?.note ?? '');

  const cross = payCurrency !== currency;
  const paidCents = parseAmount(paid);
  const feeCents = optionalCents(fxFee) ?? 0;
  const rateNum = Number(rate);
  const computed = cross && paidCents != null && rateNum > 0 ? Math.round((paidCents - feeCents) * rateNum) : null;
  const credited = amount.trim() ? parseAmount(amount) : computed;
  const treatment: Reflected = reflected ?? (date ? defaultReflected(s, date) : 'opening');
  const parts = credited != null && credited > 0 ? paymentParts(credited, optionalCents(principal) ?? null, optionalCents(interest) ?? null, optionalCents(fees) ?? null) : null;
  const dupes = date && credited ? possibleDuplicates(s.ledger, date, credited, editing?.key) : [];
  const owedNow = Math.max(0, s.outstanding);
  const lowers = treatment === 'balance' && parts?.principal != null ? parts.principal : 0;
  const previousLowers = editing && !editing.beforeOpening ? -(editing.change ?? 0) : 0;

  async function submit() {
    if (!date) throw new Error('Enter the date of the payment.');
    if (credited == null || !(credited > 0)) throw new Error(cross ? `Enter the amount credited in ${currency}, or the exchange rate.` : 'Enter the payment amount.');
    for (const v of [principal, interest, fees, fxFee]) if (optionalCents(v) === undefined) throw new Error('Check the amounts: one of them isn’t a number.');
    const input: PastPaymentInput = {
      loanId: s.loan.id,
      date,
      amount: credited,
      principal: optionalCents(principal) ?? null,
      interest: optionalCents(interest) ?? null,
      fees: optionalCents(fees) ?? null,
      reflected: treatment,
      source,
      sourceAccountId: source === 'tracked' ? sourceAccountId : null,
      payer,
      sourceCurrency: cross ? payCurrency : null,
      sourceAmount: cross ? paidCents : null,
      fxRate: cross && rateNum > 0 ? rateNum : cross && paidCents ? Number((credited / Math.max(1, paidCents - feeCents)).toFixed(6)) : null,
      fxFee: cross ? (optionalCents(fxFee) ?? null) : null,
      reference,
      note,
    };
    if (ev) await updatePastPayment(ev.id, input);
    else await addPastPayment(input);
    onSaved();
  }

  return (
    <Dialog
      title={ev ? 'Edit historical payment' : 'Add historical payment'}
      intro={<>A payment made before you tracked this loan here, for the loan’s history. Account balances don’t change, and no spending is added to past months.</>}
      onClose={onClose}
      onSubmit={submit}
      submit={ev ? 'Save changes' : 'Add payment'}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label="Payment date">
          <input type="date" className={FIELD} value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} required aria-label="Payment date" />
        </Field>
        <Field label="Paid in">
          <select className={FIELD} value={payCurrency} onChange={(e) => setPayCurrency(e.target.value)} aria-label="Payment currency">
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {cross ? (
        <div className="space-y-2 rounded-xl border border-rule p-3">
          <div className="grid grid-cols-2 gap-2">
            <Field label={`Amount paid (${payCurrency})`}>
              <MoneyInput currency={payCurrency} value={paid} onChange={setPaid} ariaLabel={`Amount paid in ${payCurrency}`} />
            </Field>
            <Field label="Transfer fee" hint="Included in the amount paid">
              <MoneyInput currency={payCurrency} value={fxFee} onChange={setFxFee} placeholder="0.00" ariaLabel="Transfer fee" />
            </Field>
            <Field label={`Rate (${currency} per ${payCurrency})`}>
              <input inputMode="decimal" className={`${FIELD} num`} value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 83.20" aria-label="Exchange rate" />
            </Field>
            <Field label={`Credited to the loan (${currency})`}>
              <MoneyInput currency={currency} value={amount} onChange={setAmount} placeholder={computed != null ? centsToInput(computed) : '0.00'} ariaLabel={`Credited to the loan in ${currency}`} />
            </Field>
          </div>
          <p className="text-[11.5px] text-faint">Enter what the lender actually credited, or the rate you were given and it’s worked out. Not everything sent always reaches the loan.</p>
        </div>
      ) : (
        <Field label="Payment amount">
          <MoneyInput currency={currency} value={amount} onChange={setAmount} ariaLabel="Payment amount" />
        </Field>
      )}

      <SplitFields currency={currency} principal={principal} interest={interest} fees={fees} setPrincipal={setPrincipal} setInterest={setInterest} setFees={setFees} total={credited} money={money} />

      <Field label="Paid from">
        <SegmentedControl
          ariaLabel="Paid from"
          size="xs"
          value={source}
          onChange={setSource}
          options={[
            { value: 'tracked', label: 'An account here' },
            { value: 'untracked', label: 'Not tracked here' },
            { value: 'third_party', label: 'Someone else' },
          ]}
        />
      </Field>
      {source === 'tracked' && (
        <Field label="Account" hint="For the record only. This account’s balance doesn’t change.">
          <select className={FIELD} value={sourceAccountId} onChange={(e) => setSourceAccountId(e.target.value)} aria-label="Account">
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.currency})
              </option>
            ))}
          </select>
        </Field>
      )}
      {source === 'third_party' && (
        <Field label="Who paid">
          <input className={FIELD} value={payer} onChange={(e) => setPayer(e.target.value)} placeholder="e.g. a parent" aria-label="Who paid" />
        </Field>
      )}

      <TreatmentChoice value={treatment} onChange={setReflected} s={s} money={money} principal={parts?.principal ?? null} locale={locale} />

      <div className="grid grid-cols-2 gap-2">
        <Field label="Reference (optional)">
          <input className={FIELD} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Receipt or UTR no." aria-label="Reference" />
        </Field>
        <Field label="Notes (optional)">
          <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Notes" />
        </Field>
      </div>

      {dupes.length > 0 && (
        <p className="flex gap-2 rounded-xl bg-amber-soft p-2.5 text-[12px] text-ink">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
          <span>
            This looks like a payment already in the history: {dupes.map((d) => `${money(d.amount)} on ${dateLabel(d.date, locale, true)}`).join(', ')}. Check before adding it again.
          </span>
        </p>
      )}
      <div className="rounded-xl bg-raised/50 p-3 text-[12px] text-muted" aria-live="polite">
        <div className="flex justify-between">
          <span>Principal owed now</span>
          <span className="num text-ink">{money(owedNow)}</span>
        </div>
        <div className="flex justify-between">
          <span>After saving</span>
          <span className="num font-medium text-ink">{money(Math.max(0, s.outstanding - lowers + previousLowers))}</span>
        </div>
        <div className="mt-1 text-faint">Bank and card balances: no change.</div>
      </div>
    </Dialog>
  );
}

/* ------------------------------ Link drafts ------------------------------- */

interface DraftState {
  allocated: string;
  amount: string;
  rate: string;
  fee: string;
  principal: string;
  interest: string;
  fees: string;
  reflected: Reflected;
  note: string;
}

function draftFrom(state: DraftState, c: Pick<LinkCandidate, 'table' | 'id'>, cross: boolean): LinkDraft {
  const allocated = parseAmount(state.allocated) ?? 0;
  const fee = cross ? (optionalCents(state.fee) ?? null) : null;
  const rate = Number(state.rate);
  const computed = cross && rate > 0 ? Math.round((allocated - (fee ?? 0)) * rate) : null;
  const amount = state.amount.trim() ? parseAmount(state.amount) : cross ? computed : allocated;
  return {
    table: c.table,
    id: c.id,
    allocated,
    amount: amount ?? null,
    principal: optionalCents(state.principal) ?? null,
    interest: optionalCents(state.interest) ?? null,
    fees: optionalCents(state.fees) ?? null,
    reflected: state.reflected,
    fxRate: cross ? (rate > 0 ? rate : amount && allocated ? Number((amount / Math.max(1, allocated - (fee ?? 0))).toFixed(6)) : null) : null,
    fxFee: fee,
    note: state.note,
  };
}

function initialDraft(s: LoanSummary, c: LinkCandidate, existing?: { amount?: number | null; allocated?: number | null; principal?: number | null; interest?: number | null; fees?: number | null; reflected?: Reflected | null; fxRate?: number | null; fxFee?: number | null; note?: string }): DraftState {
  const cross = c.currency !== s.currency;
  return {
    allocated: centsToInput(existing?.allocated ?? c.amount),
    amount: existing?.amount != null ? centsToInput(existing.amount) : cross ? '' : '',
    rate: existing?.fxRate ? String(existing.fxRate) : '',
    fee: centsToInput(existing?.fxFee),
    principal: centsToInput(existing?.principal),
    interest: centsToInput(existing?.interest),
    fees: centsToInput(existing?.fees),
    reflected: existing?.reflected ?? defaultReflected(s, c.date),
    note: existing?.note ?? '',
  };
}

/** The fields for one transaction being linked: the part used, what was credited, the split and the treatment. */
function DraftEditor({ s, c, state, onChange, money, accountName, compact }: { s: LoanSummary; c: LinkCandidate; state: DraftState; onChange: (next: DraftState) => void; money: Money; accountName: string; compact?: boolean }) {
  const cross = c.currency !== s.currency;
  const d = draftFrom(state, c, cross);
  const problem = draftProblem(d, c.amount, cross);
  const set = (k: keyof DraftState) => (v: string) => onChange({ ...state, [k]: v });
  const fmt = (cents: number, cur: string) => `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
  const dupes = d.amount ? possibleDuplicates(s.ledger.filter((r) => r.record === 'manual'), c.date, d.amount) : [];
  return (
    <div className="space-y-2">
      <div className={`grid gap-2 ${cross ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
        <Field label={`Part used (${c.currency})`} hint={`of ${fmt(c.amount, c.currency)}`}>
          <MoneyInput currency={c.currency} value={state.allocated} onChange={set('allocated')} ariaLabel="Part of the transaction used for the loan" />
        </Field>
        {cross && (
          <>
            <Field label="Transfer fee">
              <MoneyInput currency={c.currency} value={state.fee} onChange={set('fee')} placeholder="0.00" ariaLabel="Transfer fee" />
            </Field>
            <Field label={`Rate (${s.currency}/${c.currency})`}>
              <input inputMode="decimal" className={`${FIELD} num text-[14px]`} value={state.rate} onChange={(e) => set('rate')(e.target.value)} placeholder="e.g. 83.20" aria-label="Exchange rate" />
            </Field>
          </>
        )}
        <Field label={`Credited (${s.currency})`}>
          <MoneyInput currency={s.currency} value={state.amount} onChange={set('amount')} placeholder={d.amount != null && !state.amount ? centsToInput(d.amount) : cross ? 'Required' : '0.00'} ariaLabel={`Credited to the loan in ${s.currency}`} />
        </Field>
      </div>
      <SplitFields currency={s.currency} principal={state.principal} interest={state.interest} fees={state.fees} setPrincipal={set('principal')} setInterest={set('interest')} setFees={set('fees')} total={d.amount} money={money} />
      {compact ? (
        <Field label="Balance">
          <TreatmentChoice compact value={state.reflected} onChange={(v) => onChange({ ...state, reflected: v })} s={s} money={money} principal={null} />
        </Field>
      ) : (
        <TreatmentChoice value={state.reflected} onChange={(v) => onChange({ ...state, reflected: v })} s={s} money={money} principal={d.amount ? paymentParts(d.amount, d.principal, d.interest, d.fees).principal : null} />
      )}
      {c.toAccountId && (
        <p className="flex gap-1.5 text-[11.5px] text-amber">
          <Info size={13} className="mt-px shrink-0" aria-hidden="true" /> This transfer went to {accountName}. If the payment from there is also recorded, link that one instead so it isn’t counted twice.
        </p>
      )}
      {dupes.length > 0 && <p className="text-[11.5px] text-amber">A historical payment of {money(dupes[0].amount)} on {dupes[0].date} is already entered by hand. It may be this one.</p>}
      {problem && <p className="text-[11.5px] text-over">{problem}</p>}
    </div>
  );
}

/* --------------------------- Link many at once ---------------------------- */

const PAGE = 250;

/**
 * Find existing transactions, choose the ones that were payments on this
 * loan, review each, see the overall effect, then confirm. All or none is
 * saved, and the batch can be undone in one step. The transactions
 * themselves never change.
 */
export function LinkTransactionsSheet({ s, data, money, locale, preselect, onClose, onLinked }: { s: LoanSummary; data: LoanUIData; money: Money; locale: string; preselect?: string[]; onClose: () => void; onLinked: (batch: string, count: number) => void }) {
  const candidates = useMemo(() => linkCandidates(s, data, data.settings.currency), [s, data]);
  const hasSuggestions = candidates.some((c) => c.suggested && !c.linkedLoanId && !c.blocked);
  const [step, setStep] = useState<'pick' | 'review'>(preselect?.length ? 'review' : 'pick');
  const [selected, setSelected] = useState<string[]>(preselect ?? []);
  const [drafts, setDrafts] = useState<Record<string, DraftState>>(() => {
    const out: Record<string, DraftState> = {};
    for (const key of preselect ?? []) {
      const c = candidates.find((x) => `${x.table}:${x.id}` === key);
      if (c) out[key] = initialDraft(s, c);
    }
    return out;
  });
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cat, setCat] = useState('');
  const [cur, setCur] = useState('');
  const [acct, setAcct] = useState('');
  const [type, setType] = useState<'all' | 'expense' | 'transfer'>('all');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [show, setShow] = useState<'suggested' | 'all'>(hasSuggestions ? 'suggested' : 'all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accountName = (id: string | null) => (id ? (data.accounts.find((a) => a.id === id)?.name ?? 'Account') : 'No account');
  const catName = (id: string | null) => (id ? (data.categories.find((c) => c.id === id)?.name ?? '') : '');
  const currencies = [...new Set(candidates.map((c) => c.currency))].sort();
  const usedAccounts = [...new Set(candidates.map((c) => c.accountId).filter((x): x is string => !!x))];
  const usedCats = [...new Set(candidates.map((c) => c.categoryId).filter((x): x is string => !!x))];
  const minC = parseAmount(min);
  const maxC = parseAmount(max);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return candidates.filter((c) => {
      if (show === 'suggested' && !c.suggested) return false;
      if (from && c.date < from) return false;
      if (to && c.date > to) return false;
      if (cat && c.categoryId !== cat) return false;
      if (cur && c.currency !== cur) return false;
      if (acct && c.accountId !== acct) return false;
      if (type !== 'all' && c.type !== type) return false;
      if (minC != null && c.amount < minC) return false;
      if (maxC != null && c.amount > maxC) return false;
      if (needle && !`${c.name} ${catName(c.categoryId)} ${accountName(c.accountId)}`.toLowerCase().includes(needle) && !(c.amount / 100).toFixed(2).includes(needle)) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates, show, from, to, cat, cur, acct, type, minC, maxC, q]);

  const selectable = (c: LinkCandidate) => !c.blocked && !c.linkedLoanId;
  const keyOf = (c: Pick<LinkCandidate, 'table' | 'id'>) => `${c.table}:${c.id}`;
  const byKey = useMemo(() => new Map(candidates.map((c) => [keyOf(c), c])), [candidates]);
  const chosen = selected.map((k) => byKey.get(k)).filter((c): c is LinkCandidate => !!c);
  const shownSelectable = shown.filter(selectable);
  const allShownSelected = shownSelectable.length > 0 && shownSelectable.every((c) => selected.includes(keyOf(c)));

  function toggle(c: LinkCandidate) {
    const k = keyOf(c);
    if (selected.includes(k)) setSelected(selected.filter((x) => x !== k));
    else {
      setSelected([...selected, k]);
      if (!drafts[k]) setDrafts((d) => ({ ...d, [k]: initialDraft(s, c) }));
    }
  }
  function toggleAll() {
    if (allShownSelected) {
      const drop = new Set(shownSelectable.map(keyOf));
      setSelected(selected.filter((k) => !drop.has(k)));
    } else {
      const add = shownSelectable.map(keyOf).filter((k) => !selected.includes(k));
      setSelected([...selected, ...add]);
      setDrafts((d) => {
        const next = { ...d };
        for (const c of shownSelectable) if (!next[keyOf(c)]) next[keyOf(c)] = initialDraft(s, c);
        return next;
      });
    }
  }
  const setAllTreatment = (v: Reflected | 'default') =>
    setDrafts((d) => Object.fromEntries(Object.entries(d).map(([k, st]) => [k, { ...st, reflected: v === 'default' ? defaultReflected(s, byKey.get(k)?.date ?? '') : v }])));

  const finalDrafts = chosen.map((c) => ({ ...draftFrom(drafts[keyOf(c)] ?? initialDraft(s, c), c, c.currency !== s.currency), txAmount: c.amount, currency: c.currency }));
  const preview = linkPreview(s.account, s.outstanding, finalDrafts);

  async function confirm() {
    setError(null);
    setBusy(true);
    try {
      const res = await linkTransactions(
        s.loan.id,
        finalDrafts.map(({ txAmount: _t, currency: _c, ...d }) => d),
      );
      onLinked(res.batch, res.linked);
      onClose();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Could not link. Try again.');
    }
  }

  return (
    <Sheet onClose={onClose} ariaLabel="Link existing transactions" variant="sheet" surfaceClassName="flex w-full max-w-4xl flex-col h-[94dvh] sm:h-[88dvh]">
      {(close) => (
        <>
          <div className="flex items-start gap-3 px-5 pb-3 pt-5 sm:px-6">
            {step === 'review' && (
              <button type="button" onClick={() => setStep('pick')} className="mt-0.5 rounded-full p-1.5 text-faint hover:text-ink" aria-label="Back to the transaction list">
                <ArrowLeft size={17} aria-hidden="true" />
              </button>
            )}
            <div className="min-w-0 flex-1">
              <h2 className="flex items-center gap-1.5 text-[17px] font-semibold text-ink">
                <Link2 size={16} aria-hidden="true" /> {step === 'pick' ? 'Link existing transactions' : `Review ${chosen.length} ${chosen.length === 1 ? 'payment' : 'payments'}`}
              </h2>
              <p className="mt-0.5 text-[12px] text-faint">
                {step === 'pick'
                  ? `Choose transactions that were payments on ${s.account.name}. They stay exactly as they are in your accounts, spending and budgets; the loan records them as its payments.`
                  : 'Check each one, then confirm. Nothing is saved until you do.'}
              </p>
            </div>
          </div>

          {step === 'pick' ? (
            <>
              <div className="space-y-2 px-5 pb-2 sm:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative min-w-[200px] flex-1">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
                    <input className={`${FIELD} pl-8 text-[13.5px]`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search description, category, account or amount" aria-label="Search transactions" />
                  </label>
                  <SegmentedControl
                    ariaLabel="Show"
                    size="xs"
                    value={show}
                    onChange={setShow}
                    options={[
                      { value: 'suggested', label: `Suggested (${candidates.filter((c) => c.suggested).length})` },
                      { value: 'all', label: 'All' },
                    ]}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="relative block">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] uppercase tracking-wide text-faint">From</span>
                    <input type="date" className={`${FIELD} text-[12.5px] pl-14!`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
                  </label>
                  <label className="relative block">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] uppercase tracking-wide text-faint">To</span>
                    <input type="date" className={`${FIELD} text-[12.5px] pl-10!`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
                  </label>
                  <select className={`${FIELD} text-[12.5px]`} value={type} onChange={(e) => setType(e.target.value as typeof type)} aria-label="Transaction type">
                    <option value="all">All types</option>
                    <option value="expense">Expenses</option>
                    <option value="transfer">Transfers</option>
                  </select>
                  <select className={`${FIELD} text-[12.5px]`} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
                    <option value="">All categories</option>
                    {usedCats.map((id) => (
                      <option key={id} value={id}>
                        {catName(id) || 'Category'}
                      </option>
                    ))}
                  </select>
                  <select className={`${FIELD} text-[12.5px]`} value={acct} onChange={(e) => setAcct(e.target.value)} aria-label="Payment account">
                    <option value="">All accounts</option>
                    {usedAccounts.map((id) => (
                      <option key={id} value={id}>
                        {accountName(id)}
                      </option>
                    ))}
                  </select>
                  <select className={`${FIELD} text-[12.5px]`} value={cur} onChange={(e) => setCur(e.target.value)} aria-label="Currency">
                    <option value="">All currencies</option>
                    {currencies.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input inputMode="decimal" className={`${FIELD} num text-[12.5px]`} value={min} onChange={(e) => setMin(e.target.value)} placeholder="Min amount" aria-label="Minimum amount" />
                  <input inputMode="decimal" className={`${FIELD} num text-[12.5px]`} value={max} onChange={(e) => setMax(e.target.value)} placeholder="Max amount" aria-label="Maximum amount" />
                </div>
                <div className="flex items-center justify-between text-[12px] text-faint">
                  <label className="inline-flex items-center gap-2">
                    <input type="checkbox" checked={allShownSelected} onChange={toggleAll} disabled={!shownSelectable.length} aria-label="Select all shown" /> Select all shown ({shownSelectable.length})
                  </label>
                  <span>
                    {shown.length} {shown.length === 1 ? 'transaction' : 'transactions'}
                    {shown.length > PAGE && `, first ${PAGE} shown. Narrow the filters to see the rest`}
                  </span>
                </div>
              </div>
              <ul className="min-h-0 flex-1 divide-y divide-rule/60 overflow-y-auto border-y border-rule px-3 sm:px-4" aria-label="Transactions">
                {shown.length === 0 && <li className="py-10 text-center text-[13px] text-faint">{show === 'suggested' ? 'No suggestions match. Switch to All to search everything.' : 'Nothing matches these filters.'}</li>}
                {shown.slice(0, PAGE).map((c) => {
                  const k = keyOf(c);
                  const on = selected.includes(k);
                  const disabled = !selectable(c);
                  return (
                    <li key={k}>
                      <label className={`flex items-start gap-3 px-2 py-2.5 text-[12.5px] ${disabled ? 'opacity-60' : 'cursor-pointer hover:bg-raised/40'}`}>
                        <input type="checkbox" className="mt-1" checked={on || c.linkedLoanId === s.loan.id} disabled={disabled} onChange={() => toggle(c)} aria-label={`${c.name}, ${dateLabel(c.date, locale, true)}`} />
                        <span className="num w-[84px] shrink-0 pt-px text-faint">{dateLabel(c.date, locale, true)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-ink">{c.name}</span>
                          <span className="block truncate text-[11px] text-faint">
                            {c.type === 'transfer' ? `Transfer from ${accountName(c.accountId)}${c.toAccountId ? ` to ${accountName(c.toAccountId)}` : ''}` : [catName(c.categoryId), accountName(c.accountId)].filter(Boolean).join(' · ')}
                          </span>
                          {(c.blocked || c.linkedLoanId === s.loan.id || c.reasons.length > 0) && (
                            <span className={`block text-[11px] ${c.blocked ? 'text-amber' : c.linkedLoanId === s.loan.id ? 'text-under' : 'text-brand'}`}>
                              {c.blocked ?? (c.linkedLoanId === s.loan.id ? 'Already linked to this loan' : c.reasons.join(' · '))}
                            </span>
                          )}
                        </span>
                        <span className="num shrink-0 text-right text-ink">
                          {(c.amount / 100).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-[11px] text-faint">{c.currency}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between gap-2 px-5 py-3 sm:px-6">
                <span className="text-[12.5px] text-muted">{selected.length ? `${selected.length} selected` : 'Nothing selected yet'}</span>
                <span className="flex gap-2">
                  <button type="button" onClick={close} className={SECONDARY}>
                    Cancel
                  </button>
                  <button type="button" disabled={!selected.length} onClick={() => setStep('review')} className={PRIMARY}>
                    Review {selected.length || ''}
                  </button>
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6">
                <div className="flex flex-wrap items-center gap-2 pb-2 text-[12px] text-muted">
                  <span>Balance treatment for all:</span>
                  <button type="button" className={SMALL} onClick={() => setAllTreatment('default')}>
                    By date (default)
                  </button>
                  <button type="button" className={SMALL} onClick={() => setAllTreatment('opening')}>
                    All in opening balance
                  </button>
                  <button type="button" className={SMALL} onClick={() => setAllTreatment('balance')}>
                    All lower the balance
                  </button>
                </div>
                <ol className="space-y-3 pb-4">
                  {chosen.map((c) => {
                    const k = keyOf(c);
                    return (
                      <li key={k} className="rounded-2xl border border-rule p-3">
                        <div className="mb-2 flex items-start justify-between gap-2 text-[12.5px]">
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-ink">{c.name}</span>
                            <span className="block text-[11.5px] text-faint">
                              {dateLabel(c.date, locale, true)} · {accountName(c.accountId)} · {(c.amount / 100).toFixed(2)} {c.currency}
                              {c.beforeOpening && ' · before tracking started'}
                            </span>
                          </span>
                          <button type="button" className="shrink-0 text-[11.5px] text-faint underline hover:text-ink" onClick={() => setSelected(selected.filter((x) => x !== k))}>
                            Remove
                          </button>
                        </div>
                        <DraftEditor s={s} c={c} state={drafts[k] ?? initialDraft(s, c)} onChange={(next) => setDrafts((d) => ({ ...d, [k]: next }))} money={money} accountName={accountName(c.toAccountId)} compact />
                      </li>
                    );
                  })}
                </ol>
              </div>
              <PreviewPanel s={s} preview={preview} money={money} />
              <div className="flex items-center justify-end gap-2 px-5 pb-4 sm:px-6">
                <ErrorText>{error}</ErrorText>
                <button type="button" onClick={close} className={SECONDARY}>
                  Cancel
                </button>
                <button type="button" disabled={busy || !chosen.length || preview.problems.length > 0} onClick={() => void confirm()} className={PRIMARY}>
                  <Check size={14} className="mr-1 inline" aria-hidden="true" />
                  Link {chosen.length} {chosen.length === 1 ? 'transaction' : 'transactions'}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}

function PreviewPanel({ s, preview: p, money }: { s: LoanSummary; preview: ReturnType<typeof linkPreview>; money: Money }) {
  const Row = ({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) => (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className={`num text-right ${strong ? 'font-medium text-ink' : 'text-ink'}`}>{value}</dd>
    </div>
  );
  return (
    <section aria-label="What linking will do" className="mx-5 mb-3 rounded-2xl border border-rule bg-raised/40 p-3 text-[12px] sm:mx-6">
      <h3 className="mb-1.5 text-[12.5px] font-medium text-ink">What linking will do</h3>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        <Row label="Transactions" value={p.count} />
        <Row label="Selected totals" value={p.byCurrency.map((c) => `${(c.total / 100).toFixed(2)} ${c.currency}`).join(' · ') || '—'} />
        <Row label={`Credited to the loan (${s.currency})`} value={money(p.credited)} />
        <Row label="Principal (confirmed)" value={money(p.principal)} />
        <Row label="Interest (confirmed)" value={money(p.interest)} />
        <Row label="Fees (confirmed)" value={money(p.fees)} />
        <Row label="Not assigned yet" value={money(p.unallocated)} />
        <Row label="In opening balance / lower the balance" value={`${p.inOpening} / ${p.lowering}`} />
        <Row label="Principal owed" value={p.outstandingChange === 0 ? `${money(Math.max(0, s.outstanding))}, no change` : `${money(Math.max(0, s.outstanding))} → ${money(Math.max(0, p.outstandingAfter))}`} strong />
        <Row label="Bank and card balances" value="No change" strong />
      </dl>
      {p.problems.length > 0 && <p className="mt-1.5 text-[11.5px] text-over">{p.problems.length} {p.problems.length === 1 ? 'payment needs' : 'payments need'} attention before linking (marked in red above).</p>}
    </section>
  );
}

/* ------------------------- Edit one link / link one ----------------------- */

/** Edits an existing link, or links one transaction to a chosen loan (from the transaction's own details). */
export function LinkOneDialog({ summaries, data, money, txTable, txId, loanId: initialLoanId, locale, onClose, onSaved }: { summaries: LoanSummary[]; data: LoanUIData; money: (c: number, currency: string) => string; txTable: 'expenses' | 'transfers'; txId: string; loanId?: string | null; locale: string; onClose: () => void; onSaved: () => void }) {
  const existing = data.loanEvents.find((e) => !e.deleted && e.type === 'link' && e.txTable === txTable && e.txId === txId && summaries.some((s) => s.loan.id === e.loanId));
  const open = summaries.filter((s) => s.loan.status !== 'archived' || s.loan.id === (existing?.loanId ?? initialLoanId));
  const [loanId, setLoanId] = useState(existing?.loanId ?? initialLoanId ?? open[0]?.loan.id ?? '');
  const s = summaries.find((x) => x.loan.id === loanId) ?? null;
  const candidate = s ? linkCandidates(s, data, data.settings.currency).find((c) => c.table === txTable && c.id === txId) : null;
  const [state, setState] = useState<DraftState | null>(() => (s && candidate ? initialDraft(s, candidate, existing ?? undefined) : null));
  const accountName = (id: string | null) => (id ? (data.accounts.find((a) => a.id === id)?.name ?? 'Account') : '');

  if (!summaries.length) {
    return (
      <Dialog title="Link to loan" onClose={onClose} onSubmit={async () => undefined} submit="Close">
        <p className="text-[13px] text-muted">There are no loans yet. Add one from the Loans card first.</p>
      </Dialog>
    );
  }

  async function submit() {
    if (!s || !candidate || !state) throw new Error('Choose a loan.');
    if (candidate.blocked) throw new Error(candidate.blocked);
    const d = draftFrom(state, candidate, candidate.currency !== s.currency);
    if (existing && existing.loanId !== s.loan.id) await reassignPastPayment(existing.id, s.loan.id);
    if (existing) await updateLink(existing.id, d);
    else await linkTransactions(s.loan.id, [d]);
    onSaved();
  }

  return (
    <Dialog
      title={existing ? 'Edit loan link' : 'Link to loan'}
      intro="Records this transaction as a payment on a loan. The transaction itself doesn’t change: its account, spending and budget stay as they are."
      onClose={onClose}
      onSubmit={submit}
      submit={existing ? 'Save link' : 'Link'}
    >
      <Field label="Loan">
        <select
          className={FIELD}
          value={loanId}
          onChange={(e) => {
            setLoanId(e.target.value);
            const ns = summaries.find((x) => x.loan.id === e.target.value);
            const nc = ns ? linkCandidates(ns, data, data.settings.currency).find((c) => c.table === txTable && c.id === txId) : null;
            setState(ns && nc ? initialDraft(ns, nc, existing && ns.currency === s?.currency ? existing : undefined) : null);
          }}
          aria-label="Loan"
        >
          {open.map((x) => (
            <option key={x.loan.id} value={x.loan.id}>
              {x.account.name} ({x.currency})
            </option>
          ))}
        </select>
      </Field>
      {s && candidate && state ? (
        <>
          <p className="text-[12px] text-faint">
            {candidate.name} · {dateLabel(candidate.date, locale, true)} · {(candidate.amount / 100).toFixed(2)} {candidate.currency}
          </p>
          {candidate.blocked && <p className="text-[12px] text-amber">{candidate.blocked}</p>}
          <DraftEditor s={s} c={candidate} state={state} onChange={setState} money={(c) => money(c, s.currency)} accountName={accountName(candidate.toAccountId)} />
        </>
      ) : (
        <p className="text-[12.5px] text-amber">This transaction can’t be a payment on that loan: it already moves money into or out of a loan, or is an adjustment.</p>
      )}
    </Dialog>
  );
}

/** Moves a past payment or link to another loan in the same currency. */
export function MovePaymentDialog({ s, summaries, row, onClose, onSaved }: { s: LoanSummary; summaries: LoanSummary[]; row: LoanLedgerRow; onClose: () => void; onSaved: () => void }) {
  const targets = summaries.filter((x) => x.loan.id !== s.loan.id && x.currency === s.currency);
  const [to, setTo] = useState(targets[0]?.loan.id ?? '');
  return (
    <Dialog
      title="Move to another loan"
      intro={`Moves this ${row.record === 'link' ? 'linked payment' : 'payment'} to another ${s.currency} loan. Nothing else changes.`}
      onClose={onClose}
      onSubmit={async () => {
        if (!to) throw new Error(`There’s no other ${s.currency} loan to move it to.`);
        await reassignPastPayment(row.id, to);
        onSaved();
      }}
      submit="Move"
    >
      {targets.length ? (
        <Field label="Loan">
          <select className={FIELD} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Move to loan">
            {targets.map((x) => (
              <option key={x.loan.id} value={x.loan.id}>
                {x.account.name}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <p className="text-[12.5px] text-muted">There’s no other loan in {s.currency}. To move it to a loan in another currency, unlink it and link it there with the amount credited in that currency.</p>
      )}
    </Dialog>
  );
}

export const HistoryIcon = History;
