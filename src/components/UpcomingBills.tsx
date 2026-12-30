import { useEffect, useState } from 'react';
import { CalendarClock, Check, ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Account, Category, Cents, Expense, Income, IncomeCategory, InvestmentActivity, RecurringEntry, Settings, Transfer } from '../types';
import { CashFlowView } from './CashFlowView';
import type { UpcomingBill } from '../lib/selectors';
import { formatMoney, HIDDEN_AMOUNT, monthProgress, shortDate, todayISO } from '../lib/money';
import { logRecurringEntry, reorder, softDelete } from '../lib/store';
import { iconFor } from '../lib/icons';
import { dispatchCommand } from '../lib/commands';
import { presenceClass, usePresence } from '../hooks/usePresence';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';
import { SegmentedControl } from './ui/SegmentedControl';
import { DragHandle, SortableList, SortableRow } from './dnd';
import { RecurringEntryModal } from './RecurringEntryModal';

type SortMode = 'due' | 'custom';
const SORT_MODE_KEY = 'ft.billsSortMode';
type Range = 'month' | '7' | '15' | '30';
const RANGE_KEY = 'ft.billsRange';
const occKey = (b: UpcomingBill) => `${b.entry.id}|${b.dueDate}`;
/** Rows before "Show all". Overdue and due-today rows always show. */
const LIST_LIMIT = 6;

const RANK: Record<UpcomingBill['status'], number> = { overdue: 0, 'due today': 1, upcoming: 2 };
const GROUP_LABEL: Record<UpcomingBill['status'], string> = { overdue: 'Overdue', 'due today': 'Due today', upcoming: 'Coming up' };

const STATUS: Record<UpcomingBill['status'], { dot: string; text: string }> = {
  overdue: { dot: 'bg-over text-over animate-[pulse-ring_1.6s_ease-out_infinite]', text: 'text-over' },
  'due today': { dot: 'bg-amber text-amber animate-[pulse-ring_1.6s_ease-out_infinite]', text: 'text-amber' },
  upcoming: { dot: 'bg-brand-2 text-brand-2', text: 'text-faint' },
};

function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

function relative(bill: UpcomingBill, today: string, locale: string): string {
  const d = daysBetween(today, bill.dueDate);
  if (d === 0) return 'Due today';
  if (d < 0) return `${-d} ${d === -1 ? 'day' : 'days'} overdue`;
  if (d === 1) return `Tomorrow · ${shortDate(bill.dueDate, locale)}`;
  return `In ${d} days · ${shortDate(bill.dueDate, locale)}`;
}

/**
 * Recurring entries' projected "what's due" view — never posts anything on
 * its own; "Log it" is the one and only path from here to a real
 * transaction, and it's an explicit click every time (see RecurringEntry in
 * types.ts). By due date it's a timeline: a strip of the month with today
 * and each bill marked, then the bills in order with how far off each one
 * is. "Custom order" is the explicit opt-in to drag your own order (and it
 * persists), so an overdue bill never silently stops rising to the top.
 */
export function UpcomingBills({
  bills,
  categories,
  accounts,
  incomeCategories,
  settings,
  onChanged,
  hideBalances,
  createRequest,
  flow,
  loanIdForEntry,
  investmentForEntry,
}: {
  bills: UpcomingBill[];
  categories: Category[];
  accounts: Account[];
  incomeCategories: IncomeCategory[];
  settings: Settings;
  onChanged: () => void;
  compact?: boolean;
  hideBalances?: boolean;
  /** Bumped by the command menu to open the New form. */
  createRequest?: number;
  /** What the 7/15/30-day cash flow view needs. */
  flow?: { entries: RecurringEntry[]; expenses: Expense[]; incomes: Income[]; transfers: Transfer[]; balances: Map<string, Cents>; investmentActivities?: InvestmentActivity[] };
  /** Schedules that belong to a loan: logging one opens the loan's payment form (principal, interest, source). */
  loanIdForEntry?: Map<string, string>;
  /** Recurring investments (entry id → platform id): logging one opens the investment form. */
  investmentForEntry?: Map<string, string>;
}) {
  const { locale } = settings;
  const today = todayISO();
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (createRequest) setCreating(true);
  }, [createRequest]);
  const [editing, setEditing] = useState<RecurringEntry | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [logged, setLogged] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>(() => (localStorage.getItem(SORT_MODE_KEY) as SortMode | null) ?? 'due');
  const [range, setRangeState] = useState<Range>(() => {
    try {
      const v = localStorage.getItem(RANGE_KEY);
      return v === '7' || v === '15' || v === '30' ? v : 'month';
    } catch {
      return 'month';
    }
  });
  function setRange(r: Range) {
    setRangeState(r);
    try {
      localStorage.setItem(RANGE_KEY, r);
    } catch {
      /* preference only */
    }
  }

  function setMode(mode: SortMode) {
    setSortMode(mode);
    localStorage.setItem(SORT_MODE_KEY, mode);
  }

  async function logIt(bill: UpcomingBill) {
    if (investmentForEntry?.has(bill.entry.id)) {
      dispatchCommand({ type: 'investment', action: 'log', entryId: bill.entry.id, dueDate: bill.dueDate });
      return;
    }
    const loanId = loanIdForEntry?.get(bill.entry.id);
    if (loanId) {
      dispatchCommand({ type: 'loan', action: 'pay', loanId, dueDate: bill.dueDate });
      return;
    }
    const id = occKey(bill);
    setLogged((s) => new Set(s).add(id));
    await logRecurringEntry(bill.entry, bill.dueDate);
    onChanged();
    // The "Logged" state only needs to outlive the row's exit animation —
    // the same entry comes back next period and must be loggable again.
    window.setTimeout(() => {
      setLogged((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }, 1200);
  }

  async function remove(name: string, id: string) {
    if (!window.confirm(`Delete "${name}"? Any transactions already logged from it stay in your ledger as-is.`)) return;
    await softDelete('recurringEntries', id);
    onChanged();
  }

  async function handleReorder(nextIds: string[]) {
    await reorder('recurringEntries', nextIds);
    onChanged();
  }

  // Overdue first, then due today, then the rest, each by date.
  const byDue = [...bills].sort((a, b) => RANK[a.status] - RANK[b.status] || a.dueDate.localeCompare(b.dueDate));
  const counts = { overdue: bills.filter((b) => b.status === 'overdue').length, today: bills.filter((b) => b.status === 'due today').length };
  // Custom order is about entries, so it shows each entry's next open occurrence once.
  const ordered =
    sortMode === 'custom' ? [...bills].filter((b, i, all) => all.findIndex((x) => x.entry.id === b.entry.id) === i).sort((a, b) => a.entry.order - b.entry.order) : byDue;
  const shown = showAll ? ordered : ordered.filter((b, i) => i < LIST_LIMIT || b.status !== 'upcoming');
  const more = ordered.length - shown.length;
  /** Loan and investment schedules open their own details; other entries open the entry. */
  const openDetails = (entry: RecurringEntry) => {
    const platformId = investmentForEntry?.get(entry.id);
    const loanId = loanIdForEntry?.get(entry.id);
    if (loanId) dispatchCommand({ type: 'loan', action: 'open', loanId });
    else if (platformId) dispatchCommand({ type: 'investment', action: 'open', platformId });
    else setEditing(entry);
  };
  const presence = usePresence(shown, occKey, sortMode);
  const money = (bill: UpcomingBill) =>
    hideBalances
      ? HIDDEN_AMOUNT
      : formatMoney(bill.entry.amount, { currency: accounts.find((a) => a.id === bill.entry.accountId)?.currency ?? settings.currency, locale });
  const { elapsed, total } = monthProgress(today.slice(0, 7));

  const Row = (bill: UpcomingBill, handle: Parameters<typeof DragHandle>[0] | null) => {
    const { entry } = bill;
    const Icon = iconFor(entry.icon);
    const done = logged.has(occKey(bill));
    return (
      <div
        onMouseEnter={() => setHovered(entry.id)}
        onMouseLeave={() => setHovered(null)}
        className={`group flex items-center gap-3 rounded-2xl border px-3 py-2.5 transition-colors duration-200 ${
          hovered === entry.id ? 'border-[var(--glass-edge-hi)] bg-raised/60' : 'border-rule bg-raised/30'
        }`}
      >
        {handle && <DragHandle {...handle} />}
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
          style={{ background: `color-mix(in srgb, ${entry.color} 20%, transparent)`, color: entry.color }}
          aria-hidden="true"
        >
          <Icon size={16} strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => openDetails(entry)}
            title={loanIdForEntry?.has(entry.id) ? `Open the ${entry.name} loan` : investmentForEntry?.has(entry.id) ? `Open the investment for ${entry.name}` : `Edit ${entry.name}`}
            className="block max-w-full truncate text-left text-[13.5px] font-medium text-ink hover:text-brand hover:underline"
          >
            {entry.name}
            {(loanIdForEntry?.has(entry.id) || investmentForEntry?.has(entry.id)) && <ExternalLink size={11} className="ml-1 inline align-[-1px] text-faint" aria-hidden="true" />}
          </button>
          <span className={`block truncate text-[11.5px] ${STATUS[bill.status].text}`}>{relative(bill, today, locale)}</span>
        </span>
        <span className={`num shrink-0 text-[13.5px] font-semibold ${entry.type === 'income' ? 'text-under' : 'text-ink'}`}>{money(bill)}</span>
        <button
          type="button"
          onClick={() => void logIt(bill)}
          disabled={done}
          className={`press flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ${
            done ? 'bg-under text-paper' : 'btn-glass'
          }`}
        >
          {done ? (
            <>
              <Check size={13} strokeWidth={3} aria-hidden="true" /> Logged
            </>
          ) : (
            'Log it'
          )}
        </button>
        <span className="flex flex-col">
          <button type="button" onClick={() => setEditing(entry)} aria-label={`Edit ${entry.name}`} className="reveal rounded-lg p-1 text-faint hover:text-brand">
            <Pencil size={12} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => void remove(entry.name, entry.id)} aria-label={`Delete ${entry.name}`} className="reveal rounded-lg p-1 text-faint hover:text-over">
            <Trash2 size={12} aria-hidden="true" />
          </button>
        </span>
      </div>
    );
  };

  return (
    <>
      <SpatialCard aria-labelledby="bills-title" className="flex h-full flex-col p-5 sm:p-6">
        <CardHeader
          id="bills-title"
          eyebrow="Recurring"
          title="Upcoming payments"
          action={
            <button type="button" onClick={() => setCreating(true)} className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px]">
              <Plus size={13} aria-hidden="true" /> New recurring entry
            </button>
          }
        />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <SegmentedControl
            ariaLabel="Time range"
            size="xs"
            value={range}
            onChange={setRange}
            options={[
              { value: 'month', label: 'This month', title: 'Bills still due this month' },
              { value: '7', label: '7 days', title: 'Cash flow for the next 7 days' },
              { value: '15', label: '15 days', title: 'Cash flow for the next 15 days' },
              { value: '30', label: '30 days', title: 'Cash flow for the next 30 days' },
            ]}
          />
          {range === 'month' && (
          <SegmentedControl
            ariaLabel="Sort bills"
            size="xs"
            value={sortMode}
            onChange={setMode}
            options={[
              { value: 'due', label: 'Due date', title: 'Sort by due date' },
              { value: 'custom', label: 'Custom order', title: 'Drag rows below to set your own order' },
            ]}
          />
          )}
        </div>

        {range === 'month' && (counts.overdue > 0 || counts.today > 0) && (
          <p className="mt-3 flex flex-wrap gap-2 text-[12px]" role="status">
            {counts.overdue > 0 && <span className="rounded-full bg-over-soft px-2.5 py-0.5 font-medium text-over">{counts.overdue} overdue</span>}
            {counts.today > 0 && <span className="rounded-full bg-amber/15 px-2.5 py-0.5 font-medium text-amber">{counts.today} due today</span>}
          </p>
        )}

        {range !== 'month' && flow ? (
          <CashFlowView
            days={Number(range)}
            entries={flow.entries}
            accounts={accounts}
            balances={flow.balances}
            expenses={flow.expenses}
            incomes={flow.incomes}
            transfers={flow.transfers}
            settings={settings}
            hideBalances={hideBalances}
            onChanged={onChanged}
            loanIdForEntry={loanIdForEntry}
            investmentForEntry={investmentForEntry}
            investmentActivities={flow.investmentActivities}
          />
        ) : (
        <>

        {/* The month at a glance: today, and every bill still due, by day. */}
        <div className="relative mt-5 h-10" aria-hidden="true">
          <div className="absolute inset-x-0 top-[18px] h-[3px] rounded-full bg-rule" />
          <div
            className="absolute left-0 top-[18px] h-[3px] rounded-full bg-gradient-to-r from-brand/30 to-brand/70 transition-[width] duration-1000 ease-[var(--ease-out-expo)]"
            style={{ width: `${(elapsed / total) * 100}%` }}
          />
          <div className="absolute top-[8px] h-[23px] w-px bg-brand-2 shadow-[0_0_10px_2px_var(--color-glow-2)]" style={{ left: `${(elapsed / total) * 100}%` }}>
            <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 -translate-y-full whitespace-nowrap text-[9.5px] font-medium uppercase tracking-[0.12em] text-brand-2">
              Today
            </span>
          </div>
          {bills.map((b) => {
            const day = Number(b.dueDate.slice(8, 10));
            return (
              <span
                key={occKey(b)}
                onMouseEnter={() => setHovered(b.entry.id)}
                onMouseLeave={() => setHovered(null)}
                title={`${b.entry.name}, ${shortDate(b.dueDate, locale)}`}
                className={`absolute top-[14px] h-[11px] w-[11px] -translate-x-1/2 rounded-full ring-2 ring-[var(--color-raised)] transition-transform duration-200 ${STATUS[b.status].dot} ${
                  hovered === b.entry.id ? 'scale-150' : ''
                }`}
                style={{ left: `${((day - 0.5) / total) * 100}%` }}
              />
            );
          })}
          <span className="absolute bottom-0 left-0 text-[9.5px] text-faint">1</span>
          <span className="absolute bottom-0 right-0 text-[9.5px] text-faint">{total}</span>
        </div>

        {bills.length === 0 && presence.length === 0 ? (
          <EmptyState
            icon={<CalendarClock size={18} />}
            action={
              <button type="button" onClick={() => setCreating(true)} className="press mt-1 inline-flex items-center gap-1.5 rounded-full bg-brand-gradient px-4 py-2 text-[12.5px] font-medium text-on-cta">
                <Plus size={14} aria-hidden="true" /> Add a recurring bill
              </button>
            }
          >
            Nothing due right now. Rent, subscriptions and paychecks you set up here appear when they come due. Nothing is logged until you click Log.
          </EmptyState>
        ) : sortMode === 'custom' ? (
          <div className="mt-3 space-y-2">
            <SortableList ids={shown.map((b) => b.entry.id)} onReorder={(ids) => void handleReorder(ids)}>
              {shown.map((bill) => (
                <SortableRow key={bill.entry.id} id={bill.entry.id}>
                  {(handle) => <div className="pb-2">{Row(bill, handle)}</div>}
                </SortableRow>
              ))}
            </SortableList>
          </div>
        ) : (
          <ol className="relative ml-2 mt-3 border-l border-rule pl-5 pr-1" aria-label="Bills by due date">
            {presence.map(({ item: bill, key, state, index }, i) => (
              <li key={key} className={`relative pb-2.5 ${presenceClass(state)}`} style={{ ['--i' as string]: state === 'initial' ? index : 0 }}>
                {(i === 0 || presence[i - 1].item.status !== bill.status) && (
                  <span className={`mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.12em] ${bill.status === 'upcoming' ? 'text-faint' : STATUS[bill.status].text}`}>
                    {GROUP_LABEL[bill.status]}
                  </span>
                )}
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className={`absolute -left-[26px] top-[18px] h-2.5 w-2.5 rounded-full ring-4 ring-[var(--color-raised)] ${STATUS[bill.status].dot}`}
                  />
                  {Row(bill, null)}
                </div>
              </li>
            ))}
          </ol>
        )}
        {(more > 0 || showAll) && ordered.length > LIST_LIMIT && (
          <button type="button" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll} className="btn-glass press mt-2 w-full rounded-full py-2 text-[12.5px] text-muted">
            {showAll ? 'Show fewer' : `Show all ${ordered.length} (${more} more)`}
          </button>
        )}
        </>
        )}
      </SpatialCard>

      {creating && (
        <RecurringEntryModal
          editing={null}
          existingCount={bills.length}
          categories={categories}
          accounts={accounts}
          incomeCategories={incomeCategories}
          onChanged={onChanged}
          onClose={() => setCreating(false)}
        />
      )}
      {editing && (
        <RecurringEntryModal
          editing={editing}
          existingCount={bills.length}
          categories={categories}
          accounts={accounts}
          incomeCategories={incomeCategories}
          onChanged={onChanged}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
