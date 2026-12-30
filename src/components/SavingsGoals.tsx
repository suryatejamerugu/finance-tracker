import { useEffect, useState } from 'react';
import { Link2, Pencil, Plus, Sparkles, Target, Trash2 } from 'lucide-react';
import type { Account, SavingsGoal, Settings } from '../types';
import { formatMoney, HIDDEN_AMOUNT, parseAmount } from '../lib/money';
import { goalProgress } from '../lib/selectors';
import { reorder, setSavingsGoalProgress, softDelete } from '../lib/store';
import { iconFor } from '../lib/icons';
import { isMinimalMotion } from '../lib/prefs';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';
import { ProgressRing } from './ui/ProgressRing';
import { Celebration } from './ui/Celebration';
import { DragHandle, SortableList, SortableRow } from './dnd';
import { SavingsGoalModal } from './SavingsGoalModal';

const CELEBRATED_KEY = 'ft.celebratedGoals';

/** "$", "₹" and so on, so an editable saved amount reads as money like the figures around it. */
function currencySymbol(currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? '';
  } catch {
    return '';
  }
}

function readCelebrated(): Set<string> | null {
  try {
    const raw = localStorage.getItem(CELEBRATED_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

function writeCelebrated(ids: Set<string>) {
  try {
    localStorage.setItem(CELEBRATED_KEY, JSON.stringify([...ids]));
  } catch {
    // Not critical — worst case a celebration replays once.
  }
}

/**
 * Celebrates a goal only at the moment it actually crosses its target.
 * The first time this runs (no record yet), every goal that's already
 * reached is recorded silently — it was achieved before, not just now.
 * A goal that later drops back below target is forgotten, so reaching it
 * again is a new milestone.
 */
function useGoalCelebrations(reachedIds: string[]): Set<string> {
  const [bursting, setBursting] = useState<Set<string>>(new Set());
  const key = reachedIds.slice().sort().join(',');

  useEffect(() => {
    const stored = readCelebrated();
    const reached = new Set(reachedIds);
    if (stored === null) {
      writeCelebrated(reached);
      return;
    }
    const fresh = [...reached].filter((id) => !stored.has(id));
    const next = new Set([...stored].filter((id) => reached.has(id)));
    fresh.forEach((id) => next.add(id));
    writeCelebrated(next);
    if (fresh.length === 0 || isMinimalMotion()) return;
    setBursting(new Set(fresh));
    const t = window.setTimeout(() => setBursting(new Set()), 1700);
    return () => window.clearTimeout(t);
    // Keyed on the set of reached goals, not the array's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return bursting;
}

/**
 * Goals as progress rings and capsules. Unlinked goals take a typed "saved
 * so far" (edited inline, like a budget); goals linked to an account derive
 * progress from that account's real balance and show which account. A goal
 * that crosses its target gets a one-time celebration.
 */
/** Goals shown on the dashboard before "View all". */
const COMPACT_LIMIT = 3;

export function SavingsGoals({
  goals,
  settings,
  defaultCurrency,
  accounts,
  allocations,
  onChanged,
  compact,
  hideBalances,
  createRequest,
}: {
  goals: SavingsGoal[];
  settings: Settings;
  /** The dashboard's current currency lens — used only as the default for a brand-new goal. */
  defaultCurrency: string;
  accounts: Account[];
  /** Derived saved-amount per account-linked goal id — see goalAllocations(). */
  allocations: Map<string, number>;
  onChanged: () => void;
  compact?: boolean;
  hideBalances?: boolean;
  /** Bumped by the command menu to open the New form. */
  createRequest?: number;
}) {
  const { locale } = settings;
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (createRequest) setCreating(true);
  }, [createRequest]);
  const [editing, setEditing] = useState<SavingsGoal | null>(null);
  const [showAll, setShowAll] = useState(false);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));

  const rows = goals.map((g) => {
    const saved = g.accountId ? (allocations.get(g.id) ?? 0) : g.savedAmount;
    const pct = goalProgress(saved, g.targetAmount);
    const reached = g.targetAmount > 0 && saved >= g.targetAmount;
    return { g, saved, pct, reached };
  });
  const bursting = useGoalCelebrations(rows.filter((r) => r.reached).map((r) => r.g.id));

  async function remove(name: string, id: string) {
    if (!window.confirm(`Delete "${name}"? Only the goal is removed. No account or transaction changes.`)) return;
    await softDelete('savingsGoals', id);
    onChanged();
  }

  // On the dashboard only the first few goals show; reordering them keeps the rest after them.
  const limited = compact && !showAll && rows.length > COMPACT_LIMIT;
  const visible = limited ? rows.slice(0, COMPACT_LIMIT) : rows;

  async function handleReorder(nextIds: string[]) {
    const rest = goals.map((g) => g.id).filter((id) => !nextIds.includes(id));
    await reorder('savingsGoals', [...nextIds, ...rest]);
    onChanged();
  }

  return (
    <>
      <SpatialCard aria-labelledby="goals-title" className="flex h-full flex-col p-5 sm:p-6">
        <CardHeader
          id="goals-title"
          eyebrow="Goals"
          title="Savings goals"
          action={
            <button type="button" onClick={() => setCreating(true)} className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px]">
              <Plus size={13} aria-hidden="true" /> New goal
            </button>
          }
        />

        {goals.length === 0 ? (
          compact ? (
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-dashed border-rule px-3.5 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand" aria-hidden="true">
                <Target size={16} />
              </span>
              <p className="min-w-0 flex-1 text-[12.5px] text-muted">Set a target and track your progress.</p>
              <button type="button" onClick={() => setCreating(true)} className="press shrink-0 rounded-full bg-brand-gradient px-3.5 py-1.5 text-[12px] font-medium text-on-cta">
                Create a goal
              </button>
            </div>
          ) : (
          <EmptyState
            icon={<Target size={18} />}
            action={
              <button type="button" onClick={() => setCreating(true)} className="press mt-1 inline-flex items-center gap-1.5 rounded-full bg-brand-gradient px-4 py-2 text-[12.5px] font-medium text-on-cta">
                <Plus size={14} aria-hidden="true" /> Create a goal
              </button>
            }
          >
            Create a savings goal and track your progress.
          </EmptyState>
          )
        ) : (
          <div className={`-mx-2 mt-4 ${compact ? '' : 'max-h-[520px] overflow-y-auto'}`}>
            <SortableList ids={visible.map((r) => r.g.id)} onReorder={handleReorder}>
              {visible.map(({ g, saved, pct, reached }, i) => {
                const money = (c: number) => formatMoney(c, { currency: g.currency, locale });
                const linked = g.accountId ? accountName.get(g.accountId) : null;
                const Icon = iconFor(g.icon);
                return (
                  <SortableRow key={g.id} id={g.id}>
                    {(handle) => (
                      <div className="stagger-in group flex items-center gap-3.5 rounded-2xl px-2 py-3 hover:bg-raised/35" style={{ ['--i' as string]: i }}>
                        <DragHandle {...handle} />
                        <div className="relative">
                          <ProgressRing value={pct / 100} size={58} stroke={6} tone={reached ? 'under' : 'brand'} label={`${g.name}: ${Math.round(pct)}% of target`}>
                            <span style={{ color: g.color }}>
                              <Icon size={18} strokeWidth={2} aria-hidden="true" />
                            </span>
                          </ProgressRing>
                          {bursting.has(g.id) && <Celebration />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-[14px] font-medium text-ink" title={g.name}>{g.name}</span>
                            {reached ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-under-soft px-2 py-0.5 text-[11px] font-medium text-under">
                                <Sparkles size={11} aria-hidden="true" /> Reached
                              </span>
                            ) : (
                              <span className="num shrink-0 text-[12.5px] font-semibold text-ink">{Math.round(pct)}%</span>
                            )}
                          </div>
                          <div className="mt-2 h-[7px] overflow-hidden rounded-full bg-rule" aria-hidden="true">
                            <div
                              className="relative h-full overflow-hidden rounded-full transition-[width] duration-1000 ease-[var(--ease-out-expo)]"
                              style={{
                                width: `${pct}%`,
                                background: reached
                                  ? 'linear-gradient(90deg, var(--color-under), var(--color-brand-2))'
                                  : `linear-gradient(90deg, color-mix(in srgb, ${g.color} 70%, var(--color-accent)), ${g.color})`,
                              }}
                            >
                              <span className="goal-shine absolute inset-0" />
                            </div>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                            {hideBalances ? (
                              <span className="num text-faint">{HIDDEN_AMOUNT}</span>
                            ) : linked ? (
                              <span className="num text-muted" title={`Derived from ${linked}'s balance`}>
                                {money(saved)}
                              </span>
                            ) : (
                              <span className="inline-flex items-center text-muted">
                              <span className="num" aria-hidden="true">{currencySymbol(g.currency, locale)}</span>
                              <input
                                key={g.savedAmount}
                                defaultValue={(g.savedAmount / 100).toFixed(2)}
                                onBlur={async (e) => {
                                  await setSavingsGoalProgress(g.id, parseAmount(e.target.value) ?? 0);
                                  onChanged();
                                }}
                                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                                inputMode="decimal"
                                aria-label={`Saved so far for ${g.name}`}
                                className="num w-24 rounded-lg border border-transparent bg-transparent px-0.5 py-0.5 text-[11.5px] text-muted outline-none hover:border-rule focus:border-brand focus:bg-raised/70 focus:text-ink"
                              />
                              </span>
                            )}
                            <span className="num text-faint">of {hideBalances ? HIDDEN_AMOUNT : money(g.targetAmount)}</span>
                          </div>
                          {!reached && !hideBalances && g.targetAmount > 0 && (
                            <div className="num mt-0.5 text-[11px] text-faint">{money(Math.max(0, g.targetAmount - saved))} to go</div>
                          )}
                          {linked && (
                            <div className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-faint">
                              <Link2 size={10} aria-hidden="true" /> {linked}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <button type="button" onClick={() => setEditing(g)} aria-label={`Edit ${g.name}`} className="reveal rounded-lg p-1.5 text-faint hover:text-brand">
                            <Pencil size={13} aria-hidden="true" />
                          </button>
                          <button type="button" onClick={() => void remove(g.name, g.id)} aria-label={`Delete ${g.name}`} className="reveal rounded-lg p-1.5 text-faint hover:text-over">
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}
                  </SortableRow>
                );
              })}
            </SortableList>
            {compact && rows.length > COMPACT_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                aria-expanded={showAll}
                className="btn-glass press mx-2 mt-2 w-[calc(100%-1rem)] rounded-full py-2 text-[12.5px] text-muted"
              >
                {showAll ? 'Show fewer goals' : `View all ${rows.length} goals`}
              </button>
            )}
          </div>
        )}
      </SpatialCard>

      {creating && (
        <SavingsGoalModal editing={null} existingCount={goals.length} defaultCurrency={defaultCurrency} accounts={accounts} onChanged={onChanged} onClose={() => setCreating(false)} />
      )}
      {editing && (
        <SavingsGoalModal editing={editing} existingCount={goals.length} defaultCurrency={defaultCurrency} accounts={accounts} onChanged={onChanged} onClose={() => setEditing(null)} />
      )}
    </>
  );
}
