import { InfoTip } from './ui/InfoTip';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, GripVertical, Pencil, PieChart, Plus, Trash2 } from 'lucide-react';
import type { Category, CategoryStatus, IncomeCategory, Settings } from '../types';
import { formatMoney, HIDDEN_AMOUNT, parseAmount } from '../lib/money';
import { reorder, setCategoryBudget, softDelete, updateCategory } from '../lib/store';
import { iconFor } from '../lib/icons';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';
import { SegmentedControl } from './ui/SegmentedControl';
import { SortableList, SortableRow } from './dnd';
import { CATEGORY_KIND_LABELS } from '../lib/accounting';
import { EditNameColorModal } from './EditNameColorModal';
import { CategoriesModal } from './CategoriesModal';

const TABS = ['This month', 'Last month'] as const;
type Tab = (typeof TABS)[number];
type State = CategoryStatus['state'];

const STATE_LABEL: Record<State, string> = {
  under: 'On track',
  close: 'Close to limit',
  over: 'Over budget',
  unbudgeted: 'No budget',
};

/**
 * Budgets as liquid capsules: each category is a glass tile that fills, in
 * its own color, to exactly the share of its monthly budget already spent —
 * with a gently moving surface, tick marks at the 50% and 100% milestones,
 * amber when it's close and a red, clearly-labelled overflow when it's over.
 *
 * Everything the old list did is still here: the budget amount is edited
 * inline (This Month), Last Month shows what was spent against it, tiles
 * drag to reorder, and edit/delete sit on each tile.
 */
export function CategoryGallery({
  statuses,
  currency,
  settings,
  incomeCategories,
  onChanged,
  hideBalances,
  notes,
}: {
  statuses: CategoryStatus[];
  /** Short explanations shown on a category's card, by category id. */
  notes?: Map<string, string>;
  /** The dashboard's current currency lens — statuses are already scoped to it. */
  currency: string;
  settings: Settings;
  /** For the "Income sources" management link — the one place on the dashboard both kinds of category are reachable from. */
  incomeCategories: IncomeCategory[];
  onChanged: () => void;
  /** When true, spent/budget figures are masked and the inline budget field becomes read-only. */
  hideBalances?: boolean;
}) {
  const { locale } = settings;
  const money = (c: number) => formatMoney(c, { currency, locale });
  const [tab, setTab] = useState<Tab>('This month');
  const [editing, setEditing] = useState<Category | null>(null);
  const [managing, setManaging] = useState<'income' | 'expense' | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [arranging, setArranging] = useState(false);
  // Optimistic order while a reorder is being saved, so a dropped card never
  // flashes back to its old place before the database write lands.
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const arrangeButton = useRef<HTMLButtonElement>(null);
  const isThis = tab === 'This month';
  const byId = new Map(statuses.map((s) => [s.category.id, s]));
  const orderedIds = (() => {
    const ids = statuses.map((s) => s.category.id);
    if (!pendingOrder) return ids;
    const known = pendingOrder.filter((id) => byId.has(id));
    return [...known, ...ids.filter((id) => !known.includes(id))];
  })();
  const ordered = orderedIds.map((id) => byId.get(id) as CategoryStatus);

  useEffect(() => {
    const t = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(t);
  }, []);

  async function remove(name: string, id: string) {
    if (!window.confirm(`Delete "${name}"? Its past expenses stay in your ledger but will show as Uncategorized.`)) return;
    await softDelete('categories', id);
    onChanged();
  }

  async function handleReorder(nextIds: string[]) {
    setPendingOrder(nextIds);
    await reorder('categories', nextIds);
    onChanged();
    setSavedNote('Order saved');
  }

  useEffect(() => {
    // Once the saved order comes back from the database, drop the optimistic copy.
    if (pendingOrder && statuses.map((s) => s.category.id).join() === pendingOrder.filter((id) => byId.has(id)).join()) setPendingOrder(null);
  }, [statuses]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!savedNote) return;
    const t = window.setTimeout(() => setSavedNote(null), 1600);
    return () => window.clearTimeout(t);
  }, [savedNote]);

  function toggleArranging() {
    setArranging((a) => !a);
    setSavedNote(null);
  }

  return (
    <>
      <SpatialCard aria-labelledby="budget-title" className="p-5 sm:p-6">
        <CardHeader
          id="budget-title"
          eyebrow={`Monthly budgets · ${currency}`}
          title="Budget"
          action={
            <>
              {!arranging && (
                <SegmentedControl ariaLabel="Budget period" size="xs" options={TABS.map((t) => ({ value: t, label: t }))} value={tab} onChange={setTab} />
              )}
              {statuses.length > 1 && (
                <button
                  ref={arrangeButton}
                  type="button"
                  onClick={toggleArranging}
                  aria-pressed={arranging}
                  className={`press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium ${
                    arranging ? 'bg-brand-gradient text-on-cta shadow-card' : 'btn-glass'
                  }`}
                >
                  {arranging ? <Check size={13} aria-hidden="true" /> : <ArrowUpDown size={13} aria-hidden="true" />}
                  {arranging ? 'Done' : 'Reorder'}
                </button>
              )}
              {!arranging && (
                <button type="button" onClick={() => setManaging('income')} className="btn-glass hidden rounded-full px-3 py-1.5 text-[12px] sm:inline-flex">
                  Income sources
                </button>
              )}
            </>
          }
        />

        {arranging && (
          <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-accent/30 bg-brand-soft/40 px-3.5 py-2 text-[12.5px] text-muted" role="status">
            <GripVertical size={14} className="text-brand" aria-hidden="true" />
            <span>
              Drag cards to rearrange. On touch screens, press and hold first. With a keyboard: Tab to a card, Space to pick it up,
              arrow keys to move, Space to drop.
            </span>
            {savedNote && <span className="font-medium text-under">{savedNote} ✓</span>}
          </p>
        )}

        {statuses.length === 0 ? (
          <EmptyState icon={<PieChart size={18} />}>No categories yet.</EmptyState>
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            <SortableList
              ids={orderedIds}
              onReorder={handleReorder}
              layout="grid"
              activation="card"
              labelOf={(id) => byId.get(id)?.category.name ?? 'category'}
              renderOverlay={(id) => {
                const st = byId.get(id);
                if (!st) return null;
                const Icon = iconFor(st.category.icon);
                return (
                  <div className="arrange-lift flex h-[188px] flex-col rounded-[20px] border border-rule-strong bg-raised p-3.5">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10"
                      style={{ background: `color-mix(in srgb, ${st.category.color} 22%, transparent)`, color: st.category.color }}
                      aria-hidden="true"
                    >
                      <Icon size={15} strokeWidth={2} />
                    </span>
                    <div className="mt-2 truncate text-[13px] font-medium text-ink" title={st.category.name}>{st.category.name}</div>
                    <div className="mt-auto">
                      <div className="num text-[22px] font-semibold tracking-tight text-ink">
                        {hideBalances ? HIDDEN_AMOUNT : money(isThis ? st.expenseThisMonth : st.expenseLastMonth)}
                      </div>
                      <div className="text-[11px] text-faint">
                        {(st.category.budgets[currency] ?? 0) > 0
                          ? <>of {hideBalances ? HIDDEN_AMOUNT : money(st.category.budgets[currency] ?? 0)}</>
                          : 'no budget'}
                      </div>
                    </div>
                  </div>
                );
              }}
            >
              {ordered.map((s, i) => {
                const spent = isThis ? s.expenseThisMonth : s.expenseLastMonth;
                const usage = isThis ? s.usage : s.usageLastMonth;
                const budget = s.category.budgets[currency] ?? 0;
                const state: State = budget > 0 ? (usage > 1 ? 'over' : usage >= 0.85 ? 'close' : 'under') : 'unbudgeted';
                const pct = budget > 0 ? Math.min(100, usage * 100) : spent > 0 ? 100 : 0;
                const color = state === 'over' ? 'var(--color-over)' : s.category.color;
                const Icon = iconFor(s.category.icon);
                return (
                  <SortableRow key={s.category.id} id={s.category.id} className="h-full" overlay>
                    {(handle) => (
                      <div
                        ref={arranging ? handle.setActivatorNodeRef : undefined}
                        {...(arranging ? { ...handle.attributes, ...handle.listeners, 'aria-label': `${s.category.name}. Position ${i + 1} of ${ordered.length}.` } : {})}
                        className={`group relative flex h-[188px] flex-col overflow-hidden rounded-[20px] border bg-raised/40 p-3.5 transition-[border-color,box-shadow] duration-300 ${
                          arranging ? `arrange-pulse cursor-grab select-none outline-offset-4` : 'stagger-in'
                        } ${
                          arranging
                            ? 'border-dashed border-accent/50 hover:border-accent'
                            : state === 'over'
                            ? 'border-over/45 shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-over)_25%,transparent),0_10px_30px_-12px_var(--color-over)]'
                            : state === 'close'
                              ? 'border-amber/40'
                              : 'border-rule hover:border-rule-strong'
                        }`}
                        style={{ ['--i' as string]: i }}
                      >
                        {/* Liquid fill — height is the exact share of budget spent. */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 bottom-0 transition-[height] duration-[1400ms] ease-[var(--ease-out-expo)]"
                          style={{ height: `${drawn ? pct : 0}%`, transitionDelay: `${120 + i * 50}ms` }}
                        >
                          {state !== 'unbudgeted' && pct > 0 && pct < 100 && (
                            <svg className="liquid-wave absolute -top-[9px] left-0 h-[10px] w-[200%]" viewBox="0 0 200 10" preserveAspectRatio="none">
                              <path
                                d="M0 5 Q 12.5 0 25 5 T 50 5 T 75 5 T 100 5 T 125 5 T 150 5 T 175 5 T 200 5 V10 H0 Z"
                                fill={`color-mix(in srgb, ${color} 42%, transparent)`}
                              />
                            </svg>
                          )}
                          <div
                            className="absolute inset-0"
                            style={{
                              background:
                                state === 'unbudgeted'
                                  ? 'repeating-linear-gradient(135deg, color-mix(in srgb, var(--color-amber) 7%, transparent) 0 5px, transparent 5px 11px)'
                                  : `linear-gradient(to top, color-mix(in srgb, ${color} 55%, transparent), color-mix(in srgb, ${color} 42%, transparent))`,
                            }}
                          />
                        </div>
                        {/* Milestone ticks at 50% and 100% of budget. */}
                        {budget > 0 && (
                          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-2">
                            <span className="absolute right-0 top-1/2 h-px w-2 bg-faint/50" />
                            <span className="absolute right-0 top-0 h-px w-2.5 bg-faint/60" />
                          </div>
                        )}

                        <div className="relative flex items-start justify-between gap-1">
                          <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10"
                            style={{ background: `color-mix(in srgb, ${s.category.color} 22%, transparent)`, color: s.category.color }}
                            aria-hidden="true"
                          >
                            <Icon size={15} strokeWidth={2} />
                          </span>
                          {arranging ? (
                            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-soft text-brand" aria-hidden="true">
                              <GripVertical size={15} />
                            </span>
                          ) : (
                          <span className="flex items-center gap-0.5">
                            <button type="button" onClick={() => setEditing(s.category)} aria-label={`Edit ${s.category.name}`} className="reveal rounded-lg p-1.5 text-faint hover:text-brand">
                              <Pencil size={12} aria-hidden="true" />
                            </button>
                            <button type="button" onClick={() => void remove(s.category.name, s.category.id)} aria-label={`Delete ${s.category.name}`} className="reveal rounded-lg p-1.5 text-faint hover:text-over">
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          </span>
                          )}
                        </div>

                        <div className="relative mt-2 min-w-0">
                          <div className="truncate text-[13px] font-medium text-ink" title={s.category.name}>
                            {s.category.name}
                          </div>
                          <div className={`text-[10.5px] ${state === 'over' ? 'text-over' : state === 'close' || (state === 'unbudgeted' && spent > 0) ? 'text-amber' : 'text-faint'}`}>
                            {STATE_LABEL[state]}
                            {s.category.kind && s.category.kind !== 'spending' && <span className="text-faint"> · {CATEGORY_KIND_LABELS[s.category.kind]}</span>}
                            {isThis && !hideBalances && notes?.get(s.category.id) && (
                              <span className="ml-1 inline-flex align-middle">
                                <InfoTip label={`About ${s.category.name}`}>{notes.get(s.category.id)}</InfoTip>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="relative mt-auto">
                          <div className="figure text-[26px] text-ink">{budget > 0 ? `${Math.round(usage * 100)}%` : hideBalances ? HIDDEN_AMOUNT : money(spent)}</div>
                          <div className="mt-1 flex items-baseline justify-between gap-1 text-[11.5px]">
                            {budget > 0 ? (
                              <span className="num shrink-0 text-muted">{hideBalances ? HIDDEN_AMOUNT : money(spent)}</span>
                            ) : (
                              <span className="text-faint">spent</span>
                            )}
                            {isThis && !arranging ? (
                              hideBalances ? (
                                <span className="num text-faint">{HIDDEN_AMOUNT}</span>
                              ) : (
                                <input
                                  key={`${currency}-${budget}`}
                                  defaultValue={budget > 0 ? (budget / 100).toFixed(2) : ''}
                                  onBlur={async (e) => {
                                    await setCategoryBudget(s.category.id, currency, parseAmount(e.target.value) ?? 0);
                                    onChanged();
                                  }}
                                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                                  inputMode="decimal"
                                  placeholder="Set budget"
                                  aria-label={`Monthly ${currency} budget for ${s.category.name}`}
                                  className={`num w-[74px] min-w-0 rounded-lg border bg-transparent px-1.5 py-0.5 text-right text-[11.5px] outline-none transition-colors focus:border-brand focus:bg-raised/70 focus:text-ink ${budget > 0 ? 'border-transparent text-faint hover:border-rule' : 'border-dashed border-rule-strong text-muted placeholder:text-faint hover:border-brand'}`}
                                />
                              )
                            ) : (
                              <span className="num truncate text-faint">{budget > 0 ? <>of {hideBalances ? HIDDEN_AMOUNT : money(budget)}</> : 'no budget'}</span>
                            )}
                          </div>
                          {state === 'over' && !hideBalances && (
                            <div className="mt-1 text-[11px] font-medium text-over">Over by {money(spent - budget)}</div>
                          )}
                        </div>
                      </div>
                    )}
                  </SortableRow>
                );
              })}
            </SortableList>
            <button
              type="button"
              onClick={() => setManaging('expense')}
              disabled={arranging}
              className="flex h-[188px] flex-col disabled:pointer-events-none disabled:opacity-40 items-center justify-center gap-2 rounded-[20px] border border-dashed border-rule-strong text-[12.5px] text-faint transition-colors hover:border-brand hover:text-brand"
            >
              <Plus size={18} aria-hidden="true" />
              New category
            </button>
          </div>
        )}
        <button type="button" onClick={() => setManaging('income')} className="btn-glass mt-4 rounded-full px-3 py-1.5 text-[12px] sm:hidden">
          Income sources
        </button>
      </SpatialCard>

      {editing && (
        <EditNameColorModal
          title="Edit category"
          initialName={editing.name}
          initialColor={editing.color}
          iconField={{ value: editing.icon }}
          onClose={() => setEditing(null)}
          onSave={async ({ name, color, icon }) => {
            await updateCategory(editing.id, { name, color, icon });
            onChanged();
          }}
        />
      )}

      {managing && (
        <CategoriesModal
          categories={statuses.map((s) => s.category)}
          incomeCategories={incomeCategories}
          currency={currency}
          initialKind={managing}
          onChanged={onChanged}
          onClose={() => setManaging(null)}
        />
      )}
    </>
  );
}
