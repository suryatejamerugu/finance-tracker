import type { Account, Category, Cents, Expense, Income, IncomeCategory, InvestmentActivity, InvestmentPlatform, ISODate, ISOMonth, Loan, LoanEvent, RecurringEntry, Transfer } from '../types';
import { buildMovements, canonicalAliases, MOVEMENT_LABELS, totalsOf, type Movement, type MovementKind, type Totals } from './accounting';
import { reviewFlags, type ReviewItem } from './review';
import { lastDayOf } from './recurrence';
import { LOAN_STATUS_LABELS, principalOn, summarizeLoans } from './loans';
import { addActivity, liveActivities, zeroFigures, type Figures } from './investments';

/**
 * Everything a PDF report shows, computed before any drawing happens so the
 * numbers can be tested on their own. All totals come from the same
 * Movements as the dashboard (lib/accounting.ts): transfers and card
 * payments are never income or spending, refunds reduce spending, and an
 * unfinished period is labeled as such. Nothing here changes data.
 */

export interface ReportInput {
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  /** Optional: loans for the "Loans and repayments" section. */
  loans?: Loan[];
  loanEvents?: LoanEvent[];
  recurringEntries?: RecurringEntry[];
  /** Optional: investments for the "Investments" section (and so linked rows are classified as everywhere else). */
  investmentPlatforms?: InvestmentPlatform[];
  investmentActivities?: InvestmentActivity[];
}

/** One investment platform in the report's currency: recorded cash in the period and net contributions to its end. Never market value. */
export interface ReportInvestmentRow {
  name: string;
  period: Figures;
  /** Net contributions recorded up to the end of the period. */
  netToDate: Cents;
}

/** One loan in the report's currency: recorded figures for the period, plus what is owed at its end. */
export interface ReportLoanRow {
  name: string;
  lender: string;
  status: string;
  rate: number | null;
  /** Principal owed at the end of the period (recorded). */
  owed: Cents;
  paid: Cents;
  principal: Cents;
  interest: Cents;
  fees: Cents;
  /** Paid in the period with no principal / interest split recorded. */
  unsplit: Cents;
  paidByOthers: Cents;
  disbursed: Cents;
  nextDue: ISODate | null;
  nextAmount: Cents | null;
}

export interface ReportPeriod {
  from: ISODate;
  to: ISODate;
}

export type StatementSign = '+' | '-' | '';

export interface StatementRow {
  key: string;
  date: ISODate;
  name: string;
  /** Accounting label: "Card purchase", "Refund", "Card payment"… */
  type: string;
  kind: MovementKind;
  /** Account name, or "From → To" for a move between accounts. */
  account: string;
  /** Category for spending, source for income, empty for transfers. */
  category: string;
  amount: Cents;
  /** "+" money in or a credit, "-" money out or a charge, "" a move between your own accounts. */
  sign: StatementSign;
  reversed: boolean;
}

export interface ReportBudgetRow {
  id: string;
  name: string;
  color: string;
  kind: 'spending' | 'debt' | 'savings';
  spent: Cents;
  budget: Cents;
  state: 'none' | 'under' | 'near' | 'over';
}

export interface ReportModel {
  period: ReportPeriod;
  currency: string;
  today: ISODate;
  /** The period ends today or later, so figures will still change. */
  incomplete: boolean;
  /** The period starts after today: there is nothing to report yet. */
  notStarted: boolean;
  totals: Totals;
  months: Array<{ month: ISOMonth; income: Cents; spending: Cents }>;
  categories: Array<{ id: string; name: string; color: string; spending: Cents }>;
  budgets: ReportBudgetRow[];
  /** How many calendar months the period touches; budgets are monthly amounts times this. */
  budgetMonths: number;
  /** True when the period does not start on the 1st or end on a month's last day. */
  partialMonths: boolean;
  statement: StatementRow[];
  review: ReviewItem[];
  /** Other currencies with activity in the period. They are not in this report. */
  otherCurrencies: string[];
  /** Set when the statement was limited to rows the user had filtered. */
  filtered: boolean;
  /** Loans in this currency (empty when there are none or none were given). */
  loans: ReportLoanRow[];
  /** Investment platforms in this currency with activity (empty when none). */
  investments: ReportInvestmentRow[];
}

export const UNCATEGORIZED = 'Uncategorized';

/** Kinds recorded on the incomes table that are not money arriving. */
const NOT_MONEY: ReadonlySet<MovementKind> = new Set(['credit_limit']);

export function statementSign(m: Pick<Movement, 'table' | 'kind'>): StatementSign {
  if (m.table === 'transfers' || NOT_MONEY.has(m.kind)) return '';
  return m.table === 'expenses' ? '-' : '+';
}

export function monthsBetween(from: ISODate, to: ISODate): ISOMonth[] {
  const out: ISOMonth[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const end = to.slice(0, 7);
  for (let guard = 0; guard < 600; guard++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > end) break;
    out.push(key);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function buildReport(
  input: ReportInput,
  opts: { period: ReportPeriod; currency: string; homeCurrency: string; today: ISODate; onlyKeys?: ReadonlySet<string> | null },
): ReportModel {
  const { period, currency, homeCurrency, today } = opts;
  const movements = buildMovements(input, homeCurrency);
  const inPeriod = movements.filter((m) => m.date >= period.from && m.date <= period.to);
  const scoped = inPeriod.filter((m) => m.currency === currency);
  const otherCurrencies = [...new Set(inPeriod.map((m) => m.currency).filter((c) => c !== currency))].sort();

  const totals = totalsOf(scoped);
  const months = monthsBetween(period.from, period.to).map((month) => {
    const t = totalsOf(scoped.filter((m) => m.month === month));
    return { month, income: t.income, spending: t.spending };
  });

  const catAlias = canonicalAliases(input.categories);
  const srcAlias = canonicalAliases(input.incomeCategories);
  const catById = new Map(input.categories.map((c) => [c.id, c]));
  const srcById = new Map(input.incomeCategories.map((c) => [c.id, c]));
  const acctById = new Map(input.accounts.map((a) => [a.id, a]));
  const acctName = (id: string | null | undefined) => (id ? (acctById.get(id)?.name ?? 'Deleted account') : 'No account');

  // Spending by category, as the breakdown chart shows it.
  const byCat = new Map<string, Cents>();
  for (const m of scoped) {
    if (m.spending === 0) continue;
    const key = m.categoryId ?? 'none';
    byCat.set(key, (byCat.get(key) ?? 0) + m.spending);
  }
  const categories = [...byCat.entries()]
    .filter(([, v]) => v > 0)
    .map(([id, spending]) => {
      const c = catById.get(id);
      return { id, name: c?.name ?? UNCATEGORIZED, color: c?.color ?? '#9A9DA3', spending };
    })
    .sort((a, b) => b.spending - a.spending || a.name.localeCompare(b.name));

  // Budgets: monthly amounts times the months the period touches.
  const monthList = monthsBetween(period.from, period.to);
  const budgetMonths = monthList.length;
  const [ly, lm] = period.to.slice(0, 7).split('-').map(Number);
  const partialMonths = period.from.slice(8) !== '01' || Number(period.to.slice(8)) !== lastDayOf(ly, lm);
  const usage = new Map<string, Cents>();
  for (const m of scoped) {
    if (!m.categoryId || m.budget === 0) continue;
    usage.set(m.categoryId, (usage.get(m.categoryId) ?? 0) + m.budget);
  }
  const budgets: ReportBudgetRow[] = input.categories
    .filter((c) => !c.deleted && !c.mergedInto)
    .sort((a, b) => a.order - b.order)
    .map((c) => {
      const budget = (c.budgets[currency] ?? 0) * budgetMonths;
      const spent = usage.get(c.id) ?? 0;
      const state: ReportBudgetRow['state'] = budget <= 0 ? 'none' : spent > budget ? 'over' : spent >= budget * 0.85 ? 'near' : 'under';
      return { id: c.id, name: c.name, color: c.color, kind: c.kind ?? 'spending', spent, budget, state };
    })
    .filter((r) => r.budget > 0 || r.spent !== 0);

  // The statement: one row per movement, labeled by what it means.
  const rows = new Map<string, Expense | Income | Transfer>();
  for (const e of input.expenses) rows.set(`expenses:${e.id}`, e);
  for (const i of input.incomes) rows.set(`incomes:${i.id}`, i);
  for (const t of input.transfers) rows.set(`transfers:${t.id}`, t);
  const statement: StatementRow[] = [];
  for (const m of scoped) {
    const key = `${m.table}:${m.id}`;
    if (opts.onlyKeys && !opts.onlyKeys.has(key)) continue;
    const row = rows.get(key);
    if (!row) continue;
    let account = '';
    let category = '';
    if (m.table === 'transfers') {
      const t = row as Transfer;
      account = `${acctName(t.fromAccountId)} → ${acctName(t.toAccountId)}`;
    } else if (m.table === 'expenses') {
      const e = row as Expense;
      account = acctName(e.accountId);
      const id = e.categoryId ? (catAlias.get(e.categoryId) ?? e.categoryId) : '';
      category = (id && catById.get(id)?.name) || UNCATEGORIZED;
    } else {
      const i = row as Income;
      account = acctName(i.accountId);
      const id = i.sourceId ? (srcAlias.get(i.sourceId) ?? i.sourceId) : '';
      const credited = m.categoryId ? catById.get(m.categoryId)?.name : undefined;
      category = credited ?? ((id && srcById.get(id)?.name) || UNCATEGORIZED);
    }
    statement.push({
      key,
      date: m.date,
      name: row.name,
      type: MOVEMENT_LABELS[m.kind],
      kind: m.kind,
      account,
      category,
      amount: m.amount,
      sign: statementSign(m),
      reversed: m.reversed,
    });
  }
  statement.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));

  const review = reviewFlags(input, scoped);

  return {
    period,
    currency,
    today,
    incomplete: period.to >= today,
    notStarted: period.from > today,
    totals,
    months,
    categories,
    budgets,
    budgetMonths,
    partialMonths,
    statement,
    review,
    otherCurrencies,
    filtered: !!opts.onlyKeys,
    loans: reportLoans(input, period, currency, today),
    investments: reportInvestments(input, period, currency),
  };
}

function reportInvestments(input: ReportInput, period: ReportPeriod, currency: string): ReportInvestmentRow[] {
  if (!input.investmentPlatforms?.length || !input.investmentActivities?.length) return [];
  const acts = liveActivities({ investmentPlatforms: input.investmentPlatforms, investmentActivities: input.investmentActivities });
  const rows: ReportInvestmentRow[] = [];
  for (const p of input.investmentPlatforms.filter((x) => !x.deleted && x.currency === currency).sort((a, b) => a.order - b.order)) {
    const mine = acts.filter((a) => (a.platformId === p.id || a.toPlatformId === p.id) && a.currency === currency && a.date <= period.to);
    if (!mine.length) continue;
    const inPeriod = zeroFigures();
    const toDate = zeroFigures();
    for (const a of mine) {
      addActivity(toDate, a, p.id);
      if (a.date >= period.from) addActivity(inPeriod, a, p.id);
    }
    rows.push({ name: p.name, period: inPeriod, netToDate: toDate.net });
  }
  return rows;
}

function reportLoans(input: ReportInput, period: ReportPeriod, currency: string, today: ISODate): ReportLoanRow[] {
  if (!input.loans?.length) return [];
  const summaries = summarizeLoans(
    { accounts: input.accounts, expenses: input.expenses, incomes: input.incomes, transfers: input.transfers, loans: input.loans, loanEvents: input.loanEvents ?? [], recurringEntries: input.recurringEntries ?? [] },
    today,
  );
  return summaries
    .filter((s) => s.currency === currency)
    .map((s) => {
      const row: ReportLoanRow = {
        name: s.account.name,
        lender: s.loan.lender,
        status: LOAN_STATUS_LABELS[s.loan.status],
        rate: s.rate,
        owed: -s.account.initialAmount,
        paid: 0,
        principal: 0,
        interest: 0,
        fees: 0,
        unsplit: 0,
        paidByOthers: 0,
        disbursed: 0,
        nextDue: s.next?.effectiveDate ?? null,
        nextAmount: s.next?.amount ?? null,
      };
      row.owed = principalOn(s, period.to);
      for (const r of s.ledger) {
        if (r.reversed || r.txMissing || r.date < period.from || r.date > period.to) continue;
        if (r.kind === 'payment') {
          // Every recorded payment in the period, including past payments entered or linked.
          row.paid += r.amount;
          if (r.source === 'third_party') row.paidByOthers += r.amount;
          if (r.principalConfirmed) row.principal += r.principal ?? 0;
          row.interest += r.interest ?? 0;
          row.fees += r.fees ?? 0;
          row.unsplit += r.unallocated;
        } else if (r.kind === 'disbursement' && !r.beforeOpening) row.disbursed += r.amount;
      }
      return row;
    })
    .filter((r) => r.owed !== 0 || r.paid > 0 || r.disbursed > 0);
}

/* ------------------------------ Periods ------------------------------ */

export type PeriodPreset = 'month' | 'last3' | 'ytd' | 'last12' | 'custom';

const monthStart = (m: ISOMonth): ISODate => `${m}-01`;
const monthEnd = (m: ISOMonth): ISODate => {
  const [y, mo] = m.split('-').map(Number);
  return `${m}-${String(lastDayOf(y, mo)).padStart(2, '0')}`;
};
const addMonths = (m: ISOMonth, n: number): ISOMonth => {
  const [y, mo] = m.split('-').map(Number);
  const total = y * 12 + (mo - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

/** The date range for a preset. Ranges that include this month run to its last day and are flagged as in progress. */
export function presetPeriod(preset: Exclude<PeriodPreset, 'custom'>, month: ISOMonth, today: ISODate): ReportPeriod {
  const now = today.slice(0, 7);
  switch (preset) {
    case 'month':
      return { from: monthStart(month), to: monthEnd(month) };
    case 'last3':
      return { from: monthStart(addMonths(now, -2)), to: monthEnd(now) };
    case 'last12':
      return { from: monthStart(addMonths(now, -11)), to: monthEnd(now) };
    case 'ytd':
      return { from: `${now.slice(0, 4)}-01-01`, to: monthEnd(now) };
  }
}

/** "November 2026", "July to December 2026", "Nov 2025 to Jan 2026" or "Mar 3, 2026 to Mar 18, 2026". */
export function periodLabel(period: ReportPeriod, locale = 'en-US'): string {
  const { from, to } = period;
  const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' }).format(utc(iso));
  const fromM = from.slice(0, 7);
  const toM = to.slice(0, 7);
  const whole = from === monthStart(fromM) && to === monthEnd(toM);
  if (whole && fromM === toM) return fmt(from, { month: 'long', year: 'numeric' });
  if (whole && from.slice(0, 4) === to.slice(0, 4)) return `${fmt(from, { month: 'long' })} to ${fmt(to, { month: 'long', year: 'numeric' })}`;
  if (whole) return `${fmt(from, { month: 'short', year: 'numeric' })} to ${fmt(to, { month: 'short', year: 'numeric' })}`;
  const day = { month: 'short', day: 'numeric', year: 'numeric' } as const;
  return from === to ? fmt(from, day) : `${fmt(from, day)} to ${fmt(to, day)}`;
}
