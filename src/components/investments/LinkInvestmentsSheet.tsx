import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Link2, Search } from 'lucide-react';
import type { InvestmentActivityKind } from '../../types';
import { ACTIVITY_LABELS, filterCandidates, investmentTypeList, linkCandidates, linkPreview, type LinkCandidate, type LinkDraft } from '../../lib/investments';
import { linkTransactions } from '../../lib/investmentStore';
import { parseAmount } from '../../lib/money';
import { Sheet } from '../Sheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ASSET_KINDS } from '../../lib/investmentAssets';
import { AssetPicker, assetRefOf, NO_ASSET_VALUE, type AssetValue } from './AssetPicker';
import { centsToInput, dateLabel, ErrorText, FIELD, MoneyInput, PRIMARY, SECONDARY, type InvestUIData, type Money } from './shared';

const LINK_KINDS: InvestmentActivityKind[] = ['invest', 'deposit', 'contribution', 'withdrawal', 'fee', 'dividend'];

interface RowDraft {
  kind: InvestmentActivityKind;
  amount: string;
  typeId: string;
  asset: AssetValue;
}

const keyOf = (c: Pick<LinkCandidate, 'table' | 'id'>) => `${c.table}:${c.id}`;

/**
 * Find older transactions that were investments and link them to a platform,
 * one or many at once. The transactions stay exactly as they are; linking
 * records them in the platform's history. A transaction filed as spending
 * stays spending unless you choose to count it as investing.
 */
export function LinkInvestmentsSheet({
  data,
  platformId: initialPlatform,
  preselect,
  money,
  locale,
  onClose,
  onLinked,
}: {
  data: InvestUIData;
  platformId?: string;
  preselect?: string[];
  money: Money;
  locale: string;
  onClose: () => void;
  onLinked: (batch: string, count: number, platformId: string) => void;
}) {
  const platforms = data.investmentPlatforms.filter((p) => !p.deleted && p.status === 'active');
  const types = useMemo(() => investmentTypeList(data.investmentTypes).filter((t) => !t.hidden), [data.investmentTypes]);
  const candidates = useMemo(() => linkCandidates(data), [data]);
  const byKey = useMemo(() => new Map(candidates.map((c) => [keyOf(c), c])), [candidates]);
  const hasSuggestions = candidates.some((c) => c.reason);
  const [platformId, setPlatformId] = useState(initialPlatform ?? platforms[0]?.id ?? '');
  const platform = platforms.find((p) => p.id === platformId) ?? null;
  const [step, setStep] = useState<'pick' | 'review'>(preselect?.length ? 'review' : 'pick');
  const [selected, setSelected] = useState<string[]>(preselect ?? []);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [typeAll, setTypeAll] = useState('');
  const [assetAll, setAssetAll] = useState<AssetValue>(NO_ASSET_VALUE);
  const assets = useMemo(() => (data.investmentAssets ?? []).filter((a) => !a.deleted), [data.investmentAssets]);
  const [reclassify, setReclassify] = useState(false);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cat, setCat] = useState('');
  const [cur, setCur] = useState('');
  const [acct, setAcct] = useState('');
  const [table, setTable] = useState<'' | 'expenses' | 'transfers' | 'incomes'>('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [show, setShow] = useState<'suggested' | 'all'>(hasSuggestions ? 'suggested' : 'all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shown = filterCandidates(candidates, { query: q, from, to, categoryId: cat, currency: cur, accountId: acct, table, min: parseAmount(min), max: parseAmount(max), suggestedOnly: show === 'suggested' });
  const currencies = [...new Set(candidates.map((c) => c.currency))].sort();
  const accountsUsed = [...new Map(candidates.filter((c) => c.accountId).map((c) => [c.accountId!, data.accounts.find((a) => a.id === c.accountId)?.name ?? 'Account'])).entries()];
  const catsUsed = [...new Map(candidates.filter((c) => c.categoryId && c.category).map((c) => [c.categoryId!, c.category])).entries()];
  const chosen = selected.map((k) => byKey.get(k)).filter((c): c is LinkCandidate => !!c);
  const allShown = shown.length > 0 && shown.every((c) => selected.includes(keyOf(c)));

  const initial = (c: LinkCandidate): RowDraft => ({
    kind: c.table === 'incomes' ? 'dividend' : c.direction === 'in' ? 'withdrawal' : 'invest',
    amount: platform && c.currency === platform.currency ? centsToInput(c.amount) : '',
    typeId: '',
    asset: NO_ASSET_VALUE,
  });
  const draftOf = (c: LinkCandidate) => drafts[keyOf(c)] ?? initial(c);
  const toggle = (c: LinkCandidate) => {
    const k = keyOf(c);
    setSelected((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  };
  const toggleAll = () => {
    if (allShown) {
      const drop = new Set(shown.map(keyOf));
      setSelected((s) => s.filter((k) => !drop.has(k)));
    } else setSelected((s) => [...new Set([...s, ...shown.map(keyOf)])]);
  };
  const setDraft = (c: LinkCandidate, patch: Partial<RowDraft>) => setDrafts((d) => ({ ...d, [keyOf(c)]: { ...draftOf(c), ...patch } }));

  const finalDrafts: LinkDraft[] = chosen.map((c) => {
    const d = draftOf(c);
    const asset = d.asset.kind !== 'none' ? d.asset : assetAll;
    const typeId = d.typeId || typeAll || null;
    return { table: c.table, id: c.id, kind: d.kind, amount: parseAmount(d.amount) ?? 0, allocated: null, typeId, asset: '', assetRef: ASSET_KINDS.has(d.kind) ? assetRefOf(asset, typeId) : null, reclassify };
  });
  const missing = finalDrafts.filter((d) => !(d.amount > 0)).length;
  const preview = platform ? linkPreview(finalDrafts, candidates, platform.id, data.investmentActivities) : null;
  const spendingCount = chosen.filter((c) => c.spending).length;

  async function confirm() {
    if (!platform) return setError('Choose a platform.');
    if (missing) return setError(`Enter the amount in ${platform.currency} for ${missing === 1 ? 'one transaction' : `${missing} transactions`}.`);
    setError(null);
    setBusy(true);
    try {
      const res = await linkTransactions(platform.id, finalDrafts);
      onLinked(res.batch, res.linked, platform.id);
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
                <Link2 size={16} aria-hidden="true" /> {step === 'pick' ? 'Link existing transactions' : `Review ${chosen.length} ${chosen.length === 1 ? 'transaction' : 'transactions'}`}
              </h2>
              <p className="mt-0.5 text-[12px] text-faint">
                {step === 'pick' ? 'Choose past transactions that were investments or withdrawals. They stay exactly as they are; the platform records them in its history.' : 'Check each one, then confirm. Nothing is saved until you do.'}
              </p>
            </div>
            <select className={`${FIELD} w-auto! max-w-[45%] text-[13px]`} value={platformId} onChange={(e) => setPlatformId(e.target.value)} aria-label="Platform">
              {!platforms.length && <option value="">Add a platform first</option>}
              {platforms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.currency})
                </option>
              ))}
            </select>
          </div>

          {step === 'pick' ? (
            <>
              <div className="space-y-2 px-5 pb-2 sm:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative min-w-[200px] flex-1">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
                    <input className={`${FIELD} pl-8 text-[13.5px]`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search description, category or account" aria-label="Search transactions" />
                  </label>
                  <SegmentedControl
                    ariaLabel="Show"
                    size="xs"
                    value={show}
                    onChange={setShow}
                    options={[
                      { value: 'suggested', label: `Suggested (${candidates.filter((c) => c.reason).length})` },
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
                  <select className={`${FIELD} text-[12.5px]`} value={table} onChange={(e) => setTable(e.target.value as typeof table)} aria-label="Transaction type">
                    <option value="">All types</option>
                    <option value="expenses">Expenses</option>
                    <option value="transfers">Transfers</option>
                    <option value="incomes">Income</option>
                  </select>
                  <select className={`${FIELD} text-[12.5px]`} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
                    <option value="">All categories</option>
                    {catsUsed.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <select className={`${FIELD} text-[12.5px]`} value={acct} onChange={(e) => setAcct(e.target.value)} aria-label="Account">
                    <option value="">All accounts</option>
                    {accountsUsed.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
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
                  <input className={`${FIELD} num text-[12.5px]`} inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="Min amount" aria-label="Minimum amount" />
                  <input className={`${FIELD} num text-[12.5px]`} inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} placeholder="Max amount" aria-label="Maximum amount" />
                </div>
              </div>
              <div className="flex items-center justify-between border-y border-rule px-5 py-2 text-[12px] text-muted sm:px-6">
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={allShown} onChange={toggleAll} aria-label="Select all shown" disabled={!shown.length} /> Select all shown ({shown.length})
                </label>
                <span>{selected.length} selected</span>
              </div>
              <ul className="min-h-0 flex-1 divide-y divide-rule overflow-y-auto px-3 sm:px-4" aria-label="Transactions">
                {shown.map((c) => {
                  const on = selected.includes(keyOf(c));
                  return (
                    <li key={keyOf(c)}>
                      <label className={`flex cursor-pointer items-center gap-3 rounded-xl px-2 py-2.5 ${on ? 'bg-brand-soft/40' : 'hover:bg-raised/40'}`}>
                        <input type="checkbox" checked={on} onChange={() => toggle(c)} aria-label={`${c.name}, ${c.date}`} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-[13.5px] text-ink">{c.name}</span>
                            <span className={`num shrink-0 text-[13px] font-medium ${c.direction === 'in' ? 'text-under' : 'text-ink'}`}>
                              {c.direction === 'in' ? '+' : '−'}
                              {money(c.amount, c.currency, { always: true })}
                            </span>
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-faint">
                            <span>{dateLabel(c.date, locale, true)}</span>
                            <span className="truncate">{c.account}</span>
                            {c.category && <span>{c.category}</span>}
                            {c.reason && <span className="rounded-full bg-brand-soft px-1.5 py-px text-[10.5px] font-medium text-brand">{c.reason}</span>}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
                {!shown.length && <li className="px-2 py-8 text-center text-[13px] text-faint">{show === 'suggested' ? 'No suggestions match. Try All.' : 'No transactions match these filters.'}</li>}
              </ul>
              <div className="flex items-center justify-end gap-2 border-t border-rule px-5 py-3 sm:px-6">
                <button type="button" onClick={close} className={SECONDARY}>
                  Cancel
                </button>
                <button type="button" onClick={() => setStep('review')} disabled={!selected.length || !platform} className={PRIMARY}>
                  Review {selected.length || ''}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4 sm:px-6">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="text-[12.5px] text-muted">
                    Investment type for all{' '}
                    <select className={`${FIELD} ml-1 w-auto! py-1 text-[12.5px]`} value={typeAll} onChange={(e) => setTypeAll(e.target.value)}>
                      <option value="">Not set</option>
                      {types.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex min-w-[260px] flex-1 items-start gap-2 text-[12.5px] text-muted">
                    <span className="mt-2 shrink-0">Asset for all</span>
                    <div className="min-w-0 flex-1">
                      <AssetPicker assets={assets} types={types} value={assetAll} onChange={setAssetAll} typeId={typeAll || null} label="Asset for all" compact placeholder="Optional, for example Apple" />
                    </div>
                  </div>
                </div>
                <ul className="divide-y divide-rule rounded-2xl border border-rule">
                  {chosen.map((c) => {
                    const d = draftOf(c);
                    const cross = !!platform && c.currency !== platform.currency;
                    return (
                      <li key={keyOf(c)} className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-center">
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] text-ink">{c.name}</span>
                          <span className="num block text-[11.5px] text-faint">
                            {dateLabel(c.date, locale, true)} · {money(c.amount, c.currency, { always: true })} · {c.account}
                          </span>
                        </span>
                        <select className={`${FIELD} w-auto! py-1 text-[12.5px]`} value={d.kind} onChange={(e) => setDraft(c, { kind: e.target.value as InvestmentActivityKind })} aria-label={`What ${c.name} was`}>
                          {LINK_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {ACTIVITY_LABELS[k]}
                            </option>
                          ))}
                        </select>
                        <select className={`${FIELD} w-auto! py-1 text-[12.5px]`} value={d.typeId} onChange={(e) => setDraft(c, { typeId: e.target.value })} aria-label={`Type for ${c.name}`}>
                          <option value="">{typeAll ? 'Same as all' : 'No type'}</option>
                          {types.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                        <span className="w-full sm:w-36" title={cross ? `In ${platform!.currency}, what reached the platform` : undefined}>
                          <MoneyInput value={d.amount} onChange={(v) => setDraft(c, { amount: v })} currency={platform?.currency ?? c.currency} ariaLabel={`Amount in ${platform?.currency ?? c.currency} for ${c.name}`} invalid={cross && !d.amount.trim() ? true : undefined} />
                        </span>
                        {ASSET_KINDS.has(d.kind) && (
                          <div className="sm:col-span-4">
                            <AssetPicker assets={assets} types={types} value={d.asset} onChange={(v) => setDraft(c, { asset: v })} typeId={d.typeId || typeAll || null} label={`Asset for ${c.name}`} compact placeholder={assetAll.kind !== 'none' ? 'Same as all' : 'Asset (optional)'} />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {spendingCount > 0 && (
                  <label className="flex items-start gap-2.5 rounded-2xl border border-rule p-3 text-[12.5px]">
                    <input type="checkbox" className="mt-0.5" checked={reclassify} onChange={(e) => setReclassify(e.target.checked)} />
                    <span>
                      <span className="font-medium text-ink">Count {spendingCount === 1 ? 'this expense' : `these ${spendingCount} expenses`} as investing instead of spending</span>
                      <span className="block text-faint">They are filed as spending today. Leave this off to keep them as they are. Balances and budgets don’t change either way.</span>
                    </span>
                  </label>
                )}
                {preview && platform && (
                  <div className="rounded-2xl border border-brand/30 bg-brand-soft/40 p-4 text-[12.5px]" aria-live="polite">
                    <h3 className="mb-1.5 font-medium text-ink">What linking changes</h3>
                    <ul className="space-y-1 text-muted">
                      <li className="flex gap-1.5">
                        <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                        <span className="num">
                          {platform.name}: {money(preview.putIn, platform.currency, { always: true })} put in{preview.withdrawn ? `, ${money(preview.withdrawn, platform.currency, { always: true })} withdrawn` : ''}
                        </span>
                      </li>
                      <li className="flex gap-1.5">
                        <Check size={12} className="mt-1 shrink-0 text-under" aria-hidden="true" />
                        <span>No account balance changes. The transactions already moved them.</span>
                      </li>
                      <li className="flex gap-1.5">
                        <Check size={12} className="mt-1 shrink-0 text-under" aria-hidden="true" />
                        <span>Budgets stay the same. Reports show these as investments.</span>
                      </li>
                      {[...preview.spendingDown.entries()].map(([c, v]) => (
                        <li key={c} className="flex gap-1.5">
                          <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                          <span className="num">
                            Spending in {c} goes down by {money(v, c, { always: true })} and savings go up by the same.
                          </span>
                        </li>
                      ))}
                      {preview.staysSpending > 0 && (
                        <li className="flex gap-1.5 text-faint">
                          <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
                          <span>
                            {preview.staysSpending} {preview.staysSpending === 1 ? 'expense stays' : 'expenses stay'} counted as spending.
                          </span>
                        </li>
                      )}
                      {preview.maybeDuplicates.map((d) => (
                        <li key={d.activity.id} className="flex gap-1.5 text-amber">
                          <AlertTriangle size={12} className="mt-1 shrink-0" aria-hidden="true" />
                          <span>
                            You already added a record on {dateLabel(d.activity.date, locale, true)} for the same amount. Linking this too would count it twice; remove one of them.
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <ErrorText>{error}</ErrorText>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-rule px-5 py-3 sm:px-6">
                <button type="button" onClick={() => setStep('pick')} className={SECONDARY}>
                  Back
                </button>
                <button type="button" onClick={() => void confirm()} disabled={busy || !chosen.length} className={PRIMARY}>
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
