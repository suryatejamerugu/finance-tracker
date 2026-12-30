import { useMemo, useRef, useState, type ComponentType } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  ChartNoAxesCombined,
  ClipboardCheck,
  HandCoins,
  CreditCard,
  History,
  Landmark,
  LayoutGrid,
  LineChart,
  PieChart,
  Repeat,
  Scale,
  Search,
  Shapes,
  Target,
  Orbit,
  SlidersHorizontal,
  Wallet,
  type LucideProps,
} from 'lucide-react';
import { db, DEFAULT_SETTINGS } from '../lib/db';
import { dispatchCommand, type Command } from '../lib/commands';
import { navigate } from '../lib/router';
import { searchAll, type SearchHit, type SearchKind } from '../lib/search';
import { formatMoney, shortDate } from '../lib/money';
import { iconFor } from '../lib/icons';
import { Sheet } from './Sheet';

interface Item {
  id: string;
  label: string;
  detail?: string;
  /** Extra words that should match (synonyms). */
  keywords?: string;
  icon: ComponentType<LucideProps>;
  color?: string | null;
  right?: string;
  run: () => void;
}

interface Group {
  title: string;
  items: Item[];
}

const go = (cmd: Command) => () => dispatchCommand(cmd);
const to = (href: string) => () => void navigate(href);

const NAVIGATION: Item[] = [
  { id: 'nav-overview', label: 'Overview', keywords: 'home dashboard', icon: LayoutGrid, run: go({ type: 'section', id: 'overview' }) },
  { id: 'nav-activity', label: 'Recent activity', keywords: 'transactions recent', icon: ArrowLeftRight, run: go({ type: 'section', id: 'activity' }) },
  { id: 'nav-budget', label: 'Budget', keywords: 'categories limits', icon: PieChart, run: go({ type: 'section', id: 'budget' }) },
  { id: 'nav-wallet', label: 'Wallet', keywords: 'accounts cards balances', icon: Wallet, run: go({ type: 'section', id: 'wallet' }) },
  { id: 'nav-investments', label: 'Investments', keywords: 'invest stocks crypto mutual fund sip 401k ira brokerage platform', icon: ChartNoAxesCombined, run: go({ type: 'investment', action: 'all' }) },
  { id: 'nav-loans', label: 'Loans', keywords: 'debt mortgage student emi repayments', icon: HandCoins, run: go({ type: 'loan', action: 'all' }) },
  { id: 'nav-goals', label: 'Savings goals', keywords: 'targets', icon: Target, run: go({ type: 'section', id: 'goals' }) },
  { id: 'nav-orbit', label: 'Financial Orbit', keywords: '3d month glance', icon: Orbit, run: go({ type: 'section', id: 'orbit' }) },
  { id: 'nav-breakdown', label: 'Spending breakdown', keywords: 'donut chart categories', icon: PieChart, run: go({ type: 'section', id: 'breakdown' }) },
  { id: 'nav-customize', label: 'Customize dashboard', keywords: 'layout reorder hide show sections preset arrange', icon: SlidersHorizontal, run: go({ type: 'customize' }) },
  { id: 'nav-bills', label: 'Upcoming payments', keywords: 'bills recurring cash flow due overdue', icon: CalendarClock, run: go({ type: 'section', id: 'bills' }) },
  { id: 'nav-history', label: 'Full history', keywords: 'ledger all transactions search export pdf csv', icon: History, run: go({ type: 'history' }) },
  { id: 'nav-reports', label: 'Reports', keywords: 'charts trends', icon: LineChart, run: to('/reports') },
  { id: 'nav-review', label: 'Monthly review', keywords: 'summary month report', icon: ClipboardCheck, run: to('/review') },
  { id: 'nav-guide', label: 'Guide', keywords: 'help about privacy', icon: BookOpen, run: to('/about') },
];

const CREATE: Item[] = [
  { id: 'new-expense', label: 'New expense', keywords: 'add spend purchase', icon: ArrowUpRight, run: go({ type: 'add', kind: 'expense' }) },
  { id: 'new-income', label: 'New income', keywords: 'add salary paycheck', icon: ArrowDownLeft, run: go({ type: 'add', kind: 'income' }) },
  { id: 'new-transfer', label: 'New transfer', keywords: 'move money', icon: ArrowLeftRight, run: go({ type: 'add', kind: 'transfer' }) },
  { id: 'new-card-payment', label: 'Pay a credit card', keywords: 'card payment bill', icon: CreditCard, run: go({ type: 'add', kind: 'transfer' }) },
  { id: 'new-loan', label: 'New loan', keywords: 'add debt mortgage student emi', icon: HandCoins, run: go({ type: 'loan', action: 'new' }) },
  { id: 'loan-payment', label: 'Log a loan payment', keywords: 'emi repayment installment', icon: HandCoins, run: go({ type: 'loan', action: 'pay' }) },
  { id: 'log-investment', label: 'Log an investment', keywords: 'invest buy deposit sip contribution stocks crypto', icon: ChartNoAxesCombined, run: go({ type: 'investment', action: 'log' }) },
  { id: 'investment-withdrawal', label: 'Record an investment withdrawal', keywords: 'sell redeem withdraw investment', icon: ChartNoAxesCombined, run: go({ type: 'investment', action: 'withdraw' }) },
  { id: 'investment-historical', label: 'Add a past investment', keywords: 'historical backfill old investment', icon: ChartNoAxesCombined, run: go({ type: 'investment', action: 'historical' }) },
  { id: 'investment-link', label: 'Link transactions to investments', keywords: 'link past investment transactions', icon: ChartNoAxesCombined, run: go({ type: 'investment', action: 'link' }) },
  { id: 'new-platform', label: 'New investment platform', keywords: 'add brokerage exchange 401k platform', icon: ChartNoAxesCombined, run: go({ type: 'investment', action: 'platform' }) },
  { id: 'new-goal', label: 'New savings goal', keywords: 'add target', icon: Target, run: go({ type: 'new-goal' }) },
  { id: 'new-recurring', label: 'New recurring entry', keywords: 'add bill subscription repeating', icon: Repeat, run: go({ type: 'new-recurring' }) },
  { id: 'new-account', label: 'New account', keywords: 'add bank card wallet', icon: Landmark, run: go({ type: 'add', kind: 'account' }) },
  { id: 'new-category', label: 'New category', keywords: 'add budget', icon: Shapes, run: go({ type: 'categories' }) },
  { id: 'reconcile', label: 'Reconcile an account', keywords: 'balance statement check match', icon: Scale, run: go({ type: 'reconcile' }) },
];

const GROUP_TITLES: Record<SearchKind, string> = {
  transaction: 'Transactions',
  account: 'Accounts and cards',
  category: 'Categories',
  source: 'Income sources',
  recurring: 'Recurring',
  goal: 'Savings goals',
};

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Ctrl/Cmd+K: search everything and jump or create from one box. All
 * searching happens on this device. With balances hidden, no amounts or
 * notes appear in results and transactions need at least two characters.
 */
export function CommandPalette({ hideBalances, onClose }: { hideBalances: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const data = useLiveQuery(async () => {
    const [accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries, savingsGoals, loans, settings] = await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
      db.incomeCategories.toArray(),
      db.expenses.toArray(),
      db.incomes.toArray(),
      db.transfers.toArray(),
      db.recurringEntries.toArray(),
      db.savingsGoals.toArray(),
      db.loans.toArray(),
      db.settings.get('settings'),
    ]);
    return { accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries, savingsGoals, loans, settings: settings ?? DEFAULT_SETTINGS };
  }, []);

  const groups: Group[] = useMemo(() => {
    const q = norm(query.trim());
    const words = q.split(/\s+/).filter(Boolean);
    const matchItem = (i: Item) => words.every((w) => norm(`${i.label} ${i.keywords ?? ''}`).includes(w));
    const out: Group[] = [];
    if (!data) return [{ title: 'Create', items: CREATE.filter(matchItem) }, { title: 'Go to', items: NAVIGATION.filter(matchItem) }];

    const locale = data.settings.locale;
    const hits = searchAll({ ...data, homeCurrency: data.settings.currency }, query, hideBalances, words.length ? 6 : 0);
    const money = (h: SearchHit) => (h.amount != null && h.currency ? formatMoney(h.amount, { currency: h.currency, locale }) : undefined);

    // Card payments get a one-step action per card.
    const cards = data.accounts.filter((a) => !a.deleted && a.type === 'credit_card' && words.length > 0 && words.every((w) => norm(`pay ${a.name} card payment`).includes(w)));
    const loanByAccount = new Map(data.loans.filter((l) => !l.deleted).map((l) => [l.accountId, l]));
    const payableLoans = data.accounts.filter((a) => !a.deleted && loanByAccount.has(a.id) && words.length > 0 && words.every((w) => norm(`pay ${a.name} loan payment emi`).includes(w)));
    const create = [
      ...CREATE.filter(matchItem),
      ...cards.map((a) => ({ id: `pay-${a.id}`, label: `Pay ${a.name}`, detail: 'Card payment', icon: CreditCard, color: a.color, run: go({ type: 'add', kind: 'transfer', toAccountId: a.id }) })),
      ...payableLoans.map((a) => ({ id: `payloan-${a.id}`, label: `Pay ${a.name}`, detail: 'Loan payment', icon: HandCoins, color: a.color, run: go({ type: 'loan', action: 'pay', loanId: loanByAccount.get(a.id)!.id }) })),
    ];

    const toItem = (h: SearchHit): Item => {
      const Icon = h.icon ? iconFor(h.icon) : Search;
      const base = { id: `${h.kind}-${h.id}`, label: h.title, icon: Icon, color: h.color };
      switch (h.kind) {
        case 'transaction':
          return {
            ...base,
            detail: `${h.date ? `${shortDate(h.date, locale)} · ` : ''}${h.detail}`,
            right: money(h),
            run: go({ type: 'edit', table: h.table!, id: h.id }),
          };
        case 'account': {
          const loan = loanByAccount.get(h.id);
          if (loan) return { ...base, detail: `${h.detail} · loan details`, run: go({ type: 'loan', action: 'open', loanId: loan.id }) };
          return {
            ...base,
            icon: h.icon ? iconFor(h.icon) : h.accountType === 'credit_card' ? CreditCard : Landmark,
            detail: h.detail,
            run: h.accountType === 'credit_card' ? go({ type: 'add', kind: 'transfer', toAccountId: h.id }) : go({ type: 'section', id: 'wallet' }),
            right: h.accountType === 'credit_card' ? 'Pay' : undefined,
          };
        }
        case 'category':
        case 'source':
          return { ...base, detail: `${h.detail} · show its transactions`, run: go({ type: 'history', query: h.title }) };
        case 'recurring':
          return { ...base, detail: h.detail, right: money(h), run: go({ type: 'section', id: 'bills' }) };
        case 'goal':
          return { ...base, detail: h.detail, run: go({ type: 'section', id: 'goals' }) };
      }
    };

    if (words.length === 0) {
      out.push({ title: 'Create', items: create });
      out.push({ title: 'Go to', items: NAVIGATION });
      return out;
    }
    // When the words name a command itself ("pay amex", "new expense"), it
    // comes first so Enter runs it. A keyword-only match ("salary" for New
    // income) stays below the matching transactions.
    const named = create.filter((i) => words.every((w) => norm(i.label).includes(w)));
    if (named.length) out.push({ title: 'Create', items: named });
    for (const kind of ['transaction', 'account', 'category', 'source', 'recurring', 'goal'] as SearchKind[]) {
      if (hits[kind].length) out.push({ title: GROUP_TITLES[kind], items: hits[kind].map(toItem) });
    }
    const rest = create.filter((i) => !named.includes(i));
    if (rest.length) out.push({ title: 'Create', items: rest });
    const nav = NAVIGATION.filter(matchItem);
    if (nav.length) out.push({ title: 'Go to', items: nav });
    if (hits.transaction.length === 0 && words.length > 0) {
      out.push({
        title: 'Search',
        items: [{ id: 'search-history', label: `Search full history for "${query.trim()}"`, icon: History, run: go({ type: 'history', query: query.trim() }) }],
      });
    }
    return out;
  }, [data, query, hideBalances]);

  const flat = groups.flatMap((g) => g.items);
  const current = Math.min(active, Math.max(0, flat.length - 1));
  const optionId = (i: number) => `cmd-opt-${i}`;
  const tooShort = hideBalances && query.trim().length === 1;

  return (
    <Sheet onClose={onClose} ariaLabel="Search and commands" surfaceClassName="flex w-full max-w-xl flex-col self-start mt-[8vh] max-h-[78dvh] overflow-hidden">
      {(close) => {
        const run = (item: Item | undefined) => {
          if (!item) return;
          close();
          // Let the dialog start closing before the page reacts.
          window.setTimeout(item.run, 0);
        };
        const move = (delta: number) => {
          if (!flat.length) return;
          const next = (current + delta + flat.length) % flat.length;
          setActive(next);
          document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
        };
        let index = -1;
        return (
          <>
            <div className="flex items-center gap-3 border-b border-rule px-4 py-3">
              <Search size={17} className="shrink-0 text-faint" aria-hidden="true" />
              <input
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    move(1);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    move(-1);
                  } else if (e.key === 'Home' && e.ctrlKey) {
                    e.preventDefault();
                    setActive(0);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    run(flat[current]);
                  }
                }}
                role="combobox"
                aria-expanded="true"
                aria-controls="cmd-list"
                aria-activedescendant={flat.length ? optionId(current) : undefined}
                aria-autocomplete="list"
                aria-label="Search transactions, accounts and commands"
                placeholder="Search or type a command"
                className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-faint"
              />
              <kbd className="hidden rounded-md border border-rule px-1.5 py-0.5 text-[10.5px] text-faint sm:block">Esc</kbd>
            </div>
            <div ref={listRef} id="cmd-list" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-2">
              {flat.length === 0 ? (
                <p className="px-3 py-8 text-center text-[13px] text-faint">
                  {tooShort ? 'Type at least two characters to search transactions.' : `No results for "${query.trim()}".`}
                </p>
              ) : (
                groups.map((g) => (
                  <div key={g.title} role="group" aria-label={g.title} className="mb-1">
                    <div className="eyebrow px-3 pb-1 pt-2">{g.title}</div>
                    {g.items.map((item) => {
                      index += 1;
                      const i = index;
                      const selected = i === current;
                      return (
                        <div
                          key={item.id}
                          id={optionId(i)}
                          role="option"
                          aria-selected={selected}
                          onMouseMove={() => active !== i && setActive(i)}
                          onClick={() => run(item)}
                          className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 ${selected ? 'bg-brand-soft text-ink' : 'text-muted'}`}
                        >
                          <item.icon size={16} className="shrink-0" style={{ color: item.color ?? 'var(--color-brand)' }} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13.5px] text-ink" title={item.label}>
                              {item.label}
                            </span>
                            {item.detail && <span className="block truncate text-[11.5px] text-faint">{item.detail}</span>}
                          </span>
                          {item.right && <span className="num shrink-0 text-[12.5px] text-muted">{item.right}</span>}
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-rule px-4 py-2 text-[11px] text-faint">
              <span>
                <kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> to move, <kbd className="font-sans">Enter</kbd> to open
              </span>
              <span>{hideBalances ? 'Amounts hidden' : 'Searches only this device'}</span>
            </div>
          </>
        );
      }}
    </Sheet>
  );
}

