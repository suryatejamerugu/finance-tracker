import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, RotateCcw, ShieldCheck } from 'lucide-react';
import { Sheet } from './Sheet';
import { formatMoney } from '../lib/money';
import { CATEGORY_KIND_LABELS, INCOME_TREATMENT_LABELS } from '../lib/accounting';
import { CATEGORY_KINDS, INCOME_TREATMENTS, type Cents } from '../types';
import { formatRepairReport, orphanKey, type DuplicateGroup, type RepairPlan } from '../lib/integrity';
import type { RepairBackup } from '../lib/db';
import { applyRepair, backupFileBlob, dryRun, listRepairBackups, undoRepair } from '../lib/repair';

const money = (v: Cents, c: string) => formatMoney(v, { currency: c });

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const refsText = (r: { expenses: number; incomes: number; transfers: number; recurring: number }) =>
  [
    r.expenses && `${r.expenses} expense${r.expenses === 1 ? '' : 's'}`,
    r.incomes && `${r.incomes} income${r.incomes === 1 ? '' : 's'}`,
    r.transfers && `${r.transfers} transfer${r.transfers === 1 ? '' : 's'}`,
    r.recurring && `${r.recurring} recurring`,
  ]
    .filter(Boolean)
    .join(', ') || 'no transactions';

/**
 * Data health: a read-only dry run of duplicate categories/sources, orphaned
 * references and transactions worth reviewing — then, only if you ask, a
 * repair that applies exactly the items you left ticked. A full local
 * backup is taken first and every repair can be undone from here.
 */
export function DataHealthSheet({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
  const [plan, setPlan] = useState<RepairPlan | null>(null);
  const [backups, setBackups] = useState<RepairBackup[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [skipGroups, setSkipGroups] = useState<Set<string>>(new Set());
  const [skipOrphans, setSkipOrphans] = useState<Set<string>>(new Set());
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const [budgetChoices, setBudgetChoices] = useState<Record<string, Record<string, Cents>>>({});
  const [settingChoices, setSettingChoices] = useState<Record<string, string>>({});

  async function refresh() {
    setError(null);
    try {
      const [p, b] = await Promise.all([dryRun(), listRepairBackups()]);
      setPlan(p);
      setBackups(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your data.');
    }
  }
  useEffect(() => {
    void refresh();
  }, []);

  const toggle = (set: Set<string>, key: string, setter: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setter(next);
  };

  // Orphans whose deleted category is already reconnected by a duplicate-group merge are decided there.
  const coveredBy = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of plan?.groups ?? []) for (const id of g.reconnectIds) m.set(id, g.name);
    return m;
  }, [plan]);
  const pendingCount = useMemo(() => {
    if (!plan) return 0;
    const groups = plan.groups.filter(
      (g) =>
        !skipGroups.has(g.key) &&
        g.budgetConflicts.every((c) => budgetChoices[g.key]?.[c.currency] !== undefined) &&
        (!g.settingConflict || settingChoices[g.key]),
    ).length;
    const orphans = new Set(
      plan.orphans.filter((o) => o.reconnectTo && !coveredBy.has(o.missingId) && !skipOrphans.has(orphanKey(o))).map(orphanKey),
    ).size;
    return groups + orphans + approved.size;
  }, [plan, coveredBy, skipGroups, skipOrphans, approved, budgetChoices, settingChoices]);

  async function apply() {
    setBusy(true);
    setResult(null);
    try {
      const r = await applyRepair({ approvedFindings: approved, budgetChoices, settingChoices, skipGroups, skipOrphans });
      onChanged();
      setResult(r.writes ? `Done. ${r.writes} ${r.writes === 1 ? 'row' : 'rows'} updated. A backup was saved first, and you can undo below.` : 'Nothing needed changing.');
      setConfirming(false);
      setApproved(new Set());
      await refresh();
    } catch (e) {
      setResult(e instanceof Error ? `Nothing was changed: ${e.message}` : 'Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  async function undo(b: RepairBackup) {
    setBusy(true);
    try {
      await undoRepair(b.id);
      onChanged();
      setResult('Repair undone. Every row it changed is back as it was.');
      await refresh();
    } catch (e) {
      setResult(e instanceof Error ? e.message : 'Undo failed.');
    } finally {
      setBusy(false);
    }
  }

  const s = plan?.summary;
  const clean = plan && !plan.groups.length && !plan.orphans.length && !plan.findings.length;

  return (
    <Sheet ariaLabel="Data health" onClose={onClose} surfaceClassName="flex max-h-[88vh] w-full max-w-2xl flex-col">
      {(requestClose) => (
        <>
          <div className="flex items-center justify-between border-b border-rule px-5 py-4">
            <div>
              <h2 className="text-[15px] font-medium">Data health</h2>
              <p className="text-[12px] text-muted">Preview only. Nothing changes until you select Apply.</p>
            </div>
            <button type="button" onClick={requestClose} aria-label="Close" className="-m-2 p-2 text-[16px] text-muted hover:text-ink">
              ✕
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-[13px]">
            {error && <p className="text-over">{error}</p>}
            {!plan && !error && <p className="text-muted">Checking your data…</p>}

            {plan && s && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="list" aria-label="Summary">
                {[
                  ['Duplicate groups', s.duplicateGroups],
                  ['Transactions to re-point', s.affectedTransactions],
                  ['Orphaned references', s.orphans],
                  ['To review', s.findings],
                ].map(([label, n]) => (
                  <div key={label} role="listitem" className="rounded-2xl border border-rule bg-raised/40 px-3 py-2">
                    <div className="num text-[18px] font-semibold">{n}</div>
                    <div className="text-[11px] text-muted">{label}</div>
                  </div>
                ))}
              </div>
            )}

            {clean && (
              <p className="flex items-center gap-2 text-under">
                <CheckCircle2 size={16} aria-hidden="true" /> No duplicates, orphans or questionable transactions found.
              </p>
            )}

            {plan && plan.groups.length > 0 && (
              <section aria-labelledby="dh-groups">
                <h3 id="dh-groups" className="mb-2 text-[13.5px] font-medium">Duplicate categories and income sources</h3>
                <p className="mb-3 text-[12px] text-muted">
                  Each group is merged into the row marked <b>keep</b>. Transactions move to that row. Only their category or source changes;
                  amounts, dates, accounts and notes stay the same. Duplicates are archived, not deleted.
                </p>
                <ul className="space-y-3">
                  {plan.groups.map((g) => (
                    <GroupCard
                      key={g.key}
                      g={g}
                      skipped={skipGroups.has(g.key)}
                      onSkip={() => toggle(skipGroups, g.key, setSkipGroups)}
                      budgetChoice={budgetChoices[g.key]}
                      onBudget={(cur, v) => setBudgetChoices({ ...budgetChoices, [g.key]: { ...budgetChoices[g.key], [cur]: v } })}
                      setting={settingChoices[g.key]}
                      onSetting={(v) => setSettingChoices({ ...settingChoices, [g.key]: v })}
                    />
                  ))}
                </ul>
              </section>
            )}

            {plan && plan.orphans.length > 0 && (
              <section aria-labelledby="dh-orphans">
                <h3 id="dh-orphans" className="mb-2 text-[13.5px] font-medium">Transactions pointing at a deleted or missing category</h3>
                <p className="mb-3 text-[12px] text-muted">
                  They are still counted in your totals but appear in no category card. Reconnection is offered only when a live category has the
                  same name; the rest need your review.
                </p>
                <ul className="divide-y divide-rule rounded-2xl border border-rule">
                  {plan.orphans.map((o) => (
                    <li key={`${o.table}:${o.rowId}:${o.field}`} className="flex items-start gap-3 px-3 py-2">
                      {coveredBy.has(o.missingId) ? (
                        <CheckCircle2 size={14} className="mt-1 shrink-0 text-faint" aria-hidden="true" />
                      ) : o.reconnectTo ? (
                        <input
                          type="checkbox"
                          className="mt-1"
                          aria-label={`Reconnect ${o.rowName}`}
                          checked={!skipOrphans.has(orphanKey(o))}
                          onChange={() => toggle(skipOrphans, orphanKey(o), setSkipOrphans)}
                        />
                      ) : (
                        <AlertTriangle size={14} className="mt-1 shrink-0 text-amber" aria-label="Needs review" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate">
                          {o.rowName} <span className="text-faint">· {o.date ?? 'no date'}</span>
                        </div>
                        <div className="text-[11.5px] text-muted">
                          {o.reason === 'deleted' ? `Category “${o.deletedName}” was deleted` : 'Category no longer exists'}:{' '}
                          {coveredBy.has(o.missingId)
                            ? `handled by the “${coveredBy.get(o.missingId)}” merge above`
                            : o.reconnectTo
                              ? 'reconnect to the live category with the same name'
                              : 'no reliable match; left as is'}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {plan && plan.findings.length > 0 && (
              <section aria-labelledby="dh-findings">
                <h3 id="dh-findings" className="mb-2 text-[13.5px] font-medium">Transactions to review</h3>
                <p className="mb-3 text-[12px] text-muted">Nothing here changes unless you tick it. Items marked “review only” have no safe automatic fix.</p>
                <ul className="space-y-2">
                  {plan.findings.map((f) => (
                    <li key={f.id} className="rounded-2xl border border-rule px-3 py-2.5">
                      <label className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          className="mt-1"
                          disabled={!f.actionable}
                          checked={approved.has(f.id)}
                          onChange={() => toggle(approved, f.id, setApproved)}
                        />
                        <span className="min-w-0 flex-1">
                          {f.rows.map((r) => (
                            <span key={r.id} className="block truncate">
                              {r.name} <span className="text-faint">· {r.date ?? ''} · {money(r.amount, f.impact.currency)}{r.account ? ` · ${r.account}` : ''}</span>
                            </span>
                          ))}
                          <span className="mt-1 block text-[11.5px] text-muted">
                            Now: {f.original}. {f.actionable ? <>Proposed: {f.proposed}.</> : <b>Review only.</b>} {f.reason}
                          </span>
                          {f.actionable && (
                            <span className="block text-[11.5px] text-faint">
                              Effect: income {money(f.impact.income, f.impact.currency)}, spending {money(f.impact.spending, f.impact.currency)}
                              {f.impact.balances.length
                                ? `, ${f.impact.balances.map((b) => `${b.account} ${formatMoney(b.delta, { currency: f.impact.currency, signed: true })}`).join(', ')}`
                                : ', balances unchanged'}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {plan && Object.keys(plan.totals).length > 0 && (plan.groups.length > 0 || plan.orphans.length > 0) && (
              <section aria-labelledby="dh-totals">
                <h3 id="dh-totals" className="mb-2 text-[13.5px] font-medium">All-time totals before → after merging</h3>
                <ul className="space-y-1 text-[12px] text-muted">
                  {Object.entries(plan.totals).map(([c, t]) => (
                    <li key={c} className="num">
                      {c}: income {money(t.before.income, c)} → {money(t.after.income, c)} · spending {money(t.before.spending, c)} →{' '}
                      {money(t.after.spending, c)}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11.5px] text-faint">Merging only moves transactions between categories. Totals should not change.</p>
              </section>
            )}

            {backups.length > 0 && (
              <section aria-labelledby="dh-backups">
                <h3 id="dh-backups" className="mb-2 text-[13.5px] font-medium">Past repairs</h3>
                <ul className="divide-y divide-rule rounded-2xl border border-rule">
                  {backups.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate">
                        {new Date(b.createdAt).toLocaleString()} <span className="text-faint">· {b.label}</span>
                      </span>
                      <button type="button" className="btn-glass press rounded-full px-3 py-1 text-[12px]" onClick={() => download(backupFileBlob(b), `finance-tracker-before-repair-${b.createdAt}.json`)}>
                        <Download size={12} className="mr-1 inline" aria-hidden="true" />
                        Backup
                      </button>
                      <button type="button" disabled={busy} className="btn-glass press rounded-full px-3 py-1 text-[12px]" onClick={() => void undo(b)}>
                        <RotateCcw size={12} className="mr-1 inline" aria-hidden="true" />
                        Undo
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {result && (
              <p role="status" className="rounded-2xl border border-rule bg-raised/40 px-3 py-2">
                {result}
              </p>
            )}
          </div>

          {plan && (
            <div className="flex flex-wrap items-center gap-2 border-t border-rule px-5 py-3">
              <button type="button" className="btn-glass press rounded-full px-3.5 py-2 text-[12.5px]" onClick={() => download(new Blob([formatRepairReport(plan)], { type: 'text/markdown' }), `finance-tracker-dry-run-${new Date().toISOString().slice(0, 10)}.md`)}>
                Download report
              </button>
              <span className="flex-1" />
              {confirming ? (
                <>
                  <span className="w-full text-[12px] text-muted sm:w-auto">
                    <ShieldCheck size={13} className="mr-1 inline text-under" aria-hidden="true" />A full backup is saved on this device first.
                  </span>
                  <button type="button" className="btn-glass press rounded-full px-3.5 py-2 text-[12.5px]" onClick={() => setConfirming(false)}>
                    Cancel
                  </button>
                  <button type="button" disabled={busy} className="press rounded-full bg-brand-gradient px-4 py-2 text-[12.5px] font-medium text-on-cta" onClick={() => void apply()}>
                    {busy ? 'Applying…' : `Apply ${pendingCount} change${pendingCount === 1 ? '' : 's'}`}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={pendingCount === 0}
                  className="press rounded-full bg-brand-gradient px-4 py-2 text-[12.5px] font-medium text-on-cta disabled:opacity-40"
                  onClick={() => setConfirming(true)}
                >
                  Review &amp; apply…
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

function GroupCard({
  g,
  skipped,
  onSkip,
  budgetChoice,
  onBudget,
  setting,
  onSetting,
}: {
  g: DuplicateGroup;
  skipped: boolean;
  onSkip: () => void;
  budgetChoice?: Record<string, Cents>;
  onBudget: (currency: string, v: Cents) => void;
  setting?: string;
  onSetting: (v: string) => void;
}) {
  const needs =
    g.budgetConflicts.some((c) => budgetChoice?.[c.currency] === undefined) || (Boolean(g.settingConflict) && !setting);
  const options = g.table === 'categories' ? CATEGORY_KINDS : INCOME_TREATMENTS;
  const labelOf = (v: string) =>
    g.table === 'categories' ? CATEGORY_KIND_LABELS[v as keyof typeof CATEGORY_KIND_LABELS] : INCOME_TREATMENT_LABELS[v as keyof typeof INCOME_TREATMENT_LABELS];
  return (
    <li className={`rounded-2xl border px-3 py-2.5 ${skipped ? 'border-rule opacity-60' : needs ? 'border-amber/50' : 'border-rule'}`}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">
          {g.name} <span className="text-[11.5px] font-normal text-faint">· {g.table === 'categories' ? 'budget category' : 'income source'}</span>
        </span>
        <label className="flex items-center gap-1.5 text-[12px] text-muted">
          <input type="checkbox" checked={!skipped} onChange={onSkip} aria-label={`Merge ${g.name}`} />
          Merge
        </label>
      </div>
      <ul className="mt-1.5 space-y-0.5 text-[12px]">
        {g.members.map((m) => {
          const role = m.id === g.canonicalId ? 'keep' : m.deleted ? 'reconnect' : 'archive';
          return (
            <li key={m.id} className="flex flex-wrap gap-x-2">
              <span className={role === 'keep' ? 'font-semibold text-under' : 'text-muted'}>{role}</span>
              <span className="truncate">“{m.name}”</span>
              <span className="text-faint">
                {refsText(m.refs)}
                {m.budgets && Object.keys(m.budgets).length > 0 && ` · budget ${Object.entries(m.budgets).map(([c, v]) => money(v, c)).join(', ')}`}
              </span>
            </li>
          );
        })}
      </ul>
      {!skipped && g.mergedBudgets && Object.keys(g.mergedBudgets).length > 0 && (
        <p className="mt-1 text-[11.5px] text-faint">Budget after merge: {Object.entries(g.mergedBudgets).map(([c, v]) => money(v, c)).join(', ')} (identical budgets are kept once, never added).</p>
      )}
      {!skipped &&
        g.budgetConflicts.map((c) => (
          <fieldset key={c.currency} className="mt-2">
            <legend className="text-[11.5px] text-amber">The {c.currency} budgets differ. Which one should the merged category keep?</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {c.values.map((v) => (
                <label key={v} className="flex items-center gap-1.5 text-[12px]">
                  <input type="radio" name={`${g.key}-${c.currency}`} checked={budgetChoice?.[c.currency] === v} onChange={() => onBudget(c.currency, v)} />
                  {money(v, c.currency)}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      {!skipped && g.settingConflict && (
        <label className="mt-2 block text-[11.5px] text-amber">
          {g.settingConflict}. Keep:
          <select className="ml-2 rounded-lg border border-rule bg-raised px-2 py-1 text-[12px] text-ink" value={setting ?? ''} onChange={(e) => onSetting(e.target.value)}>
            <option value="" disabled>
              Choose…
            </option>
            {options.map((o) => (
              <option key={o} value={o}>
                {labelOf(o)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!skipped && needs && <p className="mt-1 text-[11.5px] text-faint">Left unmerged until you choose.</p>}
    </li>
  );
}
