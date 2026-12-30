import { useRef, useState, type ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_SETTINGS } from '../lib/db';
import {
  accountStatusesFrom,
  allocatedByAccount,
  availableCurrencies,
  balanceSheet,
  categoryStatusesFrom,
  goalAllocations,
  live,
  monthlySeries,
  monthSummaryFrom,
  spendingBreakdown,
  upcomingBills,
} from '../lib/selectors';
import { buildMovements } from '../lib/accounting';
import { currentMonth, formatMoney, shiftMonth, todayISO } from '../lib/money';
import { scrollToSection, useCommandHandler, useScrollSpy, type SectionId } from '../lib/commands';
import { AddModal, type AddKind, type EditingRow } from '../components/AddModal';
import { CategoriesModal } from '../components/CategoriesModal';
import { CategoryGallery } from '../components/CategoryGallery';
import { RecentActivity } from '../components/RecentActivity';
import { SpendDonut } from '../components/SpendDonut';
import { DigitalWallet } from '../components/DigitalWallet';
import { SavingsGoals } from '../components/SavingsGoals';
import { UpcomingBills } from '../components/UpcomingBills';
import { LedgerView } from '../components/LedgerView';
import { DemoDataBanner } from '../components/DemoDataBanner';
import { OverviewHeader } from '../components/overview/OverviewHeader';
import { AlertChip, BudgetTile, MetricTile, NetFlowHero, type Fmt } from '../components/overview/MetricTiles';
import { FinancialOrbit, type OrbitDatum } from '../components/orbit/FinancialOrbit';
import { LoansHub, type LoanRequest } from '../components/loans/LoansHub';
import { InvestmentsHub, type InvestmentRequest } from '../components/investments/InvestmentsHub';
import { investmentBudgetNotes, investmentEntryMap } from '../lib/investments';
import type { PageProps } from './registry';
import { normalizeLayout, packRows, SECTIONS, toggle, type LayoutRow, type SectionKey } from '../lib/dashboardLayout';
import { saveDashboardLayout } from '../lib/presentation';
import { DashboardCustomizer } from '../components/DashboardCustomizer';

const HISTORY_MONTHS = 6;

/** The scroll anchor (`sec-…`) and dock section (scroll-spy) of each dashboard section. */
const ANCHOR: Record<SectionKey, { id: SectionId | null; spy: SectionId }> = {
  overview: { id: null, spy: 'overview' },
  activity: { id: 'activity', spy: 'activity' },
  bills: { id: 'bills', spy: 'bills' },
  orbit: { id: 'orbit', spy: 'overview' },
  breakdown: { id: 'breakdown', spy: 'overview' },
  budget: { id: 'budget', spy: 'budget' },
  wallet: { id: 'wallet', spy: 'wallet' },
  investments: { id: 'investments', spy: 'investments' },
  loans: { id: 'loans', spy: 'loans' },
  goals: { id: 'goals', spy: 'goals' },
};
const KEY_OF_ANCHOR = new Map<SectionId, SectionKey>(
  (Object.entries(ANCHOR) as Array<[SectionKey, { id: SectionId | null }]>).filter(([, a]) => a.id).map(([k, a]) => [a.id as SectionId, k]),
);

/** The section a command opens, so a hidden or collapsed one can be shown first. */
function sectionOfCommand(cmd: Parameters<Parameters<typeof useCommandHandler>[0]>[0]): SectionKey | null {
  switch (cmd.type) {
    case 'section':
      return cmd.id === 'overview' ? 'overview' : (KEY_OF_ANCHOR.get(cmd.id) ?? null);
    case 'reconcile':
    case 'account':
      return 'wallet';
    case 'loan':
      return 'loans';
    case 'investment':
      return 'investments';
    case 'new-goal':
      return 'goals';
    case 'new-recurring':
      return 'bills';
    default:
      return null;
  }
}

/** One dashboard section: its anchor and scroll-spy hook, and the note shown when it is normally hidden or collapsed. */
function SectionFrame({
  k,
  index,
  note,
  className = '',
  children,
}: {
  k: SectionKey;
  index: number;
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const a = ANCHOR[k];
  return (
    <div
      id={a.id ? `sec-${a.id}` : undefined}
      data-section={a.spy}
      data-dashboard-section={k}
      className={`intro-rise flex min-w-0 scroll-mt-6 flex-col ${className}`}
      style={{ ['--i' as string]: index }}
    >
      {note}
      <div className="flex min-h-0 flex-1 flex-col [&>*]:flex-1">{children}</div>
    </div>
  );
}

/** A collapsed section: its name and one button to expand it. Its contents are not rendered. */
function CollapsedSection({ k, onExpand }: { k: SectionKey; onExpand: () => void }) {
  return (
    <section aria-labelledby={`collapsed-${k}`} className="spatial flex items-center justify-between gap-3 px-5 py-3.5">
      <h2 id={`collapsed-${k}`} className="truncate text-[15px] font-semibold text-ink">
        {SECTIONS[k].label}
      </h2>
      <button type="button" onClick={onExpand} aria-expanded={false} className="btn-glass press inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px]">
        <Maximize2 size={12} aria-hidden="true" /> Expand
      </button>
    </section>
  );
}

/**
 * The overview: an asymmetric bento grid ordered by what matters most —
 * net cash flow as the hero, income and spending beside it, budget
 * remaining under those, then the Financial Orbit and spending breakdown,
 * activity and bills, budgets, and the wallet and goals. On phones it
 * becomes one column (income and spending side by side) in the same order.
 *
 * All figures come from the same selectors as before; this page only
 * composes them. The floating dock talks to it through lib/commands.ts.
 */
export function Dashboard({ onChanged, userLabel, hideBalances }: PageProps) {
  const [month, setMonth] = useState(currentMonth());
  const [modal, setModal] = useState<{ kind: AddKind; editing?: EditingRow; toAccountId?: string } | null>(null);
  const [historyQuery, setHistoryQuery] = useState('');
  const [goalRequest, setGoalRequest] = useState(0);
  const [recurringRequest, setRecurringRequest] = useState(0);
  const [reconcileRequest, setReconcileRequest] = useState<{ accountId: string | null; n: number } | null>(null);
  const [loanRequest, setLoanRequest] = useState<{ req: LoanRequest; n: number } | null>(null);
  const [investmentRequest, setInvestmentRequest] = useState<{ req: InvestmentRequest; n: number } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [dismissedOverspent, setDismissedOverspent] = useState<string | null>(null);
  const [dismissedUnbudgeted, setDismissedUnbudgeted] = useState<string | null>(null);
  const [currencyLens, setCurrencyLens] = useState(() => localStorage.getItem('ft.currencyLens') ?? '');
  const [customizing, setCustomizing] = useState(false);
  const [walletFocus, setWalletFocus] = useState<{ accountId: string; n: number } | null>(null);
  // Sections shown for this visit although the saved layout hides or collapses them:
  // the dock, search menu and other cards can always reach every section.
  const [revealed, setRevealed] = useState<ReadonlySet<SectionKey>>(() => new Set());
  const layoutRef = useRef<ReturnType<typeof normalizeLayout> | null>(null);
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;

  /** Shows a hidden or collapsed section for this visit. True when it wasn't on screen yet. */
  function reveal(k: SectionKey): boolean {
    const l = layoutRef.current;
    if (revealedRef.current.has(k)) return false;
    // Before the layout has loaded, reveal anyway so a queued command still finds its section.
    if (l && !l.hidden.includes(k) && !l.collapsed.includes(k)) return false;
    revealedRef.current = new Set([...revealedRef.current, k]);
    setRevealed(revealedRef.current);
    return Boolean(l);
  }
  function goTo(id: SectionId) {
    const k = id === 'overview' ? 'overview' : KEY_OF_ANCHOR.get(id);
    if (k && reveal(k)) window.setTimeout(() => scrollToSection(id), 80);
    else scrollToSection(id);
  }

  useScrollSpy();
  useCommandHandler((cmd) => {
    const target = sectionOfCommand(cmd);
    const delayed = target ? reveal(target) : false;
    const scrollToSection = (id: SectionId) => (delayed ? window.setTimeout(() => goTo(id), 80) : goTo(id));
    if (cmd.type === 'customize') setCustomizing(true);
    else if (cmd.type === 'account') {
      setWalletFocus({ accountId: cmd.accountId, n: Date.now() });
      scrollToSection('wallet');
    } else if (cmd.type === 'add') setModal({ kind: cmd.kind, toAccountId: cmd.toAccountId });
    else if (cmd.type === 'categories') setCategoriesOpen(true);
    else if (cmd.type === 'history') {
      setHistoryQuery(cmd.query ?? '');
      setHistoryOpen(true);
    } else if (cmd.type === 'new-goal') {
      scrollToSection('goals');
      setGoalRequest((n) => n + 1);
    } else if (cmd.type === 'new-recurring') {
      scrollToSection('bills');
      setRecurringRequest((n) => n + 1);
    } else if (cmd.type === 'edit') {
      void db[cmd.table].get(cmd.id).then((row) => {
        if (row && !row.deleted) setModal({ kind: cmd.table === 'expenses' ? 'expense' : cmd.table === 'incomes' ? 'income' : 'transfer', editing: row });
      });
    } else if (cmd.type === 'reconcile') {
      scrollToSection('wallet');
      setReconcileRequest({ accountId: cmd.accountId ?? null, n: Date.now() });
    } else if (cmd.type === 'loan') {
      if (cmd.action === 'new' || cmd.action === 'all') scrollToSection('loans');
      const req: LoanRequest =
        cmd.action === 'open' && cmd.loanId ? { type: 'open', loanId: cmd.loanId } : cmd.action === 'pay' ? { type: 'pay', loanId: cmd.loanId, dueDate: cmd.dueDate } : cmd.action === 'all' ? { type: 'all' } : { type: 'new' };
      setLoanRequest({ req, n: Date.now() });
    } else if (cmd.type === 'investment') {
      if (cmd.action === 'all' || cmd.action === 'platform') scrollToSection('investments');
      const req: InvestmentRequest =
        cmd.action === 'log'
          ? { type: 'log', platformId: cmd.platformId, entryId: cmd.entryId, dueDate: cmd.dueDate }
          : cmd.action === 'historical'
            ? { type: 'historical', platformId: cmd.platformId }
            : cmd.action === 'withdraw'
              ? { type: 'withdraw', platformId: cmd.platformId }
              : cmd.action === 'link'
                ? { type: 'link', platformId: cmd.platformId }
                : cmd.action === 'platform'
                  ? { type: 'platform' }
                  : { type: 'open', platformId: cmd.platformId };
      setInvestmentRequest({ req, n: Date.now() });
    } else if (cmd.type === 'section') scrollToSection(cmd.id);
  });

  function setLens(c: string) {
    setCurrencyLens(c);
    localStorage.setItem('ft.currencyLens', c);
  }

  const data = useLiveQuery(async () => {
    const [
      accounts,
      categories,
      incomeCategories,
      expenses,
      incomes,
      transfers,
      savingsGoals,
      recurringEntries,
      loans,
      loanEvents,
      investmentPlatforms,
      investmentTypes,
      investmentActivities,
      investmentAssets,
      settings,
    ] = await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
      db.incomeCategories.toArray(),
      db.expenses.toArray(),
      db.incomes.toArray(),
      db.transfers.toArray(),
      db.savingsGoals.toArray(),
      db.recurringEntries.toArray(),
      db.loans.toArray(),
      db.loanEvents.toArray(),
      // In the order you set (a row missing `order` still loads, last).
      db.investmentPlatforms.toArray().then((r) => r.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))),
      db.investmentTypes.toArray(),
      db.investmentActivities.toArray(),
      db.investmentAssets.toArray(),
      db.settings.get('settings'),
    ]);
    return {
      accounts,
      categories,
      incomeCategories,
      expenses,
      incomes,
      transfers,
      savingsGoals,
      recurringEntries,
      loans,
      loanEvents,
      investmentPlatforms,
      investmentTypes,
      investmentActivities,
      investmentAssets,
      settings: settings ?? DEFAULT_SETTINGS,
    };
  }, []);

  if (!data) {
    return (
      <div className="mx-auto grid max-w-[1440px] grid-cols-2 gap-4 px-4 pt-6 sm:px-6 lg:grid-cols-12 lg:px-8" aria-busy="true" aria-label="Loading">
        <div className="skeleton col-span-2 h-60 lg:col-span-6" />
        <div className="skeleton h-40 lg:col-span-3" />
        <div className="skeleton h-40 lg:col-span-3" />
      </div>
    );
  }

  const { settings } = data;
  const { locale } = settings;
  const liveCategories = live(data.categories).sort((a, b) => a.order - b.order);
  const liveAccounts = live(data.accounts).sort((a, b) => a.order - b.order);
  const liveIncomeCategories = live(data.incomeCategories).sort((a, b) => a.order - b.order);
  const liveSavingsGoals = live(data.savingsGoals).sort((a, b) => a.order - b.order);
  const bills = upcomingBills(data.recurringEntries, data.expenses, data.incomes, todayISO(), data.transfers, data.investmentActivities);
  const investmentForEntry = investmentEntryMap(data.recurringEntries, data.investmentPlatforms);

  const currencies = availableCurrencies(data.accounts, settings.currency);
  const currency = currencies.includes(currencyLens) ? currencyLens : settings.currency;

  // One classification pass; every figure below is read from it (lib/accounting.ts).
  const movements = buildMovements(data, settings.currency);
  const categoryStatuses = categoryStatusesFrom(data.categories, movements, month, currency);
  const accountStatuses = accountStatusesFrom(data.accounts, movements);
  const summary = monthSummaryFrom(categoryStatuses, movements, month, currency);
  const breakdown = spendingBreakdown(data.categories, movements, month, currency);

  const isEmpty = data.expenses.length === 0 && data.incomes.length === 0 && data.transfers.length === 0;
  const allocations = goalAllocations(liveSavingsGoals, accountStatuses);
  const goalsByAccount = allocatedByAccount(liveSavingsGoals, allocations);

  // Real history for the sparklines — the six months ending at the one being viewed.
  const incomeHistory = monthlySeries(movements, month, HISTORY_MONTHS, currency, 'income');
  const spendHistory = monthlySeries(movements, month, HISTORY_MONTHS, currency, 'spending');
  const netHistory = incomeHistory.map((v, i) => v - spendHistory[i]);

  const sheet = balanceSheet(accountStatuses, currency);
  const budgetNotes = investmentBudgetNotes(data, categoryStatuses, month, currency, (c) => formatMoney(c, { currency, locale }));
  const savedTowardGoals = liveSavingsGoals
    .filter((g) => g.currency === currency)
    .reduce((t, g) => t + (g.accountId ? (allocations.get(g.id) ?? 0) : g.savedAmount), 0);
  const orbitData: OrbitDatum[] = [
    { key: 'income', label: 'Income', value: summary.income, section: 'activity', caption: 'this month' },
    { key: 'spending', label: 'Spending', value: summary.spent, section: 'budget', caption: 'this month' },
    { key: 'savings', label: 'Savings', value: savedTowardGoals, section: 'goals', caption: 'toward goals' },
    { key: 'accounts', label: 'Accounts', value: sheet.assets, section: 'wallet', caption: 'in accounts' },
    { key: 'debt', label: 'Debt', value: sheet.debt, section: sheet.loans > sheet.cards ? 'loans' : 'wallet', caption: sheet.loans > 0 && sheet.cards > 0 ? 'cards and loans' : sheet.loans > 0 ? 'on loans' : 'owed' },
  ];

  const fmt: Fmt = { currency, locale, hidden: hideBalances };
  const reviewBudgets = () => goTo('budget');
  const overspentKey = `${month}:${summary.overspent}`;
  const unbudgetedKey = `${month}:${summary.unbudgeted}`;

  const layout = normalizeLayout(settings.dashboard);
  layoutRef.current = layout;
  const shownLayout = { order: layout.order, hidden: layout.hidden.filter((k) => !revealed.has(k)) };
  const collapsedNow = new Set(layout.collapsed.filter((k) => !revealed.has(k)));
  const rows = packRows(shownLayout);

  const persist = (next: Partial<typeof layout>) => void saveDashboardLayout({ ...layout, ...next });
  const forget = (k: SectionKey) => setRevealed((r) => new Set([...r].filter((x) => x !== k)));
  /** The note over a section that is normally hidden or collapsed but was opened from the dock or another card. */
  const revealNote = (k: SectionKey) => {
    const wasHidden = layout.hidden.includes(k) && revealed.has(k);
    const wasCollapsed = layout.collapsed.includes(k) && revealed.has(k);
    if (!wasHidden && !wasCollapsed) return undefined;
    return (
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-rule px-3.5 py-2 text-[12px] text-faint">
        <span>{wasHidden ? 'Hidden on your dashboard. Shown for now.' : 'Collapsed on your dashboard. Expanded for now.'}</span>
        <span className="flex gap-1.5">
          <button
            type="button"
            className="btn-glass press rounded-full px-3 py-1 text-[11.5px]"
            onClick={() => persist(wasHidden ? { hidden: toggle(layout.hidden, k, false) } : { collapsed: toggle(layout.collapsed, k, false) })}
          >
            {wasHidden ? 'Keep it on the dashboard' : 'Keep it expanded'}
          </button>
          <button type="button" className="rounded-full px-3 py-1 text-[11.5px] hover:text-ink" onClick={() => forget(k)}>
            {wasHidden ? 'Hide again' : 'Collapse again'}
          </button>
        </span>
      </div>
    );
  };

  const overviewSection = (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-6 lg:grid-cols-12">
      <NetFlowHero summary={summary} netHistory={netHistory} month={month} fmt={fmt} className="col-span-2 md:col-span-6 lg:col-span-6 lg:row-span-2" />
      <MetricTile kind="income" value={summary.income} previous={summary.incomePrev} history={incomeHistory} fmt={fmt} index={1} className="col-span-1 md:col-span-3 lg:col-span-3" />
      <MetricTile kind="spending" value={summary.spent} previous={summary.spentPrev} history={spendHistory} fmt={fmt} index={2} className="col-span-1 md:col-span-3 lg:col-span-3" />
      <BudgetTile summary={summary} month={month} fmt={fmt} onReview={reviewBudgets} className="col-span-2 md:col-span-6 lg:col-span-6" />
    </div>
  );

  const body: Record<SectionKey, () => ReactNode> = {
    overview: () => overviewSection,
    orbit: () => <FinancialOrbit data={orbitData} fmt={fmt} onNavigate={goTo} />,
    breakdown: () => <SpendDonut breakdown={breakdown} currency={currency} settings={settings} hideBalances={hideBalances} />,
    activity: () => (
      <RecentActivity
        expenses={data.expenses}
        incomes={data.incomes}
        transfers={data.transfers}
        categories={liveCategories}
        accounts={liveAccounts}
        incomeCategories={liveIncomeCategories}
        currency={currency}
        homeCurrency={settings.currency}
        settings={settings}
        onChanged={onChanged}
        onEdit={(kind, row) => setModal({ kind, editing: row })}
        onViewAll={() => setHistoryOpen(true)}
        hideBalances={hideBalances}
        loanLinks={loanLinkIds(data)}
        investmentLinks={investmentLinkIds(data)}
      />
    ),
    bills: () => (
      <UpcomingBills
        bills={bills}
        categories={liveCategories}
        accounts={liveAccounts}
        incomeCategories={liveIncomeCategories}
        settings={settings}
        onChanged={onChanged}
        compact
        hideBalances={hideBalances}
        createRequest={recurringRequest}
        loanIdForEntry={new Map(data.loans.filter((l) => !l.deleted && l.recurringId).map((l) => [l.recurringId as string, l.id]))}
        investmentForEntry={investmentForEntry}
        flow={{
          entries: data.recurringEntries,
          expenses: data.expenses,
          incomes: data.incomes,
          transfers: data.transfers,
          investmentActivities: data.investmentActivities,
          balances: new Map(accountStatuses.map((s) => [s.account.id, s.balance])),
        }}
      />
    ),
    budget: () => (
      <CategoryGallery
        statuses={categoryStatuses}
        currency={currency}
        settings={settings}
        incomeCategories={liveIncomeCategories}
        onChanged={onChanged}
        hideBalances={hideBalances}
        notes={budgetNotes}
      />
    ),
    wallet: () => (
      <DigitalWallet
        statuses={accountStatuses}
        expenses={data.expenses}
        incomes={data.incomes}
        transfers={data.transfers}
        settings={settings}
        goalsByAccount={goalsByAccount}
        onChanged={onChanged}
        hideBalances={hideBalances}
        reconcileRequest={reconcileRequest}
        focusRequest={walletFocus}
      />
    ),
    investments: () => <InvestmentsHub data={data} month={month} hideBalances={hideBalances} defaultCurrency={currency} onChanged={onChanged} request={investmentRequest} />,
    loans: () => <LoansHub data={data} hideBalances={hideBalances} defaultCurrency={currency} onChanged={onChanged} request={loanRequest} />,
    goals: () => (
      <SavingsGoals
        goals={liveSavingsGoals}
        settings={settings}
        defaultCurrency={currency}
        accounts={liveAccounts}
        allocations={allocations}
        onChanged={onChanged}
        compact
        hideBalances={hideBalances}
        createRequest={goalRequest}
      />
    ),
  };

  let index = 0;
  const section = (k: SectionKey, className = '') => (
    <SectionFrame key={k} k={k} index={index++} note={revealNote(k)} className={className}>
      {collapsedNow.has(k) ? <CollapsedSection k={k} onExpand={() => persist({ collapsed: toggle(layout.collapsed, k, false) })} /> : body[k]()}
    </SectionFrame>
  );
  const SIDE_COLS: Record<number, string> = { 1: '', 2: 'md:grid-cols-2', 3: 'md:grid-cols-2 lg:grid-cols-3' };
  const renderRow = (row: LayoutRow, i: number) => {
    if (row.kind === 'full') return section(row.key);
    if (!row.main) {
      return (
        <div key={`row-${i}`} data-layout-row="side" className={`grid items-start gap-3 sm:gap-4 ${SIDE_COLS[Math.min(3, row.side.length)]}`}>
          {row.side.map((k) => section(k))}
        </div>
      );
    }
    if (!row.side.length) return section(row.main);
    const stacked = row.side.length > 1;
    const main = section(row.main, 'lg:col-span-7 lg:col-start-1 lg:row-start-1');
    const side = (
      <div key={`side-${i}`} className={`grid min-w-0 content-start gap-3 sm:gap-4 lg:col-span-5 lg:col-start-8 lg:row-start-1 ${stacked ? 'md:grid-cols-2 lg:grid-cols-1' : ''}`}>
        {row.side.map((k) => section(k))}
      </div>
    );
    return (
      <div key={`row-${i}`} data-layout-row="pair" className={`grid gap-3 sm:gap-4 lg:grid-cols-12 ${stacked ? 'items-start' : ''}`}>
        {row.sideFirst ? [side, main] : [main, side]}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8">
      <OverviewHeader
        month={month}
        onShiftMonth={(d) => setMonth((m) => shiftMonth(m, d))}
        locale={locale}
        currencies={currencies}
        currency={currency}
        onCurrency={setLens}
        onAdd={(kind) => setModal({ kind })}
        onCategories={() => setCategoriesOpen(true)}
        onHistory={() => setHistoryOpen(true)}
        onCustomize={() => setCustomizing(true)}
      />

      {isEmpty && (
        <DemoDataBanner />
      )}

      {(summary.overspent > 0 && dismissedOverspent !== overspentKey) || (summary.unbudgeted > 0 && dismissedUnbudgeted !== unbudgetedKey) ? (
        <div className="mb-4 grid gap-2 lg:grid-cols-2">
          {summary.overspent > 0 && dismissedOverspent !== overspentKey && (
            <AlertChip tone="over" onAction={reviewBudgets} actionLabel="Review budgets" onDismiss={() => setDismissedOverspent(overspentKey)}>
              {summary.overspent} {summary.overspent === 1 ? 'category is' : 'categories are'} over budget this month.
            </AlertChip>
          )}
          {summary.unbudgeted > 0 && dismissedUnbudgeted !== unbudgetedKey && (
            <AlertChip tone="amber" onAction={reviewBudgets} actionLabel="Review budgets" onDismiss={() => setDismissedUnbudgeted(unbudgetedKey)}>
              {summary.unbudgeted} {summary.unbudgeted === 1 ? 'category has' : 'categories have'} spending but no budget set.
            </AlertChip>
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 sm:gap-4" data-testid="dashboard-sections">
        {rows.map(renderRow)}
      </div>

      {customizing && <DashboardCustomizer layout={layout} onClose={() => setCustomizing(false)} />}

      {modal && (
        <AddModal
          kind={modal.kind}
          categories={liveCategories}
          accounts={liveAccounts}
          incomeCategories={liveIncomeCategories}
          currency={currency}
          editing={modal.editing ?? null}
          presetToAccountId={modal.toAccountId}
          balances={new Map(accountStatuses.map((st) => [st.account.id, st.balance]))}
          recentExpenses={live(data.expenses).sort((a, b) => b.date.localeCompare(a.date))}
          loanData={data}
          investData={data}
          onClose={() => setModal(null)}
          onSaved={onChanged}
        />
      )}

      {categoriesOpen && (
        <CategoriesModal
          categories={liveCategories}
          incomeCategories={liveIncomeCategories}
          currency={currency}
          onChanged={onChanged}
          onClose={() => setCategoriesOpen(false)}
        />
      )}

      {historyOpen && (
        <LedgerView
          expenses={data.expenses}
          incomes={data.incomes}
          transfers={data.transfers}
          categories={data.categories}
          accounts={data.accounts}
          incomeCategories={data.incomeCategories}
          currency={currency}
          homeCurrency={settings.currency}
          settings={settings}
          month={month}
          initialQuery={historyQuery}
          userLabel={userLabel}
          onChanged={onChanged}
          onClose={() => setHistoryOpen(false)}
          onEdit={(kind, row) => setModal({ kind, editing: row })}
          hideBalances={hideBalances}
          loanLinks={loanLinkNames(data)}
          investmentActivities={data.investmentActivities}
          investmentLinks={investmentLinkNames(data)}
        />
      )}
    </div>
  );
}

/** Transaction ("table:id") → the investment platform it belongs to (created or linked), for the transaction list. */
function investmentLinkNames(data: { investmentPlatforms: Array<{ id: string; name: string; deleted: boolean }>; investmentActivities: Array<{ deleted: boolean; platformId: string; txTable?: string | null; txId?: string | null; feeTxId?: string | null }> }): Map<string, string> {
  const names = new Map(data.investmentPlatforms.filter((p) => !p.deleted).map((p) => [p.id, p.name]));
  const out = new Map<string, string>();
  for (const a of data.investmentActivities) {
    if (a.deleted || !names.has(a.platformId)) continue;
    if (a.txTable && a.txId) out.set(`${a.txTable}:${a.txId}`, names.get(a.platformId) as string);
    if (a.feeTxId) out.set(`expenses:${a.feeTxId}`, names.get(a.platformId) as string);
  }
  return out;
}

/** Linked transaction ("table:id") → the loan it is a payment on, for the transaction list. */
function loanLinkNames(data: { accounts: Array<{ id: string; name: string }>; loans: Array<{ id: string; accountId: string; deleted: boolean }>; loanEvents: Array<{ type: string; deleted: boolean; loanId: string; txTable?: string; txId?: string }> }): Map<string, string> {
  const loans = new Map(data.loans.filter((l) => !l.deleted).map((l) => [l.id, data.accounts.find((a) => a.id === l.accountId)?.name ?? 'Loan']));
  const out = new Map<string, string>();
  for (const e of data.loanEvents) if (!e.deleted && e.type === 'link' && e.txTable && e.txId && loans.has(e.loanId)) out.set(`${e.txTable}:${e.txId}`, loans.get(e.loanId) as string);
  return out;
}

/** Transaction ("table:id") → the loan it is linked to or paid into, for the activity card's shortcuts. */
function loanLinkIds(data: { loans: Array<{ id: string; accountId: string; deleted: boolean }>; loanEvents: Array<{ type: string; deleted: boolean; loanId: string; txTable?: string; txId?: string }>; transfers: Array<{ id: string; toAccountId: string | null; deleted: boolean }> }): Map<string, string> {
  const live = data.loans.filter((l) => !l.deleted);
  const byAccount = new Map(live.map((l) => [l.accountId, l.id]));
  const ids = new Set(live.map((l) => l.id));
  const out = new Map<string, string>();
  for (const t of data.transfers) if (!t.deleted && t.toAccountId && byAccount.has(t.toAccountId)) out.set(`transfers:${t.id}`, byAccount.get(t.toAccountId) as string);
  for (const e of data.loanEvents) if (!e.deleted && e.type === 'link' && e.txTable && e.txId && ids.has(e.loanId)) out.set(`${e.txTable}:${e.txId}`, e.loanId);
  return out;
}

/** Transaction ("table:id") → the investment platform it was recorded on or linked to. */
function investmentLinkIds(data: { investmentPlatforms: Array<{ id: string; deleted: boolean }>; investmentActivities: Array<{ deleted: boolean; platformId: string; txTable?: string | null; txId?: string | null; feeTxId?: string | null }> }): Map<string, string> {
  const ids = new Set(data.investmentPlatforms.filter((p) => !p.deleted).map((p) => p.id));
  const out = new Map<string, string>();
  for (const a of data.investmentActivities) {
    if (a.deleted || !ids.has(a.platformId)) continue;
    if (a.txTable && a.txId) out.set(`${a.txTable}:${a.txId}`, a.platformId);
    if (a.feeTxId) out.set(`expenses:${a.feeTxId}`, a.platformId);
  }
  return out;
}
