/**
 * The data model, mirroring the five databases in the Notion Finance Tracker.
 *
 * The structural point the first version of this app got wrong: Expenses,
 * Incomes and Transfers are three separate tables, not one signed-amount table.
 * Every Amount here is POSITIVE. Direction is carried by which table a row
 * lives in, exactly as Notion does it. Collapsing them loses Source on income
 * and the two-sided account link on transfers.
 *
 * Money is stored as integer cents. Notion stores dollars as floats; we convert
 * at the boundary, because 0.1 + 0.2 !== 0.3 and a budget app cannot afford it.
 */

export type ISODate = string; // 'YYYY-MM-DD'
export type ISOMonth = string; // 'YYYY-MM'
export type Cents = number;

/** Fields every row carries so two devices can merge without clobbering. */
interface Synced {
  id: string;
  updatedAt: number;
  deleted: boolean;
}

/**
 * A bounded list rather than free text, so the account gallery can show a
 * matching icon without guessing. NRO/NRE are Indian non-resident account
 * types — distinct from a plain savings account, and specific enough that a
 * generic "bank account" type wouldn't do them justice.
 */
export const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'credit_card',
  'nro',
  'nre',
  'loan',
  'investment',
  'cash',
  'other',
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Notion: Accounts. Title property is "Account". */
export interface Account extends Synced {
  name: string;
  /**
   * For every type except credit_card: the starting balance, positive.
   * For credit_card: negative when there was already a balance owed when you
   * started tracking it — the same sign convention the Balance formula uses
   * for all ongoing spending, so nothing special is needed to make a credit
   * card's balance read as "owed" once real transactions exist.
   */
  initialAmount: Cents;
  /** ISO 4217 code (USD, INR, ...). Fixed once the account has any transaction. */
  currency: string;
  type: AccountType;
  /** credit_card only, all nullable/unset until the user configures them. */
  creditLimit: Cents | null;
  /** Day of month (1-31) the statement generates. Clamped to the real last day of a shorter month. */
  statementDay: number | null;
  /** Day of month (1-31) payment is due, relative to the statement date. */
  paymentDueDay: number | null;
  color: string;
  order: number;
  /** An icon key chosen by the user (lib/iconCatalog.ts). Unset: the account type's own icon. */
  icon?: string;
  /** The most recent reconciliation against a real statement (see lib/reconcile.ts). Informational only; never moves the balance. */
  lastReconciled?: { date: string; actual: Cents; recorded: Cents; at: number } | null;
}

/**
 * Notion: Categories. Title property is "Category". Budget is keyed by
 * currency rather than a single number, since the same category (e.g.
 * "Dining Out") can be used for expenses in more than one currency and a
 * budget only means something within one currency at a time. `icon` is a key
 * into the curated icon set in lib/icons.tsx, not the icon itself.
 */
export interface Category extends Synced {
  name: string;
  budgets: Record<string, Cents>;
  icon: string;
  color: string;
  order: number;
  /**
   * What money in this category represents. Unset (every category created
   * before this field existed) means 'spending'. Debt repayment and savings
   * categories keep their budgets and usage, but their outflows are reported
   * as debt payments / savings allocations rather than consumption spending.
   */
  kind?: CategoryKind;
  /**
   * Set only on an archived duplicate that was consolidated into another
   * category. Kept (soft-deleted) rather than removed so any reference still
   * pointing at this id — on another device that hasn't synced yet, or in an
   * old backup — resolves to the surviving category instead of going orphan.
   */
  mergedInto?: string | null;
}

export const CATEGORY_KINDS = ['spending', 'debt', 'savings'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

/** Notion: Expenses. Title "Expense", plus the free-text "Text" field. */
export interface Expense extends Synced {
  name: string;
  amount: Cents;
  date: ISODate;
  accountId: string | null;
  categoryId: string | null;
  text: string;
  /** Unset means an ordinary purchase. See lib/accounting.ts for how each kind is counted. */
  kind?: ExpenseKind;
  /** Set when this row was logged from a recurring entry's "Log it" action — null for everything typed in by hand. Never written again after creation, so editing a recurring-derived row behaves exactly like editing any other. */
  recurringId?: string | null;
  /** The scheduled due date this row was logged for. With recurringId it identifies the occurrence, so logging it twice can't create two rows. */
  occurrence?: ISODate | null;
}

/** Seed list only — income categories are a real, user-editable table (below), same as Categories. */
export const DEFAULT_INCOME_CATEGORIES = [
  'Salary',
  'Money Transfer',
  'Debt Repayment',
  'Credit Rewards',
  'Return / Refund Credits',
  'Dividend',
  'Credit Limit Increased',
  'Splitwise',
] as const;

export const EXPENSE_KINDS = ['purchase', 'interest', 'fee', 'adjustment'] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];

/**
 * How money arriving under an income source (or a single income row) is
 * counted. Only 'income' is earned income; refunds, reimbursements and
 * rewards offset spending; the rest move balances without being income.
 */
export const INCOME_TREATMENTS = [
  'income',
  'refund',
  'reimbursement',
  'reward',
  'transfer',
  'loan',
  'adjustment',
  'credit_limit',
] as const;
export type IncomeTreatment = (typeof INCOME_TREATMENTS)[number];

/** Notion: Income Sources. Like Categories, but for income — no budget field. */
export interface IncomeCategory extends Synced {
  name: string;
  icon: string;
  color: string;
  order: number;
  /** Unset: derived from the built-in default name, else 'income'. See accounting.sourceTreatment(). */
  treatment?: IncomeTreatment;
  /** See Category.mergedInto. */
  mergedInto?: string | null;
}

export interface Income extends Synced {
  name: string;
  amount: Cents;
  date: ISODate;
  accountId: string | null;
  sourceId: string | null;
  /** An explicit per-row classification. Unset means "whatever its source's treatment is". */
  kind?: IncomeTreatment;
  /** The budget category a refund or reimbursement gives back to. */
  categoryId?: string | null;
  /** The expense this refunds, when known — its category is credited if categoryId is unset. */
  refundOf?: string | null;
  /** See Expense.recurringId. */
  recurringId?: string | null;
  /** See Expense.occurrence. */
  occurrence?: ISODate | null;
}

/**
 * A monthly template, not a scheduled automation — nothing posts itself in
 * the background. "Upcoming bills" on the dashboard surfaces the period's
 * instance once it's due and offers a one-click "Log it" that creates a
 * real Expense/Income (tagged with this id, so it isn't surfaced again
 * until next month), exactly as if typed in by hand. That keeps every
 * transaction an explicit, visible action — never a silent write while the
 * app happens to be open, or a double-post if it's opened twice.
 */
export const RECURRENCE_FREQUENCIES = ['monthly', 'yearly', 'weekly', 'biweekly'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export interface RecurringEntry extends Synced {
  name: string;
  type: 'expense' | 'income' | 'transfer';
  amount: Cents;
  accountId: string | null;
  /** The expense category id (type: 'expense') or income source id (type: 'income'). */
  categoryId: string | null;
  /** Transfers only: the account the money goes to (a card payment, a loan payment, a savings transfer). */
  toAccountId?: string | null;
  /** Transfers only: what the transfer is. Unset means derived from the two account types, as for any transfer. */
  transferKind?: TransferKind;
  /** How often it repeats. Unset means monthly (every entry created before this field existed). */
  frequency?: RecurrenceFrequency;
  /** Yearly only: the month it falls in, 1-12. */
  monthOfYear?: number | null;
  /** Weekly and every-two-weeks: a date it falls on. Also, for any frequency, nothing is due before it. */
  anchorDate?: ISODate | null;
  /** Due dates you chose to skip. A skipped occurrence is never shown as due again. */
  skipped?: ISODate[];
  /** Day of month, 1-31 — clamped to the real last day of whichever month it's checked against. */
  dayOfMonth: number;
  icon: string;
  color: string;
  order: number;
}

/** Notion: Transfers. Title property is "Transactions". */
export interface Transfer extends Synced {
  name: string;
  amount: Cents;
  date: ISODate;
  fromAccountId: string | null;
  toAccountId: string | null;
  /** Unset means "derived from the two account types" (accounting.suggestTransferKind). */
  kind?: TransferKind;
  /** Loan repayments only: the part of `amount` that was interest. Unset = breakdown not specified. */
  interest?: Cents | null;
  /** Loan repayments only: the part of `amount` that was fees. */
  fees?: Cents | null;
  /** A payment that bounced or was reversed: kept for the record, no longer moves any balance. */
  reversed?: boolean;
  /** Optional budget category this counts toward (e.g. a "Loan Repayment" budget). */
  categoryId?: string | null;
  /** See Expense.recurringId / Expense.occurrence. */
  recurringId?: string | null;
  occurrence?: ISODate | null;
}

export const TRANSFER_KINDS = [
  'transfer',
  'card_payment',
  'loan_repayment',
  'loan_disbursement',
  'cash_advance',
  'credit_refund',
] as const;
export type TransferKind = (typeof TRANSFER_KINDS)[number];

/**
 * A target, trackable two ways. Unlinked (`accountId: null`): "saved so
 * far" is a plain number you type in yourself, same as a category's budget.
 * Linked to an account: progress is derived instead, from that account's
 * real balance — see `goalAllocations()` in selectors.ts for exactly how
 * (including what happens when more than one goal shares an account, so
 * money is never counted toward two goals at once). `savedAmount` is kept
 * for unlinked goals and as the last-known value if you unlink one.
 */
export interface SavingsGoal extends Synced {
  name: string;
  targetAmount: Cents;
  savedAmount: Cents;
  currency: string;
  icon: string;
  color: string;
  order: number;
  /** The account this goal's progress is derived from, or null for a manually-tracked goal. */
  accountId: string | null;
}

export interface Settings {
  id: 'settings';
  currency: string;
  locale: string;
  /** Merchant rules for category suggestions (lib/categorize.ts). Synced with the settings row. */
  categoryRules?: CategoryRule[];
  updatedAt: number;
}

import type { CategoryRule } from './lib/categorize';

export const SCHEMA_VERSION = 9;

export interface Snapshot {
  schemaVersion: number;
  exportedAt: number;
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  savingsGoals: SavingsGoal[];
  recurringEntries: RecurringEntry[];
  settings: Settings;
}

/* ---- Derived values: computed fresh, never stored, same as Notion rollups ---- */

/** A Categories row as it appears on the dashboard gallery card. */
export interface CategoryStatus {
  category: Category;
  /** Rollup: sum of Expenses in the selected month. */
  expenseThisMonth: Cents;
  /** Formula: sum of Expenses in the month before it. */
  expenseLastMonth: Cents;
  /** Formula: Expense This Month / Monthly Budget. */
  usage: number;
  usageLastMonth: number;
  state: 'unbudgeted' | 'under' | 'close' | 'over';
}

/** An Accounts row with the Balance formula resolved. */
export interface AccountStatus {
  account: Account;
  totalIncome: Cents;
  totalExpenses: Cents;
  transferIn: Cents;
  transferOut: Cents;
  /** Initial + income − expenses + transferIn − transferOut. */
  balance: Cents;
}
