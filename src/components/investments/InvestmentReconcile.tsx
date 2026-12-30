import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowUpDown, CheckCircle2, Download, Info, Link2, Pencil, Search, X } from 'lucide-react';
import { Sheet } from '../Sheet';
import type { Cents, ISODate } from '../../types';
import { parseAmount, todayISO } from '../../lib/money';
import { INVESTMENT_ACTIVITY_KINDS_LIST, ACTIVITY_LABELS, type ResolvedType } from '../../lib/investments';
import { COMPARABILITY_LABELS, METRIC_HINTS, METRIC_LABELS, NO_TYPE, reconcile, reconcileCsv, type ReconcileMetric, type ReconcileRow } from '../../lib/investmentReconcile';
import { matchRecordToTransaction } from '../../lib/investmentStore';
import { dateLabel, downloadText, ErrorText, FIELD, Field, MoneyInput, SECONDARY, SMALL, type InvestUIData, type Money } from './shared';

export interface ReconcileStart {
  platformId: string | null;
  typeId: string | null;
  currency: string;
  to?: ISODate;
}

type Show = 'all' | 'counted' | 'excluded' | 'look';
type Sort = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc' | 'asset';

/**
 * Compares the figure a platform reports with what was recorded, for one
 * platform, type, currency and date, and lists every record behind it.
 * Read-only, except a per-record correction the user confirms.
 */
export function InvestmentReconcileSheet({
  data,
  types,
  money,
  locale,
  start,
  onClose,
  onChanged,
  onToast,
  onEditActivity,
  onLink,
}: {
  data: InvestUIData;
  types: ResolvedType[];
  money: Money;
  locale: string;
  start: ReconcileStart;
  onClose: () => void;
  onChanged: () => void;
  onToast?: (message: string) => void;
  onEditActivity: (id: string) => void;
  onLink: (platformId?: string) => void;
}) {
  const platforms = data.investmentPlatforms.filter((p) => !p.deleted);
  const [platformId, setPlatformId] = useState(start.platformId ?? '');
  const [typeId, setTypeId] = useState(start.typeId ?? '');
  const allCurrencies = [...new Set([...platforms.map((p) => p.currency), ...data.investmentActivities.filter((a) => !a.deleted).map((a) => a.currency)])];
  const [currencyPick, setCurrency] = useState(start.currency);
  const platform = platforms.find((p) => p.id === platformId) ?? null;
  const currency = platform?.currency ?? currencyPick;
  const [metric, setMetric] = useState<ReconcileMetric>('invested');
  const [from, setFrom] = useState<ISODate | ''>('');
  const [to, setTo] = useState<ISODate>(start.to ?? todayISO());
  const [reported, setReported] = useState('');
  const reportedCents = reported.trim() ? parseAmount(reported) : null;

  const [query, setQuery] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState<Sort>('date-desc');
  const [focus, setFocus] = useState<{ title: string; ids: string[] } | null>(null);
  const [fixing, setFixing] = useState<ReconcileRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const result = useMemo(() => reconcile(data, { platformId: platformId || null, typeId: typeId || null, currency, from, to }, metric, reportedCents), [data, platformId, typeId, currency, from, to, metric, reportedCents]);
  const typeLabel = !typeId ? 'All types' : typeId === NO_TYPE ? 'Type not set' : (types.find((t) => t.id === typeId)?.name ?? 'Type');
  const m = (c: Cents, signed = false) => money(c, currency, signed ? { signed: true } : undefined);
  const lookIds = useMemo(() => new Set(result.checks.flatMap((c) => c.rowIds)), [result.checks]);

  const rows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const list = result.rows.filter(
      (r) =>
        (!focus || focus.ids.includes(r.id)) &&
        (show === 'all' || (show === 'counted' ? r.included : show === 'excluded' ? !r.included : lookIds.has(r.id) || r.flags.length > 0)) &&
        (!kind || r.activity.kind === kind) &&
        (!q || `${r.date} ${r.id} ${r.platform} ${r.type} ${r.asset} ${r.kind} ${r.tx?.name ?? ''} ${r.activity.note} ${r.activity.reference ?? ''} ${(r.amount / 100).toFixed(2)}`.toLocaleLowerCase().includes(q)),
    );
    const by: Record<Sort, (a: ReconcileRow, b: ReconcileRow) => number> = {
      'date-desc': (a, b) => b.date.localeCompare(a.date),
      'date-asc': (a, b) => a.date.localeCompare(b.date),
      'amount-desc': (a, b) => b.amount - a.amount,
      'amount-asc': (a, b) => a.amount - b.amount,
      asset: (a, b) => (a.asset || '~').localeCompare(b.asset || '~') || b.date.localeCompare(a.date),
    };
    return [...list].sort(by[sort]);
  }, [result.rows, query, show, kind, sort, focus, lookIds]);

  const typeOptions = types.filter((t) => !t.hidden || data.investmentActivities.some((a) => a.typeId === t.id));
  const diff = result.difference;
  const reconciled = diff === 0;
  const f = result.figures;
  const sales = result.rows.filter((r) => r.activity.kind === 'sale' && !r.activity.deleted && !r.reason?.startsWith('After') && r.currency === currency).reduce((n, r) => n + r.amount, 0);

  async function fix(r: ReconcileRow) {
    setBusy(true);
    setError(null);
    try {
      const done = await matchRecordToTransaction(r.id);
      onChanged();
      onToast?.(`Record now ${money(done.amount, r.currency)} on ${done.date}, like its transaction. No balance changed.`);
      setFixing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change it.');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const name = `${(platform?.name ?? 'all-platforms').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${typeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-reconciliation-${to}.csv`;
    downloadText(name, reconcileCsv(result, { platform: platform?.name ?? 'All platforms', type: typeLabel }), 'text/csv');
  }

  return (
    <Sheet onClose={onClose} ariaLabel="Reconcile investments" variant="sheet" surfaceClassName="flex w-full max-w-5xl flex-col h-[94dvh] sm:h-[90dvh]">
      {(close) => (
        <>
          <div className="flex items-start gap-3 px-5 pb-2 pt-5 sm:px-6">
            <div className="min-w-0 flex-1">
              <h2 className="text-[18px] font-semibold text-ink">Reconcile with your platform</h2>
              <p className="mt-0.5 text-[12.5px] text-faint">Compare the figure your platform shows with what you recorded. Nothing changes unless you confirm a correction below.</p>
            </div>
            <button type="button" onClick={close} className="rounded-full p-2 text-faint hover:text-ink" aria-label="Close">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-6 sm:px-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Platform">
                <select className={FIELD} value={platformId} onChange={(e) => setPlatformId(e.target.value)} aria-label="Platform">
                  <option value="">All platforms</option>
                  {platforms.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.accountName ? ` · ${p.accountName}` : ''} ({p.currency}){p.status === 'archived' ? ', archived' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Investment type">
                <select className={FIELD} value={typeId} onChange={(e) => setTypeId(e.target.value)} aria-label="Investment type">
                  <option value="">All types</option>
                  {typeOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                  <option value={NO_TYPE}>Not set</option>
                </select>
              </Field>
              <Field label="Currency">
                <select className={FIELD} value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={!!platform} aria-label="Currency">
                  {allCurrencies.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Compare">
                <select className={FIELD} value={metric} onChange={(e) => setMetric(e.target.value as ReconcileMetric)} aria-label="Compare">
                  {(Object.keys(METRIC_LABELS) as ReconcileMetric[]).map((k) => (
                    <option key={k} value={k}>
                      {METRIC_LABELS[k]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Reporting date">
                <input type="date" className={FIELD} value={to} max={todayISO()} onChange={(e) => setTo(e.target.value || todayISO())} aria-label="Reporting date" />
              </Field>
              <Field label="Count from (optional)">
                <input type="date" className={FIELD} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Count from" />
              </Field>
              <Field label={`Platform shows (${currency})`} hint="The “invested” figure from the platform. Not its market value." className="col-span-2">
                <MoneyInput value={reported} onChange={setReported} currency={currency} ariaLabel="Platform-reported amount" />
              </Field>
            </div>
            <p className="text-[11.5px] text-faint">{METRIC_HINTS[metric]}</p>

            <section className="rounded-2xl border border-rule p-4" aria-label="Reconciliation summary">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
                <div>
                  <dt className="text-[12px] text-faint">Platform reports</dt>
                  <dd className="num text-[17px] font-semibold text-ink">{reportedCents != null ? m(reportedCents) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-[12px] text-faint">Finance Tracker recorded</dt>
                  <dd className="num text-[17px] font-semibold text-ink">{m(result.recorded)}</dd>
                  <dd className="text-[11px] text-faint">{METRIC_LABELS[metric]}</dd>
                </div>
                <div>
                  <dt className="text-[12px] text-faint">Difference</dt>
                  <dd className={`num text-[17px] font-semibold ${diff == null ? 'text-faint' : reconciled ? 'text-under' : 'text-amber'}`}>{diff == null ? '—' : m(diff, true)}</dd>
                  <dd className="text-[11px] text-faint">Platform minus recorded</dd>
                </div>
                <div>
                  <dt className="text-[12px] text-faint">As of</dt>
                  <dd className="text-[14px] font-medium text-ink">{dateLabel(to, locale, true)}</dd>
                  {from && <dd className="text-[11px] text-faint">from {dateLabel(from, locale, true)}</dd>}
                </div>
                <div>
                  <dt className="text-[12px] text-faint">Records counted</dt>
                  <dd className="num text-[17px] font-semibold text-ink">{result.included}</dd>
                  <dd className="text-[11px] text-faint">of {result.rows.length} listed</dd>
                </div>
              </dl>
              <div className={`mt-3 rounded-xl p-3 text-[12.5px] ${result.comparability === 'likely' ? 'bg-raised/40' : 'bg-amber/10'}`} role="status">
                <p className="font-medium text-ink">
                  {diff == null ? COMPARABILITY_LABELS[result.comparability] : reconciled ? `Reconciled: both show ${m(result.recorded)}.` : `Not reconciled: ${m(Math.abs(diff))} ${diff > 0 ? 'more on the platform' : 'more recorded here'}.`}
                  {diff != null && <span className="ml-1 font-normal text-muted">{COMPARABILITY_LABELS[result.comparability]}.</span>}
                </p>
                <p className="mt-1 text-muted">{result.comparabilityText}</p>
              </div>
            </section>

            <section className="rounded-2xl border border-rule p-4" aria-label="What each figure means">
              <h3 className="mb-2 text-[13px] font-medium text-ink">
                {platform?.name ?? 'All platforms'} · {typeLabel} · {currency}, to {dateLabel(to, locale, true)}
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12.5px] sm:grid-cols-4">
                <Measure label="Gross recorded purchases" value={m(f.invested)} />
                <Measure label="Money put in" value={m(f.putIn)} />
                <Measure label="From others" value={m(f.fromOthers)} hint="Employer and other external contributions" />
                <Measure label="Withdrawn" value={m(f.withdrawn)} />
                <Measure label="Net contributions" value={m(f.net)} />
                <Measure label="Sale proceeds recorded" value={m(sales)} />
                <Measure label="Market value" value="Not tracked" hint="Your platform shows it. No prices are looked up." />
                <Measure label="Cost of what you hold now" value="Not calculated" hint={sales ? 'Needs the cost of each sale, which isn’t recorded.' : 'With no sales, the same as gross recorded purchases.'} />
              </dl>
            </section>

            {result.checks.length > 0 && (
              <section aria-label="Possible causes">
                <h3 className="mb-2 text-[13px] font-medium text-ink">Possible causes</h3>
                <ul className="space-y-2">
                  {result.checks.map((c) => (
                    <li key={c.id} className="flex items-start gap-2.5 rounded-2xl border border-rule p-3 text-[12.5px]">
                      {c.level === 'issue' ? <AlertTriangle size={15} className="mt-0.5 shrink-0 text-over" aria-hidden="true" /> : c.level === 'look' ? <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden="true" /> : <Info size={15} className="mt-0.5 shrink-0 text-faint" aria-hidden="true" />}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink">{c.title}</p>
                        <p className="text-muted">{c.detail}</p>
                      </div>
                      {c.rowIds.length > 0 && (
                        <button type="button" className={SMALL} onClick={() => setFocus({ title: c.title, ids: c.rowIds })}>
                          Show {c.rowIds.length === 1 ? 'it' : 'them'}
                        </button>
                      )}
                      {c.id === 'unlinked' && (
                        <button type="button" className={SMALL} onClick={() => onLink(platformId || undefined)}>
                          <Link2 size={12} aria-hidden="true" /> Link
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {result.unlinked.length > 0 && (
                  <ul className="mt-2 divide-y divide-rule rounded-2xl border border-rule text-[12.5px]" aria-label="Transactions not recorded as investing">
                    {result.unlinked.slice(0, 12).map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className="min-w-0 truncate">
                          <span className="text-faint">{dateLabel(c.date, locale, true)}</span> <span className="text-ink">{c.name}</span> <span className="text-faint">· {c.account}</span>
                        </span>
                        <span className="num shrink-0 text-ink">{money(c.amount, c.currency)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            {!result.checks.length && reportedCents != null && !reconciled && (
              <p className="rounded-2xl border border-rule p-3 text-[12.5px] text-muted">
                No record here explains the gap. The platform may count something you haven’t recorded, such as a purchase, a reward, free stock or a reinvested dividend. Look for it in the platform’s history around the dates below, then log it if it belongs.
              </p>
            )}

            <section aria-label="Records">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h3 className="mr-auto text-[13px] font-medium text-ink">Records</h3>
                <button type="button" className={SMALL} onClick={exportCsv}>
                  <Download size={12} aria-hidden="true" /> Export CSV
                </button>
              </div>
              <div className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
                <label className="relative col-span-2 sm:col-span-1">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
                  <input className={`${FIELD} pl-8 text-[12.5px]`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search date, asset, amount, ID or note" aria-label="Search records" />
                </label>
                <select className={`${FIELD} text-[12.5px]`} value={show} onChange={(e) => setShow(e.target.value as Show)} aria-label="Show">
                  <option value="all">All records</option>
                  <option value="counted">Counted</option>
                  <option value="excluded">Not counted</option>
                  <option value="look">Worth a look</option>
                </select>
                <select className={`${FIELD} text-[12.5px]`} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Activity">
                  <option value="">Every activity</option>
                  {INVESTMENT_ACTIVITY_KINDS_LIST.map((k) => (
                    <option key={k} value={k}>
                      {ACTIVITY_LABELS[k]}
                    </option>
                  ))}
                </select>
                <label className="relative">
                  <ArrowUpDown size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
                  <select className={`${FIELD} pl-8 text-[12.5px]`} value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
                    <option value="date-desc">Newest first</option>
                    <option value="date-asc">Oldest first</option>
                    <option value="amount-desc">Largest first</option>
                    <option value="amount-asc">Smallest first</option>
                    <option value="asset">Asset A to Z</option>
                  </select>
                </label>
              </div>
              {focus && (
                <p className="mb-2 flex items-center gap-2 text-[12px] text-muted">
                  Showing: {focus.title}.
                  <button type="button" className="font-medium text-brand" onClick={() => setFocus(null)}>
                    Show all
                  </button>
                </p>
              )}
              <ErrorText>{error}</ErrorText>
              {fixing && fixing.drift && (
                <div className="mb-2 rounded-2xl border border-brand/40 bg-brand-soft/20 p-3 text-[12.5px]" role="group" aria-label="Correct the record">
                  <p className="font-medium text-ink">Correct this record to match its transaction?</p>
                  <ul className="mt-1 space-y-0.5 text-muted">
                    {fixing.drift.amountDiffers && (
                      <li>
                        Amount: {money(fixing.amount, fixing.currency)} → <span className="font-medium text-ink">{money(fixing.drift.txAmount, fixing.currency)}</span>
                      </li>
                    )}
                    {fixing.drift.dateDiffers && (
                      <li>
                        Date: {fixing.date} → <span className="font-medium text-ink">{fixing.drift.txDate}</span>
                      </li>
                    )}
                    <li>Only the investment record changes. The transaction, balances and budget already show this, so none of them move.</li>
                    <li>If the transaction is the one that’s wrong, edit the transaction instead.</li>
                  </ul>
                  <div className="mt-2 flex gap-2">
                    <button type="button" className={SECONDARY} onClick={() => setFixing(null)}>
                      Cancel
                    </button>
                    <button type="button" className={SMALL} disabled={busy} onClick={() => void fix(fixing)}>
                      Correct the record
                    </button>
                  </div>
                </div>
              )}
              <div className="overflow-x-auto rounded-2xl border border-rule">
                <table className="w-full min-w-[980px] text-left text-[12.5px]" aria-label="Reconciliation records">
                  <thead className="text-[11px] uppercase tracking-wide text-faint">
                    <tr>
                      <th className="px-3 py-2 font-medium">Date</th>
                      {!platform && <th className="px-3 py-2 font-medium">Platform</th>}
                      <th className="px-3 py-2 font-medium">Activity</th>
                      <th className="px-3 py-2 font-medium">Type</th>
                      <th className="px-3 py-2 font-medium">Asset</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      <th className="px-3 py-2 text-right font-medium">Counted</th>
                      <th className="px-3 py-2 font-medium">Linked transaction</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {rows.map((r) => (
                      <tr key={r.id} className={r.included ? '' : 'text-faint'}>
                        <td className="whitespace-nowrap px-3 py-2">
                          {r.date}
                          <span className="block max-w-[9rem] truncate text-[10.5px] text-faint" title={r.id}>
                            {r.id}
                          </span>
                        </td>
                        {!platform && <td className="px-3 py-2">{r.platform}</td>}
                        <td className="px-3 py-2">
                          {r.kind}
                          <span className="block text-[10.5px] text-faint">{r.record}</span>
                        </td>
                        <td className="px-3 py-2">{r.type}</td>
                        <td className="px-3 py-2">{r.asset || <span className="text-faint">Not specified</span>}</td>
                        <td className="num whitespace-nowrap px-3 py-2 text-right">{money(r.amount, r.currency)}</td>
                        <td className={`num whitespace-nowrap px-3 py-2 text-right ${r.included ? 'font-medium text-ink' : ''}`}>{r.included ? money(r.counted, r.currency) : '—'}</td>
                        <td className="max-w-[12rem] px-3 py-2">
                          {r.tx ? (
                            <>
                              <span className="block truncate" title={r.tx.name}>
                                {r.tx.deleted ? 'Deleted' : r.tx.name}
                              </span>
                              {!r.tx.deleted && <span className="num block text-[10.5px] text-faint">{money(r.tx.amount, r.currency)}</span>}
                            </>
                          ) : (
                            <span className="text-faint">—</span>
                          )}
                        </td>
                        <td className="max-w-[16rem] px-3 py-2">
                          {r.included ? (
                            <span className="inline-flex items-center gap-1 text-under">
                              <CheckCircle2 size={12} aria-hidden="true" /> Counted
                            </span>
                          ) : (
                            <span>{r.reason}</span>
                          )}
                          {r.flags.map((fl) => (
                            <span key={fl} className="block text-[11px] text-amber">
                              {fl}
                            </span>
                          ))}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right">
                          {r.drift?.fixable && !r.activity.deleted && (
                            <button type="button" className="mr-1 rounded-full px-2 py-1 text-[11.5px] font-medium text-brand hover:bg-brand-soft/40" onClick={() => setFixing(r)} aria-label={`Match the transaction for ${r.date}`}>
                              Match
                            </button>
                          )}
                          {!r.activity.deleted && (
                            <button type="button" className="rounded-full p-1.5 text-faint hover:text-ink" onClick={() => onEditActivity(r.id)} aria-label={`Edit ${r.kind} on ${r.date}`}>
                              <Pencil size={13} aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!rows.length && (
                      <tr>
                        <td colSpan={10} className="px-3 py-6 text-center text-faint">
                          No records match.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11.5px] text-faint">Recorded amounts only. Market value, gains and returns come from your platform and aren’t calculated here.</p>
            </section>
          </div>
        </>
      )}
    </Sheet>
  );
}

function Measure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt className="text-faint">{label}</dt>
      <dd className="num font-medium text-ink">{value}</dd>
      {hint && <dd className="text-[11px] leading-snug text-faint">{hint}</dd>}
    </div>
  );
}
