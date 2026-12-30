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
  /**
   * The date `initialAmount` is the balance AS OF (end of that day). Ledger
   * rows dated on or before it are already reflected in the opening balance,
   * so they never move THIS account again (their other side, such as the bank
   * account that paid, is unaffected). Unset: the opening balance predates
   * every row, which is how every account created before loans worked.
   */
  openingDate?: ISODate | null;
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
  /**
   * Set when the user linked this (usually older) expense to a loan: the id
   * of the loan's account. It then counts exactly like a loan repayment from
   * its own account: the cash side is unchanged, principal reduces the loan,
   * and only interest and fees count as spending.
   */
  loanAccountId?: string | null;
  /** Linked loan payments only: the parts that were interest and fees. Unset = split not recorded. */
  interest?: Cents | null;
  fees?: Cents | null;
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
export const RECURRENCE_FREQUENCIES = ['monthly', 'yearly', 'weekly', 'biweekly', 'quarterly', 'every_n_months', 'once'] as const;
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
  /** Weekly and every-two-weeks: a date it falls on. Quarterly and every-N-months: the first due date. Once: the only due date. For any frequency, nothing is due before it. */
  anchorDate?: ISODate | null;
  /** every_n_months only: the gap in months (2 to 24). */
  intervalMonths?: number | null;
  /** The last date anything is due (a loan's maturity date). Unset: open-ended. */
  endDate?: ISODate | null;
  /** Due dates moved to a different day for one occurrence: original due date → new due date. */
  rescheduled?: Record<ISODate, ISODate>;
  /** Due dates you chose to skip. A skipped occurrence is never shown as due again. */
  skipped?: ISODate[];
  /** Set on a recurring investment: logging it records an investment (see types InvestmentActivity). */
  investment?: RecurringInvestment | null;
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
  /**
   * Who paid, when no tracked account did (fromAccountId null). Unset: your
   * own account that isn't tracked here. 'third_party': someone else paid
   * (see payer); none of your balances, budgets or totals move, only the loan.
   */
  funding?: 'untracked' | 'third_party';
  /** Third-party payments: who paid, and what it was between you. Never turned into income or a new debt automatically. */
  payer?: string;
  payerTerms?: PayerTerms | null;
  /**
   * Cross-currency only: the amount that arrived in the destination
   * account's currency (what the lender credited). `amount` is what left the
   * source account, in its currency, including `fxFee`.
   */
  toAmount?: Cents | null;
  /** Cross-currency only: transfer fees charged by the sender, in the source currency, included in `amount`. */
  fxFee?: Cents | null;
  /** The exchange rate the user was actually given (destination per source unit). Informational: toAmount is what counts. */
  fxRate?: number | null;
  /** Free-text note, a payment reference, and for a disbursement paid straight to someone else, who received it. */
  note?: string;
  reference?: string;
  recipient?: string;
  /** Loan payments: what kind of payment the user said it was. Informational. */
  paymentType?: LoanPaymentType;
}

export const PAYER_TERMS = ['gift', 'contribution', 'reimbursement', 'repayable'] as const;
export type PayerTerms = (typeof PAYER_TERMS)[number];

export const LOAN_PAYMENT_TYPES = ['regular', 'partial', 'extra', 'principal_only', 'interest_only', 'advance', 'late', 'settlement'] as const;
export type LoanPaymentType = (typeof LOAN_PAYMENT_TYPES)[number];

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

/* ---------------------------------- Loans --------------------------------- */

export const LOAN_TYPES = [
  'student',
  'education',
  'mortgage',
  'home',
  'home_equity',
  'auto',
  'personal',
  'business',
  'medical',
  'family',
  'employer',
  'refinanced',
  'other',
] as const;
export type LoanType = (typeof LOAN_TYPES)[number];

export const LOAN_STATUSES = ['active', 'grace', 'deferred', 'repaying', 'paid_off', 'refinanced', 'archived'] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

/** How interest accrues: a monthly rate (annual ÷ 12, the usual EMI convention) or daily on a day count. */
export const INTEREST_CONVENTIONS = ['monthly', 'actual_365', 'actual_360', '30_360'] as const;
export type InterestConvention = (typeof INTEREST_CONVENTIONS)[number];

/**
 * A loan's profile. Its BALANCE lives on a wallet account of type 'loan'
 * (`accountId`), so the liability exists exactly once: the wallet, net
 * worth, cash flow, sync and backups already understand it, and every
 * payment, disbursement and charge is an ordinary ledger row against that
 * account. The name, currency, icon and color are the account's. This row
 * holds what the ledger can't: lender, terms, schedule, rate history (in
 * loanEvents), status and what you knew when you started tracking.
 */
export interface Loan extends Synced {
  accountId: string;
  loanType: LoanType;
  lender: string;
  /** 'new': tracked from the first disbursement. 'existing': tracked from an opening balance (account.openingDate). */
  origin: 'new' | 'existing';
  /** The approved or sanctioned amount, which can be more than was ever disbursed. */
  approvedAmount: Cents | null;
  /** Existing loans: principal disbursed before tracking started, if known. */
  borrowedBefore: Cents | null;
  startDate: ISODate | null;
  /** Existing loans: totals from before tracking started, if known. Shown separately; never turned into transactions. */
  history: { principalRepaid: Cents | null; interestPaid: Cents | null } | null;
  rateType: 'fixed' | 'floating';
  /** Fixed: the date the fixed period ends, if any. */
  fixedUntil: ISODate | null;
  /** Floating: optional benchmark name and lender spread, in percentage points. */
  benchmark: string;
  spread: number | null;
  reviewDate: ISODate | null;
  resetDate: ISODate | null;
  convention: InterestConvention;
  termMonths: number | null;
  maturityDate: ISODate | null;
  /** The repayment schedule, an ordinary recurring transfer into the loan account. */
  recurringId: string | null;
  defaultAccountId: string | null;
  /** The budget category repayments count toward. */
  categoryId: string | null;
  status: LoanStatus;
  /** 'estimate': show calculated interest and payoff estimates. 'manual': show only recorded and lender figures. */
  tracking: 'estimate' | 'manual';
  /** Lender-reported interest and fees owed on a date, beyond the principal balance. Informational. */
  accrued: { interest: Cents | null; fees: Cents | null; asOf: ISODate } | null;
  notes: string;
  /** Last four characters of the loan account number at most, never the full number. */
  accountRef: string;
  /** Days before a due date to start reminding. */
  reminderDays: number;
  /** Refinancing: the loan this one replaced, and the one that replaced it. */
  refinancedFrom: string | null;
  refinancedInto: string | null;
  /** Suggested historical matches the user rejected (table:id), so they aren't suggested again. */
  dismissedMatches: string[];
  order: number;
}

/**
 * Append-only history beside a loan, one row per change so two devices
 * editing different things never overwrite each other:
 *  rate       an interest rate effective from `date` (the initial rate is one too)
 *  terms      a new regular payment and/or remaining term from `date`
 *  statement  a lender statement compared with the tracked balance; any
 *             adjustment it caused is the ledger row `adjustmentId`
 *  payment    a past payment entered by hand (backfilled history). It is a
 *             record on the loan only: no account balance, spending or
 *             budget changes. See `reflected` for its effect on what is owed.
 *  link       an existing transaction (txTable / txId) recorded as a payment
 *             on this loan. The transaction itself is never changed, so its
 *             effect on accounts, spending and budgets stays exactly as it
 *             was; the id is `link_<table>_<txId>`, so one transaction can
 *             be linked once, on any device.
 */
export interface LoanEvent extends Synced {
  loanId: string;
  type: LoanEventType;
  date: ISODate;
  /** rate: annual percentage, e.g. 12.4. */
  rate?: number | null;
  /** terms: the new regular payment and remaining term. */
  payment?: Cents | null;
  termMonths?: number | null;
  /** statement: what the lender reported. */
  principal?: Cents | null;
  interest?: Cents | null;
  fees?: Cents | null;
  total?: Cents | null;
  /** statement: tracked principal on that date, when it was recorded. */
  tracked?: Cents | null;
  adjustmentId?: string | null;
  note: string;
  /**
   * payment / link: how the payment relates to the principal owed.
   *  'opening'  already included in the opening balance: recorded in the
   *             history and lifetime figures, the balance doesn't move.
   *  'balance'  not yet reflected: its principal lowers what is owed.
   * Unset reads as 'opening' when dated on or before the opening balance
   * date, else 'balance'.
   */
  reflected?: 'opening' | 'balance' | null;
  /** payment / link: what was credited toward the loan, in the loan's currency. */
  amount?: Cents | null;
  /** payment: who paid. 'tracked' names one of your accounts for the record only; it never moves that account. */
  source?: 'tracked' | 'untracked' | 'third_party' | null;
  sourceAccountId?: string | null;
  payer?: string;
  /** payment / link in another currency: what was paid, in that currency (including fxFee), the rate given and the transfer fee. */
  sourceAmount?: Cents | null;
  sourceCurrency?: string | null;
  fxRate?: number | null;
  fxFee?: Cents | null;
  reference?: string;
  /** link: the original transaction. */
  txTable?: 'expenses' | 'transfers';
  txId?: string;
  /** link: the part of the original transaction, in its currency, that went to this loan. Unset = all of it. */
  allocated?: Cents | null;
  /** payment / link: rows saved together share a batch id, so a bulk link can be undone in one step. */
  batch?: string | null;
}

export const LOAN_EVENT_TYPES = ['rate', 'terms', 'statement', 'payment', 'link'] as const;
export type LoanEventType = (typeof LOAN_EVENT_TYPES)[number];

/* ------------------------------- Investments ------------------------------ */

/**
 * Investments record money put into (and taken out of) investment platforms:
 * invested capital and activity, never market prices, valuations or gains.
 *
 * Wherever an investment moves one of your tracked accounts, that movement is
 * an ordinary ledger row (a transfer, a fee expense or an income), either
 * created by the investments feature (`managed`) or an existing transaction
 * the user linked. So every balance still comes from the ledger alone, and
 * an investment is never counted in a balance twice. See lib/investments.ts
 * for the totals and lib/accounting.ts for how those rows are classified.
 */
export const PLATFORM_TYPES = ['brokerage', 'crypto', 'mutual_fund', 'retirement', 'bank', 'real_estate', 'private', 'other'] as const;
export type PlatformType = (typeof PLATFORM_TYPES)[number];

export interface InvestmentPlatform extends Synced {
  name: string;
  /** Optional account label at the platform ("Roth IRA", "Individual"). */
  accountName: string;
  currency: string;
  platformType: PlatformType;
  icon: string;
  color: string;
  notes: string;
  status: 'active' | 'archived';
  /** A wallet account that holds this platform's balance, if you track one. Money in and out of the platform moves it. */
  accountId: string | null;
  /** The budget category investments here count toward. Unset: the default investment category. */
  categoryId: string | null;
  order: number;
}

/**
 * A custom investment type, or the user's changes to a built-in one (same
 * id as the built-in, see lib/investments.ts). Built-in types live in code,
 * so nothing is seeded and no device can create a duplicate of them.
 */
export interface InvestmentType extends Synced {
  name: string;
  icon: string;
  color: string;
  order: number;
  /** Budget category for investments of this type. Unset: the platform's, then the default. */
  categoryId: string | null;
  /** Built-ins only: hidden from pickers (rows already using it keep it). */
  hidden?: boolean;
}

/**
 *  invest       direct investment: money from outside the platform, invested (funding + purchase in one)
 *  deposit      money from outside the platform, kept as platform cash (not invested yet)
 *  buy          an investment purchase using platform cash
 *  contribution an employer or other third-party contribution, invested
 *  withdrawal   money taken out of the platform
 *  sale         sale proceeds kept on the platform as cash
 *  fee          a fee charged by the platform
 *  dividend     dividends or interest the user chose to record
 *  move         a transfer from one platform to another
 *  adjustment   a correction to the platform's cash (record only)
 */
export const INVESTMENT_ACTIVITY_KINDS = ['invest', 'deposit', 'buy', 'contribution', 'withdrawal', 'sale', 'fee', 'dividend', 'move', 'adjustment'] as const;
export type InvestmentActivityKind = (typeof INVESTMENT_ACTIVITY_KINDS)[number];

export type InvestmentFunding = 'tracked' | 'untracked' | 'third_party';

export interface InvestmentActivity extends Synced {
  kind: InvestmentActivityKind;
  platformId: string;
  /** Built-in or custom investment type id. */
  typeId: string | null;
  date: ISODate;
  /** In `currency`, the platform's currency. Always positive. For a withdrawal: the gross amount taken out. */
  amount: Cents;
  currency: string;
  /**
   * The asset bought or sold, from the asset list (see InvestmentAsset). Never required.
   * Renaming the asset renames it everywhere, because only the id is stored here.
   */
  assetId?: string | null;
  /**
   * One investment split across several assets ($500 = $200 Apple + $200 NVIDIA + $100 Bitcoin).
   * The parts add up to `amount` exactly; the activity itself is still counted once.
   * Set instead of assetId, never with it.
   */
  allocations?: AssetAllocation[] | null;
  /** Free-text asset name from before the asset list existed ("VTI"). Shown as is when there is no assetId. */
  asset: string;
  quantity?: number | null;
  /** Fees on top of `amount`, in `currency`. */
  fees?: Cents | null;
  note: string;
  reference?: string;
  /** invest / deposit / contribution: where the money came from. */
  funding?: InvestmentFunding | null;
  /** The funding account (tracked funding), or where a withdrawal or dividend went. */
  accountId?: string | null;
  /** Third-party money: who, and what kind of contributor. Never income. */
  contributor?: 'employer' | 'family' | 'other' | null;
  payer?: string;
  /** Funded from an account in another currency: what left that account (including fxFee), in its currency, the rate given and the conversion fee. */
  sourceAmount?: Cents | null;
  sourceCurrency?: string | null;
  fxRate?: number | null;
  fxFee?: Cents | null;
  /** Withdrawal into an account in another currency: what arrived there, in its currency. */
  received?: Cents | null;
  /** move: the platform the money went to. */
  toPlatformId?: string | null;
  /** adjustment: whether it adds to or takes from platform cash. */
  direction?: 'in' | 'out' | null;
  /** dividend: the income source to record it under. */
  sourceId?: string | null;
  /**
   * The ledger row that carries this activity's effect on a tracked account.
   * managed: created (and kept in step) by the investments feature; deleting the activity deletes it.
   * Otherwise a transaction the user linked; unlinking never changes or deletes it.
   */
  txTable?: 'expenses' | 'transfers' | 'incomes' | null;
  txId?: string | null;
  managed?: boolean;
  /** Managed only: a separate fee expense. */
  feeTxId?: string | null;
  /** Linked only: the part of the transaction, in its currency, that was this investment. Unset = all of it. */
  allocated?: Cents | null;
  /** Linked only: the user chose to count the linked transaction as investing instead of spending. */
  reclassify?: boolean;
  /** Entered after the fact, as a record only: no account balance was changed. */
  historical?: boolean;
  recurringId?: string | null;
  occurrence?: ISODate | null;
  /** Rows saved together share a batch id, so a bulk link can be undone in one step. */
  batch?: string | null;
}

/**
 * Something you invest in: a stock, fund, coin or any other holding, with an
 * optional ticker. A plain name, never a price or a market data lookup.
 * Purchases point at it by id, so editing the name updates every record.
 */
export interface InvestmentAsset extends Synced {
  name: string;
  /** Optional ticker or symbol in capitals ("AAPL", "BTC"). Empty when there is none. */
  ticker: string;
  /** Built-in or custom investment type. Optional. */
  typeId: string | null;
  notes: string;
  /** Archived assets keep their history but leave the pickers. */
  status: 'active' | 'archived';
}

/** One part of a split investment. */
export interface AssetAllocation {
  assetId: string;
  amount: Cents;
}

/** A recurring investment: a recurring entry (type 'transfer') carrying the platform and type it invests in. */
export interface RecurringInvestment {
  platformId: string;
  typeId: string | null;
  funding: InvestmentFunding;
}

export interface Settings {
  id: 'settings';
  currency: string;
  locale: string;
  /** Merchant rules for category suggestions (lib/categorize.ts). Synced with the settings row. */
  categoryRules?: CategoryRule[];
  /** Investments: the default budget category investments count toward. Unset: the category named "Investment", if any. */
  investmentCategoryId?: string | null;
  /**
   * Presentation only: dashboard section order, visibility and collapsed
   * sections. Stored with the settings so it is kept in backups and Drive
   * sync. Optional: older data has none and gets the default layout
   * (lib/dashboardLayout.ts normalizes whatever is stored).
   */
  dashboard?: DashboardLayout;
  /** Presentation only: wallet view, pinned accounts and the compact preview. Never affects balances. */
  wallet?: WalletPrefs;
  updatedAt: number;
}

import type { CategoryRule } from './lib/categorize';
import type { DashboardLayout, WalletPrefs } from './lib/dashboardLayout';

export const SCHEMA_VERSION = 12;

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
  /** Added in schema 10. Missing in older backups, which simply have no loans. */
  loans?: Loan[];
  loanEvents?: LoanEvent[];
  /** Added in schema 11. Missing in older backups, which simply have no investments. */
  investmentPlatforms?: InvestmentPlatform[];
  investmentTypes?: InvestmentType[];
  investmentActivities?: InvestmentActivity[];
  /** Added in schema 12. Missing in older backups, whose activities name assets in free text only. */
  investmentAssets?: InvestmentAsset[];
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
