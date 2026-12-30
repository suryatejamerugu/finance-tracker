import { useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, HandCoins, Pencil, ReceiptText, Search, TrendingUp, Trash2, WalletCards } from 'lucide-react';
import { dispatchCommand } from '../lib/commands';
import type { Account, Category, Expense, Income, IncomeCategory, Settings, Transfer } from '../types';
import { buildLedger, type LedgerEntry, type LedgerEntryType } from '../lib/ledger';
import { dayLabel, formatMoney, HIDDEN_AMOUNT } from '../lib/money';
import { softDelete } from '../lib/store';
import { presenceClass, usePresence } from '../hooks/usePresence';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';
import { SegmentedControl } from './ui/SegmentedControl';
import type { AddKind, EditingRow } from './AddModal';

const TABS = ['All', 'Expenses', 'Income', 'Transfers'] as const;
type Tab = (typeof TABS)[number];
const TAB_TYPE: Record<Tab, LedgerEntryType | null> = {
  All: null,
  Expenses: 'expense',
  Income: 'income',
  Transfers: 'transfer',
};
const TYPE_TABLE: Record<LedgerEntryType, 'expenses' | 'incomes' | 'transfers'> = {
  expense: 'expenses',
  income: 'incomes',
  transfer: 'transfers',
};
const TYPE_STYLE: Record<LedgerEntryType, { badge: string; icon: typeof ArrowUpRight; amount: string }> = {
  expense: { badge: 'bg-over text-paper', icon: ArrowUpRight, amount: 'text-ink' },
  income: { badge: 'bg-under text-paper', icon: ArrowDownLeft, amount: 'text-under' },
  transfer: { badge: 'bg-brand-2 text-paper', icon: ArrowLeftRight, amount: 'text-brand-2' },
};

/** Enough to see the last few days at a glance without pushing the rest of the dashboard down. */
const COUNT = 8;

/**
 * One chronological, filterable feed across expenses, income and transfers.
 * Rows rise in on first paint and on filter change, a newly logged entry
 * rises in where it lands, and a deleted one slides out instead of
 * vanishing. Tapping a row expands its details — full date, category or
 * source, account(s), note — with Edit and Delete right there, the same on
 * touch and mouse. "View all" hands off to Full history (search, ranges,
 * export).
 */
export function RecentActivity({
  expenses,
  incomes,
  transfers,
  categories,
  accounts,
  incomeCategories,
  currency,
  homeCurrency,
  settings,
  onChanged,
  onEdit,
  onViewAll,
  hideBalances,
  loanLinks,
  investmentLinks,
}: {
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  categories: Category[];
  accounts: Account[];
  incomeCategories: IncomeCategory[];
  /** The dashboard's current currency lens. */
  currency: string;
  homeCurrency: string;
  settings: Settings;
  onChanged: () => void;
  onEdit: (kind: AddKind, row: EditingRow) => void;
  onViewAll: () => void;
  hideBalances?: boolean;
  /** "table:id" → loan id, for the Open loan shortcut. */
  loanLinks?: Map<string, string>;
  /** "table:id" → investment platform id, for the Open investment shortcut. */
  investmentLinks?: Map<string, string>;
}) {
  const [tab, setTab] = useState<Tab>('All');
  const [open, setOpen] = useState<string | null>(null);
  const { locale } = settings;

  const all = buildLedger(expenses, incomes, transfers, categories, accounts, incomeCategories, homeCurrency).filter(
    (e) => e.currency === currency,
  );
  const wantType = TAB_TYPE[tab];
  const rows = (wantType ? all.filter((e) => e.type === wantType) : all).slice(0, COUNT);
  const presence = usePresence(rows, (e) => `${e.type}-${e.id}`, `${tab}|${currency}`);

  function rawRow(entry: LedgerEntry): EditingRow | undefined {
    if (entry.type === 'expense') return expenses.find((e) => e.id === entry.id);
    if (entry.type === 'income') return incomes.find((i) => i.id === entry.id);
    return transfers.find((t) => t.id === entry.id);
  }

  function edit(entry: LedgerEntry) {
    const row = rawRow(entry);
    if (row) onEdit(entry.type, row);
  }

  async function remove(entry: LedgerEntry) {
    if (!window.confirm(`Delete "${entry.name}"?`)) return;
    await softDelete(TYPE_TABLE[entry.type], entry.id);
    onChanged();
  }

  return (
    <SpatialCard aria-labelledby="activity-title" className="flex h-full flex-col p-5 sm:p-6">
      <CardHeader
        id="activity-title"
        eyebrow="Transactions"
        title="Recent activity"
        action={
          <button type="button" onClick={onViewAll} className="btn-glass rounded-full px-3.5 py-1.5 text-[12px]">
            View all transactions
          </button>
        }
      />
      <div className="mt-4 overflow-x-auto pb-1">
        <SegmentedControl ariaLabel="Filter activity" size="xs" options={TABS.map((t) => ({ value: t, label: t }))} value={tab} onChange={setTab} />
      </div>

      {rows.length === 0 && presence.length === 0 ? (
        <EmptyState icon={<ReceiptText size={18} />}>
          {tab === 'All' ? 'Nothing logged yet. Use + in the dock to add your first expense.' : `No ${tab.toLowerCase()} logged in ${currency} yet.`}
        </EmptyState>
      ) : (
        <ul className="-mx-2 mt-3 flex-1" aria-label="Recent transactions">
          {presence.map(({ item: e, key, state, index }) => {
            const style = TYPE_STYLE[e.type];
            const expanded = open === key && state !== 'exit';
            const amount = hideBalances ? HIDDEN_AMOUNT : formatMoney(e.amount, { currency: e.currency, locale, signed: true });
            const meta = [dayLabel(e.date, locale), e.detail].filter(Boolean).join(' · ');
            return (
              <li
                key={key}
                className={`${presenceClass(state)} rounded-2xl transition-colors duration-200 ${expanded ? 'bg-raised/60' : 'hover:bg-raised/35'}`}
                style={{ ['--i' as string]: state === 'initial' ? index : 0 }}
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : key)}
                  className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left"
                >
                  <span className="relative shrink-0" aria-hidden="true">
                    <span
                      className="flex h-10 w-10 items-center justify-center rounded-[14px] border border-rule"
                      style={{ background: `color-mix(in srgb, ${e.color} 18%, transparent)`, color: e.color }}
                    >
                      <e.icon size={18} strokeWidth={1.9} />
                    </span>
                    <span className={`absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full ring-2 ring-[var(--color-raised)] ${style.badge}`}>
                      <style.icon size={10} strokeWidth={3} />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium text-ink" title={e.name}>{e.name}</span>
                    <span className="block truncate text-[12px] text-faint" title={meta}>{meta}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`num block text-[14px] font-semibold ${style.amount}`}>{amount}</span>
                    <span className={`block text-[10.5px] ${e.reversed ? "text-faint line-through" : "text-faint"}`}>{e.classification}{e.reversed && <span className="sr-only"> (reversed)</span>}</span>
                  </span>
                  <ChevronDown
                    size={15}
                    aria-hidden="true"
                    className={`shrink-0 text-faint transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {/* Grid-rows 0fr→1fr: a smooth height animation without measuring anything. */}
                <div className={`grid transition-[grid-template-rows] duration-300 ease-[var(--ease-out-expo)] ${expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                  <div className="overflow-hidden">
                    <div className="mx-2 mb-2.5 grid gap-x-6 gap-y-2 border-t border-rule px-1 pt-3 text-[12.5px] sm:grid-cols-2">
                      <Detail label="Date" value={dayLabel(e.date, locale)} />
                      <Detail label={e.type === 'income' ? 'Source' : e.type === 'expense' ? 'Category' : 'Type'} value={e.detail ?? (e.type === 'transfer' ? 'Transfer' : 'Uncategorised')} />
                      <Detail label={e.type === 'transfer' ? 'From → to' : 'Account'} value={e.account ?? 'No account'} />
                      {e.name.length > 32 && <Detail label="Description" value={e.name} wrap wide />}
                      {e.note && <Detail label="Note" value={e.note} wrap wide />}
                      <div className="flex flex-wrap gap-2 pt-1 sm:col-span-2">
                        <button
                          type="button"
                          tabIndex={expanded ? 0 : -1}
                          onClick={() => edit(e)}
                          aria-label={`Edit ${e.name}`}
                          className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px]"
                        >
                          <Pencil size={13} aria-hidden="true" /> Edit
                        </button>
                        <button
                          type="button"
                          tabIndex={expanded ? 0 : -1}
                          onClick={() => void remove(e)}
                          aria-label={`Delete ${e.name}`}
                          className="press inline-flex items-center gap-1.5 rounded-full border border-over/30 bg-over-soft px-3.5 py-1.5 text-[12px] text-over transition-colors hover:border-over/60"
                        >
                          <Trash2 size={13} aria-hidden="true" /> Delete
                        </button>
                        {(() => {
                          const ref = `${TYPE_TABLE[e.type]}:${e.id}`;
                          const loanId = loanLinks?.get(ref);
                          const platformId = investmentLinks?.get(ref);
                          const accountId = e.type === 'transfer' && loanId ? null : e.accountId;
                          const link = 'press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] text-muted hover:bg-raised/60 hover:text-ink';
                          const tab = expanded ? 0 : -1;
                          return (
                            <>
                              {accountId && (
                                <button type="button" tabIndex={tab} className={link} onClick={() => dispatchCommand({ type: 'account', accountId })}>
                                  <WalletCards size={13} aria-hidden="true" /> Open account
                                </button>
                              )}
                              {e.detail && e.type !== 'transfer' && (
                                <button type="button" tabIndex={tab} className={link} onClick={() => dispatchCommand({ type: 'history', query: e.detail ?? '' })}>
                                  <Search size={13} aria-hidden="true" /> All in {e.detail}
                                </button>
                              )}
                              {loanId && (
                                <button type="button" tabIndex={tab} className={link} onClick={() => dispatchCommand({ type: 'loan', action: 'open', loanId })}>
                                  <HandCoins size={13} aria-hidden="true" /> Open loan
                                </button>
                              )}
                              {platformId && (
                                <button type="button" tabIndex={tab} className={link} onClick={() => dispatchCommand({ type: 'investment', action: 'open', platformId })}>
                                  <TrendingUp size={13} aria-hidden="true" /> Open investment
                                </button>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SpatialCard>
  );
}

function Detail({ label, value, wrap, wide }: { label: string; value: string; wrap?: boolean; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <div className="text-[10.5px] uppercase tracking-[0.12em] text-faint">{label}</div>
      <div className={`text-muted ${wrap ? 'whitespace-pre-wrap break-words' : 'truncate'}`} title={wrap ? undefined : value}>{value}</div>
    </div>
  );
}
