/**
 * The accounting engine: the ONE place that decides what each stored row
 * means financially. Every dashboard figure, report, chart, budget and
 * balance is built from the `Movement`s produced here, so the same rules
 * apply everywhere and no UI component carries its own classification.
 *
 * Storage is unchanged in shape: rows still live in three tables (expenses,
 * incomes, transfers) with positive amounts. Each row may now carry an
 * optional `kind`; when it doesn't, its meaning is derived — an income from
 * its source's treatment, a transfer from the two account types, an
 * expense is a purchase. Nothing is rewritten to apply these rules.
 *
 * ── Definitions (per month, per currency) ───────────────────────────────
 *  Income              Earned income only: rows whose treatment is 'income'
 *                      (salary, dividends, interest earned…). Never transfers,
 *                      refunds, reimbursements, rewards, loan proceeds,
 *                      balance adjustments or credit-limit changes.
 *  Spending            Purchases, interest and fees in spending categories
 *                      (or uncategorised), MINUS refunds, reimbursements and
 *                      rewards. Recognised when the purchase happens — a card
 *                      purchase counts in its month; paying the card later
 *                      never counts again. Refunds count in the month they
 *                      arrive (see REFUND POLICY).
 *  Income − spending   The "net" headline. Not the same as cash movement.
 *  Cash in / cash out  Money crossing the boundary of your cash accounts
 *                      (checking, savings, NRO/NRE, cash, other, or no
 *                      account). Transfers between two cash accounts are not
 *                      cash in or out. A card purchase is NOT cash out; the
 *                      card payment is.
 *  Net cash movement   Cash in − cash out.
 *  Debt payments       Credit card payments, loan principal repaid, and
 *                      expenses in 'debt' categories.
 *  Savings allocations Transfers into savings/investment accounts from other
 *                      account types, and expenses in 'savings' categories.
 *  Budget usage        Per category: expenses (any non-adjustment kind) +
 *                      transfers tagged to the category − refunds,
 *                      reimbursements and rewards credited to it.
 *  Budget remaining    Σ over BUDGETED categories of (budget − usage). Spending
 *                      in categories without a budget does not reduce it.
 *
 * REFUND POLICY: a refund, reimbursement or reward reduces spending in the
 * month it is received, credited to its category (its own categoryId, else
 * the category of the expense it refunds, else uncategorised). Past months
 * are never rewritten by a later refund, so a closed month's report stays
 * as it was when you reviewed it.
 *
 * BALANCES follow the stored ledger exactly (initial + in − out). The only
 * kinds that don't move a balance are a transfer marked reversed and an
 * income explicitly classified 'credit_limit' (a limit change is not money).
 * A legacy income whose SOURCE merely implies credit_limit keeps moving its
 * balance until it is reviewed, so no historical balance changes silently.
 * An account with an `openingDate` ignores rows dated on or before it: its
 * opening balance already reflects them (the paying account still moves).
 *
 * LOANS (see lib/loans.ts for the profile and estimates). A loan's balance
 * is its wallet account; a repayment is a transfer into it:
 *  - principal (amount − interest − fees) reduces the loan; interest and
 *    fees count as spending; principal counts as a debt payment, never as
 *    spending; the whole payment counts toward its budget category;
 *  - from a tracked account: that account goes down by the whole amount;
 *  - from your own untracked account (no from-account): no cash movement;
 *  - paid by someone else (funding 'third_party'): ONLY the loan moves. It
 *    is not your cash, spending, debt payment, budget use or income;
 *  - split not recorded (interest and fees unset): the whole payment
 *    reduces the loan, and lib/loans.ts marks the principal as unconfirmed;
 *  - an expense linked to a loan (loanAccountId) counts the same way as a
 *    repayment from its account, so linking never duplicates cash out;
 *  - a disbursement (transfer out of the loan) raises what is owed; it is
 *    cash in only when it lands in a tracked cash account, never income.
 * PAST PAYMENTS (loanEvents of type 'payment' and 'link', see types.ts) are
 * records on the loan only. They never move a bank account and never count
 * as cash, spending, debt payments or budget use: a linked transaction keeps
 * the effect it already has, and a hand-entered past payment has none. The
 * one thing either can do is lower the loan's principal, and only when the
 * user marked it as not yet reflected in the balance ('balance') and its
 * principal is known. That applies whatever its date, because the user said
 * the opening balance doesn't include it.
 * INVESTMENTS (lib/investments.ts, types InvestmentActivity). Wherever an
 * investment moves a tracked account, that movement is an ordinary ledger
 * row, so balances never change here and nothing is counted twice:
 *  - a row the investments feature created for an investment (a transfer
 *    from the funding account) counts as a savings allocation, never as
 *    spending; its conversion fee, if any, is spending;
 *  - a linked existing transaction keeps its effect exactly as it was,
 *    UNLESS the user chose "count as investing" for it: then the linked
 *    part moves from spending to savings (its budget use is unchanged);
 *  - platform fees are separate fee expenses (spending, and budget use in
 *    their category); withdrawals are transfers in, never income; only a
 *    dividend the user records as income is income.
 * CROSS-CURRENCY transfers (toAmount set, accounts in different currencies)
 * become two movements, one per currency: the source leg carries the money
 * that left (cash out, transfer fees as spending, budget use) and the
 * destination leg what arrived (loan principal, interest, debt payment).
 * Currencies are never added together.
 */
import type {
  Account,
  AccountType,
  Category,
  CategoryKind,
  Cents,
  Expense,
  ExpenseKind,
  Income,
  IncomeCategory,
  IncomeTreatment,
  InvestmentActivity,
  ISOMonth,
  Loan,
  LoanEvent,
  Transfer,
  TransferKind,
} from '../types';
import { nameKey } from './names';

/* ------------------------------ Account types ----------------------------- */

const CASH_TYPES: ReadonlySet<AccountType> = new Set(['checking', 'savings', 'nro', 'nre', 'cash', 'other']);
const SAVINGS_TYPES: ReadonlySet<AccountType> = new Set(['savings', 'investment', 'nre']);

/** A cash account holds spendable money. No account at all is treated as cash (paid in cash). */
export function isCashAccount(account: Account | null | undefined): boolean {
  return !account || CASH_TYPES.has(account.type);
}

/** Credit cards and loans: a negative balance is money owed. */
export function isLiability(account: Account | null | undefined): boolean {
  return !!account && (account.type === 'credit_card' || account.type === 'loan');
}

/* ------------------------------ Classification ---------------------------- */

/** Built-in income sources and what they mean. Matched by normalized name, and only for these exact defaults. */
const DEFAULT_SOURCE_TREATMENTS: Record<string, IncomeTreatment> = {
  [nameKey('Salary')]: 'income',
  [nameKey('Dividend')]: 'income',
  [nameKey('Credit Rewards')]: 'reward',
  [nameKey('Return / Refund Credits')]: 'refund',
  [nameKey('Splitwise')]: 'reimbursement',
  [nameKey('Debt Repayment')]: 'reimbursement',
  [nameKey('Money Transfer')]: 'transfer',
  [nameKey('Credit Limit Increased')]: 'credit_limit',
};

/** A source's treatment: its own setting, else the meaning of the built-in default it is named after, else earned income. */
export function sourceTreatment(source: Pick<IncomeCategory, 'name' | 'treatment'> | null | undefined): IncomeTreatment {
  if (!source) return 'income';
  if (source.treatment) return source.treatment;
  return DEFAULT_SOURCE_TREATMENTS[nameKey(source.name)] ?? 'income';
}

/** Whether a source's treatment comes from its stored setting or from the built-in default rule. */
export function sourceTreatmentIsDerived(source: Pick<IncomeCategory, 'name' | 'treatment'>): boolean {
  return !source.treatment && nameKey(source.name) in DEFAULT_SOURCE_TREATMENTS;
}

export interface TransferSuggestion {
  kind: TransferKind;
  /** True when account types alone can't settle the meaning — the form must ask. */
  ambiguous: boolean;
  /** The classifications that make sense for this pair, suggested first. */
  options: TransferKind[];
}

/** What a movement between two account types most likely is. */
export function suggestTransferKind(from: Account | null | undefined, to: Account | null | undefined): TransferSuggestion {
  const f = from?.type;
  const t = to?.type;
  if (t === 'credit_card' && f !== 'credit_card') return { kind: 'card_payment', ambiguous: false, options: ['card_payment', 'transfer'] };
  if (f === 'loan' && t !== 'loan') return { kind: 'loan_disbursement', ambiguous: false, options: ['loan_disbursement', 'transfer'] };
  if (t === 'loan' && f !== 'loan') return { kind: 'loan_repayment', ambiguous: false, options: ['loan_repayment', 'transfer'] };
  if (f === 'credit_card' && t !== 'credit_card' && t !== undefined)
    return { kind: 'cash_advance', ambiguous: true, options: ['cash_advance', 'credit_refund', 'transfer'] };
  return { kind: 'transfer', ambiguous: false, options: ['transfer'] };
}

export type MovementKind =
  | 'income'
  | 'expense'
  | 'card_purchase'
  | 'interest'
  | 'fee'
  | 'adjustment'
  | 'refund'
  | 'card_refund'
  | 'reimbursement'
  | 'reward'
  | 'transfer_in'
  | 'loan_proceeds'
  | 'credit_limit'
  | 'past_payment'
  | TransferKind;

export const MOVEMENT_LABELS: Record<MovementKind, string> = {
  income: 'Income',
  expense: 'Expense',
  card_purchase: 'Card purchase',
  interest: 'Interest',
  fee: 'Fee',
  adjustment: 'Balance adjustment',
  refund: 'Refund',
  card_refund: 'Card refund',
  reimbursement: 'Reimbursement',
  reward: 'Reward',
  transfer_in: 'Transfer in',
  loan_proceeds: 'Loan proceeds',
  credit_limit: 'Credit limit change',
  past_payment: 'Past loan payment',
  transfer: 'Transfer',
  card_payment: 'Card payment',
  loan_repayment: 'Loan repayment',
  loan_disbursement: 'Loan disbursement',
  cash_advance: 'Cash advance',
  credit_refund: 'Card credit refund',
};

export const EXPENSE_KIND_LABELS: Record<ExpenseKind, string> = {
  purchase: 'Purchase',
  interest: 'Interest charge',
  fee: 'Fee',
  adjustment: 'Balance adjustment',
};

export const INCOME_TREATMENT_LABELS: Record<IncomeTreatment, string> = {
  income: 'Earned income',
  refund: 'Refund',
  reimbursement: 'Reimbursement / shared expense',
  reward: 'Cashback or reward',
  transfer: 'Transfer from outside',
  loan: 'Loan proceeds',
  adjustment: 'Balance adjustment',
  credit_limit: 'Credit limit change',
};

export const INCOME_TREATMENT_HINTS: Record<IncomeTreatment, string> = {
  income: 'Counts as income.',
  refund: 'Reduces spending in its category. Not income.',
  reimbursement: 'Reduces your share of spending. Not income.',
  reward: 'Treated as a rebate that reduces spending. Not income.',
  transfer: 'Your own money arriving from an account not tracked here. Not income.',
  loan: 'Borrowed money. Cash in, not income.',
  adjustment: 'Corrects a balance only. Not income or spending.',
  credit_limit: 'Not money. Change the card’s limit from the account instead.',
};

export const TRANSFER_KIND_LABELS: Record<TransferKind, string> = {
  transfer: 'Internal transfer',
  card_payment: 'Credit card payment',
  loan_repayment: 'Loan repayment',
  loan_disbursement: 'Loan disbursement',
  cash_advance: 'Cash advance',
  credit_refund: 'Card credit refund',
};

export const CATEGORY_KIND_LABELS: Record<CategoryKind, string> = {
  spending: 'Spending',
  debt: 'Debt repayment',
  savings: 'Savings & investing',
};

/* -------------------------------- Movements ------------------------------- */

export interface Movement {
  id: string;
  table: 'expenses' | 'incomes' | 'transfers' | 'loanEvents';
  kind: MovementKind;
  date: string;
  month: ISOMonth;
  currency: string;
  amount: Cents;
  /** Contribution to earned income. */
  income: Cents;
  /** Contribution to recognised spending (negative for refunds/rewards/reimbursements). */
  spending: Cents;
  /** The category this movement's spending and budget effect is attributed to. */
  categoryId: string | null;
  /** Contribution to that category's budget usage (negative for credits). */
  budget: Cents;
  sourceId: string | null;
  cashIn: Cents;
  cashOut: Cents;
  debtPayment: Cents;
  savings: Cents;
  /** Signed balance changes this movement applies, by account id. */
  effects: Array<[string, Cents]>;
  /** For transfers: true when the kind came from the account types rather than an explicit choice. */
  derived: boolean;
  reversed: boolean;
  /** Cross-currency transfers only: which of the two movements this is. */
  leg?: 'source' | 'destination';
  /** A loan payment made by someone else: it moves only the loan. */
  paidByOthers?: boolean;
  /** Carries an investment (see INVESTMENTS above): counted as a savings allocation. */
  invested: boolean;
}

export interface LedgerInput {
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  /** Optional: loan profiles and their past-payment records (see PAST PAYMENTS above). */
  loans?: Loan[];
  loanEvents?: LoanEvent[];
  /** Optional: investment activity, which decides how the ledger rows it created or linked are counted. */
  investmentActivities?: InvestmentActivity[];
}

/* ------------------------------- Investments ------------------------------ */

/** Activity kinds where money goes INTO an investment from outside the platform. */
export const INVESTING_KINDS: ReadonlySet<InvestmentActivity['kind']> = new Set(['invest', 'deposit']);

/** The stable id of the link between a transaction and an investment: one per transaction, on every device. */
export const investmentLinkId = (table: 'expenses' | 'transfers' | 'incomes', txId: string) => `invlink_${table}_${txId}`;

interface InvestedRow {
  /** The part of the row that was invested, in the row's currency. Null: all of it. */
  part: Cents | null;
  /** Conversion fee inside the row (managed rows to an untracked platform), counted as spending. */
  fxFee: Cents;
  /**
   * Money already inside investments moving around (a withdrawal, a move
   * between platforms) or someone else's money (an employer contribution):
   * never your savings, never income.
   */
  neutral: boolean;
}

/** Ledger rows ("table:id") that carry an investment, and how each should be counted. */
export function investedRows(activities: InvestmentActivity[] | undefined): Map<string, InvestedRow> {
  const out = new Map<string, InvestedRow>();
  for (const a of activities ?? []) {
    if (a.deleted || !a.txTable || !a.txId) continue;
    const key = `${a.txTable}:${a.txId}`;
    if (a.managed && (a.kind === 'withdrawal' || a.kind === 'move' || a.kind === 'contribution' || a.funding === 'third_party')) {
      out.set(key, { part: null, fxFee: 0, neutral: true });
      continue;
    }
    if (!INVESTING_KINDS.has(a.kind)) continue;
    if (!a.managed && !a.reclassify) continue;
    out.set(key, { part: a.managed ? null : (a.allocated ?? null), fxFee: a.managed ? Math.max(0, a.fxFee ?? 0) : 0, neutral: false });
  }
  return out;
}

/* ------------------------------ Past payments ----------------------------- */

export interface PaymentParts {
  amount: Cents;
  /** Each part, or null when not known. */
  principal: Cents | null;
  interest: Cents | null;
  fees: Cents | null;
  /** The part of the payment not assigned to principal, interest or fees. */
  unallocated: Cents;
}

/**
 * The split of a payment from whatever parts are known. When exactly one
 * part is missing it is what remains; otherwise unknown parts stay unknown
 * (never zero, never "all principal") and are counted as unallocated.
 */
export function paymentParts(amount: Cents, principal: Cents | null | undefined, interest: Cents | null | undefined, fees: Cents | null | undefined): PaymentParts {
  let p = principal ?? null;
  let i = interest ?? null;
  let f = fees ?? null;
  const missing = [p, i, f].filter((v) => v == null).length;
  const known = (p ?? 0) + (i ?? 0) + (f ?? 0);
  const rest = amount - known;
  if (missing === 1 && rest >= 0) {
    if (p == null) p = rest;
    else if (i == null) i = rest;
    else f = rest;
  }
  return { amount, principal: p, interest: i, fees: f, unallocated: Math.max(0, amount - (p ?? 0) - (i ?? 0) - (f ?? 0)) };
}

/** Whether a past payment is already in the opening balance, or lowers what is owed. */
export function reflectedOf(ev: Pick<LoanEvent, 'reflected' | 'date'>, account: Pick<Account, 'openingDate'> | null | undefined): 'opening' | 'balance' {
  if (ev.reflected) return ev.reflected;
  return account?.openingDate && ev.date <= account.openingDate ? 'opening' : 'balance';
}

export const isPastPayment = (ev: Pick<LoanEvent, 'type'>) => ev.type === 'payment' || ev.type === 'link';

/** The stable id of the link between a transaction and a loan: one per transaction, on every device. */
export const linkId = (table: 'expenses' | 'transfers', txId: string) => `link_${table}_${txId}`;

/** id → canonical id, following `mergedInto` chains (cycle-safe). */
export function aliasMap(rows: Array<{ id: string; mergedInto?: string | null }>): Map<string, string> {
  const next = new Map<string, string>();
  for (const r of rows) if (r.mergedInto && r.mergedInto !== r.id) next.set(r.id, r.mergedInto);
  const out = new Map<string, string>();
  for (const id of next.keys()) {
    let cur = id;
    const seen = new Set<string>([cur]);
    while (next.has(cur)) {
      const n = next.get(cur) as string;
      if (seen.has(n)) break;
      seen.add(n);
      cur = n;
    }
    out.set(id, cur);
  }
  return out;
}

/**
 * The aliases every READ uses: `mergedInto` chains (aliasMap), plus one
 * read-time rule for history that predates merging — a category or source
 * that was deleted without being merged resolves to the live row with the
 * same normalized name, when exactly one such row exists. That is how
 * "deleted Groceries, recreated Groceries" stops showing as two slices in
 * the spending breakdown. Nothing is rewritten: Data health still offers to
 * reconnect those references permanently, and integrity planning keeps
 * using plain aliasMap so it can see them.
 */
export function canonicalAliases(
  rows: Array<{ id: string; name: string; deleted: boolean; mergedInto?: string | null }>,
): Map<string, string> {
  const out = aliasMap(rows);
  const liveByKey = new Map<string, string | null>();
  for (const r of rows) {
    if (r.deleted) continue;
    const k = nameKey(r.name);
    liveByKey.set(k, liveByKey.has(k) ? null : r.id);
  }
  for (const r of rows) {
    if (!r.deleted || out.has(r.id) || (r.mergedInto && r.mergedInto !== r.id)) continue;
    const target = liveByKey.get(nameKey(r.name));
    if (target) out.set(r.id, target);
  }
  // A row merged into one that was later deleted ends where that row now resolves,
  // so "merged into an archived copy" reaches the live category too.
  for (const [id, target] of out) {
    let cur = target;
    const seen = new Set([id, cur]);
    while (out.has(cur)) {
      const next = out.get(cur) as string;
      if (seen.has(next)) break;
      seen.add(next);
      cur = next;
    }
    out.set(id, cur);
  }
  return out;
}

export const resolveId = (id: string | null | undefined, aliases: Map<string, string>): string | null =>
  id ? (aliases.get(id) ?? id) : null;

/**
 * Turns every live row into a classified Movement. Pure and deterministic —
 * the whole app's financial picture is a function of this list.
 */
export function buildMovements(input: LedgerInput, homeCurrency: string): Movement[] {
  const accountById = new Map(input.accounts.map((a) => [a.id, a]));
  const catAlias = canonicalAliases(input.categories);
  const srcAlias = canonicalAliases(input.incomeCategories);
  const categoryById = new Map(input.categories.map((c) => [c.id, c]));
  const sourceById = new Map(input.incomeCategories.map((c) => [c.id, c]));
  const expenseById = new Map(input.expenses.map((e) => [e.id, e]));
  const invested = investedRows(input.investmentActivities);

  const catKind = (id: string | null): CategoryKind => (id ? (categoryById.get(id)?.kind ?? 'spending') : 'spending');
  /** A balance effect, unless the account's opening balance already includes rows from that date. */
  const effect = (m: { effects: Array<[string, Cents]> }, accountId: string | null | undefined, date: string, delta: Cents) => {
    if (!accountId) return;
    const opening = accountById.get(accountId)?.openingDate;
    if (opening && date <= opening) return;
    m.effects.push([accountId, delta]);
  };
  const currencyOf = (accountId: string | null | undefined) =>
    (accountId && accountById.get(accountId)?.currency) || homeCurrency;

  const out: Movement[] = [];
  const base = (row: { id: string; date: string; amount: Cents }, table: Movement['table']) => ({
    id: row.id,
    table,
    date: row.date,
    month: row.date.slice(0, 7),
    amount: row.amount,
    income: 0,
    spending: 0,
    categoryId: null as string | null,
    budget: 0,
    sourceId: null as string | null,
    cashIn: 0,
    cashOut: 0,
    debtPayment: 0,
    savings: 0,
    effects: [] as Array<[string, Cents]>,
    derived: false,
    reversed: false,
    invested: false,
  });

  /** Spending-like amount routed by the category's kind: consumption, debt or savings. */
  const route = (m: ReturnType<typeof base>, categoryId: string | null, amount: Cents, alwaysSpending = false) => {
    const k = alwaysSpending ? 'spending' : catKind(categoryId);
    if (k === 'debt') m.debtPayment += amount;
    else if (k === 'savings') m.savings += amount;
    else m.spending += amount;
  };

  for (const e of input.expenses) {
    if (e.deleted) continue;
    const account = e.accountId ? accountById.get(e.accountId) : null;
    const m = base(e, 'expenses');
    const kind = e.kind ?? 'purchase';
    const categoryId = resolveId(e.categoryId, catAlias);
    m.categoryId = categoryId;
    effect(m, e.accountId, e.date, -e.amount);
    const loan = e.loanAccountId ? accountById.get(e.loanAccountId) : null;
    if (loan && !loan.deleted && kind !== 'adjustment') {
      // A past expense the user linked to a loan: a repayment from its own account.
      const charges = Math.min(Math.max(0, (e.interest ?? 0) + (e.fees ?? 0)), e.amount);
      effect(m, loan.id, e.date, e.amount - charges);
      m.debtPayment = e.amount - charges;
      m.spending = charges;
      m.budget = e.amount;
      if (isCashAccount(account)) m.cashOut = e.amount;
      out.push({ ...m, kind: 'loan_repayment', currency: currencyOf(e.accountId) });
      continue;
    }
    let label: MovementKind;
    if (kind === 'adjustment') {
      label = 'adjustment';
    } else {
      label = kind === 'interest' ? 'interest' : kind === 'fee' ? 'fee' : account?.type === 'credit_card' ? 'card_purchase' : 'expense';
      route(m, categoryId, e.amount, kind === 'interest' || kind === 'fee');
      m.budget = e.amount;
      if (isCashAccount(account)) m.cashOut = e.amount;
      const inv = kind === 'purchase' ? invested.get(`expenses:${e.id}`) : undefined;
      if (inv && !inv.neutral && catKind(categoryId) === 'spending') {
        // The user chose to count this linked expense as investing: the invested part leaves spending.
        const part = Math.min(inv.part ?? e.amount, e.amount);
        m.spending -= part;
        m.savings += part;
        m.invested = true;
      }
    }
    out.push({ ...m, kind: label, currency: currencyOf(e.accountId) });
  }

  for (const i of input.incomes) {
    if (i.deleted) continue;
    const account = i.accountId ? accountById.get(i.accountId) : null;
    const m = base(i, 'incomes');
    const sourceId = resolveId(i.sourceId, srcAlias);
    m.sourceId = sourceId;
    const treatment: IncomeTreatment = i.kind ?? sourceTreatment(sourceId ? sourceById.get(sourceId) : null);
    const explicitLimit = i.kind === 'credit_limit';
    if (!explicitLimit) effect(m, i.accountId, i.date, i.amount);
    const cash = isCashAccount(account);
    let label: MovementKind;
    switch (treatment) {
      case 'income':
        label = 'income';
        m.income = i.amount;
        if (cash) m.cashIn = i.amount;
        break;
      case 'refund':
      case 'reimbursement':
      case 'reward': {
        label = treatment === 'refund' ? (account?.type === 'credit_card' ? 'card_refund' : 'refund') : treatment;
        const refunded = i.refundOf ? expenseById.get(i.refundOf) : null;
        const categoryId = resolveId(i.categoryId ?? refunded?.categoryId ?? null, catAlias);
        m.categoryId = categoryId;
        route(m, categoryId, -i.amount);
        m.budget = -i.amount;
        if (cash) m.cashIn = i.amount;
        break;
      }
      case 'transfer':
        label = 'transfer_in';
        if (cash) m.cashIn = i.amount;
        break;
      case 'loan':
        label = 'loan_proceeds';
        if (cash) m.cashIn = i.amount;
        break;
      case 'adjustment':
        label = 'adjustment';
        break;
      case 'credit_limit':
      default:
        label = 'credit_limit';
        break;
    }
    out.push({ ...m, kind: label, currency: currencyOf(i.accountId) });
  }

  for (const t of input.transfers) {
    if (t.deleted) continue;
    const from = t.fromAccountId ? accountById.get(t.fromAccountId) : null;
    const to = t.toAccountId ? accountById.get(t.toAccountId) : null;
    const m = base(t, 'transfers');
    const derived = !t.kind;
    const kind: TransferKind = t.kind ?? suggestTransferKind(from, to).kind;
    m.derived = derived;
    m.reversed = !!t.reversed;
    m.categoryId = resolveId(t.categoryId ?? null, catAlias);
    const currency = currencyOf(t.fromAccountId ?? t.toAccountId);
    if (t.reversed) {
      out.push({ ...m, kind, currency });
      continue;
    }
    const fromCash = isCashAccount(from) && !!t.fromAccountId;
    const toCash = isCashAccount(to) && !!t.toAccountId;
    const crossCurrency = !!(from && to && from.currency !== to.currency && t.toAmount != null && t.toAmount > 0);
    // What arrived at the destination, in its currency (the same as what left, unless cross-currency).
    const arrived = crossCurrency ? (t.toAmount as Cents) : t.amount;
    const split = kind === 'loan_repayment' ? Math.max(0, (t.interest ?? 0) + (t.fees ?? 0)) : 0;
    const charges = Math.min(split, arrived);
    const principal = arrived - charges;

    if (!t.fromAccountId && t.funding === 'third_party' && kind === 'loan_repayment') {
      // Someone else paid: the loan goes down, and nothing of yours moves.
      effect(m, t.toAccountId, t.date, principal);
      out.push({ ...m, kind, currency, budget: 0, paidByOthers: true });
      continue;
    }

    if (crossCurrency) {
      const source = { ...m, leg: 'source' as const };
      effect(source, t.fromAccountId, t.date, -t.amount);
      if (fromCash && !toCash) source.cashOut = t.amount;
      source.spending = Math.min(Math.max(0, t.fxFee ?? 0), t.amount);
      if (source.categoryId) source.budget = t.amount;
      out.push({ ...source, kind, currency: from!.currency });

      const dest = { ...base({ id: t.id, date: t.date, amount: arrived }, 'transfers'), derived, categoryId: m.categoryId, leg: 'destination' as const };
      effect(dest, t.toAccountId, t.date, principal);
      if (!fromCash && toCash) dest.cashIn = arrived;
      if (kind === 'card_payment') dest.debtPayment = arrived;
      else if (kind === 'loan_repayment') {
        dest.debtPayment = principal;
        dest.spending = charges;
      } else if (kind === 'transfer' && SAVINGS_TYPES.has(to!.type) && !SAVINGS_TYPES.has(from!.type)) dest.savings = arrived;
      const inv = kind === 'transfer' ? invested.get(`transfers:${t.id}`) : undefined;
      if (inv) {
        dest.savings = inv.neutral ? 0 : arrived;
        dest.invested = true;
      }
      out.push({ ...dest, kind, currency: to!.currency });
      continue;
    }

    effect(m, t.fromAccountId, t.date, -t.amount);
    effect(m, t.toAccountId, t.date, principal);
    if (fromCash && !toCash) m.cashOut = t.amount;
    if (!fromCash && toCash) m.cashIn = t.amount;

    if (kind === 'card_payment') m.debtPayment = t.amount;
    else if (kind === 'loan_repayment') {
      m.debtPayment = principal;
      m.spending = charges;
    } else if (kind === 'transfer' && to && SAVINGS_TYPES.has(to.type) && !(from && SAVINGS_TYPES.has(from.type))) {
      m.savings = t.amount;
    }
    const inv = kind === 'transfer' ? invested.get(`transfers:${t.id}`) : undefined;
    if (inv?.neutral) {
      m.savings = 0;
      if (!t.fromAccountId) m.cashIn = 0; // someone else's money arriving on a platform
      m.invested = true;
    } else if (inv) {
      // Money moved into an investment. A conversion fee inside it is spending; the rest is a savings allocation, counted once.
      const part = Math.min(inv.part ?? t.amount, t.amount);
      const fee = Math.min(inv.fxFee, part);
      m.savings = part - fee;
      m.spending += fee;
      if (!t.fromAccountId) m.cashIn = 0; // from your own account that isn't tracked here: no tracked cash moved
      m.invested = true;
    }
    if (m.categoryId) m.budget = t.amount;
    out.push({ ...m, kind, currency });
  }

  // Past payments: only the loan can move, and only when not already in its opening balance.
  if (input.loanEvents?.length) {
    const liveLoans = new Map((input.loans ?? []).filter((l) => !l.deleted).map((l) => [l.id, l]));
    const liveTx = (table: 'expenses' | 'transfers', id: string) => {
      const rows: Array<{ id: string; deleted: boolean }> = table === 'expenses' ? input.expenses : input.transfers;
      return rows.some((r) => r.id === id && !r.deleted);
    };
    for (const ev of input.loanEvents) {
      if (ev.deleted || !isPastPayment(ev) || !(ev.amount && ev.amount > 0)) continue;
      const loan = liveLoans.get(ev.loanId);
      const account = loan ? accountById.get(loan.accountId) : null;
      if (!loan || !account || account.deleted) continue;
      if (ev.type === 'link' && (!ev.txTable || !ev.txId || !liveTx(ev.txTable, ev.txId))) continue;
      if (reflectedOf(ev, account) !== 'balance') continue;
      const parts = paymentParts(ev.amount, ev.principal, ev.interest, ev.fees);
      if (parts.principal == null || parts.principal <= 0) continue;
      const m = base({ id: ev.id, date: ev.date, amount: ev.amount }, 'loanEvents');
      m.effects.push([account.id, parts.principal]);
      out.push({ ...m, kind: 'past_payment', currency: account.currency });
    }
  }

  return out;
}

/* --------------------------------- Metrics -------------------------------- */

export interface Totals {
  income: Cents;
  spending: Cents;
  net: Cents;
  cashIn: Cents;
  cashOut: Cents;
  netCash: Cents;
  debtPayments: Cents;
  savings: Cents;
  /** Refunds, reimbursements and rewards received (positive). */
  credits: Cents;
}

export const ZERO_TOTALS: Totals = {
  income: 0,
  spending: 0,
  net: 0,
  cashIn: 0,
  cashOut: 0,
  netCash: 0,
  debtPayments: 0,
  savings: 0,
  credits: 0,
};

const CREDIT_KINDS: ReadonlySet<MovementKind> = new Set(['refund', 'card_refund', 'reimbursement', 'reward']);

export function totalsOf(movements: Movement[]): Totals {
  const t = { ...ZERO_TOTALS };
  for (const m of movements) {
    t.income += m.income;
    t.spending += m.spending;
    t.cashIn += m.cashIn;
    t.cashOut += m.cashOut;
    t.debtPayments += m.debtPayment;
    t.savings += m.savings;
    if (CREDIT_KINDS.has(m.kind)) t.credits += m.amount;
  }
  t.net = t.income - t.spending;
  t.netCash = t.cashIn - t.cashOut;
  return t;
}

export const scope = (movements: Movement[], currency: string, month?: ISOMonth): Movement[] =>
  movements.filter((m) => m.currency === currency && (month === undefined || m.month === month));

export function monthTotals(movements: Movement[], month: ISOMonth, currency: string): Totals {
  return totalsOf(scope(movements, currency, month));
}

/** Budget usage per (canonical) category id for one month and currency. */
export function categoryUsage(movements: Movement[], month: ISOMonth, currency: string): Map<string, Cents> {
  const usage = new Map<string, Cents>();
  for (const m of movements) {
    if (m.month !== month || m.currency !== currency || !m.categoryId || m.budget === 0) continue;
    usage.set(m.categoryId, (usage.get(m.categoryId) ?? 0) + m.budget);
  }
  return usage;
}

/** Spending per category (canonical id, or 'none') — what the breakdown donut and trend charts show. */
export function spendingByCategory(movements: Movement[]): Map<string, Cents> {
  const out = new Map<string, Cents>();
  for (const m of movements) {
    if (m.spending === 0) continue;
    const key = m.categoryId ?? 'none';
    out.set(key, (out.get(key) ?? 0) + m.spending);
  }
  return out;
}

/** Balance per account id, from the initial amount plus every movement's effects. */
export function accountBalances(accounts: Account[], movements: Movement[]): Map<string, Cents> {
  const balances = new Map(accounts.map((a) => [a.id, a.initialAmount]));
  for (const m of movements) {
    for (const [id, delta] of m.effects) {
      if (balances.has(id)) balances.set(id, (balances.get(id) as Cents) + delta);
    }
  }
  return balances;
}

/** Everything a transfer form needs to preview before saving: which balances move and by how much. */
export function previewTransfer(
  from: Account | null | undefined,
  to: Account | null | undefined,
  amount: Cents,
  kind: TransferKind,
  charges = 0,
): Array<{ account: Account; delta: Cents; note: string }> {
  const out: Array<{ account: Account; delta: Cents; note: string }> = [];
  const principal = kind === 'loan_repayment' ? Math.max(0, amount - charges) : amount;
  const describe = (a: Account, delta: Cents) => {
    if (a.type === 'credit_card') return delta > 0 ? 'owed goes down · available credit goes up' : 'owed goes up · available credit goes down';
    if (a.type === 'loan') return delta > 0 ? 'loan balance owed goes down' : 'loan balance owed goes up';
    return delta > 0 ? 'balance goes up' : 'balance goes down';
  };
  if (from) out.push({ account: from, delta: -amount, note: describe(from, -amount) });
  if (to) out.push({ account: to, delta: principal, note: describe(to, principal) });
  return out;
}

/** How a transfer kind affects the headline metrics — shown under the form so nothing is a surprise. */
export const TRANSFER_KIND_EFFECT: Record<TransferKind, string> = {
  transfer: 'Moves money between your own accounts. Not income or spending.',
  card_payment: 'Pays down the card. Not spending, because the purchases were counted when you made them.',
  loan_repayment: 'Reduces the loan. Any interest or fees you enter count as spending; principal does not.',
  loan_disbursement: 'Borrowed money arriving. Cash in, but not income.',
  cash_advance: 'Cash drawn on the card. The card balance owed goes up; not income.',
  credit_refund: 'The card issuer returning a credit balance to you. Not income.',
};
