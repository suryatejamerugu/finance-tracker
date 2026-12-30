import { useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Brush,
  Combine,
  Scale,
  Type as TypeIcon,
  Wallet,
  CalendarClock,
  Download,
  FileText,
  History,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  SkipForward,
  Trash2,
  TrendingDown,
  TrendingUp,
  Undo2,
  Unlink,
  X,
} from 'lucide-react';
import type { InvestmentActivityKind, InvestmentPlatform, ISODate, RecurringEntry } from '../../types';
import { assetIndex, assetSummaries, distinctAssetCount, NO_ASSET, partFor } from '../../lib/investmentAssets';
import { AssetDetailSheet, AssetFormSheet, AssetTable, RemovePlatformSheet } from './InvestmentManage';
import { InvestmentReconcileSheet, type ReconcileStart } from './InvestmentReconcile';
import { NO_TYPE, scopedActivities, scopeIsFiltered, type InvestmentScope } from '../../lib/investmentReconcile';
import type { PlatformFocus } from './PlatformFormSheet';
import {
  ACTIVITY_LABELS,
  activityRows,
  byFundingAccount,
  byPlatform,
  byType,
  figuresByCurrency,
  INVESTMENT_ACTIVITY_KINDS_LIST,
  investmentTypeList,
  liveActivities,
  monthlySeries,
  RECORD_LABELS,
  statementCsv,
  type Figures,
  type InvestmentOverview,
  type ResolvedType,
  investmentOverview,
} from '../../lib/investments';
import { deleteActivity, removeType, reorderPlatforms, setPlatformStatus, showType, unlinkBatch } from '../../lib/investmentStore';
import { setOccurrenceSkipped, softDelete } from '../../lib/store';
import { rescheduleOccurrence } from '../../lib/loanStore';
import { addDays, describeSchedule, openOccurrences } from '../../lib/recurrence';
import { shiftMonth, shortMonthLabel, todayISO } from '../../lib/money';
import { Sheet } from '../Sheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { CumulativeChart, MonthlyChart } from './InvestmentCharts';
import { RecurringInvestmentSheet, TypeFormSheet } from './InvestmentDialogs';
import { ActionMenu, BarList, dateLabel, downloadText, ErrorText, FIELD, PlatformIcon, PRIMARY, RECORDED_NOTE, SMALL, Stat, TileIcon, type InvestUIData, type Money } from './shared';
import type { LogRequest } from './LogInvestmentSheet';

export type InvestTab = 'overview' | 'platforms' | 'activity' | 'breakdown' | 'recurring' | 'statement';
export type BreakdownView = 'period' | 'platform' | 'type' | 'asset' | 'account' | 'currency';

export default function InvestmentDetailSheet({
  data,
  overview,
  money,
  locale,
  hidden,
  initialTab,
  platformId,
  linked,
  onClose,
  onLog,
  onAddPlatform,
  onEditPlatform,
  onLink,
  onExportPdf,
  onChanged,
  onDismissLinked,
  onToast,
  initialView,
}: {
  data: InvestUIData;
  overview: InvestmentOverview;
  money: Money;
  locale: string;
  hidden: boolean;
  initialTab: InvestTab;
  platformId?: string;
  linked: { batch: string; count: number } | null;
  onClose: () => void;
  onLog: (req: LogRequest) => void;
  onAddPlatform: () => void;
  onEditPlatform: (p: InvestmentPlatform, focus?: PlatformFocus) => void;
  onLink: (platformId?: string) => void;
  onExportPdf: (platformId: string | null, from: ISODate | '', to: ISODate | '') => void;
  onChanged: () => void;
  onDismissLinked: () => void;
  onToast?: (message: string) => void;
  initialView?: BreakdownView;
}) {
  const [tab, setTab] = useState<InvestTab>(initialTab);
  const [view, setView] = useState<BreakdownView>(initialView ?? 'period');
  const [assetKey, setAssetKey] = useState<string | null>(null);
  const [addingAsset, setAddingAsset] = useState(false);
  const [removing, setRemoving] = useState<{ platform: InvestmentPlatform; mode: 'delete' | 'merge' } | null>(null);
  const [menu, setMenu] = useState(false);
  const [platformFilter, setPlatformFilterRaw] = useState(platformId ?? '');
  const [typeFilter, setTypeFilter] = useState('');
  const [fromFilter, setFromFilter] = useState<ISODate | ''>('');
  const [toFilter, setToFilter] = useState<ISODate | ''>('');
  const [reconciling, setReconciling] = useState<ReconcileStart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currencies = overview.currencies.length ? overview.currencies : [data.settings.currency];
  const [currency, setCurrency] = useState(() => (platformId ? (overview.platforms.find((p) => p.platform.id === platformId)?.currency ?? currencies[0]) : currencies[0]));
  const types = useMemo(() => investmentTypeList(data.investmentTypes), [data.investmentTypes]);
  const m = (c: number, cur = currency) => money(c, cur);
  /** Choosing a platform also shows its currency, so the figures aren't empty. */
  const setPlatformFilter = (id: string) => {
    setPlatformFilterRaw(id);
    const p = data.investmentPlatforms.find((x) => x.id === id);
    if (p && overview.currencies.includes(p.currency)) setCurrency(p.currency);
  };
  // One scope for Overview and Breakdown. Every figure below is recomputed from the records inside it.
  const scope: InvestmentScope = { platformId: platformFilter || null, typeId: typeFilter || null, currency: null, from: fromFilter, to: toFilter };
  const filtered = scopeIsFiltered(scope);
  const scopedData = useMemo<InvestUIData>(
    () => (filtered ? { ...data, investmentActivities: scopedActivities(data, { platformId: platformFilter || null, typeId: typeFilter || null, currency: null, from: fromFilter, to: toFilter }) } : data),
    [data, filtered, platformFilter, typeFilter, fromFilter, toFilter],
  );
  const scopedOverview = useMemo(() => (filtered ? investmentOverview(scopedData, todayISO(), undefined, platformFilter || undefined) : overview), [filtered, scopedData, overview, platformFilter]);
  const startReconcile = (o: Partial<ReconcileStart> = {}) => setReconciling({ platformId: platformFilter || null, typeId: typeFilter || null, currency, to: toFilter || undefined, ...o });

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }

  return (
    <Sheet onClose={onClose} ariaLabel="Investments" variant="sheet" surfaceClassName="flex w-full max-w-5xl flex-col h-[94dvh] sm:h-[90dvh]">
      {(close) => (
        <>
          <div className="flex items-start gap-3 px-5 pb-3 pt-5 sm:px-6">
            <TileIcon icon="trending-up" color="var(--color-brand)" size={44} />
            <div className="min-w-0 flex-1">
              <h2 className="text-[19px] font-semibold text-ink">Investments</h2>
              <p className="text-[12.5px] text-faint">{RECORDED_NOTE}</p>
            </div>
            <button type="button" onClick={close} className="rounded-full p-2 text-faint hover:text-ink" aria-label="Close">
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 px-5 pb-3 sm:px-6">
            <button type="button" onClick={() => onLog({ platformId: platformFilter || undefined })} className={`${PRIMARY} inline-flex items-center gap-1.5 py-1.5 text-[12.5px]`}>
              <Plus size={14} aria-hidden="true" /> Log investment
            </button>
            <button type="button" onClick={onAddPlatform} className={SMALL}>
              <Plus size={13} aria-hidden="true" /> Add platform
            </button>
            <button type="button" onClick={() => onLog({ historical: true, platformId: platformFilter || undefined })} className={SMALL}>
              <History size={13} aria-hidden="true" /> Add historical investment
            </button>
            <button type="button" onClick={() => onLink(platformFilter || undefined)} className={SMALL}>
              <Link2 size={13} aria-hidden="true" /> Link existing transactions
            </button>
            <div className="relative">
              <button type="button" onClick={() => setMenu((v) => !v)} className={SMALL} aria-expanded={menu} aria-haspopup="menu">
                <MoreHorizontal size={14} aria-hidden="true" /> More
              </button>
              {menu && (
                <div role="menu" className="glass-strong absolute left-0 top-full z-20 mt-1 w-60 rounded-2xl p-1.5 text-[13px] shadow-card sm:left-auto sm:right-0" onClick={() => setMenu(false)}>
                  <MenuItem icon={<TrendingDown size={14} />} onClick={() => onLog({ kind: 'withdrawal', platformId: platformFilter || undefined })}>
                    Record withdrawal
                  </MenuItem>
                  <MenuItem icon={<Repeat size={14} />} onClick={() => setTab('recurring')}>
                    Set recurring investment
                  </MenuItem>
                  <MenuItem icon={<FileText size={14} />} onClick={() => setTab('statement')}>
                    Export statement
                  </MenuItem>
                  <MenuItem icon={<Scale size={14} />} onClick={() => startReconcile()}>
                    Reconcile with platform
                  </MenuItem>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-2 sm:px-6">
            <div className="-mx-1 overflow-x-auto px-1 pb-1">
              <SegmentedControl
                ariaLabel="Investment sections"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'overview', label: 'Overview' },
                  { value: 'platforms', label: 'Platforms' },
                  { value: 'activity', label: 'Activity' },
                  { value: 'breakdown', label: 'Breakdown' },
                  { value: 'recurring', label: 'Recurring' },
                  { value: 'statement', label: 'Statement' },
                ]}
              />
            </div>
            {currencies.length > 1 && (tab === 'overview' || (tab === 'breakdown' && view !== 'asset' && view !== 'currency' && view !== 'account')) && (
              <SegmentedControl ariaLabel="Currency" size="xs" value={currency} onChange={setCurrency} options={currencies.map((c) => ({ value: c, label: c }))} />
            )}
          </div>
          <div className="px-5 sm:px-6">
            <ErrorText>{error}</ErrorText>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 sm:px-6">
            {(tab === 'overview' || tab === 'breakdown') && (
              <ScopeBar
                data={data}
                types={types}
                platformId={platformFilter}
                setPlatformId={setPlatformFilter}
                typeId={typeFilter}
                setTypeId={setTypeFilter}
                from={fromFilter}
                setFrom={setFromFilter}
                to={toFilter}
                setTo={setToFilter}
                onReconcile={() => startReconcile()}
              />
            )}
            {tab === 'overview' && (
              <OverviewTab
                data={scopedData}
                overview={scopedOverview}
                platformScoped={!!platformFilter}
                types={types}
                currency={currency}
                currencies={currencies}
                money={money}
                m={m}
                locale={locale}
                onOpenAsset={setAssetKey}
                onAllAssets={() => {
                  setView('asset');
                  setTab('breakdown');
                }}
              />
            )}
            {tab === 'platforms' && (
              <PlatformsTab
                data={data}
                overview={overview}
                types={types}
                money={money}
                locale={locale}
                onLog={(id) => onLog({ platformId: id })}
                onEdit={onEditPlatform}
                onRemove={(platform, mode) => setRemoving({ platform, mode })}
                onReconcile={(platform) => startReconcile({ platformId: platform.id, currency: platform.currency, typeId: null })}
                onAdd={onAddPlatform}
                onShowActivity={(id) => {
                  setPlatformFilter(id);
                  setTab('activity');
                }}
                run={run}
              />
            )}
            {tab === 'activity' && (
              <ActivityTab
                data={data}
                types={types}
                money={money}
                locale={locale}
                platformFilter={platformFilter}
                setPlatformFilter={setPlatformFilter}
                linked={linked}
                onEdit={(id) => onLog({ editingId: id })}
                onLink={() => onLink(platformFilter || undefined)}
                onUndoLinked={() => {
                  if (!linked) return;
                  void run(() => unlinkBatch(linked.batch)).then(onDismissLinked);
                }}
                onDismissLinked={onDismissLinked}
                run={run}
              />
            )}
            {tab === 'breakdown' && (
              <BreakdownTab data={scopedData} overview={scopedOverview} types={types} currency={currency} money={money} m={m} locale={locale} hidden={hidden} view={view} setView={setView} onOpenAsset={setAssetKey} onAddAsset={() => setAddingAsset(true)} />
            )}
            {tab === 'recurring' && <RecurringTab data={data} money={money} locale={locale} onLog={(entryId, dueDate) => onLog({ entryId, dueDate })} run={run} onChanged={onChanged} />}
            {tab === 'statement' && <StatementTab data={data} money={money} locale={locale} platformId={platformFilter} onExportPdf={onExportPdf} />}
          </div>
          {removing && (
            <RemovePlatformSheet
              data={data}
              platform={removing.platform}
              mode={removing.mode}
              onClose={() => setRemoving(null)}
              onDone={(msg) => {
                onChanged();
                onToast?.(msg);
              }}
            />
          )}
          {assetKey !== null && (
            <AssetDetailSheet
              key={assetKey}
              data={data}
              assetKey={assetKey}
              types={types}
              money={money}
              locale={locale}
              hidden={hidden}
              onClose={() => setAssetKey(null)}
              onEditActivity={(id) => onLog({ editingId: id })}
              onChanged={onChanged}
              onToast={onToast}
            />
          )}
          {reconciling && (
            <InvestmentReconcileSheet
              data={data}
              types={types}
              money={money}
              locale={locale}
              start={reconciling}
              onClose={() => setReconciling(null)}
              onChanged={onChanged}
              onToast={onToast}
              onEditActivity={(id) => onLog({ editingId: id })}
              onLink={(id) => onLink(id)}
            />
          )}
          {addingAsset && (
            <AssetFormSheet
              data={data}
              types={types}
              editing={null}
              onClose={() => setAddingAsset(false)}
              onSaved={(_, msg) => {
                onChanged();
                onToast?.(msg);
              }}
            />
          )}
        </>
      )}
    </Sheet>
  );
}

function MenuItem({ icon, children, onClick, danger, disabled }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-raised/60 disabled:opacity-40 ${danger ? 'text-over' : 'text-ink'}`}>
      <span className="shrink-0 text-faint" aria-hidden="true">
        {icon}
      </span>
      {children}
    </button>
  );
}

/* --------------------------------- Overview -------------------------------- */

function OverviewTab({
  data,
  overview,
  types,
  currency,
  currencies,
  money,
  m,
  locale,
  onOpenAsset,
  onAllAssets,
  platformScoped = false,
}: {
  data: InvestUIData;
  overview: InvestmentOverview;
  platformScoped?: boolean;
  types: ResolvedType[];
  currency: string;
  currencies: string[];
  money: Money;
  m: (c: number, cur?: string) => string;
  locale: string;
  onOpenAsset: (key: string) => void;
  onAllAssets: () => void;
}) {
  const f: Figures | undefined = overview.all.get(currency);
  const month = overview.month.get(currency);
  const year = overview.year.get(currency);
  const acts = liveActivities(data);
  const assetCount = distinctAssetCount(acts, data.investmentAssets);
  const topAssets = assetSummaries(acts, data.investmentAssets).filter((s) => s.currency === currency && s.key && s.invested > 0).slice(0, 5);
  const [rate, setRate] = useState('');
  const [rateDate, setRateDate] = useState(todayISO());
  const others = currencies.filter((c) => c !== currency && overview.all.has(c));
  const r = Number(rate);
  const combined = others.length === 1 && rate.trim() && Number.isFinite(r) && r > 0 ? (f?.net ?? 0) + Math.round((overview.all.get(others[0])?.net ?? 0) * r) : null;
  if (!overview.platforms.length) return <p className="pt-6 text-center text-[13px] text-faint">Add a platform to start recording investments.</p>;
  return (
    <div className="space-y-5 pt-2">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-2xl border border-rule p-4 sm:grid-cols-4">
        <Stat label="Net contributions" value={m(f?.net ?? 0)} hint="Money put in minus withdrawals. Not market value or cost basis." />
        <Stat label="Money put in" value={m(f?.putIn ?? 0)} hint="Direct investments, deposits and contributions from others." />
        <Stat label="Withdrawn" value={m(f?.withdrawn ?? 0)} hint="Taken out of platforms, before fees. Not income." />
        <Stat label="Gross recorded purchases" value={m(f?.invested ?? 0)} hint="Everything recorded as bought. Sales are not subtracted. Not cost basis." />
        <Stat label="Yours" value={m(f?.yours ?? 0)} hint="Put in from your own accounts." />
        <Stat label="From others" value={m(f?.fromOthers ?? 0)} hint="External contributions: employer matches and others. Not your income." />
        <Stat label="This month" value={m(month?.putIn ?? 0)} hint="Money put in this calendar month." />
        <Stat label="This year" value={m(year?.putIn ?? 0)} hint="Money put in since January 1." />
        {!platformScoped && <Stat label="Active platforms" value={String(overview.activePlatforms)} />}
        <Stat label="Assets" value={String(assetCount)} hint="Different assets with recorded activity." />
        <Stat label="Fees" value={m(f?.fees ?? 0)} hint="Counted as spending when paid from a tracked account." />
        {(f?.dividends ?? 0) > 0 && <Stat label="Dividends and interest recorded" value={m(f!.dividends)} hint="Only what you entered. Not a return figure." />}
      </dl>
      <details className="rounded-2xl border border-rule px-4 py-3 text-[12.5px]">
        <summary className="cursor-pointer font-medium text-ink">How these compare with your platform’s figures</summary>
        <dl className="mt-2 grid gap-x-6 gap-y-2 text-muted sm:grid-cols-2">
          <div>
            <dt className="font-medium text-ink">Gross recorded purchases</dt>
            <dd>Everything you recorded buying. It never goes down when you sell.</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">A platform’s “invested”</dt>
            <dd>Usually the cost of what you still hold. It drops when you sell, and may include reinvested dividends, rewards or free stock you haven’t recorded.</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">Net contributions</dt>
            <dd>Money put in minus money withdrawn. A cash-flow figure, not a value.</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">Market value and gains</dt>
            <dd>Not tracked here. No prices are looked up. Your platform shows them.</dd>
          </div>
        </dl>
        <p className="mt-2 text-faint">To compare one platform and type line by line, use Reconcile above.</p>
      </details>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-rule p-4">
          <h3 className="mb-3 text-[13px] font-medium text-ink">Invested by type</h3>
          <BarList rows={byType(acts, types, currency, data.investmentAssets)} money={money} currency={currency} />
        </section>
        <section className="rounded-2xl border border-rule p-4">
          <h3 className="mb-3 text-[13px] font-medium text-ink">Net contributions by platform</h3>
          <BarList rows={byPlatform(overview.platforms, currency)} money={money} currency={currency} />
        </section>
        <section className="rounded-2xl border border-rule p-4 md:col-span-2">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-medium text-ink">Top assets by recorded purchases</h3>
            <button type="button" className="text-[12px] font-medium text-brand hover:underline" onClick={onAllAssets}>
              All assets
            </button>
          </div>
          {topAssets.length ? (
            <ul className="grid gap-x-6 gap-y-1 text-[12.5px] sm:grid-cols-2">
              {topAssets.map((a) => {
                const t = a.typeId ? types.find((x) => x.id === a.typeId) : null;
                return (
                  <li key={a.key}>
                    <button type="button" onClick={() => onOpenAsset(a.key)} className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-raised/40">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t?.color ?? 'var(--color-rule)' }} aria-hidden="true" />
                        <span className="truncate text-ink">{a.name}</span>
                        {a.ticker && <span className="num text-faint">{a.ticker}</span>}
                      </span>
                      <span className="num shrink-0 font-medium text-ink">{money(a.invested, a.currency)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-1 text-[12.5px] text-faint">Choose an asset when you log an investment to see what you bought here.</p>
          )}
        </section>
      </div>

      {currencies.length > 1 && (
        <section className="rounded-2xl border border-rule p-4 text-[12.5px]">
          <h3 className="mb-1 text-[13px] font-medium text-ink">By currency</h3>
          <p className="mb-2 text-faint">Kept apart. Amounts in different currencies are never added together.</p>
          <ul className="space-y-1">
            {currencies.map((c) => (
              <li key={c} className="flex justify-between">
                <span className="text-muted">{c}</span>
                <span className="num font-medium text-ink">{money(overview.all.get(c)?.net ?? 0, c)} net</span>
              </li>
            ))}
          </ul>
          {others.length === 1 && (
            <div className="mt-3 rounded-xl bg-raised/40 p-3">
              <p className="text-faint">Optional combined estimate. Enter a rate you choose; nothing is looked up and nothing is saved.</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span>1 {others[0]} =</span>
                <input className={`${FIELD} num w-28! py-1 text-[13px]`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Rate" aria-label={`${currency} per ${others[0]}`} />
                <span>{currency} on</span>
                <input type="date" className={`${FIELD} w-auto! py-1 text-[13px]`} value={rateDate} onChange={(e) => setRateDate(e.target.value)} aria-label="Rate date" />
              </div>
              {combined != null && (
                <p className="mt-2 text-ink">
                  About <span className="num font-semibold">{m(combined)}</span> net contributed, at 1 {others[0]} = {r} {currency} on {dateLabel(rateDate, locale, true)}. Estimate only.
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/* ---------------------------------- Scope ---------------------------------- */

/** Narrows Overview and Breakdown to a platform, type and dates. Currency is the switch beside the tabs. */
function ScopeBar({
  data,
  types,
  platformId,
  setPlatformId,
  typeId,
  setTypeId,
  from,
  setFrom,
  to,
  setTo,
  onReconcile,
}: {
  data: InvestUIData;
  types: ResolvedType[];
  platformId: string;
  setPlatformId: (v: string) => void;
  typeId: string;
  setTypeId: (v: string) => void;
  from: ISODate | '';
  setFrom: (v: ISODate | '') => void;
  to: ISODate | '';
  setTo: (v: ISODate | '') => void;
  onReconcile: () => void;
}) {
  const platforms = data.investmentPlatforms.filter((p) => !p.deleted);
  const used = new Set(data.investmentActivities.filter((a) => !a.deleted).map((a) => a.typeId));
  const typeOptions = types.filter((t) => !t.hidden || used.has(t.id));
  const active = !!(platformId || typeId || from || to);
  return (
    <div className="mb-3 mt-1 rounded-2xl border border-rule p-2.5" role="group" aria-label="Filter investments">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
        <select className={`${FIELD} text-[12.5px]`} value={platformId} onChange={(e) => setPlatformId(e.target.value)} aria-label="Show platform">
          <option value="">All platforms</option>
          {platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.accountName ? ` · ${p.accountName}` : ''}
              {p.status === 'archived' ? ' (archived)' : ''}
            </option>
          ))}
        </select>
        <select className={`${FIELD} text-[12.5px]`} value={typeId} onChange={(e) => setTypeId(e.target.value)} aria-label="Show type">
          <option value="">All types</option>
          {typeOptions.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
          <option value={NO_TYPE}>Type not set</option>
        </select>
        <input type="date" className={`${FIELD} text-[12.5px]`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" title="From" />
        <input type="date" className={`${FIELD} text-[12.5px]`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" title="To" />
        <div className="col-span-2 flex items-center justify-end gap-2 sm:col-span-1">
          {active && (
            <button
              type="button"
              className="text-[12px] text-faint hover:text-ink"
              onClick={() => {
                setPlatformId('');
                setTypeId('');
                setFrom('');
                setTo('');
              }}
            >
              Clear
            </button>
          )}
          <button type="button" className={SMALL} onClick={onReconcile}>
            <Scale size={12} aria-hidden="true" /> Reconcile
          </button>
        </div>
      </div>
      {active && (
        <p className="mt-1.5 px-1 text-[11.5px] text-faint">
          Every figure below counts only these records.{typeId ? ' Split purchases count only their parts of this type; cash deposits aren’t tied to a type and are left out.' : ''}
        </p>
      )}
    </div>
  );
}

/* --------------------------------- Platforms ------------------------------- */

function PlatformsTab({
  data,
  overview,
  types,
  money,
  locale,
  onLog,
  onEdit,
  onRemove,
  onReconcile,
  onAdd,
  onShowActivity,
  run,
}: {
  data: InvestUIData;
  overview: InvestmentOverview;
  types: ResolvedType[];
  money: Money;
  locale: string;
  onLog: (id: string) => void;
  onEdit: (p: InvestmentPlatform, focus?: PlatformFocus) => void;
  onRemove: (p: InvestmentPlatform, mode: 'delete' | 'merge') => void;
  onReconcile: (p: InvestmentPlatform) => void;
  onAdd: () => void;
  onShowActivity: (id: string) => void;
  run: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [editingType, setEditingType] = useState<ResolvedType | null | 'new'>(null);
  const active = overview.platforms.filter((p) => p.platform.status === 'active');
  const archived = overview.platforms.filter((p) => p.platform.status === 'archived');
  const move = (id: string, dir: -1 | 1) => {
    const ids = active.map((p) => p.platform.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void run(() => reorderPlatforms([...ids, ...archived.map((p) => p.platform.id)]));
  };
  return (
    <div className="space-y-5 pt-2">
      {[
        { title: 'Active', list: active },
        { title: 'Archived', list: archived },
      ]
        .filter((g) => g.list.length || g.title === 'Active')
        .map((g) => (
          <section key={g.title}>
            <h3 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">{g.title}</h3>
            {!g.list.length && (
              <button type="button" onClick={onAdd} className={SMALL}>
                <Plus size={13} aria-hidden="true" /> Add a platform
              </button>
            )}
            <ul className="space-y-2">
              {g.list.map((p, i) => (
                <li key={p.platform.id} className="rounded-2xl border border-rule p-3">
                  <div className="flex items-start gap-3">
                    <PlatformIcon p={p.platform} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="truncate text-[14px] font-medium text-ink">
                          {p.platform.name}
                          {p.platform.accountName && <span className="text-faint"> · {p.platform.accountName}</span>}
                        </span>
                        <span className="num text-[14px] font-semibold text-ink">{money(p.all.net, p.currency)}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11.5px] text-faint">
                        <span>{p.currency}</span>
                        <span>{p.account ? `Wallet: ${p.account.name}` : 'No wallet account'}</span>
                        <span className="num">{money(p.all.putIn, p.currency)} put in</span>
                        {p.all.withdrawn > 0 && <span className="num">{money(p.all.withdrawn, p.currency)} withdrawn</span>}
                        {p.cash != null && <span className="num">{money(p.cash, p.currency)} platform cash</span>}
                        {p.last && <span>Last {dateLabel(p.last, locale, true)}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-[52px]">
                    {p.platform.status === 'active' && (
                      <button type="button" className={SMALL} onClick={() => onLog(p.platform.id)} aria-label={`Log on ${p.platform.name}`}>
                        <Plus size={12} aria-hidden="true" /> Log
                      </button>
                    )}
                    <button type="button" className={SMALL} onClick={() => onShowActivity(p.platform.id)} aria-label={`Activity on ${p.platform.name}`}>
                      Activity
                    </button>
                    <span className="ml-auto" />
                    <ActionMenu
                      label={`Manage ${p.platform.name}`}
                      items={[
                        { label: 'Edit details', icon: <Pencil size={14} />, onSelect: () => onEdit(p.platform) },
                        { label: 'Rename', icon: <TypeIcon size={14} />, onSelect: () => onEdit(p.platform, 'name') },
                        { label: 'Change icon and color', icon: <Brush size={14} />, onSelect: () => onEdit(p.platform, 'look') },
                        { label: 'Change wallet account', icon: <Wallet size={14} />, onSelect: () => onEdit(p.platform, 'account') },
                        p.platform.status === 'active' && { label: 'Move up', icon: <ArrowUp size={14} />, disabled: i === 0, onSelect: () => move(p.platform.id, -1) },
                        p.platform.status === 'active' && { label: 'Move down', icon: <ArrowDown size={14} />, disabled: i === g.list.length - 1, onSelect: () => move(p.platform.id, 1) },
                        { label: '', divider: true },
                        p.platform.status === 'active'
                          ? { label: 'Archive', icon: <Archive size={14} />, onSelect: () => void run(() => setPlatformStatus(p.platform.id, 'archived')) }
                          : { label: 'Restore', icon: <RotateCcw size={14} />, onSelect: () => void run(() => setPlatformStatus(p.platform.id, 'active')) },
                        { label: 'Reconcile with platform', icon: <Scale size={14} />, onSelect: () => onReconcile(p.platform) },
                        { label: 'Merge into another platform', icon: <Combine size={14} />, onSelect: () => onRemove(p.platform, 'merge'), disabled: !data.investmentPlatforms.some((x) => !x.deleted && x.id !== p.platform.id && x.currency === p.platform.currency), hint: `Needs another ${p.platform.currency} platform.` },
                        { label: 'Delete platform', icon: <Trash2 size={14} />, danger: true, onSelect: () => onRemove(p.platform, 'delete') },
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[12px] font-medium uppercase tracking-wide text-faint">Investment types</h3>
          <button type="button" className={SMALL} onClick={() => setEditingType('new')}>
            <Plus size={12} aria-hidden="true" /> Add type
          </button>
        </div>
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {types.map((t) => (
            <li key={t.id} className={`flex items-center gap-2.5 rounded-xl border border-rule px-2.5 py-1.5 ${t.hidden ? 'opacity-55' : ''}`}>
              <TileIcon icon={t.icon} color={t.color} size={26} />
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
                {t.name}
                {t.hidden && <span className="text-faint"> · hidden</span>}
              </span>
              <button type="button" className="rounded-full p-1.5 text-faint hover:text-ink" onClick={() => setEditingType(t)} aria-label={`Edit ${t.name}`}>
                <Pencil size={13} aria-hidden="true" />
              </button>
              {t.hidden ? (
                <button type="button" className="rounded-full p-1.5 text-faint hover:text-ink" onClick={() => void run(() => showType(t.id))} aria-label={`Show ${t.name}`}>
                  <RotateCcw size={13} aria-hidden="true" />
                </button>
              ) : (
                <button type="button" className="rounded-full p-1.5 text-faint hover:text-over" onClick={() => void run(() => removeType(t.id))} aria-label={`${t.builtin ? 'Hide' : 'Remove'} ${t.name}`}>
                  {t.builtin ? <Archive size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {editingType && <TypeFormSheet data={data} editing={editingType === 'new' ? null : editingType} onClose={() => setEditingType(null)} onSaved={() => void run(async () => {})} />}
    </div>
  );
}

/* --------------------------------- Activity -------------------------------- */

type SortKey = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';

function ActivityTab({
  data,
  types,
  money,
  locale,
  platformFilter,
  setPlatformFilter,
  linked,
  onEdit,
  onLink,
  onUndoLinked,
  onDismissLinked,
  run,
}: {
  data: InvestUIData;
  types: ResolvedType[];
  money: Money;
  locale: string;
  platformFilter: string;
  setPlatformFilter: (id: string) => void;
  linked: { batch: string; count: number } | null;
  onEdit: (id: string) => void;
  onLink: () => void;
  onUndoLinked: () => void;
  onDismissLinked: () => void;
  run: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [q, setQ] = useState('');
  const [typeF, setTypeF] = useState('');
  const [kindF, setKindF] = useState<InvestmentActivityKind | ''>('');
  const [assetF, setAssetF] = useState<string | null>(null);
  const index = useMemo(() => assetIndex(data.investmentAssets), [data.investmentAssets]);
  const assetOptions = useMemo(() => assetSummaries(liveActivities(data), data.investmentAssets).filter((s, i, all) => all.findIndex((x) => x.key === s.key) === i), [data]);
  const [curF, setCurF] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<SortKey>('date-desc');
  const all = useMemo(() => activityRows(data), [data]);
  const needle = q.trim().toLowerCase();
  const rows = all
    .filter(
      (r) =>
        (!platformFilter || r.activity.platformId === platformFilter || r.activity.toPlatformId === platformFilter) &&
        (!typeF || r.activity.typeId === typeF) &&
        (!kindF || r.activity.kind === kindF) &&
        (assetF === null || partFor(r.activity, assetF, index) != null) &&
        (!curF || r.activity.currency === curF) &&
        (!from || r.activity.date >= from) &&
        (!to || r.activity.date <= to) &&
        (!needle || `${r.platform} ${r.type} ${r.asset} ${r.account} ${r.activity.note} ${r.activity.reference ?? ''} ${r.tx ?? ''}`.toLowerCase().includes(needle)),
    )
    .sort((a, b) => (sort === 'date-asc' ? a.activity.date.localeCompare(b.activity.date) : sort === 'amount-desc' ? b.activity.amount - a.activity.amount : sort === 'amount-asc' ? a.activity.amount - b.activity.amount : 0));
  const currencies = [...new Set(all.map((r) => r.activity.currency))];
  const platforms = data.investmentPlatforms.filter((p) => !p.deleted);
  const outflow = (k: InvestmentActivityKind) => k === 'withdrawal' || k === 'fee';

  return (
    <div className="space-y-3 pt-2">
      {linked && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-brand-soft/60 px-3 py-2 text-[12.5px] text-ink" role="status">
          <Link2 size={14} aria-hidden="true" /> Linked {linked.count} {linked.count === 1 ? 'transaction' : 'transactions'}. They are unchanged in your history.
          <button type="button" className="ml-auto inline-flex items-center gap-1 font-medium text-brand" onClick={onUndoLinked}>
            <Undo2 size={13} aria-hidden="true" /> Undo
          </button>
          <button type="button" className="rounded-full p-1 text-faint" onClick={onDismissLinked} aria-label="Dismiss">
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[200px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input className={`${FIELD} pl-8 text-[13.5px]`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search platform, asset, ticker, account or note" aria-label="Search investment activity" />
        </label>
        <button type="button" onClick={onLink} className={SMALL}>
          <Link2 size={13} aria-hidden="true" /> Link transactions
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <select className={`${FIELD} text-[12.5px]`} value={platformFilter} onChange={(e) => setPlatformFilter(e.target.value)} aria-label="Platform">
          <option value="">All platforms</option>
          {platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className={`${FIELD} text-[12.5px]`} value={typeF} onChange={(e) => setTypeF(e.target.value)} aria-label="Investment type">
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select className={`${FIELD} text-[12.5px]`} value={assetF ?? '__all'} onChange={(e) => setAssetF(e.target.value === '__all' ? null : e.target.value)} aria-label="Asset">
          <option value="__all">All assets</option>
          {assetOptions.map((a) => (
            <option key={a.key || '__none'} value={a.key}>
              {a.key ? `${a.name}${a.ticker ? ` (${a.ticker})` : ''}` : NO_ASSET}
            </option>
          ))}
        </select>
        <select className={`${FIELD} text-[12.5px]`} value={kindF} onChange={(e) => setKindF(e.target.value as InvestmentActivityKind | '')} aria-label="Activity">
          <option value="">All activity</option>
          {INVESTMENT_ACTIVITY_KINDS_LIST.map((k) => (
            <option key={k} value={k}>
              {ACTIVITY_LABELS[k]}
            </option>
          ))}
        </select>
        <select className={`${FIELD} text-[12.5px]`} value={curF} onChange={(e) => setCurF(e.target.value)} aria-label="Currency">
          <option value="">All currencies</option>
          {currencies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <label className="relative block">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] uppercase tracking-wide text-faint">From</span>
          <input type="date" className={`${FIELD} text-[12.5px] pl-14!`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        </label>
        <label className="relative block">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] uppercase tracking-wide text-faint">To</span>
          <input type="date" className={`${FIELD} text-[12.5px] pl-10!`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </label>
        <select className={`${FIELD} text-[12.5px]`} value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
          <option value="date-desc">Newest first</option>
          <option value="date-asc">Oldest first</option>
          <option value="amount-desc">Largest first</option>
          <option value="amount-asc">Smallest first</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-rule">
        <table className="w-full min-w-[860px] text-left text-[12.5px]" aria-label="Investment activity">
          <thead className="bg-raised/40 text-[11px] uppercase tracking-wide text-faint">
            <tr>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">Platform</th>
              <th className="px-3 py-2 font-medium">Activity</th>
              <th className="px-3 py-2 font-medium">Type and asset</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
              <th className="px-3 py-2 font-medium">Account</th>
              <th className="px-3 py-2 text-right font-medium">Fees</th>
              <th className="px-3 py-2 font-medium">Record</th>
              <th className="px-3 py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {rows.map((r) => (
              <tr key={r.activity.id} className="align-top hover:bg-raised/25">
                <td className="whitespace-nowrap px-3 py-2 text-muted">{dateLabel(r.activity.date, locale, true)}</td>
                <td className="px-3 py-2 text-ink">{r.platform}</td>
                <td className="px-3 py-2 text-muted">{r.label}</td>
                <td className="px-3 py-2">
                  {r.type ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full" style={{ background: r.typeColor }} aria-hidden="true" />
                      {r.type}
                    </span>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                  {r.asset ? (
                    <span className="block text-muted">
                      {r.activity.allocations?.length ? <span className="text-faint">Split: </span> : null}
                      {r.asset}
                      {r.activity.quantity != null ? <span className="text-faint"> · {r.activity.quantity}</span> : ''}
                    </span>
                  ) : ['invest', 'buy', 'contribution', 'sale'].includes(r.activity.kind) ? (
                    <span className="block text-[11.5px] text-faint">{NO_ASSET}</span>
                  ) : null}
                </td>
                <td className={`num whitespace-nowrap px-3 py-2 text-right font-medium ${outflow(r.activity.kind) ? 'text-amber' : 'text-ink'}`}>{money(r.activity.amount, r.activity.currency)}</td>
                <td className="px-3 py-2 text-muted">{r.account || <span className="text-faint">—</span>}</td>
                <td className="num px-3 py-2 text-right text-muted">{r.activity.fees ? money(r.activity.fees, r.activity.currency) : ''}</td>
                <td className="px-3 py-2">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${r.record === 'linked' ? 'bg-brand-soft text-brand' : r.record === 'historical' ? 'bg-raised text-muted' : 'bg-raised/60 text-faint'}`} title={r.tx ?? undefined}>
                    {r.record === 'linked' && <Link2 size={11} aria-hidden="true" />}
                    {RECORD_LABELS[r.record]}
                  </span>
                  {r.warning && <span className="mt-1 block text-[11px] text-amber">{r.warning}</span>}
                  {r.activity.note && <span className="mt-1 block max-w-[220px] truncate text-[11px] text-faint" title={r.activity.note}>{r.activity.note}</span>}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right">
                  <button type="button" className="rounded-full p-1.5 text-faint hover:text-ink" onClick={() => onEdit(r.activity.id)} aria-label={`Edit ${r.label} on ${r.activity.date}`}>
                    <Pencil size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="rounded-full p-1.5 text-faint hover:text-over"
                    onClick={() => void run(() => deleteActivity(r.activity.id))}
                    aria-label={r.record === 'linked' ? `Unlink ${r.label} on ${r.activity.date}` : `Delete ${r.label} on ${r.activity.date}`}
                    title={r.record === 'linked' ? 'Unlink (the transaction stays)' : r.record === 'created' ? 'Delete with its transaction (Undo available)' : 'Delete'}
                  >
                    {r.record === 'linked' ? <Unlink size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
                  </button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-faint">
                  {all.length ? 'Nothing matches these filters.' : 'No investment activity yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-[11.5px] text-faint">
        “Moved your accounts” rows were created here; deleting one removes its transaction too (Undo brings both back). Unlinking keeps the transaction exactly as it is.
      </p>
    </div>
  );
}

/* --------------------------------- Breakdown ------------------------------- */

function BreakdownTab({
  data,
  overview,
  types,
  currency,
  money,
  m,
  locale,
  hidden,
  view,
  setView,
  onOpenAsset,
  onAddAsset,
}: {
  data: InvestUIData;
  overview: InvestmentOverview;
  types: ResolvedType[];
  currency: string;
  money: Money;
  m: (c: number, cur?: string) => string;
  locale: string;
  hidden: boolean;
  view: BreakdownView;
  setView: (v: BreakdownView) => void;
  onOpenAsset: (key: string) => void;
  onAddAsset: () => void;
}) {
  const [span, setSpan] = useState<'12' | '24' | 'all'>('12');
  const [archivedAssets, setArchivedAssets] = useState(false);
  const acts = liveActivities(data);
  const today = todayISO();
  const inCur = acts.filter((a) => a.currency === currency);
  const first = inCur.reduce((d, a) => (a.date < d ? a.date : d), today).slice(0, 7);
  const count = span === 'all' ? Math.max(1, monthsBetween(first, today.slice(0, 7)) + 1) : Number(span);
  const months = Array.from({ length: count }, (_, i) => shiftMonth(today.slice(0, 7), i - (count - 1)));
  const series = monthlySeries(acts, currency, months).map((r) => ({ ...r, label: shortMonthLabel(r.month, locale) }));
  const f = overview.all.get(currency);
  const funding = byFundingAccount(acts, data.accounts);
  const assetRows = assetSummaries(acts, data.investmentAssets).filter((r) => archivedAssets || !r.archived);
  const hasArchived = (data.investmentAssets ?? []).some((a) => !a.deleted && a.status === 'archived');
  const years = [...new Set(inCur.map((a) => a.date.slice(0, 4)))].sort().reverse();
  const currencies = [...overview.all.keys()];
  return (
    <div className="space-y-4 pt-2">
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <SegmentedControl
          ariaLabel="Breakdown view"
          size="xs"
          value={view}
          onChange={setView}
          options={[
            { value: 'period', label: 'By period' },
            { value: 'platform', label: 'Platform' },
            { value: 'type', label: 'Type' },
            { value: 'asset', label: 'Asset' },
            { value: 'account', label: 'Funding account' },
            { value: 'currency', label: 'Currency' },
          ]}
        />
      </div>

      {view === 'period' && (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] text-faint">Recorded cash contributions in {currency}. No market prices or performance.</p>
            <SegmentedControl ariaLabel="Period" size="xs" value={span} onChange={setSpan} options={[{ value: '12', label: '12 months' }, { value: '24', label: '24 months' }, { value: 'all', label: 'All' }]} />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-2xl border border-rule p-4">
              <h3 className="mb-2 text-[13px] font-medium text-ink">Net contributions to date</h3>
              <CumulativeChart rows={series} locale={locale} currency={currency} money={(c) => m(c)} hidden={hidden} />
            </section>
            <section className="rounded-2xl border border-rule p-4">
              <h3 className="mb-2 text-[13px] font-medium text-ink">Put in and withdrawn each month</h3>
              <MonthlyChart rows={series} locale={locale} currency={currency} money={(c) => m(c)} hidden={hidden} />
            </section>
            <section className="rounded-2xl border border-rule p-4">
              <h3 className="mb-3 text-[13px] font-medium text-ink">Yours and from others</h3>
              <BarList
                rows={[
                  { key: 'yours', label: 'From your accounts', color: 'var(--color-brand)', amount: f?.yours ?? 0 },
                  { key: 'others', label: 'Employer and others', color: 'var(--color-accent)', amount: f?.fromOthers ?? 0 },
                ].filter((r) => r.amount)}
                money={money}
                currency={currency}
              />
            </section>
            <section className="rounded-2xl border border-rule p-4">
              <h3 className="mb-3 text-[13px] font-medium text-ink">Put in and withdrawn</h3>
              <BarList
                rows={[
                  { key: 'in', label: 'Money put in', color: 'var(--color-brand)', amount: f?.putIn ?? 0 },
                  { key: 'out', label: 'Withdrawn', color: 'var(--color-amber)', amount: f?.withdrawn ?? 0 },
                ].filter((r) => r.amount)}
                money={money}
                currency={currency}
              />
            </section>
            <section className="rounded-2xl border border-rule p-4 md:col-span-2">
              <h3 className="mb-2 text-[13px] font-medium text-ink">By year</h3>
              <ul className="divide-y divide-rule text-[12.5px]">
                {years.map((y) => {
                  const yf = figuresByCurrency(inCur, (a) => a.date.startsWith(y)).get(currency);
                  return (
                    <li key={y} className="grid grid-cols-[4rem_1fr_1fr_1fr] gap-2 py-1.5">
                      <span className="font-medium text-ink">{y}</span>
                      <span className="num text-muted">{money(yf?.putIn ?? 0, currency)} in</span>
                      <span className="num text-muted">{money(yf?.withdrawn ?? 0, currency)} out</span>
                      <span className="num text-right font-medium text-ink">{money(yf?.net ?? 0, currency)} net</span>
                    </li>
                  );
                })}
                {!years.length && <li className="py-1.5 text-faint">Nothing recorded yet.</li>}
              </ul>
            </section>
          </div>
        </>
      )}

      {view === 'platform' && (
        <section className="rounded-2xl border border-rule p-4">
          <h3 className="mb-1 text-[13px] font-medium text-ink">Net contributions by platform, {currency}</h3>
          <p className="mb-3 text-[11.5px] text-faint">Put in minus withdrawn on each platform. Not what the holdings are worth.</p>
          <BarList rows={byPlatform(overview.platforms, currency)} money={money} currency={currency} />
        </section>
      )}

      {view === 'type' && (
        <section className="rounded-2xl border border-rule p-4">
          <h3 className="mb-1 text-[13px] font-medium text-ink">Invested by type, {currency}</h3>
          <p className="mb-3 text-[11.5px] text-faint">Purchases only. A split counts each part under its asset’s type.</p>
          <BarList rows={byType(acts, types, currency, data.investmentAssets)} money={money} currency={currency} />
        </section>
      )}

      {view === 'asset' && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-faint">Recorded purchases per asset. Not market value or what remains. Each currency is listed separately.</p>
            <span className="flex items-center gap-2">
              {hasArchived && (
                <label className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                  <input type="checkbox" checked={archivedAssets} onChange={(e) => setArchivedAssets(e.target.checked)} /> Show archived
                </label>
              )}
              <button type="button" className={SMALL} onClick={onAddAsset}>
                <Plus size={12} aria-hidden="true" /> Add asset
              </button>
            </span>
          </div>
          <AssetTable rows={assetRows} data={data} types={types} money={money} locale={locale} onOpen={onOpenAsset} />
        </section>
      )}

      {view === 'account' && (
        <section className="rounded-2xl border border-rule p-4">
          <h3 className="mb-1 text-[13px] font-medium text-ink">Where the money came from</h3>
          <p className="mb-3 text-[11.5px] text-faint">Money put in, by funding account, in that account’s currency.</p>
          <ul className="space-y-1 text-[12.5px]">
            {funding.map((r) => (
              <li key={r.key} className="flex justify-between gap-2">
                <span className="text-muted">{r.label}</span>
                <span className="num font-medium text-ink">{money(r.amount, r.currency)}</span>
              </li>
            ))}
            {!funding.length && <li className="text-faint">Nothing recorded yet.</li>}
          </ul>
        </section>
      )}

      {view === 'currency' && (
        <section className="rounded-2xl border border-rule p-4">
          <h3 className="mb-1 text-[13px] font-medium text-ink">By currency</h3>
          <p className="mb-3 text-[11.5px] text-faint">Kept apart. Amounts in different currencies are never added together.</p>
          <ul className="divide-y divide-rule text-[12.5px]">
            {currencies.map((c) => {
              const cf = overview.all.get(c)!;
              return (
                <li key={c} className="grid grid-cols-[3.5rem_1fr] gap-2 py-2 sm:grid-cols-[3.5rem_1fr_1fr_1fr_1fr]">
                  <span className="font-medium text-ink">{c}</span>
                  <span className="num text-muted">{money(cf.putIn, c)} put in</span>
                  <span className="num text-muted max-sm:col-start-2">{money(cf.withdrawn, c)} withdrawn</span>
                  <span className="num text-muted max-sm:col-start-2">{money(cf.invested, c)} in purchases</span>
                  <span className="num font-medium text-ink max-sm:col-start-2 sm:text-right">{money(cf.net, c)} net</span>
                </li>
              );
            })}
            {!currencies.length && <li className="py-1.5 text-faint">Nothing recorded yet.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}

function monthsBetween(a: string, b: string) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return Math.min(120, (yb - ya) * 12 + (mb - ma));
}

/* --------------------------------- Recurring ------------------------------- */

function RecurringTab({ data, money, locale, onLog, run, onChanged }: { data: InvestUIData; money: Money; locale: string; onLog: (entryId: string, dueDate: ISODate) => void; run: (fn: () => Promise<unknown>) => Promise<void>; onChanged: () => void }) {
  const [editing, setEditing] = useState<RecurringEntry | null | 'new'>(null);
  const [moving, setMoving] = useState<{ entryId: string; dueDate: ISODate; date: ISODate } | null>(null);
  const today = todayISO();
  const entries = data.recurringEntries.filter((e) => !e.deleted && e.investment);
  const logged = [...data.investmentActivities, ...data.transfers];
  const next = (e: RecurringEntry) => openOccurrences([e], logged, today, addDays(today, 400), addDays(today, -45))[0] ?? null;
  return (
    <div className="space-y-3 pt-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] text-faint">Scheduled only. Each one becomes a record when you log it, and a date can never be logged twice.</p>
        <button type="button" className={SMALL} onClick={() => setEditing('new')} disabled={!data.investmentPlatforms.some((p) => !p.deleted && p.status === 'active')}>
          <Plus size={12} aria-hidden="true" /> Set up
        </button>
      </div>
      <ul className="space-y-2">
        {entries.map((e) => {
          const p = data.investmentPlatforms.find((x) => x.id === e.investment!.platformId);
          const acct = data.accounts.find((a) => a.id === e.accountId);
          const n = next(e);
          return (
            <li key={e.id} className="rounded-2xl border border-rule p-3">
              <div className="flex items-start gap-3">
                {p && <PlatformIcon p={p} size={36} />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="truncate text-[14px] font-medium text-ink">{e.name}</span>
                    <span className="num text-[13.5px] font-semibold text-ink">{money(e.amount, acct?.currency ?? p?.currency ?? 'USD')}</span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-faint">
                    {describeSchedule(e, locale)} · {e.investment!.funding === 'tracked' ? `from ${acct?.name ?? 'an account'}` : e.investment!.funding === 'third_party' ? 'from others' : 'from an account not tracked here'}
                  </div>
                  {n && (
                    <div className={`mt-1 inline-flex items-center gap-1.5 text-[12px] ${n.status === 'overdue' ? 'text-over' : 'text-muted'}`}>
                      <CalendarClock size={13} aria-hidden="true" /> {n.status === 'overdue' ? 'Overdue since' : 'Next'} {dateLabel(n.effectiveDate, locale, true)}
                    </div>
                  )}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5 pl-[48px]">
                {n && (
                  <>
                    <button type="button" className={SMALL} onClick={() => onLog(e.id, n.dueDate)}>
                      <Plus size={12} aria-hidden="true" /> Log {dateLabel(n.effectiveDate, locale)}
                    </button>
                    <button type="button" className={SMALL} onClick={() => void run(() => setOccurrenceSkipped(e.id, n.dueDate, true))}>
                      <SkipForward size={12} aria-hidden="true" /> Skip
                    </button>
                    <button type="button" className={SMALL} onClick={() => setMoving({ entryId: e.id, dueDate: n.dueDate, date: n.effectiveDate })}>
                      <CalendarClock size={12} aria-hidden="true" /> Reschedule
                    </button>
                  </>
                )}
                <button type="button" className={SMALL} onClick={() => setEditing(e)}>
                  <Pencil size={12} aria-hidden="true" /> Edit
                </button>
                <button type="button" className={`${SMALL} text-over`} onClick={() => void run(() => softDelete('recurringEntries', e.id))}>
                  <Trash2 size={12} aria-hidden="true" /> Stop
                </button>
              </div>
              {moving?.entryId === e.id && (
                <div className="mt-2 flex flex-wrap items-center gap-2 pl-[48px] text-[12.5px]">
                  <input type="date" className={`${FIELD} w-auto! py-1 text-[13px]`} value={moving.date} onChange={(ev) => setMoving({ ...moving, date: ev.target.value })} aria-label="New date" />
                  <button type="button" className={SMALL} onClick={() => void run(() => rescheduleOccurrence(e.id, moving.dueDate, moving.date)).then(() => setMoving(null))}>
                    Move
                  </button>
                  <button type="button" className="text-faint" onClick={() => setMoving(null)}>
                    Cancel
                  </button>
                </div>
              )}
            </li>
          );
        })}
        {!entries.length && <li className="rounded-2xl border border-dashed border-rule px-4 py-8 text-center text-[13px] text-faint">No recurring investments. Set one up for a monthly SIP, 401(k) or automatic purchase.</li>}
      </ul>
      {editing && <RecurringInvestmentSheet data={data} editing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={onChanged} />}
    </div>
  );
}

/* --------------------------------- Statement ------------------------------- */

function StatementTab({ data, money, locale, platformId: initial, onExportPdf }: { data: InvestUIData; money: Money; locale: string; platformId: string; onExportPdf: (platformId: string | null, from: ISODate | '', to: ISODate | '') => void }) {
  const [platformId, setPlatformId] = useState(initial);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const rows = activityRows(data).filter((r) => (!platformId || r.activity.platformId === platformId || r.activity.toPlatformId === platformId) && (!from || r.activity.date >= from) && (!to || r.activity.date <= to));
  const platform = data.investmentPlatforms.find((p) => p.id === platformId);
  const totals = new Map<string, { in: number; out: number }>();
  for (const r of rows) {
    const t = totals.get(r.activity.currency) ?? { in: 0, out: 0 };
    if (['invest', 'deposit', 'contribution'].includes(r.activity.kind)) t.in += r.activity.amount;
    if (r.activity.kind === 'withdrawal') t.out += r.activity.amount;
    totals.set(r.activity.currency, t);
  }
  const title = platform ? `${platform.name} investment statement` : 'Investment statement';
  return (
    <div className="space-y-3 pt-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto]">
        <select className={`${FIELD} text-[13px]`} value={platformId} onChange={(e) => setPlatformId(e.target.value)} aria-label="Statement for">
          <option value="">All platforms</option>
          {data.investmentPlatforms
            .filter((p) => !p.deleted)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        <input type="date" className={`${FIELD} text-[13px]`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Statement from" />
        <input type="date" className={`${FIELD} text-[13px]`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Statement to" />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={SMALL} onClick={() => onExportPdf(platformId || null, from, to)} disabled={!rows.length}>
          <FileText size={13} aria-hidden="true" /> Export PDF
        </button>
        <button type="button" className={SMALL} onClick={() => downloadText(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`, statementCsv(rows, title), 'text/csv')} disabled={!rows.length}>
          <Download size={13} aria-hidden="true" /> Export CSV
        </button>
      </div>
      <div className="rounded-2xl border border-rule p-4 text-[12.5px]">
        <h3 className="text-[14px] font-medium text-ink">{title}</h3>
        <p className="text-faint">
          {rows.length} {rows.length === 1 ? 'entry' : 'entries'}
          {from || to ? `, ${from ? dateLabel(from, locale, true) : 'start'} to ${to ? dateLabel(to, locale, true) : 'today'}` : ''}. {RECORDED_NOTE}
        </p>
        <ul className="mt-2 space-y-0.5">
          {[...totals.entries()].map(([c, t]) => (
            <li key={c} className="num text-muted">
              {c}: {money(t.in, c)} put in, {money(t.out, c)} withdrawn, {money(t.in - t.out, c)} net
            </li>
          ))}
        </ul>
        <ul className="mt-3 divide-y divide-rule">
          {rows.slice(0, 50).map((r) => (
            <li key={r.activity.id} className="flex items-baseline justify-between gap-2 py-1.5">
              <span className="min-w-0 truncate">
                <span className="text-faint">{dateLabel(r.activity.date, locale, true)}</span> · {r.label}
                {r.type && <span className="text-faint"> · {r.type}</span>}
                {!platformId && <span className="text-faint"> · {r.platform}</span>}
              </span>
              <span className="num shrink-0 text-ink">{money(r.activity.amount, r.activity.currency)}</span>
            </li>
          ))}
        </ul>
        {rows.length > 50 && <p className="mt-1 text-faint">And {rows.length - 50} more in the export.</p>}
      </div>
      <p className="flex items-center gap-1.5 text-[11.5px] text-faint">
        <TrendingUp size={12} aria-hidden="true" /> Statements are made on this device. Nothing is uploaded.
      </p>
    </div>
  );
}
