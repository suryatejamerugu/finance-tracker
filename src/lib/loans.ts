/**
 * The loan engine: everything the Loans card, loan details, reports and PDF
 * show about a loan, computed from stored rows. Pure and deterministic, so
 * every rule here is unit-tested with hand-computed figures.
 *
 * Two kinds of number, never mixed up:
 *  RECORDED  What the ledger says: the loan account's balance, payments and
 *            their principal / interest / fee split, disbursements, charges.
 *            The outstanding principal is the loan account's balance, which
 *            lib/accounting.ts computes like every other balance.
 *  ESTIMATED Interest accrual, payoff dates, amortization and simulations.
 *            They use the rates and terms the user entered and a stated
 *            convention (monthly, actual/365, actual/360 or 30/360). Lenders
 *            differ (daily accrual, grace periods, moratoriums, rounding), so
 *            these are labeled estimates and never written to the ledger.
 *
 * Money is integer cents in the loan's own currency. Rates are annual
 * percentages (12.4 means 12.4% a year).
 */
import type {
  Account,
  Cents,
  Expense,
  Income,
  InterestConvention,
  ISODate,
  Loan,
  LoanEvent,
  LoanPaymentType,
  LoanStatus,
  LoanType,
  PayerTerms,
  RecurringEntry,
  Transfer,
} from '../types';
import { addDays, dayNumber, effectiveDue, indexLogged, isoDate, lastDayOf, occurrencesBetween, occurrenceState, stepMonths } from './recurrence';

/* --------------------------------- Labels --------------------------------- */

export const LOAN_TYPE_META: Record<LoanType, { label: string; icon: string; color: string }> = {
  student: { label: 'Student loan', icon: 'graduation-cap', color: '#6D5DF6' },
  education: { label: 'Education loan', icon: 'book-open', color: '#3B82F6' },
  mortgage: { label: 'Mortgage', icon: 'home', color: '#0EA5A4' },
  home: { label: 'Home loan', icon: 'house-heart', color: '#14B8A6' },
  home_equity: { label: 'Home equity loan', icon: 'key', color: '#0891B2' },
  auto: { label: 'Auto loan', icon: 'car-front', color: '#4F6D8C' },
  personal: { label: 'Personal loan', icon: 'wallet', color: '#8B5CF6' },
  business: { label: 'Business loan', icon: 'building-2', color: '#F59E0B' },
  medical: { label: 'Medical loan', icon: 'stethoscope', color: '#EF4444' },
  family: { label: 'Family loan', icon: 'hand-coins', color: '#EC4899' },
  employer: { label: 'Employer loan', icon: 'briefcase', color: '#10B981' },
  refinanced: { label: 'Refinanced loan', icon: 'refresh-cw', color: '#6366F1' },
  other: { label: 'Other loan', icon: 'landmark', color: '#64748B' },
};

export const LOAN_STATUS_LABELS: Record<LoanStatus, string> = {
  active: 'Active',
  grace: 'Grace period',
  deferred: 'Deferred',
  repaying: 'In repayment',
  paid_off: 'Paid off',
  refinanced: 'Refinanced',
  archived: 'Archived',
};

/** Loans that still expect payments and belong on the dashboard. */
export const isOpenStatus = (s: LoanStatus) => s === 'active' || s === 'grace' || s === 'deferred' || s === 'repaying';

export const CONVENTION_LABELS: Record<InterestConvention, string> = {
  monthly: 'Monthly rate (annual ÷ 12)',
  actual_365: 'Daily, actual/365',
  actual_360: 'Daily, actual/360',
  '30_360': 'Daily, 30/360',
};

export const PAYMENT_TYPE_LABELS: Record<LoanPaymentType, string> = {
  regular: 'Regular payment',
  partial: 'Partial payment',
  extra: 'Extra payment',
  principal_only: 'Principal only',
  interest_only: 'Interest only',
  advance: 'Advance payment',
  late: 'Late payment',
  settlement: 'Final settlement',
};

export const PAYER_TERMS_LABELS: Record<PayerTerms, string> = {
  gift: 'A gift',
  contribution: 'A contribution',
  reimbursement: 'I will reimburse them',
  repayable: 'Money I owe them',
};

/** Repayment frequencies a loan schedule can use (the recurring entry's frequency). */
export const LOAN_FREQUENCIES = ['monthly', 'biweekly', 'weekly', 'quarterly', 'yearly', 'every_n_months', 'once'] as const;
export type LoanFrequency = (typeof LOAN_FREQUENCIES)[number];

export function periodsPerYear(freq: LoanFrequency | undefined, intervalMonths?: number | null): number {
  switch (freq) {
    case 'weekly':
      return 52;
    case 'biweekly':
      return 26;
    case 'quarterly':
      return 4;
    case 'yearly':
      return 1;
    case 'every_n_months':
      return 12 / Math.min(24, Math.max(2, intervalMonths ?? 2));
    default:
      return 12;
  }
}

/** Keeps at most the last four letters or digits of an account number, so the full identifier is never stored. */
export function maskAccountRef(input: string): string {
  const tail = input.replace(/[^0-9a-z]/gi, '').slice(-4);
  return tail ? `••••${tail}` : '';
}

/* ---------------------------------- Rates --------------------------------- */

export interface RatePoint {
  id: string;
  date: ISODate;
  rate: number;
  note: string;
}

/** The rate history, oldest first. Several changes on one date: the last one entered wins. */
export function rateHistory(events: LoanEvent[]): RatePoint[] {
  return events
    .filter((e) => !e.deleted && e.type === 'rate' && typeof e.rate === 'number' && Number.isFinite(e.rate))
    .sort((a, b) => a.date.localeCompare(b.date) || a.updatedAt - b.updatedAt)
    .map((e) => ({ id: e.id, date: e.date, rate: e.rate as number, note: e.note }));
}

/** The rate in effect on `date`: the latest change on or before it, else the earliest known rate. */
export function rateOn(history: Array<Pick<RatePoint, 'date' | 'rate'>>, date: ISODate): number | null {
  if (!history.length) return null;
  let rate = history[0].rate;
  for (const p of history) if (p.date <= date) rate = p.rate;
  return rate;
}

/* ------------------------------ Day counting ------------------------------ */

/** US 30/360: every month has 30 days. */
export function days30360(from: ISODate, to: ISODate): number {
  let [y1, m1, d1] = from.split('-').map(Number);
  let [y2, m2, d2] = to.split('-').map(Number);
  if (d1 === 31 || (m1 === 2 && d1 === lastDayOf(y1, 2))) d1 = 30;
  if (d2 === 31 && d1 >= 30) d2 = 30;
  return (y2 - y1) * 360 + (m2 - m1) * 30 + (d2 - d1);
}

/** The fraction of a year between two dates under a convention. 'monthly' counts whole months as 1/12 (30/360). */
export function yearFraction(from: ISODate, to: ISODate, convention: InterestConvention): number {
  if (to <= from) return 0;
  switch (convention) {
    case 'actual_365':
      return (dayNumber(to) - dayNumber(from)) / 365;
    case 'actual_360':
      return (dayNumber(to) - dayNumber(from)) / 360;
    default:
      return days30360(from, to) / 360;
  }
}

/**
 * Estimated simple interest on `balance` from `from` to `to`, using the rate
 * in effect in each part of the period, so a rate change mid-period applies
 * only from its effective date. Rounded to the cent once, at the end.
 */
export function accrueInterest(
  balance: Cents,
  from: ISODate,
  to: ISODate,
  rates: Array<Pick<RatePoint, 'date' | 'rate'>>,
  convention: InterestConvention,
): Cents {
  if (balance <= 0 || to <= from || !rates.length) return 0;
  const cuts = [from, ...rates.map((r) => r.date).filter((d) => d > from && d < to), to];
  let total = 0;
  for (let i = 0; i < cuts.length - 1; i++) {
    const rate = rateOn(rates, cuts[i]) ?? 0;
    total += (balance * rate) / 100 * yearFraction(cuts[i], cuts[i + 1], convention);
  }
  return Math.round(total);
}

/** The level payment (EMI) that repays `principal` over `periods` at `annualRate`. Rounded up to the cent so the last payment isn't short. */
export function levelPayment(principal: Cents, annualRate: number, periods: number, perYear = 12): Cents {
  if (principal <= 0 || periods <= 0) return 0;
  const r = annualRate / 100 / perYear;
  if (r === 0) return Math.ceil(principal / periods);
  return Math.ceil((principal * r) / (1 - Math.pow(1 + r, -periods)));
}

/* -------------------------------- Projection ------------------------------ */

export interface ScheduleRow {
  n: number;
  date: ISODate;
  payment: Cents;
  interest: Cents;
  principal: Cents;
  /** Of `principal`, the part that came from extra or one-time payments. */
  extra: Cents;
  balance: Cents;
  rate: number;
}

export interface ProjectionInput {
  /** Principal outstanding on `from`. */
  balance: Cents;
  from: ISODate;
  /** The next due date. */
  firstDue: ISODate;
  payment: Cents;
  frequency: LoanFrequency;
  intervalMonths?: number | null;
  rates: Array<Pick<RatePoint, 'date' | 'rate'>>;
  convention: InterestConvention;
  /** Added to every payment, all of it to principal. */
  extraPerPayment?: Cents;
  /** One-time extra principal payments, applied with the payment on or after their date. */
  lumpSums?: Array<{ date: ISODate; amount: Cents }>;
  maxPeriods?: number;
}

export interface Projection {
  rows: ScheduleRow[];
  payoffDate: ISODate | null;
  periods: number;
  totalInterest: Cents;
  totalPaid: Cents;
  /** The payment never gets ahead of the interest, so the balance never reaches zero. */
  neverPaysOff: boolean;
}

/** Adds whole months to a date, keeping the day where the month allows (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: ISODate, months: number, day?: number): ISODate {
  const [y, m, d] = date.split('-').map(Number);
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return isoDate(ny, nm, Math.min(day ?? d, lastDayOf(ny, nm)));
}

function nextDue(date: ISODate, freq: LoanFrequency, intervalMonths: number | null | undefined, day: number): ISODate {
  switch (freq) {
    case 'weekly':
      return addDays(date, 7);
    case 'biweekly':
      return addDays(date, 14);
    case 'quarterly':
      return addMonths(date, 3, day);
    case 'yearly':
      return addMonths(date, 12, day);
    case 'every_n_months':
      return addMonths(date, Math.min(24, Math.max(2, intervalMonths ?? 2)), day);
    default:
      return addMonths(date, 1, day);
  }
}

/**
 * An estimated amortization schedule from today's principal. Interest for
 * each period accrues under the loan's convention with the rate in effect,
 * the payment covers interest first, and the rest reduces principal. For
 * weekly and every-two-weeks schedules the 'monthly' convention falls back
 * to actual/365, since those periods aren't whole months.
 */
export function project(input: ProjectionInput): Projection {
  const rows: ScheduleRow[] = [];
  const maxPeriods = input.maxPeriods ?? 1200;
  const day = Number(input.firstDue.slice(8, 10));
  const weekBased = input.frequency === 'weekly' || input.frequency === 'biweekly';
  const convention: InterestConvention = weekBased && input.convention === 'monthly' ? 'actual_365' : input.convention;
  const lumps = [...(input.lumpSums ?? [])].filter((l) => l.amount > 0).sort((a, b) => a.date.localeCompare(b.date));
  let balance = input.balance;
  let prev = input.from;
  let due = input.firstDue;
  let totalInterest = 0;
  let totalPaid = 0;
  let stalled = 0;
  for (let n = 1; balance > 0 && n <= maxPeriods; n++) {
    const interest = accrueInterest(balance, prev, due, input.rates, convention);
    let extra = input.extraPerPayment ?? 0;
    while (lumps.length && lumps[0].date <= due) extra += (lumps.shift() as { amount: Cents }).amount;
    const owed = balance + interest;
    const payment = Math.min(input.payment + extra, owed);
    const principal = payment - interest;
    const scheduledPrincipal = Math.max(0, Math.min(input.payment, owed) - interest);
    balance = Math.max(0, balance - Math.max(0, principal)) + Math.max(0, -principal);
    totalInterest += interest;
    totalPaid += payment;
    rows.push({ n, date: due, payment, interest, principal, extra: Math.max(0, principal - scheduledPrincipal), balance, rate: rateOn(input.rates, prev) ?? 0 });
    if (principal <= 0) stalled++;
    else stalled = 0;
    if (stalled >= 3) return { rows, payoffDate: null, periods: rows.length, totalInterest, totalPaid, neverPaysOff: true };
    if (input.frequency === 'once') break;
    prev = due;
    due = nextDue(due, input.frequency, input.intervalMonths, day);
  }
  const paid = balance <= 0;
  return { rows, payoffDate: paid ? rows[rows.length - 1]?.date ?? input.from : null, periods: rows.length, totalInterest, totalPaid, neverPaysOff: !paid };
}

/* ------------------------------ The loan ledger --------------------------- */

export type LedgerRowKind = 'payment' | 'disbursement' | 'charge' | 'adjustment';
export type PaymentSource = 'tracked' | 'untracked' | 'third_party' | 'linked' | 'loan';

export interface LoanLedgerRow {
  key: string;
  table: 'expenses' | 'incomes' | 'transfers';
  id: string;
  kind: LedgerRowKind;
  date: ISODate;
  /** The scheduled due date this payment was logged for, if any. */
  dueDate: ISODate | null;
  name: string;
  /** In the loan's currency. */
  amount: Cents;
  principal: Cents | null;
  interest: Cents | null;
  fees: Cents | null;
  /** Payments only: interest and fees were recorded (zero counts as recorded). */
  splitKnown: boolean;
  source: PaymentSource;
  /** The paying account, or for third-party payments who paid. */
  sourceAccountId: string | null;
  payer: string;
  payerTerms: PayerTerms | null;
  /** Cross-currency payments: what left the source account, in its currency. */
  sourceAmount: Cents | null;
  sourceCurrency: string | null;
  fxFee: Cents | null;
  fxRate: number | null;
  reversed: boolean;
  /** Dated on or before the opening balance date: already included in it, so it doesn't move the tracked balance. */
  beforeOpening: boolean;
  /** Principal owed right after this row (tracked rows only). */
  balanceAfter: Cents | null;
  /** How the row changed what is owed (negative pays it down). 0 for reversed and pre-opening rows. */
  change: Cents;
  note: string;
  reference: string;
  recipient: string;
  paymentType: LoanPaymentType | null;
  recurringId: string | null;
  updatedAt: number;
}

export interface LedgerData {
  accounts: Account[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
}

/**
 * Every ledger row that touches the loan, oldest first, with the principal
 * owed after each one. Mirrors lib/accounting.ts exactly (the final balance
 * equals the account balance it computes), so the history can never
 * disagree with the wallet.
 */
export function loanLedger(account: Account, data: LedgerData): LoanLedgerRow[] {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const opening = account.openingDate ?? null;
  const rows: LoanLedgerRow[] = [];
  const blank = {
    dueDate: null,
    principal: null,
    interest: null,
    fees: null,
    splitKnown: true,
    source: 'loan' as PaymentSource,
    sourceAccountId: null,
    payer: '',
    payerTerms: null,
    sourceAmount: null,
    sourceCurrency: null,
    fxFee: null,
    fxRate: null,
    reversed: false,
    balanceAfter: null,
    change: 0,
    note: '',
    reference: '',
    recipient: '',
    paymentType: null,
    recurringId: null,
  };
  const before = (date: ISODate) => !!opening && date <= opening;

  for (const t of data.transfers) {
    if (t.deleted) continue;
    if (t.toAccountId === account.id && t.fromAccountId !== account.id) {
      const from = t.fromAccountId ? accounts.get(t.fromAccountId) : null;
      const cross = !!(from && from.currency !== account.currency && t.toAmount != null && t.toAmount > 0);
      const amount = cross ? (t.toAmount as Cents) : t.amount;
      const isRepayment = (t.kind ?? 'loan_repayment') === 'loan_repayment';
      const splitKnown = !isRepayment || t.interest != null || t.fees != null;
      const charges = isRepayment ? Math.min(amount, Math.max(0, (t.interest ?? 0) + (t.fees ?? 0))) : 0;
      rows.push({
        ...blank,
        key: `transfers:${t.id}`,
        table: 'transfers',
        id: t.id,
        kind: 'payment',
        date: t.date,
        dueDate: t.occurrence ?? null,
        name: t.name,
        amount,
        principal: amount - charges,
        interest: isRepayment ? (t.interest ?? null) : 0,
        fees: isRepayment ? (t.fees ?? null) : 0,
        splitKnown,
        source: t.fromAccountId ? 'tracked' : t.funding === 'third_party' ? 'third_party' : 'untracked',
        sourceAccountId: t.fromAccountId,
        payer: t.payer ?? '',
        payerTerms: t.payerTerms ?? null,
        sourceAmount: cross ? t.amount : null,
        sourceCurrency: cross ? (from as Account).currency : null,
        fxFee: cross ? (t.fxFee ?? null) : null,
        fxRate: cross ? (t.fxRate ?? null) : null,
        reversed: !!t.reversed,
        beforeOpening: before(t.date),
        change: -(amount - charges),
        note: t.note ?? '',
        reference: t.reference ?? '',
        paymentType: t.paymentType ?? null,
        recurringId: t.recurringId ?? null,
        updatedAt: t.updatedAt,
      });
    } else if (t.fromAccountId === account.id && t.toAccountId !== account.id) {
      const to = t.toAccountId ? accounts.get(t.toAccountId) : null;
      rows.push({
        ...blank,
        key: `transfers:${t.id}`,
        table: 'transfers',
        id: t.id,
        kind: 'disbursement',
        date: t.date,
        name: t.name,
        amount: t.amount,
        sourceAccountId: t.toAccountId,
        recipient: t.recipient ?? (to ? to.name : ''),
        reversed: !!t.reversed,
        beforeOpening: before(t.date),
        change: t.amount,
        note: t.note ?? '',
        reference: t.reference ?? '',
        updatedAt: t.updatedAt,
      });
    }
  }

  for (const e of data.expenses) {
    if (e.deleted) continue;
    if (e.accountId === account.id) {
      const kind = e.kind ?? 'purchase';
      rows.push({
        ...blank,
        key: `expenses:${e.id}`,
        table: 'expenses',
        id: e.id,
        kind: kind === 'adjustment' ? 'adjustment' : 'charge',
        date: e.date,
        name: e.name,
        amount: e.amount,
        interest: kind === 'interest' ? e.amount : null,
        fees: kind === 'fee' ? e.amount : null,
        beforeOpening: before(e.date),
        change: e.amount,
        note: e.text,
        updatedAt: e.updatedAt,
      });
    } else if (e.loanAccountId === account.id && (e.kind ?? 'purchase') !== 'adjustment') {
      const splitKnown = e.interest != null || e.fees != null;
      const charges = Math.min(e.amount, Math.max(0, (e.interest ?? 0) + (e.fees ?? 0)));
      rows.push({
        ...blank,
        key: `expenses:${e.id}`,
        table: 'expenses',
        id: e.id,
        kind: 'payment',
        date: e.date,
        dueDate: e.occurrence ?? null,
        name: e.name,
        amount: e.amount,
        principal: e.amount - charges,
        interest: e.interest ?? null,
        fees: e.fees ?? null,
        splitKnown,
        source: 'linked',
        sourceAccountId: e.accountId,
        beforeOpening: before(e.date),
        change: -(e.amount - charges),
        note: e.text,
        recurringId: e.recurringId ?? null,
        updatedAt: e.updatedAt,
      });
    }
  }

  for (const i of data.incomes) {
    if (i.deleted || i.accountId !== account.id || i.kind === 'credit_limit') continue;
    rows.push({
      ...blank,
      key: `incomes:${i.id}`,
      table: 'incomes',
      id: i.id,
      kind: 'adjustment',
      date: i.date,
      name: i.name,
      amount: i.amount,
      beforeOpening: before(i.date),
      change: -i.amount,
      updatedAt: i.updatedAt,
    });
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.updatedAt - b.updatedAt || a.key.localeCompare(b.key));
  let owed = -account.initialAmount;
  for (const r of rows) {
    if (r.beforeOpening) {
      r.change = 0;
      continue;
    }
    if (r.reversed) {
      r.change = 0;
      r.balanceAfter = owed;
      continue;
    }
    owed += r.change;
    r.balanceAfter = owed;
  }
  return rows;
}

/* ------------------------------ Loan summary ------------------------------ */

export interface DueItem {
  dueDate: ISODate;
  effectiveDate: ISODate;
  amount: Cents;
  status: 'overdue' | 'due today' | 'upcoming';
}

export interface Reminder {
  key: string;
  tone: 'over' | 'amber' | 'neutral';
  text: string;
  action: 'pay' | 'split' | 'reconcile' | 'rate' | 'none';
  date?: ISODate;
}

export interface LoanSummary {
  loan: Loan;
  account: Account;
  currency: string;
  /** Recorded principal owed (the loan account's balance). Negative means overpaid. */
  outstanding: Cents;
  /** Payments whose principal and interest split hasn't been recorded. */
  unconfirmed: { count: number; amount: Cents };
  /** Disbursed principal: borrowed before tracking (if known) plus disbursements since. Null when unknown. */
  disbursed: Cents | null;
  tracked: {
    payments: number;
    paid: Cents;
    principal: Cents;
    interest: Cents;
    fees: Cents;
    paidByOthers: Cents;
    /** Interest and fees added to the balance (capitalized), and positive adjustments. */
    charged: Cents;
    disbursements: Cents;
  };
  /** Principal + lender-reported interest and fees, when those are known. */
  totalOwed: { amount: Cents; asOf: ISODate | null; includesAccrued: boolean };
  rate: number | null;
  rates: RatePoint[];
  /** The regular payment in effect today (latest terms change, else the schedule's amount). */
  payment: Cents | null;
  frequency: LoanFrequency | null;
  next: DueItem | null;
  overdue: DueItem[];
  upcoming: DueItem[];
  partial: Array<{ dueDate: ISODate; paid: Cents; scheduled: Cents }>;
  /** Share of principal repaid, 0..1, or null with the reason it can't be shown honestly. */
  progress: number | null;
  progressNote: string;
  payoff: Projection | null;
  payoffNote: string;
  lastStatement: LoanEvent | null;
  /** Lender statements and payment/term changes, oldest first. */
  statements: LoanEvent[];
  termsChanges: LoanEvent[];
  lastActivity: ISODate | null;
  reminders: Reminder[];
  ledger: LoanLedgerRow[];
}

export interface LoanData extends LedgerData {
  loans: Loan[];
  loanEvents: LoanEvent[];
  recurringEntries: RecurringEntry[];
}

const fmtDay = (d: ISODate) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

/** The regular payment in effect on `date`: the latest terms change on or before it, else the schedule's amount. */
export function paymentOn(events: LoanEvent[], schedule: RecurringEntry | null, date: ISODate): Cents | null {
  const terms = events
    .filter((e) => !e.deleted && e.type === 'terms' && e.payment != null && e.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.updatedAt - b.updatedAt);
  if (terms.length) return terms[terms.length - 1].payment as Cents;
  return schedule && !schedule.deleted ? schedule.amount : null;
}

export function summarizeLoan(
  loan: Loan,
  data: LoanData,
  today: ISODate,
  money: (c: Cents) => string = (c) => (c / 100).toFixed(2),
): LoanSummary | null {
  const account = data.accounts.find((a) => a.id === loan.accountId);
  if (!account) return null;
  const events = data.loanEvents.filter((e) => e.loanId === loan.id && !e.deleted);
  const ledger = loanLedger(account, data);
  const tracked = ledger.filter((r) => !r.beforeOpening && !r.reversed);
  const outstanding = ledger.length && tracked.length ? (tracked[tracked.length - 1].balanceAfter as Cents) : -account.initialAmount;

  const t = { payments: 0, paid: 0, principal: 0, interest: 0, fees: 0, paidByOthers: 0, charged: 0, disbursements: 0 };
  const unconfirmed = { count: 0, amount: 0 };
  for (const r of tracked) {
    if (r.kind === 'payment') {
      t.payments++;
      t.paid += r.amount;
      t.principal += r.principal ?? 0;
      t.interest += r.interest ?? 0;
      t.fees += r.fees ?? 0;
      if (r.source === 'third_party') t.paidByOthers += r.amount;
      if (!r.splitKnown) {
        unconfirmed.count++;
        unconfirmed.amount += r.amount;
      }
    } else if (r.kind === 'disbursement') t.disbursements += r.amount;
    else if (r.change > 0) t.charged += r.change;
  }

  const disbursed =
    loan.origin === 'new' ? t.disbursements + (loan.borrowedBefore ?? 0) : loan.borrowedBefore != null ? loan.borrowedBefore + t.disbursements : null;

  const accrued = loan.accrued;
  const totalOwed = {
    amount: Math.max(0, outstanding) + (accrued?.interest ?? 0) + (accrued?.fees ?? 0),
    asOf: accrued ? accrued.asOf : null,
    includesAccrued: !!accrued && ((accrued.interest ?? 0) > 0 || (accrued.fees ?? 0) > 0),
  };

  const rates = rateHistory(events);
  const schedule = loan.recurringId ? (data.recurringEntries.find((r) => r.id === loan.recurringId && !r.deleted) ?? null) : null;
  const payment = paymentOn(events, schedule, today);
  const frequency = (schedule?.frequency ?? (schedule ? 'monthly' : null)) as LoanFrequency | null;

  // Schedule: everything open from the start of tracking up to 120 days ahead.
  const since = [account.openingDate ? addDays(account.openingDate, 1) : null, loan.startDate, schedule?.anchorDate ?? null]
    .filter((d): d is ISODate => !!d)
    .sort()
    .pop() ?? addDays(today, -365);
  const overdue: DueItem[] = [];
  const upcoming: DueItem[] = [];
  const partial: LoanSummary['partial'] = [];
  if (schedule && isOpenStatus(loan.status)) {
    const rowsForIndex = [...data.transfers, ...data.expenses];
    const logged = indexLogged(rowsForIndex);
    const lookBack = since < addDays(today, -730) ? addDays(today, -730) : since;
    for (const due of occurrencesBetween(schedule, addDays(lookBack, -62), addDays(today, 182))) {
      const state = occurrenceState(schedule, due, logged);
      const eff = effectiveDue(schedule, due);
      const amount = paymentOn(events, schedule, due) ?? schedule.amount;
      if (state === 'logged') {
        const paid = ledger
          .filter((r) => r.kind === 'payment' && !r.reversed && r.recurringId === schedule.id && r.dueDate === due)
          .reduce((s, r) => s + r.amount, 0);
        if (paid > 0 && paid < amount) partial.push({ dueDate: due, paid, scheduled: amount });
        continue;
      }
      if (state === 'skipped' || eff < lookBack) continue;
      const item: DueItem = { dueDate: due, effectiveDate: eff, amount, status: eff < today ? 'overdue' : eff === today ? 'due today' : 'upcoming' };
      if (item.status === 'overdue') overdue.push(item);
      else upcoming.push(item);
    }
    upcoming.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  }
  const next = overdue[0] ?? upcoming[0] ?? null;

  // Progress: principal repaid out of (repaid + still owed), only from complete data.
  let progress: number | null = null;
  let progressNote = '';
  const beforeTracking =
    loan.origin === 'new'
      ? 0
      : loan.history?.principalRepaid != null
        ? loan.history.principalRepaid
        : loan.borrowedBefore != null
          ? Math.max(0, loan.borrowedBefore - Math.max(0, -account.initialAmount))
          : null;
  if (unconfirmed.count > 0) {
    progressNote = `${unconfirmed.count} ${unconfirmed.count === 1 ? 'payment needs' : 'payments need'} a principal and interest split before progress can be shown.`;
  } else if (beforeTracking == null) {
    progressNote = 'Add the amount originally borrowed to see how much is repaid.';
  } else {
    const repaid = beforeTracking + t.principal;
    const base = repaid + Math.max(0, outstanding);
    if (base > 0) progress = Math.min(1, Math.max(0, repaid / base));
    else progressNote = 'Nothing borrowed yet.';
  }

  // Payoff estimate.
  let payoff: Projection | null = null;
  let payoffNote = '';
  const rateNow = rateOn(rates, today);
  const lastActivity = tracked.length ? tracked[tracked.length - 1].date : (account.openingDate ?? loan.startDate ?? null);
  if (outstanding <= 0) payoffNote = 'Nothing is owed.';
  else if (loan.tracking === 'manual') payoffNote = 'Estimates are off for this loan. It shows recorded and lender figures only.';
  else if (rateNow == null) payoffNote = 'Add an interest rate to estimate a payoff date.';
  else if (!payment || !frequency) payoffNote = 'Add a regular payment to estimate a payoff date.';
  else {
    const firstDue = next?.effectiveDate && next.effectiveDate >= today ? next.effectiveDate : (upcoming[0]?.effectiveDate ?? addMonths(today, 1));
    payoff = project({
      balance: outstanding,
      from: lastActivity && lastActivity < firstDue ? lastActivity : today,
      firstDue,
      payment,
      frequency,
      intervalMonths: schedule?.intervalMonths,
      rates,
      convention: loan.convention,
    });
    if (payoff.neverPaysOff) payoffNote = 'At this rate the regular payment doesn’t cover the interest, so the balance won’t go down.';
  }

  const statements = events.filter((e) => e.type === 'statement').sort((a, b) => a.date.localeCompare(b.date));
  const lastStatement = statements[statements.length - 1] ?? null;

  // Reminders, most urgent first.
  const reminders: Reminder[] = [];
  if (isOpenStatus(loan.status)) {
    for (const o of overdue) reminders.push({ key: `overdue:${o.dueDate}`, tone: 'over', text: `${money(o.amount)} was due ${fmtDay(o.effectiveDate)} and isn’t logged yet.`, action: 'pay', date: o.effectiveDate });
    for (const u of upcoming) {
      const days = dayNumber(u.effectiveDate) - dayNumber(today);
      if (days > Math.max(0, loan.reminderDays)) break;
      reminders.push({ key: `due:${u.dueDate}`, tone: 'amber', text: days === 0 ? `${money(u.amount)} is due today.` : `${money(u.amount)} is due ${fmtDay(u.effectiveDate)}, in ${days} ${days === 1 ? 'day' : 'days'}.`, action: 'pay', date: u.effectiveDate });
    }
    for (const p of partial.slice(-2)) reminders.push({ key: `partial:${p.dueDate}`, tone: 'amber', text: `The ${fmtDay(p.dueDate)} payment was partly paid: ${money(p.paid)} of ${money(p.scheduled)}.`, action: 'pay', date: p.dueDate });
    if (unconfirmed.count) reminders.push({ key: 'split', tone: 'amber', text: `${unconfirmed.count} ${unconfirmed.count === 1 ? 'payment needs' : 'payments need'} a principal and interest split. Until then the principal balance is unconfirmed.`, action: 'split' });
    for (const [label, d] of [['Rate review', loan.reviewDate], ['Rate reset', loan.resetDate], ['Fixed rate ends', loan.fixedUntil]] as const) {
      if (!d) continue;
      const days = dayNumber(d) - dayNumber(today);
      if (days >= -7 && days <= 30) reminders.push({ key: `rate:${label}`, tone: 'neutral', text: `${label} ${days < 0 ? 'was' : 'is'} on ${fmtDay(d)}. Update the rate if your lender changed it.`, action: 'rate', date: d });
    }
    if (loan.maturityDate) {
      const days = dayNumber(loan.maturityDate) - dayNumber(today);
      if (days >= 0 && days <= 60) reminders.push({ key: 'maturity', tone: 'neutral', text: `The loan matures on ${fmtDay(loan.maturityDate)}.`, action: 'none', date: loan.maturityDate });
    }
    const sinceStatement = lastStatement ? dayNumber(today) - dayNumber(lastStatement.date) : null;
    if (t.payments >= 3 && (sinceStatement == null || sinceStatement > 180))
      reminders.push({ key: 'reconcile', tone: 'neutral', text: lastStatement ? 'It’s been over six months since you compared this loan with a lender statement.' : 'Compare this loan with a lender statement to confirm the balance.', action: 'reconcile' });
  }

  return {
    loan,
    account,
    currency: account.currency,
    outstanding,
    unconfirmed,
    disbursed,
    tracked: t,
    totalOwed,
    rate: rateNow,
    rates,
    payment,
    frequency,
    next,
    overdue,
    upcoming,
    partial,
    progress,
    progressNote,
    payoff,
    payoffNote,
    lastStatement,
    statements,
    termsChanges: events.filter((e) => e.type === 'terms').sort((a, b) => a.date.localeCompare(b.date)),
    lastActivity,
    reminders,
    ledger,
  };
}

/** Every live loan's summary, in the user's order. */
export function summarizeLoans(data: LoanData, today: ISODate, money?: (c: Cents, currency: string) => string): LoanSummary[] {
  return data.loans
    .filter((l) => !l.deleted)
    .sort((a, b) => a.order - b.order)
    .map((l) => {
      const acct = data.accounts.find((a) => a.id === l.accountId);
      return acct && !acct.deleted ? summarizeLoan(l, data, today, money ? (c) => money(c, acct.currency) : undefined) : null;
    })
    .filter((s): s is LoanSummary => !!s);
}

/** Outstanding principal per currency. Never added across currencies. */
export function owedByCurrency(summaries: LoanSummary[]): Array<{ currency: string; amount: Cents; loans: number }> {
  const map = new Map<string, { amount: Cents; loans: number }>();
  for (const s of summaries) {
    if (!isOpenStatus(s.loan.status) && s.outstanding <= 0) continue;
    const cur = map.get(s.currency) ?? { amount: 0, loans: 0 };
    cur.amount += Math.max(0, s.outstanding);
    cur.loans += 1;
    map.set(s.currency, cur);
  }
  return [...map.entries()].map(([currency, v]) => ({ currency, ...v })).sort((a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency));
}

/** Principal owed at the end of each month, from the ledger (tracked rows only). */
export function balanceTrend(summary: LoanSummary, months: string[]): Array<{ month: string; owed: Cents | null }> {
  const opening = summary.account.openingDate?.slice(0, 7) ?? null;
  let owed = -summary.account.initialAmount;
  let i = 0;
  const rows = summary.ledger.filter((r) => !r.beforeOpening && !r.reversed);
  const firstMonth = rows[0]?.date.slice(0, 7) ?? opening;
  return months.map((month) => {
    while (i < rows.length && rows[i].date.slice(0, 7) <= month) owed = rows[i++].balanceAfter as Cents;
    if (firstMonth && month < firstMonth && (!opening || month < opening)) return { month, owed: null };
    return { month, owed };
  });
}

/** Principal owed at the end of `date`, from the ledger (the opening balance before any tracked row). */
export function principalOn(summary: Pick<LoanSummary, 'ledger' | 'account'>, date: ISODate): Cents {
  let owed = -summary.account.initialAmount;
  for (const r of summary.ledger) {
    if (r.beforeOpening || r.reversed || r.date > date) continue;
    owed = r.balanceAfter as Cents;
  }
  return owed;
}

/** One CSV statement of a loan's history, oldest first. Amounts in the loan's currency, two decimals. */
export function statementCsv(summary: LoanSummary, rows: LoanLedgerRow[]): string {
  const money = (c: Cents | null) => (c == null ? '' : (c / 100).toFixed(2));
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = ['Date', 'Due date', 'Type', 'Description', 'Total', 'Principal', 'Interest', 'Fees', 'Paid from', 'Principal after', 'Status', 'Reference', 'Notes'];
  const lines = [head.join(',')];
  for (const r of rows) {
    const status = r.beforeOpening ? 'In opening balance' : r.reversed ? 'Reversed' : r.kind === 'payment' && !r.splitKnown ? 'Needs split' : 'Recorded';
    const source = r.kind !== 'payment' ? '' : r.source === 'third_party' ? `Paid by ${r.payer || 'someone else'}` : r.source === 'untracked' ? 'Account not tracked here' : r.source === 'linked' ? 'Linked transaction' : 'Tracked account';
    lines.push(
      [r.date, r.dueDate ?? '', r.kind, r.name, money(r.amount), money(r.kind === 'payment' ? r.principal : null), money(r.interest), money(r.fees), source, money(r.balanceAfter), status, r.reference, r.note]
        .map((v) => esc(String(v)))
        .join(','),
    );
  }
  return `# ${summary.account.name} (${summary.currency})\n${lines.join('\n')}\n`;
}

/** Payments per month: principal, interest and fees, and payments with no split recorded. */
export function paymentsByMonth(summaries: LoanSummary[], months: string[], currency: string) {
  const out = months.map((month) => ({ month, principal: 0, interest: 0, fees: 0, unsplit: 0 }));
  const index = new Map(months.map((m, i) => [m, i]));
  for (const s of summaries) {
    if (s.currency !== currency) continue;
    for (const r of s.ledger) {
      if (r.kind !== 'payment' || r.reversed) continue;
      const i = index.get(r.date.slice(0, 7));
      if (i == null) continue;
      if (!r.splitKnown) out[i].unsplit += r.amount;
      else {
        out[i].principal += r.principal ?? 0;
        out[i].interest += r.interest ?? 0;
        out[i].fees += r.fees ?? 0;
      }
    }
  }
  return out;
}

/**
 * An estimated principal / interest split for a payment, from the principal
 * owed and the rates in effect since the previous payment (or the opening
 * date). Offered as a suggestion in the payment form; never applied silently.
 */
export function suggestSplit(summary: LoanSummary, date: ISODate, amount: Cents): { interest: Cents; principal: Cents; from: ISODate } | null {
  if (!summary.rates.length || amount <= 0) return null;
  const earlier = summary.ledger.filter((r) => !r.beforeOpening && !r.reversed && r.date < date);
  const from = earlier.length ? earlier[earlier.length - 1].date : (summary.account.openingDate ?? summary.loan.startDate);
  if (!from) return null;
  const owed = earlier.length ? (earlier[earlier.length - 1].balanceAfter as Cents) : -summary.account.initialAmount;
  const interest = Math.min(amount, accrueInterest(Math.max(0, owed), from, date, summary.rates, summary.loan.convention));
  return { interest, principal: amount - interest, from };
}

/* --------------------------- Historical matching -------------------------- */

export interface MatchSuggestion {
  table: 'expenses' | 'transfers';
  id: string;
  date: ISODate;
  name: string;
  amount: Cents;
  accountId: string | null;
  reasons: string[];
  score: number;
  /** On or before the opening balance date: linking records it in the history but cannot change the balance. */
  beforeOpening: boolean;
}

const PAYMENT_WORDS = /\b(loan|emi|mortgage|repayment|repay|instal+ments?|installments?|tuition loan|student loan)\b/i;

/**
 * Past transactions that look like payments on this loan, for the user to
 * accept or reject one by one. Nothing is linked automatically. A row
 * qualifies only on real evidence: its words, a debt-repayment category, or
 * an amount equal to the regular payment; a matching day of month adds
 * weight but never qualifies a row alone.
 */
export function suggestMatches(
  summary: LoanSummary,
  data: LedgerData & { categories: Array<{ id: string; kind?: string; name: string }>; recurringEntries: RecurringEntry[] },
  homeCurrency: string,
): MatchSuggestion[] {
  const { loan, account } = summary;
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const currencyOf = (id: string | null) => (id ? (accounts.get(id)?.currency ?? homeCurrency) : homeCurrency);
  const debtCats = new Set(data.categories.filter((c) => c.kind === 'debt').map((c) => c.id));
  const dismissed = new Set(loan.dismissedMatches);
  const words = [account.name, loan.lender]
    .flatMap((s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u))
    .filter((w) => w.length >= 4 && !['loan', 'bank', 'card'].includes(w));
  const schedule = loan.recurringId ? data.recurringEntries.find((r) => r.id === loan.recurringId) : null;
  const scheduled = summary.payment;
  const day = schedule?.dayOfMonth ?? null;
  const earliest = loan.startDate ?? '0000-00-00';

  const judge = (name: string, amount: Cents, date: ISODate, categoryId: string | null) => {
    const reasons: string[] = [];
    let score = 0;
    let evidence = false;
    const lower = name.toLowerCase();
    const named = words.find((w) => lower.includes(w));
    if (named) {
      reasons.push(`Name mentions “${named}”`);
      score += 3;
      evidence = true;
    } else if (PAYMENT_WORDS.test(name)) {
      reasons.push('Name looks like a loan payment');
      score += 2;
      evidence = true;
    }
    if (categoryId && debtCats.has(categoryId)) {
      reasons.push('In a debt repayment category');
      score += 2;
      evidence = true;
    }
    if (scheduled && Math.abs(amount - scheduled) <= Math.max(1, Math.round(scheduled * 0.005))) {
      reasons.push('Same amount as the regular payment');
      score += 3;
      evidence = true;
    } else if (scheduled && Math.abs(amount - scheduled) <= scheduled * 0.1) {
      reasons.push('Close to the regular payment');
      score += 1;
    }
    if (day) {
      const d = Number(date.slice(8, 10));
      if (Math.abs(d - day) <= 3) {
        reasons.push('Paid near the usual due day');
        score += 1;
      }
    }
    return { reasons, score, evidence };
  };

  const out: MatchSuggestion[] = [];
  for (const e of data.expenses) {
    if (e.deleted || e.loanAccountId || (e.kind && e.kind !== 'purchase') || e.accountId === account.id) continue;
    if (dismissed.has(`expenses:${e.id}`) || e.date < earliest || currencyOf(e.accountId) !== account.currency) continue;
    const j = judge(e.name, e.amount, e.date, e.categoryId);
    if (!j.evidence || j.score < 3) continue;
    out.push({ table: 'expenses', id: e.id, date: e.date, name: e.name, amount: e.amount, accountId: e.accountId, reasons: j.reasons, score: j.score, beforeOpening: !!account.openingDate && e.date <= account.openingDate });
  }
  for (const t of data.transfers) {
    // Only payments that left for somewhere untracked can become this loan's payment without moving another account.
    if (t.deleted || t.toAccountId || !t.fromAccountId || t.fromAccountId === account.id || t.reversed) continue;
    if (dismissed.has(`transfers:${t.id}`) || t.date < earliest || currencyOf(t.fromAccountId) !== account.currency) continue;
    const j = judge(t.name, t.amount, t.date, t.categoryId ?? null);
    if (!j.evidence || j.score < 3) continue;
    out.push({ table: 'transfers', id: t.id, date: t.date, name: t.name, amount: t.amount, accountId: t.fromAccountId, reasons: j.reasons, score: j.score, beforeOpening: !!account.openingDate && t.date <= account.openingDate });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.score - a.score);
}

/* -------------------------------- Simulator ------------------------------- */

export interface Scenario {
  extraPerPayment: Cents;
  lumpSum: { date: ISODate; amount: Cents } | null;
  /** A different rate from a date (floating loans), or null to keep the known rates. */
  rateChange: { date: ISODate; rate: number } | null;
  frequency: LoanFrequency | null;
  /** Finish in this many months instead: the payment is recalculated. */
  termMonths: number | null;
}

export const EMPTY_SCENARIO: Scenario = { extraPerPayment: 0, lumpSum: null, rateChange: null, frequency: null, termMonths: null };

export interface SimulationResult {
  baseline: Projection;
  scenario: Projection;
  payment: Cents;
  scenarioPayment: Cents;
  interestSaved: Cents;
  periodsSaved: number;
  assumptions: string[];
}

/**
 * Compares the current plan with a what-if. Reads the loan, writes nothing.
 * Every assumption the numbers rest on is returned for display beside them.
 */
export function simulate(summary: LoanSummary, scenario: Scenario, today: ISODate): SimulationResult | null {
  const base = summary.payoff;
  if (!base || !summary.payment || !summary.frequency || summary.outstanding <= 0) return null;
  const firstDue = base.rows[0]?.date ?? addMonths(today, 1);
  const from = summary.lastActivity && summary.lastActivity < firstDue ? summary.lastActivity : today;
  const rates = scenario.rateChange ? [...summary.rates.filter((r) => r.date < scenario.rateChange!.date), scenario.rateChange] : summary.rates;
  const frequency = scenario.frequency ?? summary.frequency;
  const perYearOld = periodsPerYear(summary.frequency);
  const perYearNew = periodsPerYear(frequency);
  let payment = summary.payment;
  const assumptions = [
    `Interest is estimated with the ${CONVENTION_LABELS[summary.loan.convention].toLowerCase()} convention, charged first from each payment.`,
    scenario.rateChange ? `The rate is ${scenario.rateChange.rate}% from ${fmtDay(scenario.rateChange.date)} and doesn’t change again.` : 'Today’s rate stays the same for the rest of the loan.',
    'Every payment is made in full on its due date.',
    'Extra payments go entirely to principal, with no prepayment charge. Check your agreement for charges.',
  ];
  if (frequency !== summary.frequency) {
    // Paying every two weeks usually means half the monthly payment each time (13 monthly payments a year).
    payment = frequency === 'biweekly' && summary.frequency === 'monthly' ? Math.ceil(payment / 2) : Math.ceil((payment * perYearOld) / perYearNew);
    assumptions.push(
      frequency === 'biweekly' && summary.frequency === 'monthly'
        ? 'Every two weeks you pay half the monthly amount, which adds up to 13 monthly payments a year.'
        : 'The same yearly total is paid at the new frequency.',
    );
  }
  if (scenario.termMonths && scenario.termMonths > 0) {
    const periods = Math.max(1, Math.round((scenario.termMonths * perYearNew) / 12));
    payment = levelPayment(summary.outstanding, rateOn(rates, firstDue) ?? 0, periods, perYearNew);
    assumptions.push(`The payment is recalculated to finish in ${scenario.termMonths} months.`);
  }
  const sc = project({
    balance: summary.outstanding,
    from,
    firstDue,
    payment,
    frequency,
    rates,
    convention: summary.loan.convention,
    extraPerPayment: scenario.extraPerPayment,
    lumpSums: scenario.lumpSum ? [scenario.lumpSum] : [],
  });
  return {
    baseline: base,
    scenario: sc,
    payment: summary.payment,
    scenarioPayment: payment,
    interestSaved: base.neverPaysOff || sc.neverPaysOff ? 0 : base.totalInterest - sc.totalInterest,
    periodsSaved: base.periods - sc.periods,
    assumptions,
  };
}

/* ------------------------------- Calendar file ---------------------------- */

/** A standard .ics calendar file of upcoming due dates. Built on the device; opening it is the user's choice. */
export function loanCalendar(items: Array<{ uid: string; date: ISODate; title: string; description: string }>): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Finance Tracker//Loans//EN', 'CALSCALE:GREGORIAN'];
  for (const it of items) {
    const d = it.date.replace(/-/g, '');
    const end = addDays(it.date, 1).replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${it.uid}@finance-tracker`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${end}`, `SUMMARY:${esc(it.title)}`, `DESCRIPTION:${esc(it.description)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export { stepMonths };
