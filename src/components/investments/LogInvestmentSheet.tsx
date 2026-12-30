import { useMemo, useState } from 'react';
import { ArrowRight, Check, ChevronDown, History, Plus, Split, Trash2 } from 'lucide-react';
import type { InvestmentActivity, InvestmentActivityKind, InvestmentFunding, ISODate, RecurrenceFrequency } from '../../types';
import { ACTIVITY_LABELS, CONTRIBUTOR_LABELS, categoryFor, defaultInvestmentCategory, investmentTypeList, ledgerSignature, planLedger } from '../../lib/investments';
import { ASSET_KINDS, PURCHASE_KINDS, splitProblem } from '../../lib/investmentAssets';
import { AssetPicker, assetRefOf, assetValueKey, initialAssetValue, NO_ASSET_VALUE, type AssetValue } from './AssetPicker';
import { saveActivity, saveRecurringInvestment } from '../../lib/investmentStore';
import { parseAmount, todayISO } from '../../lib/money';
import { FREQUENCY_LABELS } from '../../lib/recurrence';
import { Sheet } from '../Sheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { PlatformFormSheet } from './PlatformFormSheet';
import { centsToInput, ErrorText, FIELD, Field, MoneyInput, optionalCents, PRIMARY, SECONDARY, type InvestUIData, type Money } from './shared';

export interface LogRequest {
  kind?: InvestmentActivityKind;
  platformId?: string;
  editingId?: string;
  /** Add a historical record: already reflected in your balances, nothing moves. */
  historical?: boolean;
  /** Log one occurrence of a recurring investment. */
  entryId?: string;
  dueDate?: ISODate;
}

const MAIN_KINDS: InvestmentActivityKind[] = ['invest', 'withdrawal'];
const OTHER_KINDS: InvestmentActivityKind[] = ['deposit', 'buy', 'contribution', 'sale', 'fee', 'dividend', 'move', 'adjustment'];
const TYPED: ReadonlySet<InvestmentActivityKind> = new Set(['invest', 'buy', 'contribution', 'deposit']);

/**
 * Log an investment, a withdrawal or any other platform activity. Only the
 * platform, amount and date are required. A preview shows exactly which
 * balances move before anything is saved.
 */
export function LogInvestmentSheet({
  data,
  request,
  money,
  defaultCurrency,
  onClose,
  onSaved,
}: {
  data: InvestUIData;
  request: LogRequest;
  money: Money;
  defaultCurrency: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const editing = request.editingId ? (data.investmentActivities.find((a) => a.id === request.editingId && !a.deleted) ?? null) : null;
  const entry = request.entryId ? (data.recurringEntries.find((e) => e.id === request.entryId && !e.deleted) ?? null) : null;
  const linked = !!editing?.txTable && !editing.managed;
  const platforms = data.investmentPlatforms.filter((p) => !p.deleted && (p.status === 'active' || p.id === editing?.platformId || p.id === request.platformId));
  const types = useMemo(() => investmentTypeList(data.investmentTypes), [data.investmentTypes]);
  const accounts = data.accounts.filter((a) => !a.deleted && a.type !== 'loan');
  const firstOwn = accounts.find((a) => a.type === 'checking') ?? accounts[0];

  const [kind, setKind] = useState<InvestmentActivityKind>(editing?.kind ?? request.kind ?? 'invest');
  const [platformId, setPlatformId] = useState(editing?.platformId ?? entry?.investment?.platformId ?? request.platformId ?? platforms[0]?.id ?? '');
  const [typeId, setTypeId] = useState(editing?.typeId ?? entry?.investment?.typeId ?? '');
  const [date, setDate] = useState(editing?.date ?? request.dueDate ?? todayISO());
  // A recurring entry paid from an account in another currency stores what left that account; the amount invested is entered here.
  const entryCross = (() => {
    if (!entry?.investment || entry.investment.funding !== 'tracked') return false;
    const from = data.accounts.find((a) => a.id === entry.accountId);
    const to = data.investmentPlatforms.find((p) => p.id === entry.investment!.platformId);
    return !!from && !!to && from.currency !== to.currency;
  })();
  const [amount, setAmount] = useState(centsToInput(editing?.amount ?? (entry && !entryCross ? entry.amount : null)));
  const [historical, setHistorical] = useState(editing?.historical ?? !!request.historical);
  const [funding, setFunding] = useState<InvestmentFunding>(editing?.funding ?? entry?.investment?.funding ?? 'tracked');
  const [accountId, setAccountId] = useState(editing?.accountId ?? entry?.accountId ?? firstOwn?.id ?? '');
  const [contributor, setContributor] = useState<NonNullable<InvestmentActivity['contributor']>>(editing?.contributor ?? 'employer');
  const [payer, setPayer] = useState(editing?.payer ?? '');
  const [sourceAmount, setSourceAmount] = useState(centsToInput(editing?.sourceAmount ?? (entry && entryCross ? entry.amount : null)));
  const [fxFee, setFxFee] = useState(centsToInput(editing?.fxFee ?? null));
  const [fxRate, setFxRate] = useState(editing?.fxRate != null ? String(editing.fxRate) : '');
  const [received, setReceived] = useState(centsToInput(editing?.received ?? null));
  const [toPlatformId, setToPlatformId] = useState(editing?.toPlatformId ?? '');
  const [direction, setDirection] = useState<'in' | 'out'>(editing?.direction ?? 'in');
  const [sourceId, setSourceId] = useState(editing?.sourceId ?? '');
  const [fees, setFees] = useState(centsToInput(editing?.fees ?? null));
  const assets = useMemo(() => (data.investmentAssets ?? []).filter((a) => !a.deleted), [data.investmentAssets]);
  const [assetValue, setAssetValue] = useState<AssetValue>(() => initialAssetValue(editing));
  const [split, setSplit] = useState(!!editing?.allocations?.length);
  const [parts, setParts] = useState<Array<{ v: AssetValue; amount: string }>>(() =>
    editing?.allocations?.length ? editing.allocations.map((p) => ({ v: { kind: 'asset', id: p.assetId } as AssetValue, amount: centsToInput(p.amount) })) : [{ v: initialAssetValue(editing), amount: '' }, { v: NO_ASSET_VALUE, amount: '' }],
  );
  const [quantity, setQuantity] = useState(editing?.quantity != null ? String(editing.quantity) : '');
  const [reference, setReference] = useState(editing?.reference ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [more, setMore] = useState(!!(editing?.quantity != null || editing?.fees || editing?.note || editing?.reference));
  const [repeat, setRepeat] = useState(false);
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('monthly');
  const [addingPlatform, setAddingPlatform] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);


  const platform = platforms.find((p) => p.id === platformId) ?? null;
  const currency = platform?.currency ?? defaultCurrency;
  const own = accounts.find((a) => a.id === accountId) ?? null;
  const funded = kind === 'invest' || kind === 'deposit';
  const usesAccount = (funded && funding === 'tracked') || kind === 'withdrawal' || kind === 'dividend';
  const cross = !linked && usesAccount && !!own && own.currency !== currency && !(kind === 'dividend' && !own);
  const amt = parseAmount(amount);
  const src = optionalCents(sourceAmount);
  const rcv = optionalCents(received);
  const feeC = optionalCents(fees);
  const fxFeeC = optionalCents(fxFee);
  const toPlatform = platforms.find((p) => p.id === toPlatformId) ?? null;
  const toCross = kind === 'move' && !!toPlatform && toPlatform.currency !== currency;
  const fallbackCat = defaultInvestmentCategory(data.categories, data.settings);
  const categoryId = categoryFor(typeId || null, platform, types, fallbackCat);
  const category = data.categories.find((c) => c.id === categoryId) ?? null;
  const assetKind = ASSET_KINDS.has(kind);
  const splitting = split && PURCHASE_KINDS.has(kind);
  const partCents = parts.map((p) => parseAmount(p.amount) ?? null);
  const partSum = partCents.reduce<number>((n, c) => n + (c ?? 0), 0);
  const splitError = splitting && amt ? splitProblem(amt, parts.map((p, i) => ({ key: assetValueKey(p.v, assets), amount: partCents[i] }))) : null;


  const effectiveFunding: InvestmentFunding = kind === 'contribution' ? 'third_party' : funding;
  const draft = {
    kind,
    date,
    amount: amt ?? 0,
    fees: feeC ?? null,
    funding: funded || kind === 'contribution' ? effectiveFunding : null,
    accountId: usesAccount ? accountId || null : null,
    payer,
    contributor,
    asset: '',
    note,
    reference,
    sourceAmount: cross && funded ? (src ?? null) : null,
    fxRate: fxRate.trim() ? Number(fxRate) : null,
    fxFee: cross && funded ? (fxFeeC ?? null) : null,
    received: (cross && (kind === 'withdrawal' || kind === 'dividend')) || toCross ? (rcv ?? null) : null,
    toPlatformId: kind === 'move' ? toPlatformId || null : null,
    sourceId: kind === 'dividend' ? sourceId || null : null,
    historical,
    recurringId: null,
    occurrence: null,
  };
  // Editing, and nothing that decides the transactions changed: only what was bought changes.
  const assetOnly =
    !!editing &&
    !linked &&
    ledgerSignature(editing) ===
      ledgerSignature({ ...draft, platformId, typeId: TYPED.has(kind) ? typeId || null : null, contributor: effectiveFunding === 'third_party' ? contributor : null, payer: payer.trim() || undefined, note: note.trim(), reference: reference.trim() || undefined, fees: feeC && feeC > 0 ? feeC : null, direction: kind === 'adjustment' ? direction : null, accountId: draft.accountId, sourceAmount: draft.sourceAmount, fxFee: draft.fxFee, received: draft.received });
  const plan = platform && amt ? planLedger(linked ? { ...draft, txTable: editing!.txTable, managed: false } : draft, platform, data.accounts, categoryId, toPlatform) : null;

  async function save(close: () => void) {
    setError(null);
    if (!platform) return setError('Choose or add a platform first.');
    if (amt == null || amt <= 0) return setError('Enter the amount, in ' + currency + '.');
    if ([sourceAmount, received, fees, fxFee].some((v) => v.trim() && optionalCents(v) === undefined)) return setError('One of the amounts isn’t a number.');
    if (quantity.trim() && !Number.isFinite(Number(quantity))) return setError('Quantity must be a number.');
    if (fxRate.trim() && !(Number(fxRate) > 0)) return setError('The exchange rate must be a positive number.');
    if (splitError) return setError(splitError);
    setBusy(true);
    try {
      let recurringId = entry?.id ?? editing?.recurringId ?? null;
      let occurrence = request.dueDate ?? editing?.occurrence ?? null;
      if (repeat && !editing && !entry && !historical) {
        recurringId = await saveRecurringInvestment({
          platformId: platform.id,
          typeId: typeId || null,
          amount: cross && funded ? (src ?? amt) : amt,
          frequency,
          nextDate: date,
          funding: effectiveFunding,
          accountId: effectiveFunding === 'tracked' ? accountId || null : null,
        });
        occurrence = date;
      }
      const r = await saveActivity(
        {
          kind,
          platformId: platform.id,
          typeId: TYPED.has(kind) ? typeId || null : null,
          date,
          amount: amt,
          asset: assetKind && !splitting && assetValue.kind === 'text' ? assetValue.text : '',
          assetRef: assetKind && !splitting ? assetRefOf(assetValue, TYPED.has(kind) && typeId ? typeId : undefined) : null,
          allocations: splitting ? parts.map((p, i) => ({ asset: assetRefOf(p.v)!, amount: partCents[i]! })) : null,
          quantity: quantity.trim() ? Number(quantity) : null,
          fees: feeC ?? null,
          note,
          reference,
          funding: draft.funding,
          accountId: draft.accountId,
          contributor: effectiveFunding === 'third_party' ? contributor : null,
          payer,
          sourceAmount: draft.sourceAmount,
          fxRate: draft.fxRate,
          fxFee: draft.fxFee,
          received: draft.received,
          toPlatformId: draft.toPlatformId,
          direction: kind === 'adjustment' ? direction : null,
          sourceId: draft.sourceId,
          historical,
          recurringId,
          occurrence,
        },
        editing?.id,
      );
      onSaved(r.status === 'already-logged' ? 'That one was already logged, so nothing was added.' : editing && assetOnly ? 'Asset updated. No balances changed.' : editing ? 'Investment updated.' : historical ? 'Historical record added. No balances changed.' : `${ACTIVITY_LABELS[kind]} saved.`);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const title = editing ? `Edit ${ACTIVITY_LABELS[editing.kind].toLowerCase()}` : historical ? 'Add a historical investment' : kind === 'withdrawal' ? 'Record a withdrawal' : 'Log an investment';
  const m = (c: number, cur = currency) => money(c, cur, { always: true });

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
              {historical ? 'For something that already happened and is already in your account balances. Nothing moves.' : 'Only the platform, amount and date are needed.'}
            </p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            {linked && (
              <p className="rounded-xl bg-raised/50 px-3 py-2 text-[12.5px] text-muted">
                Linked to an existing transaction. Its date and accounts stay as they are; change them in the transaction itself.
              </p>
            )}
            {!editing && !entry && (
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl
                  ariaLabel="What happened"
                  value={MAIN_KINDS.includes(kind) ? kind : ('other' as InvestmentActivityKind)}
                  onChange={(v) => setKind(v === ('other' as InvestmentActivityKind) ? 'deposit' : v)}
                  options={[
                    { value: 'invest', label: 'Invest' },
                    { value: 'withdrawal', label: 'Withdraw' },
                    { value: 'other' as InvestmentActivityKind, label: 'Other' },
                  ]}
                />
                {!MAIN_KINDS.includes(kind) && (
                  <select className={`${FIELD} w-auto! py-1.5 text-[13px]`} value={kind} onChange={(e) => setKind(e.target.value as InvestmentActivityKind)} aria-label="Kind of activity">
                    {OTHER_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {ACTIVITY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={kind === 'move' ? 'From platform' : 'Platform'}>
                <div className="flex gap-2">
                  <select
                    className={FIELD}
                    aria-label={kind === 'move' ? 'From platform' : 'Platform'}
                    value={platformId}
                    onChange={(e) => (e.target.value === '__new' ? setAddingPlatform(true) : setPlatformId(e.target.value))}
                    disabled={linked || !!entry}
                    required
                  >
                    {!platforms.length && <option value="">No platforms yet</option>}
                    {platforms.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.accountName ? ` · ${p.accountName}` : ''} ({p.currency})
                      </option>
                    ))}
                    <option value="__new">+ Add a platform…</option>
                  </select>
                </div>
              </Field>
              {TYPED.has(kind) ? (
                <Field label="Investment type (optional)">
                  <select className={FIELD} value={typeId} onChange={(e) => setTypeId(e.target.value)} aria-label="Investment type">
                    <option value="">{kind === 'deposit' ? 'Not invested yet' : 'Not set'}</option>
                    {types
                      .filter((t) => !t.hidden || t.id === typeId)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                  </select>
                </Field>
              ) : kind === 'move' ? (
                <Field label="To platform">
                  <select className={FIELD} value={toPlatformId} onChange={(e) => setToPlatformId(e.target.value)} required aria-label="To platform">
                    <option value="">Choose…</option>
                    {platforms
                      .filter((p) => p.id !== platformId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.currency})
                        </option>
                      ))}
                  </select>
                </Field>
              ) : kind === 'adjustment' ? (
                <Field label="Direction">
                  <select className={FIELD} value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')} aria-label="Direction">
                    <option value="in">Adds to platform cash</option>
                    <option value="out">Takes from platform cash</option>
                  </select>
                </Field>
              ) : (
                <div />
              )}
              {assetKind && !splitting && (
                <div className="sm:col-span-2">
                  <span className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px] text-muted">
                    <span>{kind === 'sale' || kind === 'withdrawal' ? 'Asset sold (optional)' : kind === 'dividend' ? 'Paid by (optional)' : 'Asset (optional)'}</span>
                    {PURCHASE_KINDS.has(kind) && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-brand"
                        onClick={() => {
                          setSplit(true);
                          setParts((p) => [{ v: assetValue.kind === 'text' ? NO_ASSET_VALUE : assetValue, amount: p[0]?.amount ?? '' }, ...p.slice(1)]);
                        }}
                      >
                        <Split size={13} aria-hidden="true" /> Split across assets
                      </button>
                    )}
                  </span>
                  <AssetPicker assets={assets} types={types} value={assetValue} onChange={setAssetValue} typeId={typeId || null} label="Asset" />
                </div>
              )}
              <Field label={kind === 'withdrawal' ? `Amount taken out (${currency})` : `Amount (${currency})`} hint={kind === 'withdrawal' ? 'Before any fees.' : undefined}>
                <MoneyInput value={amount} onChange={setAmount} currency={currency} ariaLabel="Amount" autoFocus={!editing} />
              </Field>
              <Field label="Date">
                <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} max={historical ? todayISO() : undefined} required disabled={linked} />
              </Field>
            </div>

            {splitting && (
              <fieldset className="rounded-2xl border border-rule p-4">
                <legend className="px-1 text-[12.5px] font-medium text-ink">Split across assets</legend>
                <p className="mb-2 text-[11.5px] text-faint">One {ACTIVITY_LABELS[kind].toLowerCase()}, divided between assets. Your account moves once, by the total.</p>
                <ul className="space-y-2">
                  {parts.map((p, i) => (
                    <li key={i} className="grid grid-cols-[minmax(0,1fr)_7.5rem_auto] items-start gap-2">
                      <AssetPicker assets={assets} types={types} value={p.v} onChange={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, v } : x)))} label={`Asset ${i + 1}`} compact />
                      <MoneyInput value={p.amount} onChange={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, amount: v } : x)))} currency={currency} ariaLabel={`Amount for asset ${i + 1}`} />
                      <button type="button" className="mt-1 rounded-full p-1.5 text-faint hover:text-over disabled:opacity-30" onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))} disabled={parts.length <= 2} aria-label={`Remove asset ${i + 1}`}>
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="flex gap-3">
                    <button type="button" className="inline-flex items-center gap-1 font-medium text-brand" onClick={() => setParts((ps) => [...ps, { v: NO_ASSET_VALUE, amount: amt && amt > partSum ? centsToInput(amt - partSum) : '' }])}>
                      <Plus size={13} aria-hidden="true" /> Add asset
                    </button>
                    <button
                      type="button"
                      className="text-faint hover:text-ink"
                      onClick={() => {
                        setSplit(false);
                        setAssetValue(parts.find((p) => p.v.kind !== 'none')?.v ?? NO_ASSET_VALUE);
                      }}
                    >
                      Don’t split
                    </button>
                  </span>
                  {amt ? (
                    <span className={`num ${partSum === amt ? 'text-under' : 'text-amber'}`} aria-live="polite">
                      {partSum === amt ? (
                        <span className="inline-flex items-center gap-1">
                          <Check size={12} aria-hidden="true" /> Adds up to {m(amt)}
                        </span>
                      ) : partSum < amt ? (
                        `${m(amt - partSum)} left to assign`
                      ) : (
                        `${m(partSum - amt)} over the amount`
                      )}
                    </span>
                  ) : (
                    <span className="text-faint">Enter the amount first.</span>
                  )}
                </div>
              </fieldset>
            )}

            {(funded || kind === 'contribution') && !linked && (
              <div>
                <span className="mb-1.5 block text-[12.5px] text-muted">Money came from</span>
                {kind === 'contribution' ? (
                  <p className="text-[12.5px] text-faint">An employer or someone else. Not your income and not your savings.</p>
                ) : (
                  <SegmentedControl
                    ariaLabel="Money came from"
                    fullWidth
                    value={funding}
                    onChange={setFunding}
                    options={[
                      { value: 'tracked', label: 'My account' },
                      { value: 'untracked', label: 'Not tracked here', title: 'Your own account that isn’t in this app' },
                      { value: 'third_party', label: 'Employer or others' },
                    ]}
                  />
                )}
              </div>
            )}

            {usesAccount && !linked && (
              <Field label={kind === 'withdrawal' ? 'Paid into' : kind === 'dividend' ? 'Paid into (optional)' : 'Funding account'} hint={kind === 'withdrawal' && !own ? 'Leave as not tracked if it went to an account that isn’t in this app.' : undefined}>
                <select className={FIELD} value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label={kind === 'withdrawal' ? 'Paid into' : kind === 'dividend' ? 'Paid into (optional)' : 'Funding account'}>
                  {(kind === 'withdrawal' || kind === 'dividend') && <option value="">{kind === 'dividend' ? 'Kept on the platform' : 'An account not tracked here'}</option>}
                  {accounts
                    .filter((a) => a.id !== platform?.accountId)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.currency})
                      </option>
                    ))}
                </select>
              </Field>
            )}

            {(effectiveFunding === 'third_party' && (funded || kind === 'contribution')) && !linked && (
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-rule bg-raised/30 p-4 sm:grid-cols-2">
                <Field label="Contributor">
                  <select className={FIELD} value={contributor} onChange={(e) => setContributor(e.target.value as typeof contributor)} aria-label="Contributor">
                    {(Object.keys(CONTRIBUTOR_LABELS) as Array<keyof typeof CONTRIBUTOR_LABELS>).map((k) => (
                      <option key={k} value={k}>
                        {CONTRIBUTOR_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Name (optional)">
                  <input className={FIELD} value={payer} onChange={(e) => setPayer(e.target.value)} placeholder="For example: employer match" maxLength={80} />
                </Field>
                <p className="text-[11.5px] text-faint sm:col-span-2">Counted as a contribution from others. It isn’t salary or other income, and none of your accounts go down.</p>
              </div>
            )}

            {cross && funded && (
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-rule bg-raised/30 p-4 sm:grid-cols-2">
                <Field label={`Amount that left ${own!.name} (${own!.currency})`} hint="Including the conversion fee.">
                  <MoneyInput value={sourceAmount} onChange={setSourceAmount} currency={own!.currency} ariaLabel="Amount that left your account" />
                </Field>
                <Field label={`Conversion fee (${own!.currency})`} hint="Part of the amount above. Counts as spending.">
                  <MoneyInput value={fxFee} onChange={setFxFee} currency={own!.currency} ariaLabel="Conversion fee" />
                </Field>
                <Field
                  label="Exchange rate you got (optional)"
                  className="sm:col-span-2"
                  hint={src && amt ? `Works out to ${(amt / Math.max(1, src - (fxFeeC ?? 0))).toFixed(5)} ${currency} per ${own!.currency}, from your amounts. No rate is looked up.` : 'Enter both amounts. No rate is looked up online.'}
                >
                  <input className={`${FIELD} num`} inputMode="decimal" value={fxRate} onChange={(e) => setFxRate(e.target.value)} placeholder="Optional" />
                </Field>
              </div>
            )}
            {((cross && (kind === 'withdrawal' || kind === 'dividend')) || toCross) && (
              <Field label={`Amount that arrived (${toCross ? toPlatform!.currency : own!.currency})`} hint="From your statement. No exchange rate is assumed.">
                <MoneyInput value={received} onChange={setReceived} currency={toCross ? toPlatform!.currency : own!.currency} ariaLabel="Amount that arrived" />
              </Field>
            )}

            {kind === 'dividend' && (
              <Field label="Record as income (optional)" hint="Only if you want it in your income. Otherwise it is kept with the investment.">
                <select className={FIELD} value={sourceId} onChange={(e) => setSourceId(e.target.value)} aria-label="Record as income">
                  <option value="">Don’t record as income</option>
                  {data.incomeCategories
                    .filter((c) => !c.deleted)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}

            <button type="button" onClick={() => setMore((v) => !v)} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand" aria-expanded={more}>
              <ChevronDown size={14} className={`transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true" /> {more ? 'Fewer details' : 'Quantity, fees, reference and note'}
            </button>
            {more && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Quantity (optional)">
                  <input className={`${FIELD} num`} inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Units or shares" />
                </Field>
                {!(cross && funded) && kind !== 'fee' && kind !== 'move' && kind !== 'adjustment' && (
                  <Field label={`Fees (${currency})`} hint={kind === 'withdrawal' ? 'Taken out of the amount above.' : funded && funding === 'tracked' ? 'Paid on top, as a separate fee. Counts as spending.' : 'Kept with the record.'}>
                    <MoneyInput value={fees} onChange={setFees} currency={currency} ariaLabel="Fees" />
                  </Field>
                )}
                <Field label="Reference (optional)">
                  <input className={FIELD} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Order or confirmation number" maxLength={80} autoComplete="off" />
                </Field>
                <Field label="Note (optional)" className="sm:col-span-2">
                  <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                </Field>
              </div>
            )}

            {!linked && !entry && (
              <label className="flex items-start gap-2.5 rounded-2xl border border-rule p-3 text-[12.5px]">
                <input type="checkbox" className="mt-0.5" checked={historical} onChange={(e) => setHistorical(e.target.checked)} />
                <span>
                  <span className="flex items-center gap-1.5 font-medium text-ink">
                    <History size={13} aria-hidden="true" /> Already in my balances (historical record)
                  </span>
                  <span className="block text-faint">Records it without changing any account. Use this for past investments your balances already include.</span>
                </span>
              </label>
            )}

            {!editing && !entry && !historical && (funded || kind === 'contribution') && (
              <div className="rounded-2xl border border-rule p-3 text-[12.5px]">
                <label className="flex items-center gap-2.5">
                  <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
                  <span className="font-medium text-ink">Repeat this investment</span>
                </label>
                {repeat && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
                    <select className={`${FIELD} w-auto! py-1.5 text-[13px]`} value={frequency} onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)} aria-label="How often">
                      {(['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as RecurrenceFrequency[]).map((f) => (
                        <option key={f} value={f}>
                          {FREQUENCY_LABELS[f]}
                        </option>
                      ))}
                    </select>
                    <span className="text-faint">Shows in Upcoming. Each one is recorded only when you log it.</span>
                  </div>
                )}
              </div>
            )}

            {assetOnly && plan && (
              <div className="rounded-2xl border border-brand/30 bg-brand-soft/40 p-4 text-[12.5px]" aria-live="polite">
                <h3 className="mb-1.5 font-medium text-ink">What this changes</h3>
                <p className="flex items-start gap-1.5 text-muted">
                  <Check size={12} className="mt-1 shrink-0 text-under" aria-hidden="true" />
                  <span>Only the details of this record. No transaction is added or changed, and the amount, date, balances and budget stay as they are.</span>
                </p>
              </div>
            )}
            {plan && !assetOnly && (
              <div className="rounded-2xl border border-brand/30 bg-brand-soft/40 p-4" aria-live="polite">
                <h3 className="mb-1.5 text-[12.5px] font-medium text-ink">What this changes</h3>
                <ul className="space-y-1 text-[12.5px] text-muted">
                  {plan.effects.map((e, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                      <span className="num">
                        {data.accounts.find((a) => a.id === e.accountId)?.name}: {money(e.delta, e.currency, { signed: true, always: true })}
                      </span>
                    </li>
                  ))}
                  {!plan.effects.length && (
                    <li className="flex items-start gap-1.5">
                      <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                      <span>{historical ? 'No balances change. It is added to your investment history and totals.' : linked ? 'No balances change. The linked transaction already moved them.' : 'No tracked balances change.'}</span>
                    </li>
                  )}
                  {funded && !historical && !linked && effectiveFunding !== 'third_party' && amt ? (
                    <li className="flex items-start gap-1.5">
                      <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                      <span>
                        Counts as investing, not spending{category && funding === 'tracked' ? `, and toward your ${category.name} budget` : ''}.
                      </span>
                    </li>
                  ) : null}
                  {kind === 'withdrawal' && (
                    <li className="flex items-start gap-1.5">
                      <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                      <span>Not income. It lowers your net contributions.</span>
                    </li>
                  )}
                  {(feeC ?? 0) > 0 && plan.fee && (
                    <li className="flex items-start gap-1.5">
                      <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                      <span className="num">Fee {m(feeC!)} is recorded as spending.</span>
                    </li>
                  )}
                  {plan.recordOnly.map((r) => (
                    <li key={r} className="flex items-start gap-1.5 text-faint">
                      <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                      <span>Kept with the investment only: {r}.</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !platform} className={PRIMARY}>
              {editing ? 'Save changes' : historical ? 'Add record' : kind === 'withdrawal' ? 'Record withdrawal' : (
                <span className="inline-flex items-center gap-1.5">
                  <Plus size={14} aria-hidden="true" /> Save
                </span>
              )}
            </button>
          </div>
          {addingPlatform && (
            <PlatformFormSheet
              data={data}
              editing={null}
              defaultCurrency={defaultCurrency}
              onClose={() => setAddingPlatform(false)}
              onSaved={(id) => {
                setPlatformId(id);
                setAddingPlatform(false);
              }}
            />
          )}
        </form>
      )}
    </Sheet>
  );
}
