import { useMemo, useState } from 'react';
import { Archive, ArrowRight, Check, Combine, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import type { InvestmentAsset, InvestmentPlatform } from '../../types';
import { activityRows, liveActivities, reassignPlan, type ResolvedType } from '../../lib/investments';
import { assetIndex, assetLabel, assetMonthly, assetSummaries, duplicateAsset, NO_ASSET, partFor, type AssetSummary } from '../../lib/investmentAssets';
import { deleteAsset, deletePlatform, mergeAssets, reassignPlatform, saveAsset, setAssetStatus, setPlatformStatus } from '../../lib/investmentStore';
import { shiftMonth, shortMonthLabel, todayISO } from '../../lib/money';
import { Sheet } from '../Sheet';
import { ActionMenu, dateLabel, ErrorText, FIELD, Field, PRIMARY, RECORDED_NOTE, SECONDARY, Stat, TileIcon, type InvestUIData, type Money } from './shared';

const DANGER = 'press rounded-full bg-over px-4 py-2 text-[13px] font-medium text-white shadow-card disabled:opacity-50';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ------------------------- Delete or merge a platform ------------------------- */

/**
 * Delete a platform, or merge it into another. A platform with no records is
 * deleted after confirming. One with records can be archived (history kept)
 * or have its records moved to another platform in the same currency before
 * it is deleted. The counts are shown before anything is confirmed, and no
 * transaction is changed either way.
 */
export function RemovePlatformSheet({ data, platform, mode, onClose, onDone }: { data: InvestUIData; platform: InvestmentPlatform; mode: 'delete' | 'merge'; onClose: () => void; onDone: (message: string) => void }) {
  const others = data.investmentPlatforms.filter((p) => !p.deleted && p.id !== platform.id);
  const sameCurrency = others.filter((p) => p.currency === platform.currency);
  const [choice, setChoice] = useState<'archive' | 'move'>(mode === 'merge' ? 'move' : 'archive');
  const [targetId, setTargetId] = useState(sameCurrency[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const empty = reassignPlan(data, platform.id, null);
  const plan = reassignPlan(data, platform.id, targetId || null);
  const target = others.find((p) => p.id === targetId) ?? null;
  const fromAccount = platform.accountId ? data.accounts.find((a) => a.id === platform.accountId) : null;
  const hasRecords = empty.activities > 0;
  const title = mode === 'merge' ? `Merge ${platform.name}` : `Delete ${platform.name}`;

  async function go(close: () => void) {
    setError(null);
    setBusy(true);
    try {
      if (mode === 'delete' && !hasRecords) {
        await deletePlatform(platform.id);
        onDone(`${platform.name} deleted.`);
      } else if (choice === 'archive') {
        await setPlatformStatus(platform.id, 'archived');
        onDone(`${platform.name} archived. Its history is kept.`);
      } else {
        const r = await reassignPlatform(platform.id, targetId, { deleteSource: true });
        onDone(`${plural(r.moved, 'record')} moved to ${target?.name}. ${platform.name} ${mode === 'merge' ? 'merged' : 'deleted'}.`);
      }
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not finish. Nothing was changed.');
      setBusy(false);
    }
  }

  const moveBlock = (
    <div className="space-y-2">
      <Field label="Move the records to">
        <select className={FIELD} value={targetId} onChange={(e) => setTargetId(e.target.value)} aria-label="Move the records to">
          {!sameCurrency.length && <option value="">No other {platform.currency} platform</option>}
          {sameCurrency.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.accountName ? ` · ${p.accountName}` : ''}
              {p.status === 'archived' ? ' (archived)' : ''}
            </option>
          ))}
        </select>
      </Field>
      {others.length > sameCurrency.length && <p className="text-[11.5px] text-faint">Only {platform.currency} platforms are listed, so no amount has to change currency.</p>}
      {target && !plan.problem && (
        <ul className="space-y-1 rounded-2xl border border-brand/30 bg-brand-soft/40 p-3 text-[12.5px] text-muted" aria-live="polite">
          <li className="flex gap-1.5">
            <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
            <span>
              {plural(plan.activities, 'investment record')} move to {target.name}
              {plan.recurring ? `, with ${plural(plan.recurring, 'recurring schedule')}` : ''}.
            </span>
          </li>
          <li className="flex gap-1.5">
            <Check size={12} className="mt-1 shrink-0 text-under" aria-hidden="true" />
            <span>Amounts, dates and transactions stay as they are. No balance or budget changes.</span>
          </li>
          {plan.ledgerRows > 0 && fromAccount && fromAccount.id !== target.accountId && (
            <li className="flex gap-1.5">
              <Check size={12} className="mt-1 shrink-0 text-under" aria-hidden="true" />
              <span>
                {plural(plan.ledgerRows, 'transaction')} created earlier keep {fromAccount.name} as their account.
              </span>
            </li>
          )}
          <li className="flex gap-1.5">
            <ArrowRight size={12} className="mt-1 shrink-0" aria-hidden="true" />
            <span>Then {platform.name} is deleted. Undo is available for a few seconds.</span>
          </li>
        </ul>
      )}
      {plan.problem && targetId && <p className="text-[12.5px] text-amber">{plan.problem}</p>}
    </div>
  );

  return (
    <Sheet onClose={onClose} ariaLabel={title} variant="sheet" surfaceClassName="flex w-full max-w-lg flex-col max-h-[94dvh]">
      {(close) => (
        <>
          <div className="px-6 pb-2 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
            <p className="mt-1 text-[13px] text-faint">
              {hasRecords ? `${platform.name} has ${plural(empty.activities, 'investment record')}${empty.recurring ? ` and ${plural(empty.recurring, 'recurring schedule')}` : ''}.` : `${platform.name} has no investment records.`}
            </p>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 pb-4 text-[13px]">
            {mode === 'merge' ? (
              <>
                <p className="text-muted">Use this when two platforms are the same place. Everything on {platform.name} moves to the platform you choose.</p>
                {moveBlock}
              </>
            ) : !hasRecords ? (
              <p className="text-muted">
                It will be removed from your platforms.{empty.recurring ? ` Its ${plural(empty.recurring, 'recurring schedule')} will stop.` : ''} No transaction or account changes.
              </p>
            ) : (
              <>
                <p className="text-muted">Investment history is never deleted with a platform. Choose what to do with it:</p>
                <label className={`flex items-start gap-2.5 rounded-2xl border p-3 ${choice === 'archive' ? 'border-brand/50 bg-brand-soft/30' : 'border-rule'}`}>
                  <input type="radio" name="remove-choice" className="mt-1" checked={choice === 'archive'} onChange={() => setChoice('archive')} />
                  <span>
                    <span className="block font-medium text-ink">Archive it and keep its history</span>
                    <span className="block text-faint">It leaves your pickers. Its records still count in totals, reports and statements.</span>
                  </span>
                </label>
                <label className={`flex items-start gap-2.5 rounded-2xl border p-3 ${choice === 'move' ? 'border-brand/50 bg-brand-soft/30' : 'border-rule'}`}>
                  <input type="radio" name="remove-choice" className="mt-1" checked={choice === 'move'} onChange={() => setChoice('move')} disabled={!sameCurrency.length} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">Move its records to another platform, then delete it</span>
                    <span className="block text-faint">{sameCurrency.length ? 'For a platform you added twice, or one that was renamed.' : `Add another ${platform.currency} platform first.`}</span>
                  </span>
                </label>
                {choice === 'move' && <div className="pl-7">{moveBlock}</div>}
              </>
            )}
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void go(close)}
              disabled={busy || ((mode === 'merge' || (hasRecords && choice === 'move')) && (!target || !!plan.problem))}
              className={mode === 'delete' && (!hasRecords || choice === 'move') ? DANGER : PRIMARY}
            >
              {mode === 'merge' ? `Merge into ${target?.name ?? '…'}` : !hasRecords ? 'Delete platform' : choice === 'archive' ? 'Archive platform' : `Move ${plural(empty.activities, 'record')} and delete`}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/* --------------------------------- Assets --------------------------------- */

/** Add or edit an asset: name, optional ticker, type and notes. Renaming keeps its id, so every record shows the new name. */
export function AssetFormSheet({ data, types, editing, onClose, onSaved }: { data: InvestUIData; types: ResolvedType[]; editing: InvestmentAsset | null; onClose: () => void; onSaved: (id: string, message: string) => void }) {
  const assets = data.investmentAssets ?? [];
  const [name, setName] = useState(editing?.name ?? '');
  const [ticker, setTicker] = useState(editing?.ticker ?? '');
  const [typeId, setTypeId] = useState(editing?.typeId ?? '');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dup = name.trim() ? duplicateAsset(assets, name, ticker, typeId || null, editing?.id) : null;
  const uses = editing ? liveActivities(data).filter((a) => a.assetId === editing.id || a.allocations?.some((p) => p.assetId === editing.id)).length : 0;
  const title = editing ? `Edit ${editing.name}` : 'Add an asset';

  async function save(close: () => void) {
    setError(null);
    setBusy(true);
    try {
      const id = await saveAsset({ name, ticker, typeId: typeId || null, notes }, editing?.id);
      onSaved(id, editing ? 'Asset saved. Its records show the new details.' : 'Asset added.');
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={onClose} ariaLabel={title} variant="sheet" surfaceClassName="flex w-full max-w-lg flex-col max-h-[94dvh]">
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
            <p className="mt-1 text-[13px] text-faint">A name for what you bought. Any investment works, with or without a ticker. No prices are looked up.</p>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 pb-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_9rem]">
              <Field label="Asset name" hint={dup ? <span className="text-amber">{dup.by === 'ticker' ? `${dup.asset.ticker} is already ${assetLabel(dup.asset)}.` : `${assetLabel(dup.asset)} already exists${dup.asset.status === 'archived' ? ' (archived)' : ''}.`}</span> : undefined}>
                <input className={FIELD} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Apple" maxLength={80} required autoFocus aria-label="Asset name" aria-invalid={!!dup} />
              </Field>
              <Field label="Ticker (optional)">
                <input className={`${FIELD} num uppercase`} value={ticker} onChange={(e) => setTicker(e.target.value)} placeholder="AAPL" maxLength={15} autoComplete="off" aria-label="Ticker" />
              </Field>
            </div>
            <Field label="Investment type (optional)">
              <select className={FIELD} value={typeId} onChange={(e) => setTypeId(e.target.value)} aria-label="Asset type">
                <option value="">Not set</option>
                {types
                  .filter((t) => !t.hidden || t.id === typeId)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Notes (optional)">
              <textarea className={FIELD} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
            </Field>
            {editing && uses > 0 && <p className="text-[11.5px] text-faint">Used by {plural(uses, 'record')}. Changes show on all of them; amounts and dates don’t change.</p>}
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !name.trim() || !!dup} className={PRIMARY}>
              {editing ? 'Save asset' : 'Add asset'}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

function MergeAssetSheet({ data, asset, onClose, onDone }: { data: InvestUIData; asset: InvestmentAsset; onClose: () => void; onDone: (message: string) => void }) {
  const others = (data.investmentAssets ?? []).filter((a) => !a.deleted && a.id !== asset.id).sort((a, b) => a.name.localeCompare(b.name));
  const [targetId, setTargetId] = useState(others[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const uses = liveActivities(data).filter((a) => a.assetId === asset.id || a.allocations?.some((p) => p.assetId === asset.id)).length;
  const target = others.find((a) => a.id === targetId);
  return (
    <Sheet onClose={onClose} ariaLabel={`Merge ${asset.name}`} variant="sheet" surfaceClassName="flex w-full max-w-lg flex-col max-h-[94dvh]">
      {(close) => (
        <>
          <div className="px-6 pb-2 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">Merge {assetLabel(asset)}</h2>
            <p className="mt-1 text-[13px] text-faint">For an asset you added twice. Its {plural(uses, 'record')} will name the asset you choose.</p>
          </div>
          <div className="space-y-3 px-6 pb-4 text-[13px]">
            <Field label="Merge into">
              <select className={FIELD} value={targetId} onChange={(e) => setTargetId(e.target.value)} aria-label="Merge into">
                {!others.length && <option value="">No other assets</option>}
                {others.map((a) => (
                  <option key={a.id} value={a.id}>
                    {assetLabel(a)}
                    {a.status === 'archived' ? ' (archived)' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <p className="flex gap-1.5 text-muted">
              <Check size={12} className="mt-1 shrink-0 text-under" aria-hidden="true" /> Amounts, dates and transactions stay the same. {asset.name} is then removed. Undo is available for a few seconds.
            </p>
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button
              type="button"
              className={PRIMARY}
              disabled={!target}
              onClick={() =>
                void mergeAssets(asset.id, targetId)
                  .then((n) => {
                    onDone(`${plural(n, 'record')} now ${n === 1 ? 'names' : 'name'} ${target!.name}.`);
                    close();
                  })
                  .catch((e) => setError(e instanceof Error ? e.message : 'Could not merge.'))
              }
            >
              Merge into {target?.name ?? '…'}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/** Per-asset table for the Breakdown tab: one row per asset and currency, with the platforms it was bought on. */
export function AssetTable({ rows, data, types, money, locale, onOpen }: { rows: AssetSummary[]; data: InvestUIData; types: ResolvedType[]; money: Money; locale: string; onOpen: (key: string) => void }) {
  const platformName = (id: string) => data.investmentPlatforms.find((p) => p.id === id)?.name ?? 'Deleted platform';
  if (!rows.length) return <p className="py-6 text-center text-[13px] text-faint">No purchases recorded yet.</p>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-rule">
      <table className="w-full min-w-[820px] text-left text-[12.5px]" aria-label="Recorded investment by asset">
        <thead className="bg-raised/40 text-[11px] uppercase tracking-wide text-faint">
          <tr>
            <th className="px-3 py-2 font-medium">Asset</th>
            <th className="px-3 py-2 font-medium">Type</th>
            <th className="px-3 py-2 text-right font-medium">Recorded invested</th>
            <th className="px-3 py-2 text-right font-medium">Purchases</th>
            <th className="px-3 py-2 font-medium">Platforms</th>
            <th className="px-3 py-2 font-medium">First</th>
            <th className="px-3 py-2 font-medium">Most recent</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {rows.map((r) => {
            const t = r.typeId ? types.find((x) => x.id === r.typeId) : null;
            return (
              <tr key={`${r.key}|${r.currency}`} className="align-top hover:bg-raised/25">
                <td className="px-3 py-2">
                  <button type="button" className="text-left font-medium text-ink hover:text-brand hover:underline" onClick={() => onOpen(r.key)} aria-label={`Open ${r.key ? assetLabel(r) : NO_ASSET}`}>
                    {r.key ? r.name : <span className="text-faint">{NO_ASSET}</span>}
                  </button>
                  {r.ticker && <span className="num ml-1.5 text-faint">{r.ticker}</span>}
                  {r.archived && <span className="ml-1.5 text-[11px] text-faint">archived</span>}
                </td>
                <td className="px-3 py-2 text-muted">
                  {t ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full" style={{ background: t.color }} aria-hidden="true" />
                      {t.name}
                    </span>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </td>
                <td className="num whitespace-nowrap px-3 py-2 text-right font-medium text-ink">{money(r.invested, r.currency)}</td>
                <td className="num px-3 py-2 text-right text-muted">{r.count}</td>
                <td className="px-3 py-2 text-muted">
                  {r.platforms.length === 1 ? (
                    platformName(r.platforms[0].platformId)
                  ) : (
                    <ul className="space-y-0.5">
                      {r.platforms.map((p) => (
                        <li key={p.platformId} className="flex justify-between gap-3">
                          <span className="whitespace-nowrap">{platformName(p.platformId)}</span>
                          <span className="num text-faint">{money(p.amount, r.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-muted">{r.first ? dateLabel(r.first, locale, true) : '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted">{r.last ? dateLabel(r.last, locale, true) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One asset's recorded history: total purchases per currency, the platforms
 * and funding accounts used, every record (with the part of a split that was
 * this asset), withdrawals and sales, and a compact chart of purchases.
 * Recorded cash only: no price, value or return.
 */
export function AssetDetailSheet({
  data,
  assetKey,
  types,
  money,
  locale,
  hidden,
  onClose,
  onEditActivity,
  onChanged,
  onToast,
}: {
  data: InvestUIData;
  assetKey: string;
  types: ResolvedType[];
  money: Money;
  locale: string;
  hidden: boolean;
  onClose: () => void;
  onEditActivity: (id: string) => void;
  onChanged: () => void;
  onToast?: (message: string) => void;
}) {
  const assets = data.investmentAssets ?? [];
  const asset = assets.find((a) => a.id === assetKey && !a.deleted) ?? null;
  const acts = liveActivities(data);
  const index = useMemo(() => assetIndex(assets), [assets]);
  const summaries = assetSummaries(acts, assets).filter((s) => s.key === assetKey);
  const rows = activityRows(data)
    .map((r) => ({ r, part: partFor(r.activity, assetKey, index) }))
    .filter((x): x is { r: (typeof x)['r']; part: number } => x.part != null);
  const name = summaries[0]?.name ?? (asset ? asset.name : assetKey ? assetKey.replace(/^text:/, '') : NO_ASSET);
  const ticker = asset?.ticker ?? '';
  const type = (asset?.typeId ?? summaries[0]?.typeId) ? types.find((t) => t.id === (asset?.typeId ?? summaries[0]?.typeId)) : null;
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currencies = summaries.map((s) => s.currency);
  const [currency, setCurrency] = useState(currencies[0] ?? data.settings.currency);
  const today = todayISO();
  const firstMonth = (summaries.find((s) => s.currency === currency)?.first ?? today).slice(0, 7);
  const span = Math.min(24, Math.max(6, monthsFrom(firstMonth, today.slice(0, 7)) + 1));
  const months = Array.from({ length: span }, (_, i) => shiftMonth(today.slice(0, 7), i - (span - 1)));
  const series = assetMonthly(acts, assetKey, currency, months, assets);
  const max = Math.max(1, ...series.map((s) => s.amount));
  const fundingNames = [...new Set(rows.filter((x) => ['invest', 'deposit', 'contribution'].includes(x.r.activity.kind)).map((x) => x.r.account).filter(Boolean))];
  const uses = rows.length;

  async function run(fn: () => Promise<unknown>, message?: string) {
    setError(null);
    try {
      await fn();
      onChanged();
      if (message) onToast?.(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }

  return (
    <Sheet onClose={onClose} ariaLabel={`${name} history`} variant="sheet" surfaceClassName="flex w-full max-w-3xl flex-col h-[90dvh]">
      {(close) => (
        <>
          <div className="flex items-start gap-3 px-5 pb-3 pt-5 sm:px-6">
            <TileIcon icon={type?.icon ?? 'tag'} color={type?.color ?? 'var(--color-brand)'} size={44} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[19px] font-semibold text-ink">
                {name}
                {ticker && <span className="num ml-2 text-[15px] font-medium text-faint">{ticker}</span>}
              </h2>
              <p className="text-[12.5px] text-faint">
                {[type?.name, asset?.status === 'archived' ? 'Archived' : null].filter(Boolean).join(' · ') || (assetKey ? 'Asset' : 'Records with no asset chosen')} · {RECORDED_NOTE}
              </p>
            </div>
            {asset && (
              <ActionMenu
                label={`Actions for ${asset.name}`}
                items={[
                  { label: 'Edit name, ticker and type', icon: <Pencil size={14} />, onSelect: () => setEditing(true) },
                  asset.status === 'active'
                    ? { label: 'Archive', icon: <Archive size={14} />, onSelect: () => void run(() => setAssetStatus(asset.id, 'archived'), `${asset.name} archived. Its history is kept.`) }
                    : { label: 'Restore', icon: <RotateCcw size={14} />, onSelect: () => void run(() => setAssetStatus(asset.id, 'active'), `${asset.name} restored.`) },
                  { label: 'Merge into another asset', icon: <Combine size={14} />, onSelect: () => setMerging(true) },
                  { label: '', divider: true },
                  {
                    label: 'Delete asset',
                    icon: <Trash2 size={14} />,
                    danger: true,
                    disabled: uses > 0,
                    hint: uses > 0 ? `Used by ${plural(uses, 'record')}. Archive or merge it instead.` : undefined,
                    onSelect: () => void run(() => deleteAsset(asset.id), `${asset.name} deleted.`).then(close),
                  },
                ]}
              />
            )}
            {!asset && assetKey.startsWith('text:') && (
              <button type="button" className="press rounded-full bg-raised/60 px-3 py-1.5 text-[12px] font-medium text-ink" onClick={() => void run(() => saveAsset({ name }), `${name} saved as an asset.`)}>
                Save as an asset
              </button>
            )}
            <button type="button" onClick={close} className="rounded-full p-2 text-faint hover:text-ink" aria-label="Close">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="px-5 sm:px-6">
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-6 sm:px-6">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-2xl border border-rule p-4 sm:grid-cols-4">
              {summaries.map((s) => (
                <Stat key={s.currency} label={summaries.length > 1 ? `Recorded purchases, ${s.currency}` : 'Recorded purchases'} value={money(s.invested, s.currency)} hint="What you paid in. Not its value today." />
              ))}
              <Stat label="Purchases" value={String(summaries.reduce((n, s) => n + s.count, 0))} />
              <Stat label="First" value={summaries[0]?.first ? dateLabel(summaries.map((s) => s.first!).filter(Boolean).sort()[0], locale, true) : '—'} />
              <Stat label="Most recent" value={summaries[0]?.last ? dateLabel(summaries.map((s) => s.last!).filter(Boolean).sort().at(-1)!, locale, true) : '—'} />
              {summaries.some((s) => s.withdrawn + s.sales > 0) && (
                <Stat label="Withdrawn or sold" value={summaries.filter((s) => s.withdrawn + s.sales > 0).map((s) => money(s.withdrawn + s.sales, s.currency)).join(' · ')} hint="Recorded proceeds. Not a gain or loss." />
              )}
              {summaries.some((s) => s.dividends > 0) && <Stat label="Dividends recorded" value={summaries.filter((s) => s.dividends > 0).map((s) => money(s.dividends, s.currency)).join(' · ')} />}
            </dl>

            <div className="grid gap-4 md:grid-cols-[1.4fr_1fr]">
              <section className="rounded-2xl border border-rule p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-medium text-ink">Purchases by month</h3>
                  {currencies.length > 1 && (
                    <select className={`${FIELD} w-auto! py-1 text-[12px]`} value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Chart currency">
                      {currencies.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="flex h-28 items-end gap-[3px]" role="img" aria-label={`Recorded purchases of ${name} by month in ${currency}: ${series.filter((s) => s.amount).map((s) => `${shortMonthLabel(s.month, locale)} ${hidden ? 'hidden' : money(s.amount, currency)}`).join(', ') || 'none in this period'}`}>
                  {series.map((s) => (
                    <span key={s.month} className="flex h-full min-w-0 flex-1 items-end" title={`${shortMonthLabel(s.month, locale)}: ${money(s.amount, currency)}`}>
                      <span className="block w-full rounded-t-md transition-[height] duration-700 ease-[var(--ease-out-expo)]" style={{ height: s.amount ? `${Math.max(6, (s.amount / max) * 100)}%` : '2px', background: s.amount ? (type?.color ?? 'var(--color-brand)') : 'var(--color-rule)' }} />
                    </span>
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-[11px] text-faint">
                  <span>{shortMonthLabel(months[0], locale)}</span>
                  <span>{shortMonthLabel(months.at(-1)!, locale)}</span>
                </div>
                <p className="mt-2 text-[11.5px] text-faint">Recorded cash per month. No prices or performance.</p>
              </section>
              <section className="space-y-3 rounded-2xl border border-rule p-4 text-[12.5px]">
                <div>
                  <h3 className="mb-1.5 text-[13px] font-medium text-ink">Platforms</h3>
                  <ul className="space-y-1">
                    {summaries.flatMap((s) =>
                      s.platforms.map((p) => (
                        <li key={`${s.currency}${p.platformId}`} className="flex justify-between gap-2">
                          <span className="text-muted">{data.investmentPlatforms.find((x) => x.id === p.platformId)?.name ?? 'Deleted platform'}</span>
                          <span className="num text-ink">{money(p.amount, s.currency)}</span>
                        </li>
                      )),
                    )}
                    {!summaries.some((s) => s.platforms.length) && <li className="text-faint">No purchases yet.</li>}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-1.5 text-[13px] font-medium text-ink">Funded from</h3>
                  <p className="text-muted">{fundingNames.length ? fundingNames.join(', ') : '—'}</p>
                </div>
              </section>
            </div>

            <section>
              <h3 className="mb-2 text-[13px] font-medium text-ink">History</h3>
              <div className="overflow-x-auto rounded-2xl border border-rule">
                <table className="w-full min-w-[640px] text-left text-[12.5px]" aria-label={`${name} records`}>
                  <thead className="bg-raised/40 text-[11px] uppercase tracking-wide text-faint">
                    <tr>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Activity</th>
                      <th className="px-3 py-2 font-medium">Platform</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      <th className="px-3 py-2 font-medium">Account</th>
                      <th className="px-3 py-2 font-medium">Note</th>
                      <th className="px-3 py-2">
                        <span className="sr-only">Edit</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {rows.map(({ r, part }) => (
                      <tr key={r.activity.id} className="align-top">
                        <td className="whitespace-nowrap px-3 py-2 text-muted">{dateLabel(r.activity.date, locale, true)}</td>
                        <td className="px-3 py-2 text-muted">
                          {r.label}
                          {part !== r.activity.amount && <span className="block text-[11px] text-faint">Part of {money(r.activity.amount, r.activity.currency)} split</span>}
                        </td>
                        <td className="px-3 py-2 text-ink">{r.platform}</td>
                        <td className={`num whitespace-nowrap px-3 py-2 text-right font-medium ${r.activity.kind === 'withdrawal' || r.activity.kind === 'sale' ? 'text-amber' : 'text-ink'}`}>{money(part, r.activity.currency)}</td>
                        <td className="px-3 py-2 text-muted">{r.account || <span className="text-faint">—</span>}</td>
                        <td className="max-w-[200px] truncate px-3 py-2 text-faint" title={r.activity.note}>
                          {r.activity.note}
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <button type="button" className="rounded-full p-1.5 text-faint hover:text-ink" onClick={() => onEditActivity(r.activity.id)} aria-label={`Edit ${r.label} on ${r.activity.date}`}>
                            <Pencil size={13} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {!rows.length && (
                      <tr>
                        <td colSpan={7} className="px-3 py-8 text-center text-faint">
                          No records name this asset yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
          {editing && asset && <AssetFormSheet data={data} types={types} editing={asset} onClose={() => setEditing(false)} onSaved={(_, m) => (onChanged(), onToast?.(m))} />}
          {merging && asset && (
            <MergeAssetSheet
              data={data}
              asset={asset}
              onClose={() => setMerging(false)}
              onDone={(m) => {
                onChanged();
                onToast?.(m);
                close();
              }}
            />
          )}
        </>
      )}
    </Sheet>
  );
}

function monthsFrom(a: string, b: string) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

