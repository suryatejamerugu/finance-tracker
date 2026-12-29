import { lazy, Suspense, useMemo, useState } from 'react';
import { Link2, TrendingUp } from 'lucide-react';
import { Sheet } from './Sheet';
import type {
  Account,
  Category,
  Expense,
  Income,
  IncomeCategory,
  InvestmentActivity,
  ISOMonth,
  Settings,
  Transfer,
} from '../types';
import { buildLedger, type LedgerEntry, type LedgerEntryType } from '../lib/ledger';
import { downloadFile, ledgerToCsv } from '../lib/exportCsv';
import { availableCurrencies } from '../lib/selectors';
import { KindBadge } from './ui/KindBadge';
import { formatMoney, HIDDEN_AMOUNT, parseAmount, todayISO } from '../lib/money';
import { softDelete } from '../lib/store';
import { EmptyRow } from './Panel';
import { SegmentedControl } from './ui/SegmentedControl';
import { EditIcon } from './icons';
import type { AddKind, EditingRow } from './AddModal';

const ExportPdfDialog = lazy(() => import('./ExportPdfDialog').then((m) => ({ default: m.ExportPdfDialog })));

const TYPE_LABEL: Record<LedgerEntryType, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer' };
const TYPE_TABLE: Record<LedgerEntryType, 'expenses' | 'incomes' | 'transfers'> = {
  expense: 'expenses',
  income: 'incomes',
  transfer: 'transfers',
};
const TYPE_BADGE: Record<LedgerEntryType, string> = {
  expense: 'bg-over-soft text-over',
  income: 'bg-under-soft text-under',
  transfer: 'bg-brand-soft text-brand',
};

const PAGE = 50;

/**
 * The single chronological table across all three ledgers — the "open the
 * database, see everything" view Notion gives you for free and the three
 * capped Recent/Weekly/Monthly tabs don't. Also where export lives, since
 * exporting is naturally a whole-history action.
 */
export function LedgerView({
  expenses,
  incomes,
  transfers,
  categories,
  accounts,
  incomeCategories,
  currency,
  homeCurrency,
  settings,
  month,
  userLabel,
  initialQuery,
  onChanged,
  onClose,
  onEdit,
  hideBalances,
  loanLinks,
  investmentActivities,
  investmentLinks,
}: {
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  categories: Category[];
  accounts: Account[];
  incomeCategories: IncomeCategory[];
  /** The dashboard's current currency lens — only used as the default for the month-PDF picker; the list itself shows every currency at once. */
  currency: string;
  homeCurrency: string;
  settings: Settings;
  month: ISOMonth;
  userLabel: string | null;
  /** Opens already searching for this (from the command menu). */
  initialQuery?: string;
  onChanged: () => void;
  onClose: () => void;
  onEdit: (kind: AddKind, row: EditingRow) => void;
  /** Masks only the on-screen row amounts — CSV/PDF export is a deliberate action and always contains real figures. */
  hideBalances?: boolean;
  /** "table:id" → the loan a linked transaction is a payment on. */
  loanLinks?: Map<string, string>;
  /** Investment activity, so rows carrying an investment are classified as investing. */
  investmentActivities?: InvestmentActivity[];
  /** Transaction ("table:id") → investment platform, for a badge. */
  investmentLinks?: Map<string, string>;
}) {
  const [query, setQuery] = useState(initialQuery ?? '');
  const [type, setType] = useState<'all' | LedgerEntryType>('all');
  const [ledgerCurrency, setLedgerCurrency] = useState<'all' | string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [accountFilter, setAccountFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [visible, setVisible] = useState(PAGE);
  const [pdfOpen, setPdfOpen] = useState(false);

  const all = useMemo(
    () => buildLedger(expenses, incomes, transfers, categories, accounts, incomeCategories, homeCurrency, investmentActivities),
    [expenses, incomes, transfers, categories, accounts, incomeCategories, homeCurrency, investmentActivities],
  );

  const currencies = useMemo(() => availableCurrencies(accounts, homeCurrency), [accounts, homeCurrency]);

  const categoryOptions = useMemo(
    () => [
      ...categories.map((c) => ({ id: c.id, label: c.name })),
      ...incomeCategories.map((c) => ({ id: c.id, label: c.name })),
    ],
    [categories, incomeCategories],
  );

  const minCents = useMemo(() => (minAmount.trim() ? parseAmount(minAmount) : null), [minAmount]);
  const maxCents = useMemo(() => (maxAmount.trim() ? parseAmount(maxAmount) : null), [maxAmount]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((e) => {
      if (type !== 'all' && e.type !== type) return false;
      if (ledgerCurrency !== 'all' && e.currency !== ledgerCurrency) return false;
      if (fromDate && e.date < fromDate) return false;
      if (toDate && e.date > toDate) return false;
      if (accountFilter !== 'all' && e.accountId !== accountFilter && e.toAccountId !== accountFilter) return false;
      if (categoryFilter !== 'all' && e.categoryId !== categoryFilter) return false;
      const abs = Math.abs(e.amount);
      if (minCents != null && abs < minCents) return false;
      if (maxCents != null && abs > maxCents) return false;
      if (!q) return true;
      return [e.name, e.detail, e.account, e.note].filter(Boolean).some((v) => v!.toLowerCase().includes(q));
    });
  }, [all, query, type, ledgerCurrency, fromDate, toDate, accountFilter, categoryFilter, minCents, maxCents]);

  const shown = filtered.slice(0, visible);
  const { locale } = settings;
  const money = (e: LedgerEntry) => formatMoney(e.amount, { currency: e.currency, locale, signed: true });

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

  function exportCsv() {
    if (hideBalances && !window.confirm('Amounts are hidden on screen. The CSV file will include every amount. Export it anyway?')) return;
    downloadFile(`finance-tracker-history-${todayISO()}.csv`, ledgerToCsv(filtered), 'text/csv;charset=utf-8');
  }

  function describeCriteria(): string | null {
    const parts: string[] = [];
    if (type !== 'all') parts.push(TYPE_LABEL[type]);
    if (ledgerCurrency !== 'all') parts.push(ledgerCurrency);
    if (query.trim()) parts.push(`search "${query.trim()}"`);
    if (fromDate || toDate) parts.push(`${fromDate || 'earliest'} → ${toDate || 'latest'}`);
    if (accountFilter !== 'all') {
      const name = accounts.find((a) => a.id === accountFilter)?.name;
      if (name) parts.push(name);
    }
    if (categoryFilter !== 'all') {
      const name = categoryOptions.find((c) => c.id === categoryFilter)?.label;
      if (name) parts.push(name);
    }
    if (minCents != null || maxCents != null) {
      parts.push(
        `${minCents != null ? formatMoney(minCents, { currency: ledgerCurrency !== 'all' ? ledgerCurrency : homeCurrency, locale }) : 'any'} – ${
          maxCents != null ? formatMoney(maxCents, { currency: ledgerCurrency !== 'all' ? ledgerCurrency : homeCurrency, locale }) : 'any'
        }`,
      );
    }
    return parts.length ? parts.join(', ') : null;
  }

  const moreFiltersActive = accountFilter !== 'all' || categoryFilter !== 'all' || minAmount.trim() !== '' || maxAmount.trim() !== '';

  function clearMoreFilters() {
    setAccountFilter('all');
    setCategoryFilter('all');
    setMinAmount('');
    setMaxAmount('');
    setVisible(PAGE);
  }

  return (
    <Sheet
      variant="sheet"
      ariaLabel="Full history"
      onClose={onClose}
      surfaceClassName="flex h-[92dvh] w-full max-w-3xl flex-col safe-bottom sm:h-[85dvh]"
    >
      {(requestClose) => (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-5 pb-4 pt-4">
          <div>
            <div className="eyebrow mb-1">Ledger</div>
            <h2 className="text-[20px] font-semibold">Full history</h2>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close"
            className="btn-glass flex h-9 w-9 items-center justify-center rounded-full text-[15px]"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-rule px-5 py-3">
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisible(PAGE);
            }}
            placeholder="Search name, category, account…"
            aria-label="Search history"
            type="search"
            className="min-w-[12rem] flex-1 rounded-full border border-rule bg-paper/60 px-4 py-2 text-[13px] outline-none transition-colors focus:border-brand"
          />
          <SegmentedControl
            ariaLabel="Filter by type"
            size="xs"
            value={type}
            onChange={(t) => {
              setType(t);
              setVisible(PAGE);
            }}
            options={(['all', 'expense', 'income', 'transfer'] as const).map((t) => ({ value: t, label: t === 'all' ? 'All' : TYPE_LABEL[t] }))}
          />
          {currencies.length > 1 && (
            <SegmentedControl
              ariaLabel="Filter by currency"
              size="xs"
              value={ledgerCurrency}
              onChange={(c) => {
                setLedgerCurrency(c);
                setVisible(PAGE);
              }}
              options={(['all', ...currencies] as string[]).map((c) => ({ value: c, label: c === 'all' ? 'All currencies' : c }))}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-rule px-5 py-2.5">
          <label className="flex items-center gap-1.5 text-[12px] text-faint">
            From
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setVisible(PAGE);
              }}
              aria-label="From date"
              className="rounded-md border border-rule bg-paper px-2 py-1 text-[12.5px] outline-none focus:border-brand"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[12px] text-faint">
            To
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setVisible(PAGE);
              }}
              aria-label="To date"
              className="rounded-md border border-rule bg-paper px-2 py-1 text-[12.5px] outline-none focus:border-brand"
            />
          </label>
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="text-[12px] text-faint hover:text-brand"
            >
              Clear dates
            </button>
          )}
          <button
            type="button"
            onClick={() => setMoreFiltersOpen((v) => !v)}
            aria-expanded={moreFiltersOpen}
            className={`text-[12px] ${moreFiltersActive ? 'text-brand' : 'text-faint hover:text-brand'}`}
          >
            {moreFiltersOpen ? 'Fewer filters' : moreFiltersActive ? 'More filters (active)' : 'More filters'}
          </button>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportCsv}
              className="btn-glass rounded-full px-3 py-1.5 text-[12px]"
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => setPdfOpen(true)}
              className="btn-glass rounded-full px-3 py-1.5 text-[12px]"
            >
              Export PDF…
            </button>
          </div>
        </div>

        {moreFiltersOpen && (
          <div className="flex flex-wrap items-center gap-2 border-b border-rule bg-paper px-5 py-2.5">
            <label className="flex items-center gap-1.5 text-[12px] text-faint">
              Account
              <select
                value={accountFilter}
                onChange={(e) => {
                  setAccountFilter(e.target.value);
                  setVisible(PAGE);
                }}
                aria-label="Filter by account"
                className="rounded-md border border-rule bg-raised px-2 py-1 text-[12.5px] outline-none focus:border-brand"
              >
                <option value="all">All accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[12px] text-faint">
              Category
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setVisible(PAGE);
                }}
                aria-label="Filter by category or income source"
                className="rounded-md border border-rule bg-raised px-2 py-1 text-[12.5px] outline-none focus:border-brand"
              >
                <option value="all">All categories</option>
                {categoryOptions.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[12px] text-faint">
              Min
              <input
                type="text"
                inputMode="decimal"
                value={minAmount}
                onChange={(e) => {
                  setMinAmount(e.target.value);
                  setVisible(PAGE);
                }}
                placeholder="0.00"
                aria-label="Minimum amount"
                className="w-20 rounded-md border border-rule bg-raised px-2 py-1 text-[12.5px] outline-none focus:border-brand"
              />
            </label>
            <label className="flex items-center gap-1.5 text-[12px] text-faint">
              Max
              <input
                type="text"
                inputMode="decimal"
                value={maxAmount}
                onChange={(e) => {
                  setMaxAmount(e.target.value);
                  setVisible(PAGE);
                }}
                placeholder="Any"
                aria-label="Maximum amount"
                className="w-20 rounded-md border border-rule bg-raised px-2 py-1 text-[12.5px] outline-none focus:border-brand"
              />
            </label>
            {moreFiltersActive && (
              <button type="button" onClick={clearMoreFilters} className="text-[12px] text-faint hover:text-brand">
                Clear
              </button>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <EmptyRow>
              {describeCriteria() ? `Nothing matches ${describeCriteria()}.` : 'Nothing logged yet.'}
            </EmptyRow>
          ) : (
            <ul className="space-y-0.5 px-3 py-2">
              {shown.map((e, i) => (
                <li
                  key={`${e.type}-${e.id}`}
                  className="stagger-in group flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-raised/40"
                  style={{ ['--i' as string]: Math.min(i, 18) }}
                >
                  <span className="relative shrink-0" aria-hidden="true">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-rule"
                      style={{ background: `color-mix(in srgb, ${e.color} 18%, transparent)`, color: e.color }}
                    >
                      <e.icon size={16} strokeWidth={1.9} />
                    </span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13.5px] font-medium text-ink" title={e.name}>{e.name}</span>
                      <KindBadge kind={e.kind} reversed={e.reversed} fallbackClass={TYPE_BADGE[e.type]} />
                      {loanLinks?.get(`${TYPE_TABLE[e.type]}:${e.id}`) && (
                        <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 truncate rounded-full bg-brand-soft px-1.5 py-px text-[10.5px] text-brand" title={`Payment on ${loanLinks.get(`${TYPE_TABLE[e.type]}:${e.id}`)}`}>
                          <Link2 size={10} aria-hidden="true" /> {loanLinks.get(`${TYPE_TABLE[e.type]}:${e.id}`)}
                        </span>
                      )}
                      {investmentLinks?.get(`${TYPE_TABLE[e.type]}:${e.id}`) && (
                        <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 truncate rounded-full bg-under-soft px-1.5 py-px text-[10.5px] text-under" title={`Investment: ${investmentLinks.get(`${TYPE_TABLE[e.type]}:${e.id}`)}`}>
                          <TrendingUp size={10} aria-hidden="true" /> {investmentLinks.get(`${TYPE_TABLE[e.type]}:${e.id}`)}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11.5px] text-faint" title={[e.date, e.detail, e.account, e.note].filter(Boolean).join(' · ')}>
                      {[e.date, e.detail, e.account, e.note].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <span className={`num shrink-0 text-[13.5px] font-semibold ${e.type === 'income' ? 'text-under' : e.type === 'transfer' ? 'text-brand-2' : 'text-ink'}`}>
                    {hideBalances ? HIDDEN_AMOUNT : money(e)}
                  </span>
                  <button type="button" onClick={() => edit(e)} aria-label={`Edit ${e.name}`} className="reveal shrink-0 rounded-lg p-2 -m-1 text-faint hover:text-brand">
                    <EditIcon />
                  </button>
                  <button type="button" onClick={() => void remove(e)} aria-label={`Delete ${e.name}`} className="reveal shrink-0 rounded-lg p-2 -m-1 text-[14px] text-faint hover:text-over">
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-rule px-5 py-3 text-[12px] text-faint">
          <span>
            {shown.length} of {filtered.length} shown
            {filtered.length !== all.length ? ` (${all.length} total)` : ''}
          </span>
          {visible < filtered.length && (
            <button
              type="button"
              onClick={() => setVisible((v) => v + PAGE)}
              className="btn-glass press rounded-full px-3.5 py-1.5"
            >
              Show more
            </button>
          )}
        </div>
        {pdfOpen && (
          <Suspense fallback={null}>
            <ExportPdfDialog
              initialMonth={month}
              initialCurrency={ledgerCurrency !== 'all' ? ledgerCurrency : currency}
              hideBalances={!!hideBalances}
              userLabel={userLabel}
              filter={
                describeCriteria()
                  ? { keys: new Set(filtered.map((e) => `${TYPE_TABLE[e.type]}:${e.id}`)), label: describeCriteria(), count: filtered.length }
                  : null
              }
              onClose={() => setPdfOpen(false)}
            />
          </Suspense>
        )}
      </>
      )}
    </Sheet>
  );
}
