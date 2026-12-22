import type { Account, Category, Cents, ISODate, ISOMonth, RecurringEntry } from '../types';
import type { Expense, Income, IncomeCategory, Transfer } from '../types';
import { scope, sourceTreatment, totalsOf, type Movement, type Totals } from './accounting';
import { shiftMonth } from './money';
import { categoryStatusesFrom, spendingBreakdown, type SpendingBreakdown } from './selectors';
import { occurrencesBetween, indexLogged, occurrenceState, lastDayOf } from './recurrence';

/**
 * The monthly review: one month, one currency, everything computed from the
 * same Movements as the dashboard (lib/accounting.ts), plus plain-language
 * observations. Every observation is a deterministic rule over these
 * numbers, and a rule only produces a sentence when the data supports it.
 * Nothing is estimated, and an unfinished month is always labeled as such.
 */

export interface ReviewCategory {
  id: string;
  name: string;
  color: string;
  icon: string;
  /** Budget usage in the month: purchases minus refunds and credits back to it. */
  spent: Cents;
  spentPrev: Cents;
  budget: Cents;
  kind: 'spending' | 'debt' | 'savings';
  state: 'none' | 'under' | 'near' | 'over';
}

export interface ReviewItem {
  table: 'expenses' | 'incomes' | 'transfers';
  id: string;
  date: ISODate;
  name: string;
  amount: Cents;
  reason: string;
}

export interface Observation {
  tone: 'good' | 'bad' | 'neutral';
  /** Text with amounts as {0}, {1}… so the page can hide them in privacy mode. */
  template: string;
  amounts: Cents[];
}

export interface MonthlyReview {
  month: ISOMonth;
  currency: string;
  /** False while the month is still running (or in the future). */
  complete: boolean;
  daysElapsed: number;
  daysInMonth: number;
  totals: Totals;
  prev: Totals;
  breakdown: SpendingBreakdown;
  categories: ReviewCategory[];
  largest: Array<{ id: string; date: ISODate; name: string; amount: Cents; categoryId: string | null }>;
  recurring: Array<{ entry: RecurringEntry; dueDate: ISODate; state: 'logged' | 'skipped' | 'open' }>;
  uncategorized: ReviewItem[];
  needsReview: ReviewItem[];
  observations: Observation[];
}

export interface ReviewInput {
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  recurringEntries: RecurringEntry[];
  /** Optional: lets the card-payment checks see account types and names. */
  accounts?: Account[];
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);
const REFUND_WORDS = /\b(refund(s|ed)?|returns?|returned|reimburs\w*|cash ?back|reversals?|chargebacks?)\b/i;

const CARD_WORDS = /\b(amex|american express|visa|master ?card|discover|credit ?card)\b/i;
const PAYMENT_WORDS = /\b(payment|pmt|autopay|auto pay|bill ?pay)\b/i;

/**
 * Entries worth a second look, over any set of movements (one month for the
 * review, any period for the PDF). These are only flags: nothing here
 * changes a transaction.
 * - An "income" whose name or source reads like a refund.
 * - A card-to-bank move whose meaning had to be guessed.
 * - A payment to a card recorded as a plain transfer, or as spending.
 */
export function reviewFlags(
  input: Pick<ReviewInput, 'incomeCategories' | 'expenses' | 'incomes' | 'transfers' | 'accounts'>,
  scoped: Movement[],
): ReviewItem[] {
  const live = (r: { deleted: boolean }) => !r.deleted;
  const byKey = new Map(scoped.map((mv) => [`${mv.table}:${mv.id}`, mv]));
  const accounts = new Map((input.accounts ?? []).map((a) => [a.id, a]));
  const out: ReviewItem[] = [];
  const sources = new Map(input.incomeCategories.map((s) => [s.id, s]));
  for (const i of input.incomes) {
    const mv = live(i) ? byKey.get(`incomes:${i.id}`) : undefined;
    if (mv?.kind !== 'income') continue;
    const src = i.sourceId ? sources.get(i.sourceId) : undefined;
    if (REFUND_WORDS.test(i.name) || (src && REFUND_WORDS.test(src.name) && sourceTreatment(src) === 'income')) {
      out.push({ table: 'incomes', id: i.id, date: i.date, name: i.name, amount: i.amount, reason: 'Counted as income, but the name suggests a refund' });
    }
  }
  for (const t of input.transfers) {
    const mv = live(t) ? byKey.get(`transfers:${t.id}`) : undefined;
    if (!mv) continue;
    if (mv.derived && mv.kind === 'cash_advance') {
      out.push({ table: 'transfers', id: t.id, date: t.date, name: t.name, amount: t.amount, reason: 'Money from a card to a bank account: a cash advance or a card refund?' });
      continue;
    }
    if (mv.kind !== 'transfer' || mv.reversed) continue;
    const to = t.toAccountId ? accounts.get(t.toAccountId) : undefined;
    if (to?.type === 'credit_card') {
      out.push({ table: 'transfers', id: t.id, date: t.date, name: t.name, amount: t.amount, reason: 'A transfer to a credit card that is not marked as a card payment' });
    } else if (CARD_WORDS.test(t.name) || (to && CARD_WORDS.test(to.name))) {
      out.push({
        table: 'transfers',
        id: t.id,
        date: t.date,
        name: t.name,
        amount: t.amount,
        reason: to ? `Looks like a card payment, but ${to.name} is not set up as a credit card` : 'Looks like a card payment, but it is recorded as a plain transfer',
      });
    }
  }
  for (const e of input.expenses) {
    const mv = live(e) ? byKey.get(`expenses:${e.id}`) : undefined;
    if (!mv || mv.kind === 'adjustment') continue;
    if (CARD_WORDS.test(e.name) && PAYMENT_WORDS.test(e.name)) {
      out.push({ table: 'expenses', id: e.id, date: e.date, name: e.name, amount: e.amount, reason: 'Counted as spending, but the name suggests a card payment. If so, the purchases are counted twice' });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function buildMonthlyReview(
  input: ReviewInput,
  movements: Movement[],
  month: ISOMonth,
  currency: string,
  today: ISODate,
): MonthlyReview {
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = lastDayOf(y, m);
  const thisMonth = today.slice(0, 7);
  const complete = month < thisMonth;
  const daysElapsed = month < thisMonth ? daysInMonth : month === thisMonth ? Number(today.slice(8, 10)) : 0;

  const scoped = scope(movements, currency, month);
  const totals = totalsOf(scoped);
  const prev = totalsOf(scope(movements, currency, shiftMonth(month, -1)));
  const breakdown = spendingBreakdown(input.categories, movements, month, currency);

  // Per category: budget usage (purchases minus credits back to it) this
  // month and last, the same figure the budget cards show.
  const categories: ReviewCategory[] = categoryStatusesFrom(input.categories, movements, month, currency)
    .map((s) => {
      const budget = s.category.budgets[currency] ?? 0;
      const spent = s.expenseThisMonth;
      const state: ReviewCategory['state'] = budget <= 0 ? 'none' : spent > budget ? 'over' : spent >= budget * 0.85 ? 'near' : 'under';
      return {
        id: s.category.id,
        name: s.category.name,
        color: s.category.color,
        icon: s.category.icon,
        kind: s.category.kind ?? 'spending',
        spent,
        spentPrev: s.expenseLastMonth,
        budget,
        state,
      };
    })
    .filter((c) => c.spent !== 0 || c.spentPrev !== 0 || c.budget > 0);

  const live = (r: { deleted: boolean }) => !r.deleted;
  const inMonthCur = new Set(scoped.map((mv) => `${mv.table}:${mv.id}`));
  const monthExpenses = input.expenses.filter((e) => live(e) && inMonthCur.has(`expenses:${e.id}`));

  const kindById = new Map(scoped.map((mv) => [`${mv.table}:${mv.id}`, mv]));
  const largest = monthExpenses
    .filter((e) => {
      const mv = kindById.get(`expenses:${e.id}`);
      return mv && mv.kind !== 'adjustment';
    })
    .sort((a, b) => b.amount - a.amount || a.date.localeCompare(b.date))
    .slice(0, 5)
    .map((e) => ({ id: e.id, date: e.date, name: e.name, amount: e.amount, categoryId: kindById.get(`expenses:${e.id}`)?.categoryId ?? null }));

  const uncategorized: ReviewItem[] = monthExpenses
    .filter((e) => {
      const mv = kindById.get(`expenses:${e.id}`);
      return mv && mv.kind !== 'adjustment' && !mv.categoryId;
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => ({ table: 'expenses', id: e.id, date: e.date, name: e.name, amount: e.amount, reason: 'No category' }));

  const needsReview = reviewFlags(input, scoped);

  // Recurring entries that fall in this month, and what happened to each.
  const logged = indexLogged([...input.expenses, ...input.incomes, ...input.transfers]);
  const recurring = input.recurringEntries
    .filter(live)
    .flatMap((entry) =>
      occurrencesBetween(entry, `${month}-01`, `${month}-${String(daysInMonth).padStart(2, '0')}`).map((dueDate) => ({
        entry,
        dueDate,
        state: occurrenceState(entry, dueDate, logged),
      })),
    )
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const observations = observe({ totals, prev, categories, uncategorized, needsReview, complete, breakdown });
  return { month, currency, complete, daysElapsed, daysInMonth, totals, prev, breakdown, categories, largest, recurring, uncategorized, needsReview, observations };
}

/** Minimum change worth mentioning: $10 (1,000 cents) and 10%. */
const MIN_CHANGE = 1000;

function observe(r: {
  totals: Totals;
  prev: Totals;
  categories: ReviewCategory[];
  uncategorized: ReviewItem[];
  needsReview: ReviewItem[];
  complete: boolean;
  breakdown: SpendingBreakdown;
}): Observation[] {
  const out: Observation[] = [];
  const { totals, prev, complete } = r;

  for (const c of r.categories.filter((c) => c.state === 'over').sort((a, b) => b.spent - b.budget - (a.spent - a.budget))) {
    out.push({ tone: 'bad', template: `Your ${c.name} budget is {0} over its limit.`, amounts: [c.spent - c.budget] });
  }

  // Category changes vs last month. In an unfinished month only "already
  // more than all of last month" is a fair statement; "less" isn't yet.
  // No comparison at all when there is nothing recorded last month to compare with.
  const prevHasData = prev.spending !== 0 || prev.income !== 0 || prev.cashOut !== 0;
  const changes = (prevHasData ? r.categories : [])
    .filter((c) => c.kind === 'spending' && (c.spentPrev > 0 || c.spent > 0))
    .map((c) => ({ c, diff: c.spent - c.spentPrev }))
    .filter(({ c, diff }) => Math.abs(diff) >= MIN_CHANGE && Math.abs(diff) >= Math.max(c.spentPrev, 1) * 0.1)
    .filter(({ c, diff }) => complete || (diff > 0 && c.spentPrev > 0))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, 3);
  for (const { c, diff } of changes) {
    if (complete) {
      out.push({ tone: diff < 0 ? 'good' : 'bad', template: `You spent {0} ${diff < 0 ? 'less' : 'more'} on ${c.name} than last month.`, amounts: [Math.abs(diff)] });
    } else {
      out.push({ tone: 'bad', template: `${c.name} spending is already {0} more than all of last month.`, amounts: [diff] });
    }
  }

  if (r.uncategorized.length > 0) {
    const n = r.uncategorized.length;
    out.push({ tone: 'neutral', template: `${countWord(n)} ${n === 1 ? 'expense has' : 'expenses have'} no category.`, amounts: [] });
  }
  if (r.needsReview.length > 0) {
    const n = r.needsReview.length;
    out.push({ tone: 'neutral', template: `${countWord(n)} ${n === 1 ? 'entry needs' : 'entries need'} a second look.`, amounts: [] });
  }
  if (totals.income > 0) {
    const pct = Math.round((totals.spending / totals.income) * 100);
    out.push({ tone: pct <= 100 ? 'neutral' : 'bad', template: `Spending was ${pct}% of income${complete ? '' : ' so far'}.`, amounts: [] });
  } else if (complete && (totals.spending > 0 || prev.income > 0)) {
    out.push({ tone: 'neutral', template: 'No income was recorded this month.', amounts: [] });
  }
  if (r.breakdown.credits > 0) {
    out.push({ tone: 'good', template: 'Refunds and credits reduced spending by {0}.', amounts: [r.breakdown.credits] });
  }
  if (totals.savings > 0) {
    out.push({ tone: 'good', template: 'You moved {0} to savings and investments.', amounts: [totals.savings] });
  }
  if (totals.debtPayments > 0) {
    out.push({ tone: 'neutral', template: 'You paid {0} toward cards and loans.', amounts: [totals.debtPayments] });
  }
  if (complete && prev.spending > 0 && totals.spending > 0) {
    const diff = totals.spending - prev.spending;
    if (Math.abs(diff) >= MIN_CHANGE && Math.abs(diff) >= prev.spending * 0.1) {
      out.push({ tone: diff < 0 ? 'good' : 'bad', template: `Total spending was {0} ${diff < 0 ? 'lower' : 'higher'} than last month.`, amounts: [Math.abs(diff)] });
    }
  }
  return out;
}

/** Fills an observation's {n} placeholders. */
export function renderObservation(o: Observation, format: (c: Cents) => string): string {
  return o.template.replace(/\{(\d+)\}/g, (_, i) => format(o.amounts[Number(i)] ?? 0));
}

