import type {
  Account,
  AccountStatus,
  Category,
  CategoryStatus,
  Cents,
  Expense,
  ISODate,
  Income,
  ISOMonth,
  RecurringEntry,
  SavingsGoal,
  Transfer,
} from '../types';
import type { IncomeCategory, InvestmentActivity } from '../types';
import { monthOf, shiftMonth, toISODate } from './money';
import { resolveDistinctColors } from './colors';
import { nameKey } from './names';
import { openOccurrences } from './recurrence';
import {
  accountBalances,
  buildMovements,
  categoryUsage,
  scope,
  totalsOf,
  type Movement,
  type Totals,
} from './accounting';

/** Optional extra tables so the older call signatures can still run through the full accounting rules. */
export interface LedgerContext {
  investmentActivities?: InvestmentActivity[];
  incomes?: Income[];
  transfers?: Transfer[];
  categories?: Category[];
  incomeCategories?: IncomeCategory[];
}

export const live = <T extends { deleted: boolean }>(rows: T[]): T[] => rows.filter((r) => !r.deleted);

export function inMonth<T extends { date: string }>(rows: T[], month: ISOMonth): T[] {
  return rows.filter((r) => monthOf(r.date) === month);
}

function sum<T>(rows: T[], pick: (row: T) => Cents): Cents {
  return rows.reduce((total, row) => total + pick(row), 0);
}

/* -------------------------------- Currency -------------------------------- */

/**
 * A row's currency is never stored on the row itself — it's derived from the
 * account it's linked to, so an account's currency can't drift out of sync
 * with the transactions already logged against it. An unlinked row (no
 * account) is assumed to be in the user's home currency.
 */
export function resolveCurrency<T extends { accountId: string | null }>(
  row: T,
  accountById: Map<string, Account>,
  homeCurrency: string,
): string {
  return (row.accountId && accountById.get(row.accountId)?.currency) || homeCurrency;
}

/** Keeps only the rows whose resolved currency matches the given one — the "currency lens" filter. */
export function filterByCurrency<T extends { accountId: string | null }>(
  rows: T[],
  accounts: Account[],
  currency: string,
  homeCurrency: string,
): T[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return rows.filter((r) => resolveCurrency(r, byId, homeCurrency) === currency);
}

/** Every currency in play: each account's, plus the home currency so it's always selectable even with zero accounts in it. */
export function availableCurrencies(accounts: Account[], homeCurrency: string): string[] {
  const set = new Set([homeCurrency, ...live(accounts).map((a) => a.currency)]);
  return [homeCurrency, ...[...set].filter((c) => c !== homeCurrency).sort()];
}

/* ------------------------------- Categories ------------------------------- */

export function categoryState(budget: Cents, spent: Cents): CategoryStatus['state'] {
  if (budget <= 0) return spent > 0 ? 'unbudgeted' : 'under';
  const ratio = spent / budget;
  if (ratio > 1) return 'over';
  if (ratio >= 0.85) return 'close';
  return 'under';
}

/**
 * Notion equivalents:
 *   Expense This Month = rollup(sum) over related Expenses filtered to the month
 *   Usage              = Expense This Month / Monthly Budget
 *
 * Scoped to one currency at a time (the dashboard's currency lens): a
 * category's budget only means something within a single currency, so
 * expenses in any other currency simply don't count toward it here — switch
 * the lens to see that currency's spending and budget instead.
 */
export function buildCategoryStatuses(
  categories: Category[],
  expenses: Expense[],
  accounts: Account[],
  month: ISOMonth,
  currency: string,
  homeCurrency: string,
  ctx: LedgerContext = {},
): CategoryStatus[] {
  const movements = buildMovements(
    {
      accounts,
      categories,
      incomeCategories: ctx.incomeCategories ?? [],
      expenses,
      incomes: ctx.incomes ?? [],
      transfers: ctx.transfers ?? [],
      investmentActivities: ctx.investmentActivities,
    },
    homeCurrency,
  );
  return categoryStatusesFrom(categories, movements, month, currency);
}

/**
 * Budget usage comes from the accounting engine (lib/accounting.ts): every
 * expense in the category, plus transfers tagged to it, minus refunds,
 * reimbursements and rewards credited to it. Usage recorded against an
 * archived duplicate is resolved to the category it was merged into.
 */
export function categoryStatusesFrom(
  categories: Category[],
  movements: Movement[],
  month: ISOMonth,
  currency: string,
): CategoryStatus[] {
  const thisMonth = categoryUsage(movements, month, currency);
  const lastMonth = categoryUsage(movements, shiftMonth(month, -1), currency);
  return live(categories)
    .sort((a, b) => a.order - b.order)
    .map((category) => {
      const spent = thisMonth.get(category.id) ?? 0;
      const spentPrev = lastMonth.get(category.id) ?? 0;
      const budget = category.budgets[currency] ?? 0;
      return {
        category,
        expenseThisMonth: spent,
        expenseLastMonth: spentPrev,
        usage: budget > 0 ? spent / budget : 0,
        usageLastMonth: budget > 0 ? spentPrev / budget : 0,
        state: categoryState(budget, spent),
      };
    });
}

/* -------------------------------- Accounts -------------------------------- */

/**
 * Notion's Balance formula, resolved:
 *   Initial Amount + Total income − Total Expenses + Total TransferIn − Total TransferOut
 *
 * Note this is a lifetime balance, not a monthly one — it deliberately ignores
 * the selected month, exactly as the Notion rollups do.
 */
export function buildAccountStatuses(
  accounts: Account[],
  expenses: Expense[],
  incomes: Income[],
  transfers: Transfer[],
): AccountStatus[] {
  const movements = buildMovements(
    { accounts, categories: [], incomeCategories: [], expenses, incomes, transfers },
    'USD',
  );
  return accountStatusesFrom(accounts, movements);
}

/** Balances straight from each movement's effects — see accounting.ts for the two kinds that don't move money. */
export function accountStatusesFrom(accounts: Account[], movements: Movement[]): AccountStatus[] {
  const balances = accountBalances(accounts, movements);
  const parts = new Map<string, { inc: Cents; exp: Cents; tin: Cents; tout: Cents }>();
  for (const m of movements) {
    for (const [id, delta] of m.effects) {
      const p = parts.get(id) ?? { inc: 0, exp: 0, tin: 0, tout: 0 };
      if (m.table === 'incomes') p.inc += delta;
      else if (m.table === 'expenses') p.exp -= delta;
      else if (delta >= 0) p.tin += delta;
      else p.tout -= delta;
      parts.set(id, p);
    }
  }
  return live(accounts)
    .sort((a, b) => a.order - b.order)
    .map((account) => {
      const p = parts.get(account.id) ?? { inc: 0, exp: 0, tin: 0, tout: 0 };
      return {
        account,
        totalIncome: p.inc,
        totalExpenses: p.exp,
        transferIn: p.tin,
        transferOut: p.tout,
        balance: balances.get(account.id) ?? account.initialAmount,
      };
    });
}

/* ------------------------------ Credit cards ------------------------------ */

/** The account's movements, through the same accounting rules as its live balance. */
function cardMovements(account: Account, expenses: Expense[], incomes: Income[], transfers: Transfer[]): Movement[] {
  return buildMovements(
    { accounts: [account], categories: [], incomeCategories: [], expenses, incomes, transfers },
    account.currency,
  ).filter((m) => m.effects.some(([id]) => id === account.id));
}

const effectOn = (m: Movement, accountId: string): Cents =>
  m.effects.reduce((t, [id, d]) => (id === accountId ? t + d : t), 0);

/** The real last day of a month, so a day-of-month setting like 31 degrades gracefully in a shorter month instead of overflowing into the next one. */
function lastDayOf(year: number, month1to12: number): number {
  return new Date(year, month1to12, 0).getDate();
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** The most recent occurrence of `day` (day-of-month) on or before `today`. */
function lastOccurrence(today: ISODate, day: number): ISODate {
  const [y, m, d] = today.split('-').map(Number);
  const clamped = Math.min(day, lastDayOf(y, m));
  if (d >= clamped) return `${y}-${pad2(m)}-${pad2(clamped)}`;
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${pad2(pm)}-${pad2(Math.min(day, lastDayOf(py, pm)))}`;
}

/** The next occurrence of `day` (day-of-month) strictly after `fromDate`. */
function nextOccurrence(fromDate: ISODate, day: number): ISODate {
  const [y, m, d] = fromDate.split('-').map(Number);
  const clamped = Math.min(day, lastDayOf(y, m));
  if (clamped > d) return `${y}-${pad2(m)}-${pad2(clamped)}`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${pad2(nm)}-${pad2(Math.min(day, lastDayOf(ny, nm)))}`;
}

export interface CreditCardStatus {
  /** What you currently owe, right now, across the whole account lifetime. */
  owed: Cents;
  /** Credit limit minus what's owed, or null if no limit is set. Never exceeds creditLimit — a credit on the card (see creditBalance) isn't "extra" available credit. */
  availableCredit: Cents | null;
  creditLimit: Cents | null;
  /** Money ahead of what's owed, e.g. from overpaying a statement. 0 for an account that owes something or is exactly settled. Shown separately rather than folded into availableCredit, which would otherwise read as more purchasing power than the card's actual limit. */
  creditBalance: Cents;
  /**
   * What's still owed from the most recent statement — due by the next
   * payment date. Starts at what was billed on the statement date, then
   * drops as payments land afterward (even though they're dated after that
   * cutoff), down to a floor of 0. Null until a statement day is configured.
   */
  statementBalance: Cents | null;
  /** New charges (net of any income/refund) since that statement — not yet billed, not yet due. Payments made since the statement go toward statementBalance instead, not here. */
  newSinceStatement: Cents;
  lastStatementDate: ISODate | null;
  nextDueDate: ISODate | null;
}

/**
 * Owed/available fall straight out of the existing signed Balance formula —
 * spending already pushes a credit card's balance negative and paying it
 * down already brings it back toward zero, so a credit-limit change or a
 * partial/minimum payment needs no special-case handling here: each is
 * already just a different number in the same ledger this already reads.
 *
 * The statement-cycle balance is trickier: it has to split activity at the
 * statement date into "what was billed" vs. "what's happened since," and
 * those two sides behave differently. A payment made after the statement
 * date (the normal case — you pay sometime between the statement and the
 * due date) still pays down *that* statement, so it's subtracted from what
 * was billed rather than lumped in with new spending; a new purchase after
 * the statement date isn't due yet, so it only ever shows up as
 * newSinceStatement, never inflating what's currently due.
 */
export function creditCardStatus(
  account: Account,
  balance: Cents,
  expenses: Expense[],
  incomes: Income[],
  transfers: Transfer[],
  today: ISODate,
): CreditCardStatus {
  const owed = Math.max(0, -balance);
  const creditBalance = Math.max(0, balance);
  // Derived from owed (already clamped to ≥0) rather than creditLimit + balance directly,
  // so a credit on the card can never read as more available credit than the actual limit.
  const availableCredit = account.creditLimit != null ? Math.max(0, account.creditLimit - owed) : null;

  let statementBalance: Cents | null = null;
  let newSinceStatement = 0;
  let lastStatementDate: ISODate | null = null;
  let nextDueDate: ISODate | null = null;

  if (account.statementDay) {
    lastStatementDate = lastOccurrence(today, account.statementDay);
    const cutoff = lastStatementDate;
    const moves = cardMovements(account, expenses, incomes, transfers);
    const before = moves.filter((m) => m.date <= cutoff);
    const after = moves.filter((m) => m.date > cutoff);

    const balanceAtStatement = account.initialAmount + before.reduce((t, m) => t + effectOn(m, account.id), 0);
    const billedAtStatement = Math.max(0, -balanceAtStatement);
    const paidSinceStatement = after.filter((m) => m.table === 'transfers').reduce((t, m) => t + effectOn(m, account.id), 0);
    statementBalance = Math.max(0, billedAtStatement - Math.max(0, paidSinceStatement));

    const newCharges = -after.filter((m) => m.table !== 'transfers').reduce((t, m) => t + effectOn(m, account.id), 0);
    newSinceStatement = Math.max(0, newCharges);

    if (account.paymentDueDay) {
      nextDueDate = nextOccurrence(lastStatementDate, account.paymentDueDay);
    }
  }

  return {
    owed,
    availableCredit,
    creditLimit: account.creditLimit,
    creditBalance,
    statementBalance,
    newSinceStatement,
    lastStatementDate,
    nextDueDate,
  };
}

/* --------------------------------- Totals --------------------------------- */

export interface MonthSummary {
  /** Earned income only — see accounting.ts for the definition. */
  income: Cents;
  /** Recognised spending: purchases, interest and fees in spending categories, net of refunds/rewards/reimbursements. */
  spent: Cents;
  budgeted: Cents;
  /** Budget usage in categories that HAVE a budget this month. */
  budgetUsed: Cents;
  /** budgeted − budgetUsed: what's left across budgeted categories (negative when over). */
  left: Cents;
  /** income − spent */
  net: Cents;
  cashIn: Cents;
  cashOut: Cents;
  /** cashIn − cashOut: actual money in and out of cash accounts. */
  netCash: Cents;
  debtPayments: Cents;
  savings: Cents;
  /** Refunds, reimbursements and rewards received this month. */
  credits: Cents;
  overspent: number;
  unbudgeted: number;
  /** The month immediately before, for the "vs last month" comparison on the dashboard — not shifted again if that month is itself incomplete or empty. */
  spentPrev: Cents;
  incomePrev: Cents;
}

export function monthSummary(
  statuses: CategoryStatus[],
  expenses: Expense[],
  incomes: Income[],
  accounts: Account[],
  month: ISOMonth,
  currency: string,
  homeCurrency: string,
  ctx: LedgerContext = {},
): MonthSummary {
  const movements = buildMovements(
    {
      accounts,
      categories: ctx.categories ?? statuses.map((s) => s.category),
      incomeCategories: ctx.incomeCategories ?? [],
      expenses,
      incomes,
      transfers: ctx.transfers ?? [],
      investmentActivities: ctx.investmentActivities,
    },
    homeCurrency,
  );
  return monthSummaryFrom(statuses, movements, month, currency);
}

export function monthSummaryFrom(
  statuses: CategoryStatus[],
  movements: Movement[],
  month: ISOMonth,
  currency: string,
): MonthSummary {
  const t = totalsOf(scope(movements, currency, month));
  const prev = totalsOf(scope(movements, currency, shiftMonth(month, -1)));
  const budgetedStatuses = statuses.filter((s) => (s.category.budgets[currency] ?? 0) > 0);
  const budgeted = sum(budgetedStatuses, (s) => s.category.budgets[currency] ?? 0);
  const budgetUsed = sum(budgetedStatuses, (s) => s.expenseThisMonth);
  return {
    income: t.income,
    spent: t.spending,
    budgeted,
    budgetUsed,
    left: budgeted - budgetUsed,
    net: t.net,
    cashIn: t.cashIn,
    cashOut: t.cashOut,
    netCash: t.netCash,
    debtPayments: t.debtPayments,
    savings: t.savings,
    credits: t.credits,
    overspent: statuses.filter((s) => s.state === 'over').length,
    unbudgeted: statuses.filter((s) => s.state === 'unbudgeted').length,
    spentPrev: prev.spending,
    incomePrev: prev.income,
  };
}

/** One Totals field per month for the `months` months ending at `endMonth`, oldest first. */
export function monthlySeries(
  movements: Movement[],
  endMonth: ISOMonth,
  months: number,
  currency: string,
  field: keyof Totals,
): Cents[] {
  const out: Cents[] = [];
  for (let i = months - 1; i >= 0; i--) out.push(totalsOf(scope(movements, currency, shiftMonth(endMonth, -i)))[field]);
  return out;
}

/** Spending rows for the trend charts: one pseudo-row per movement that changes spending, keyed by category. */
export function spendingRows(movements: Movement[], currency: string) {
  return movements
    .filter((m) => m.currency === currency && m.spending !== 0)
    .map((m) => ({ date: m.date, amount: m.spending, deleted: false, categoryId: m.categoryId }));
}

/** Earned-income rows for the trend charts, keyed by income source. */
export function incomeRows(movements: Movement[], currency: string) {
  return movements
    .filter((m) => m.currency === currency && m.income !== 0)
    .map((m) => ({ date: m.date, amount: m.income, deleted: false, sourceId: m.sourceId }));
}

/**
 * Per-month totals for the `months` months ending at `endMonth`, oldest
 * first, scoped to one currency — the real history behind the dashboard's
 * sparklines (nothing is interpolated or invented for empty months; they're
 * simply 0).
 */
export function monthlyTotals<T extends { date: string; amount: Cents; deleted: boolean; accountId: string | null }>(
  rows: T[],
  accounts: Account[],
  endMonth: ISOMonth,
  months: number,
  currency: string,
  homeCurrency: string,
): Cents[] {
  const scoped = filterByCurrency(live(rows), accounts, currency, homeCurrency);
  const out: Cents[] = [];
  for (let i = months - 1; i >= 0; i--) out.push(sum(inMonth(scoped, shiftMonth(endMonth, -i)), (r) => r.amount));
  return out;
}

/**
 * What the accounts in one currency add up to, split by sign: positive
 * balances are assets, negative balances (a credit card that's owed, an
 * overdrawn account) are debt. Purely a regrouping of the existing Balance
 * formula — no account is reinterpreted.
 */
/**
 * Assets and debt in one currency. Each loan is its wallet account, so a
 * loan is counted here once; `loans` and `cards` split the debt so card
 * balances stay distinguishable from loans.
 */
export function balanceSheet(statuses: AccountStatus[], currency: string): { assets: Cents; debt: Cents; loans: Cents; cards: Cents } {
  let assets = 0;
  let debt = 0;
  let loans = 0;
  let cards = 0;
  for (const s of statuses) {
    if (s.account.deleted || s.account.currency !== currency) continue;
    if (s.balance >= 0) assets += s.balance;
    else {
      debt += -s.balance;
      if (s.account.type === 'loan') loans += -s.balance;
      else if (s.account.type === 'credit_card') cards += -s.balance;
    }
  }
  return { assets, debt, loans, cards };
}

/* --------------------------------- Charts --------------------------------- */

/**
 * Stacked column data: one row per month, one numeric key per series.
 * Notion's Expenses "Chart" tab stacks Amount by Category over 12 months;
 * the Incomes chart stacks by Source. Same shape, different key function.
 */
export function stackedByMonth<T extends { date: string; amount: Cents; deleted: boolean }>(
  rows: T[],
  endMonth: ISOMonth,
  months: number,
  seriesKey: (row: T) => string | null,
): { data: Array<Record<string, string | number>>; series: string[] } {
  const wanted: ISOMonth[] = [];
  for (let i = months - 1; i >= 0; i--) wanted.push(shiftMonth(endMonth, -i));
  const index = new Map(wanted.map((m, i) => [m, i]));

  const data: Array<Record<string, string | number>> = wanted.map((month) => ({ month }));
  const series = new Set<string>();

  for (const row of live(rows)) {
    const slot = index.get(monthOf(row.date));
    if (slot === undefined) continue;
    const key = seriesKey(row) ?? 'Uncategorised';
    series.add(key);
    const bucket = data[slot];
    bucket[key] = ((bucket[key] as number) ?? 0) + row.amount / 100;
  }

  // Recharts renders a gap rather than zero for a missing key.
  const names = [...series].sort();
  for (const bucket of data) for (const name of names) if (!(name in bucket)) bucket[name] = 0;

  return { data, series: names };
}

export type ReportRange = 'week' | 'month' | '6m' | '12m' | 'year';

export const REPORT_RANGES: Array<{ key: ReportRange; label: string }> = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: '6m', label: '6 months' },
  { key: '12m', label: '12 months' },
  { key: 'year', label: 'Year' },
];

/**
 * Same stacked-series shape as stackedByMonth, but for the Reports page's
 * range picker: week/month bucket by day (the month view runs from the 1st
 * to today, not a trailing 30 days, so "this month" means what it says),
 * while 6/12-months and year fall back to stackedByMonth's existing
 * month-bucketing — year specifically means "this calendar year to date"
 * (Jan through the current month), not a trailing 12 months.
 */
export function trendBuckets<T extends { date: string; amount: Cents; deleted: boolean }>(
  rows: T[],
  range: ReportRange,
  today: ISODate,
  seriesKey: (row: T) => string | null,
): { data: Array<Record<string, string | number>>; series: string[]; granularity: 'day' | 'month' } {
  if (range === 'week' || range === 'month') {
    const [y, m, d] = today.split('-').map(Number);
    const daysBack = range === 'week' ? 6 : d - 1;
    const wanted: ISODate[] = [];
    for (let i = daysBack; i >= 0; i--) wanted.push(toISODate(new Date(y, m - 1, d - i)));
    const index = new Map(wanted.map((date, i) => [date, i]));

    const data: Array<Record<string, string | number>> = wanted.map((date) => ({ date }));
    const series = new Set<string>();
    for (const row of live(rows)) {
      const slot = index.get(row.date);
      if (slot === undefined) continue;
      const key = seriesKey(row) ?? 'Uncategorised';
      series.add(key);
      const bucket = data[slot];
      bucket[key] = ((bucket[key] as number) ?? 0) + row.amount / 100;
    }
    const names = [...series].sort();
    for (const bucket of data) for (const name of names) if (!(name in bucket)) bucket[name] = 0;
    return { data, series: names, granularity: 'day' };
  }

  const endMonth = monthOf(today);
  const months =
    range === '6m' ? 6 : range === '12m' ? 12 : Number(endMonth.split('-')[1]);
  const { data, series } = stackedByMonth(rows, endMonth, months, seriesKey);
  return { data, series, granularity: 'month' };
}

/** Donut slices: this month's expenses grouped by category, largest first. */
export function donutByCategory(
  categories: Category[],
  expenses: Expense[],
  accounts: Account[],
  month: ISOMonth,
  currency: string,
  homeCurrency: string,
): Array<{ name: string; value: number; color: string }> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const totals = new Map<string, Cents>();
  const scoped = filterByCurrency(live(expenses), accounts, currency, homeCurrency);
  for (const e of inMonth(scoped, month)) {
    const key = e.categoryId ?? 'none';
    totals.set(key, (totals.get(key) ?? 0) + e.amount);
  }
  const slices = [...totals.entries()]
    .map(([id, cents]) => ({
      name: byId.get(id)?.name ?? 'Uncategorised',
      value: cents / 100,
      color: byId.get(id)?.color ?? '#9A9DA3',
    }))
    .filter((s) => s.value > 0)
    .sort((a, b) => b.value - a.value);
  return resolveDistinctColors(slices);
}

export interface BreakdownSlice {
  /** Canonical category id, or 'none' for uncategorised spending. */
  id: string;
  name: string;
  /** Gross spending (purchases, interest, fees) in this category, in cents. */
  value: Cents;
  /** Refunds, reimbursements and rewards credited back to this category (positive cents). */
  credits: Cents;
  color: string;
}

export interface SpendingBreakdown {
  /** Largest first. Shares are of `gross`, so the arcs always add up to 100%. */
  slices: BreakdownSlice[];
  gross: Cents;
  credits: Cents;
  /** gross − credits: exactly the dashboard's "Spending" figure for the month. */
  net: Cents;
}

/**
 * The spending breakdown, from the accounting engine. Slices are GROSS
 * spending per canonical category, so a refund never makes a slice
 * negative or silently shrinks another one's share; refunds and other
 * credits are reported once, separately, and gross − credits is the net
 * figure the dashboard shows. Rows are keyed by category id, and a deleted
 * duplicate resolves to its live category first (accounting.canonicalAliases),
 * so the same category can never appear twice.
 */
export function spendingBreakdown(
  categories: Category[],
  movements: Movement[],
  month: ISOMonth,
  currency: string,
): SpendingBreakdown {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const gross = new Map<string, Cents>();
  const credits = new Map<string, Cents>();
  for (const m of scope(movements, currency, month)) {
    if (m.spending === 0) continue;
    const key = m.categoryId ?? 'none';
    const bucket = m.spending > 0 ? gross : credits;
    bucket.set(key, (bucket.get(key) ?? 0) + Math.abs(m.spending));
  }
  // Names shared by more than one slice get a qualifier, so two rows never read the same.
  const liveNames = new Map<string, number>();
  for (const id of gross.keys()) {
    const c = byId.get(id);
    if (c && !c.deleted) liveNames.set(nameKey(c.name), (liveNames.get(nameKey(c.name)) ?? 0) + 1);
  }
  const label = (id: string) => {
    const c = byId.get(id);
    if (!c) return 'Uncategorized';
    if (c.deleted) return `${c.name} (archived)`;
    return (liveNames.get(nameKey(c.name)) ?? 0) > 1 ? `${c.name} (duplicate)` : c.name;
  };
  const slices = [...gross.entries()]
    .map(([id, cents]) => ({
      id,
      name: label(id),
      value: cents,
      credits: credits.get(id) ?? 0,
      color: byId.get(id)?.color ?? '#9A9DA3',
    }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const g = sum([...gross.values()], (v) => v);
  const c = sum([...credits.values()], (v) => v);
  return { slices: resolveDistinctColors(slices), gross: g, credits: c, net: g - c };
}

/** Donut slices (dollars) — kept for callers that want the older shape; built from spendingBreakdown. */
export function donutFrom(
  categories: Category[],
  movements: Movement[],
  month: ISOMonth,
  currency: string,
): Array<{ name: string; value: number; color: string }> {
  return spendingBreakdown(categories, movements, month, currency).slices.map((s) => ({ name: s.name, value: s.value / 100, color: s.color }));
}

export interface UpcomingBill {
  entry: RecurringEntry;
  dueDate: ISODate;
  status: 'overdue' | 'due today' | 'upcoming';
}

/**
 * Open occurrences for this calendar month (lib/recurrence.ts): due dates
 * not yet logged or skipped, including ones earlier this month that are now
 * overdue. Never a backlog of missed months: a period that was never logged
 * quietly rolls off. Soonest first.
 */
export function upcomingBills(
  entries: RecurringEntry[],
  expenses: Expense[],
  incomes: Income[],
  today: ISODate,
  transfers: Transfer[] = [],
  /** Logged recurring investments (an occurrence funded from an untracked account has no transaction). */
  investmentActivities: Array<Pick<Transfer, 'deleted' | 'date' | 'recurringId' | 'occurrence'>> = [],
): UpcomingBill[] {
  const [y, m] = today.split('-').map(Number);
  const monthEnd = `${today.slice(0, 7)}-${pad2(lastDayOf(y, m))}`;
  return openOccurrences(entries, [...expenses, ...incomes, ...transfers, ...investmentActivities], today, monthEnd);
}

/** A savings goal's progress, clamped to [0, 100] and safe against a target of 0 (shows as 0% rather than dividing by zero). */
export function goalProgress(savedAmount: Cents, targetAmount: Cents): number {
  if (targetAmount <= 0) return 0;
  return Math.max(0, Math.min(100, (savedAmount / targetAmount) * 100));
}

/**
 * How much of each account-linked goal counts as "saved", derived from the
 * linked account's real balance rather than typed in by hand.
 *
 * The rule: within one account, its linked goals are funded in list order —
 * first the goal higher up the list, then the next, and so on — each up to
 * its own target, out of that account's current balance. This is what keeps
 * two goals sharing one account from both claiming the same dollar: the
 * account's balance is only ever handed out once, split across its goals
 * top to bottom, so the total allocated can never exceed what's actually
 * sitting in the account.
 *
 * Because this reads the account's live balance (itself built from every
 * expense, income, and transfer against it), it already accounts for a
 * pre-existing balance the moment a goal is linked (it counts right away,
 * same as the user expected), and for a withdrawal or any other spending
 * from that account (the allocation drops automatically, with no special
 * case needed — it's just a lower balance to divide up). A negative balance
 * allocates nothing rather than a negative amount.
 */
export function goalAllocations(goals: SavingsGoal[], accountStatuses: AccountStatus[]): Map<string, Cents> {
  const balanceByAccount = new Map(accountStatuses.map((s) => [s.account.id, s.balance]));
  const remainingByAccount = new Map<string, Cents>();
  const allocated = new Map<string, Cents>();

  for (const goal of live(goals)) {
    if (!goal.accountId) continue;
    const remaining = remainingByAccount.has(goal.accountId)
      ? (remainingByAccount.get(goal.accountId) as Cents)
      : Math.max(0, balanceByAccount.get(goal.accountId) ?? 0);
    const take = Math.min(remaining, goal.targetAmount);
    allocated.set(goal.id, take);
    remainingByAccount.set(goal.accountId, remaining - take);
  }

  return allocated;
}

/** Rolls goalAllocations() up per account — what an Accounts card shows as "already spoken for" by that account's linked goals. */
export function allocatedByAccount(goals: SavingsGoal[], allocations: Map<string, Cents>): Map<string, Cents> {
  const byAccount = new Map<string, Cents>();
  for (const goal of live(goals)) {
    if (!goal.accountId) continue;
    const take = allocations.get(goal.id) ?? 0;
    if (take <= 0) continue;
    byAccount.set(goal.accountId, (byAccount.get(goal.accountId) ?? 0) + take);
  }
  return byAccount;
}

/** Group rows into buckets keyed by day, month, or year, newest bucket first. */
export function groupByPeriod<T extends { date: string }>(
  rows: T[],
  period: 'day' | 'month' | 'year',
): Array<[string, T[]]> {
  const width = period === 'day' ? 10 : period === 'month' ? 7 : 4;
  const buckets = new Map<string, T[]>();
  for (const row of [...rows].sort((a, b) => b.date.localeCompare(a.date))) {
    const key = row.date.slice(0, width);
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }
  return [...buckets.entries()];
}
