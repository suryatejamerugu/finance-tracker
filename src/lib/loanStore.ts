/**
 * Writes for the loans feature. Each action is one IndexedDB transaction,
 * so a crash or a closed tab leaves either all of it or none of it. Every
 * payment, disbursement and charge is an ordinary ledger row against the
 * loan's wallet account (see lib/accounting.ts), so balances are always
 * recomputed from the ledger: editing or deleting a row removes its old
 * effect and applies the new one exactly once.
 *
 * Nothing here invents a transaction. Opening an existing loan records its
 * balance as of a date and nothing else; a disbursement or payment is
 * recorded only when the user enters it.
 */
import { db } from './db';
import { uid } from './money';
import { recordUndo } from './undo';
import { occurrenceRowId } from './recurrence';
import { addTransfer, updateTransfer, type TransferInput } from './store';
import { LOAN_TYPE_META, maskAccountRef, type LoanFrequency } from './loans';
import type {
  Account,
  Cents,
  Expense,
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

const stamp = () => ({ updatedAt: Date.now(), deleted: false });

export interface ScheduleInput {
  amount: Cents;
  frequency: LoanFrequency;
  intervalMonths?: number | null;
  /** The next (or first) due date. */
  nextDate: ISODate;
  /** The account payments usually come from; null = an account not tracked here. */
  fromAccountId: string | null;
}

export interface LoanInput {
  name: string;
  loanType: LoanType;
  lender: string;
  currency: string;
  icon?: string;
  color?: string;
  origin: 'new' | 'existing';
  /** Existing loans: principal owed and the date that figure is from. */
  outstanding?: Cents;
  asOf?: ISODate;
  accruedInterest?: Cents | null;
  accruedFees?: Cents | null;
  approvedAmount?: Cents | null;
  borrowedBefore?: Cents | null;
  historyPrincipalRepaid?: Cents | null;
  historyInterestPaid?: Cents | null;
  startDate?: ISODate | null;
  rate?: number | null;
  rateType?: 'fixed' | 'floating';
  fixedUntil?: ISODate | null;
  benchmark?: string;
  spread?: number | null;
  reviewDate?: ISODate | null;
  resetDate?: ISODate | null;
  convention?: InterestConvention;
  termMonths?: number | null;
  maturityDate?: ISODate | null;
  schedule?: ScheduleInput | null;
  categoryId?: string | null;
  status?: LoanStatus;
  tracking?: 'estimate' | 'manual';
  notes?: string;
  accountRef?: string;
  reminderDays?: number;
  /** Attach to this existing loan account instead of creating one (its balance and history stay exactly as they are). */
  accountId?: string | null;
  /** New loans: money already disbursed, recorded as real disbursements the user entered. */
  disbursements?: DisbursementInput[];
  refinancedFrom?: string | null;
}

export interface DisbursementInput {
  date: ISODate;
  amount: Cents;
  /** The tracked account the money landed in, or null when it went straight to someone else. */
  toAccountId: string | null;
  recipient?: string;
  /** Cross-currency: what arrived in the destination account's currency. */
  toAmount?: Cents | null;
  note?: string;
}

function scheduleRow(loanName: string, accountId: string, input: ScheduleInput, color: string, icon: string, endDate: ISODate | null): Omit<RecurringEntry, 'id' | 'order' | 'updatedAt' | 'deleted'> {
  const day = Number(input.nextDate.slice(8, 10));
  const [, m] = input.nextDate.split('-').map(Number);
  return {
    name: `${loanName} payment`,
    type: 'transfer',
    amount: Math.abs(input.amount),
    accountId: input.fromAccountId,
    toAccountId: accountId,
    transferKind: 'loan_repayment',
    categoryId: null,
    dayOfMonth: day,
    frequency: input.frequency,
    monthOfYear: input.frequency === 'yearly' ? m : null,
    anchorDate: input.nextDate,
    ...(input.frequency === 'every_n_months' ? { intervalMonths: Math.min(24, Math.max(2, Math.round(input.intervalMonths ?? 2))) } : {}),
    ...(endDate ? { endDate } : {}),
    skipped: [],
    icon,
    color,
  };
}

function loanFields(input: LoanInput): Omit<Loan, 'id' | 'accountId' | 'recurringId' | 'order' | 'updatedAt' | 'deleted' | 'dismissedMatches' | 'refinancedInto'> {
  const history =
    input.historyPrincipalRepaid != null || input.historyInterestPaid != null
      ? { principalRepaid: input.historyPrincipalRepaid ?? null, interestPaid: input.historyInterestPaid ?? null }
      : null;
  const accrued =
    input.accruedInterest != null || input.accruedFees != null
      ? { interest: input.accruedInterest ?? null, fees: input.accruedFees ?? null, asOf: input.asOf ?? input.startDate ?? new Date().toISOString().slice(0, 10) }
      : null;
  return {
    loanType: input.loanType,
    lender: input.lender.trim().slice(0, 80),
    origin: input.origin,
    approvedAmount: input.approvedAmount ?? null,
    borrowedBefore: input.borrowedBefore ?? null,
    startDate: input.startDate ?? null,
    history,
    rateType: input.rateType ?? 'fixed',
    fixedUntil: input.fixedUntil ?? null,
    benchmark: (input.benchmark ?? '').trim().slice(0, 60),
    spread: input.spread ?? null,
    reviewDate: input.reviewDate ?? null,
    resetDate: input.resetDate ?? null,
    convention: input.convention ?? 'monthly',
    termMonths: input.termMonths ?? null,
    maturityDate: input.maturityDate ?? null,
    defaultAccountId: input.schedule?.fromAccountId ?? null,
    categoryId: input.categoryId ?? null,
    status: input.status ?? 'active',
    tracking: input.tracking ?? 'estimate',
    accrued,
    notes: (input.notes ?? '').trim().slice(0, 2000),
    accountRef: maskAccountRef(input.accountRef ?? ''),
    reminderDays: Math.min(30, Math.max(0, Math.round(input.reminderDays ?? 3))),
    refinancedFrom: input.refinancedFrom ?? null,
  };
}

function validate(input: LoanInput) {
  if (!input.name.trim()) throw new Error('Give the loan a name.');
  if (input.origin === 'existing' && !input.accountId) {
    if (input.outstanding == null || input.outstanding < 0) throw new Error('Enter how much principal you owe now.');
    if (!input.asOf) throw new Error('Enter the date that balance is from.');
  }
  if (input.rate != null && (!Number.isFinite(input.rate) || input.rate < 0 || input.rate > 100)) throw new Error('Enter an interest rate between 0 and 100%.');
  if (input.schedule && input.schedule.amount <= 0) throw new Error('Enter the regular payment amount, or turn off the schedule.');
  for (const d of input.disbursements ?? []) if (d.amount <= 0) throw new Error('Each disbursement needs an amount.');
}

/**
 * Creates a loan: its wallet account (or attaches to an existing loan
 * account), its profile, the first rate, its repayment schedule and any
 * disbursements the user entered. Returns the loan id.
 */
export async function createLoan(input: LoanInput): Promise<string> {
  validate(input);
  const loanId = uid();
  await db.transaction('rw', [db.accounts, db.loans, db.loanEvents, db.recurringEntries, db.transfers], async () => {
    const meta = LOAN_TYPE_META[input.loanType];
    let account: Account;
    if (input.accountId) {
      const existing = await db.accounts.get(input.accountId);
      if (!existing || existing.deleted || existing.type !== 'loan') throw new Error('That loan account no longer exists.');
      const taken = (await db.loans.where('accountId').equals(existing.id).toArray()).find((l) => !l.deleted);
      if (taken) throw new Error('That account already has loan details.');
      account = existing;
      // Name, icon and color may be updated; the balance and its history are left exactly as they are.
      const next = { ...existing, name: input.name.trim() || existing.name, icon: input.icon ?? existing.icon, color: input.color ?? existing.color };
      if (next.name !== existing.name || next.icon !== existing.icon || next.color !== existing.color) {
        recordUndo('accounts', existing.id, existing, 'edit');
        account = { ...next, updatedAt: Date.now() };
        await db.accounts.put(account);
      }
    } else {
      const order = await db.accounts.count();
      account = {
        id: uid(),
        name: input.name.trim().slice(0, 80),
        type: 'loan',
        currency: input.currency,
        // Existing loans open at the principal owed on the as-of date; new loans start at zero and grow with each disbursement.
        initialAmount: input.origin === 'existing' ? -Math.abs(input.outstanding ?? 0) : 0,
        ...(input.origin === 'existing' && input.asOf ? { openingDate: input.asOf } : {}),
        creditLimit: null,
        statementDay: null,
        paymentDueDay: null,
        color: input.color ?? meta.color,
        icon: input.icon ?? meta.icon,
        order,
        ...stamp(),
      };
      await db.accounts.put(account);
    }

    let recurringId: string | null = null;
    if (input.schedule) {
      recurringId = uid();
      const order = await db.recurringEntries.count();
      await db.recurringEntries.put({
        id: recurringId,
        ...scheduleRow(account.name, account.id, input.schedule, account.color, account.icon ?? meta.icon, input.maturityDate ?? null),
        order,
        ...stamp(),
      });
    } else if (input.accountId) {
      // An existing schedule paying into this account becomes the loan's schedule (a link only; the entry is unchanged).
      const existing = (await db.recurringEntries.toArray()).find((r) => !r.deleted && r.type === 'transfer' && r.toAccountId === account.id);
      recurringId = existing?.id ?? null;
    }

    const loans = await db.loans.toArray();
    await db.loans.put({
      id: loanId,
      accountId: account.id,
      ...loanFields(input),
      ...(input.schedule ? {} : { defaultAccountId: null }),
      recurringId,
      refinancedInto: null,
      dismissedMatches: [],
      order: loans.filter((l) => !l.deleted).reduce((m, l) => Math.max(m, l.order + 1), 0),
      ...stamp(),
    });

    if (input.rate != null) {
      const date = input.origin === 'existing' && !input.accountId ? (input.asOf as ISODate) : (input.startDate ?? input.asOf ?? new Date().toISOString().slice(0, 10));
      await db.loanEvents.put({ id: uid(), loanId, type: 'rate', date, rate: input.rate, note: 'Starting rate', ...stamp() });
    }

    for (const d of input.disbursements ?? []) {
      await db.transfers.put(disbursementRow(account, d));
    }
  });
  return loanId;
}

function disbursementRow(account: Account, d: DisbursementInput): Transfer {
  return {
    id: uid(),
    name: d.toAccountId ? `${account.name} disbursement` : `${account.name} disbursement to ${(d.recipient ?? '').trim() || 'recipient'}`,
    amount: Math.abs(d.amount),
    date: d.date,
    fromAccountId: account.id,
    toAccountId: d.toAccountId,
    kind: 'loan_disbursement',
    ...(d.toAccountId && d.toAmount && d.toAmount > 0 ? { toAmount: Math.abs(d.toAmount) } : {}),
    ...(!d.toAccountId && d.recipient?.trim() ? { recipient: d.recipient.trim().slice(0, 120) } : {}),
    ...(d.note?.trim() ? { note: d.note.trim().slice(0, 500) } : {}),
    ...stamp(),
  };
}

export async function addDisbursement(loanId: string, d: DisbursementInput): Promise<void> {
  if (d.amount <= 0) throw new Error('Enter the amount disbursed.');
  await db.transaction('rw', [db.loans, db.accounts, db.transfers], async () => {
    const loan = await db.loans.get(loanId);
    const account = loan ? await db.accounts.get(loan.accountId) : null;
    if (!loan || !account) throw new Error('That loan no longer exists.');
    if (d.toAccountId) {
      const to = await db.accounts.get(d.toAccountId);
      if (to && to.currency !== account.currency && !(d.toAmount && d.toAmount > 0)) throw new Error('That account uses another currency. Enter the amount that arrived.');
    }
    if (account.openingDate && d.date <= account.openingDate) throw new Error('That date is before this loan’s opening balance, which already includes it. Pick a later date.');
    await db.transfers.put(disbursementRow(account, d));
  });
}

/** Edits a loan's profile (lender, terms, status, notes...). The balance never changes here. */
export async function updateLoan(loanId: string, patch: Partial<LoanInput>): Promise<void> {
  await db.transaction('rw', [db.loans, db.accounts, db.recurringEntries], async () => {
    const loan = await db.loans.get(loanId);
    if (!loan) throw new Error('That loan no longer exists.');
    const account = await db.accounts.get(loan.accountId);
    if (!account) throw new Error('That loan’s account no longer exists.');
    recordUndo('loans', loanId, loan, 'edit');
    const merged: LoanInput = {
      name: patch.name ?? account.name,
      loanType: patch.loanType ?? loan.loanType,
      lender: patch.lender ?? loan.lender,
      currency: account.currency,
      origin: loan.origin,
      approvedAmount: 'approvedAmount' in patch ? patch.approvedAmount : loan.approvedAmount,
      borrowedBefore: 'borrowedBefore' in patch ? patch.borrowedBefore : loan.borrowedBefore,
      historyPrincipalRepaid: 'historyPrincipalRepaid' in patch ? patch.historyPrincipalRepaid : (loan.history?.principalRepaid ?? null),
      historyInterestPaid: 'historyInterestPaid' in patch ? patch.historyInterestPaid : (loan.history?.interestPaid ?? null),
      accruedInterest: 'accruedInterest' in patch ? patch.accruedInterest : (loan.accrued?.interest ?? null),
      accruedFees: 'accruedFees' in patch ? patch.accruedFees : (loan.accrued?.fees ?? null),
      asOf: patch.asOf ?? loan.accrued?.asOf ?? undefined,
      startDate: 'startDate' in patch ? patch.startDate : loan.startDate,
      rateType: patch.rateType ?? loan.rateType,
      fixedUntil: 'fixedUntil' in patch ? patch.fixedUntil : loan.fixedUntil,
      benchmark: patch.benchmark ?? loan.benchmark,
      spread: 'spread' in patch ? patch.spread : loan.spread,
      reviewDate: 'reviewDate' in patch ? patch.reviewDate : loan.reviewDate,
      resetDate: 'resetDate' in patch ? patch.resetDate : loan.resetDate,
      convention: patch.convention ?? loan.convention,
      termMonths: 'termMonths' in patch ? patch.termMonths : loan.termMonths,
      maturityDate: 'maturityDate' in patch ? patch.maturityDate : loan.maturityDate,
      categoryId: 'categoryId' in patch ? patch.categoryId : loan.categoryId,
      status: patch.status ?? loan.status,
      tracking: patch.tracking ?? loan.tracking,
      notes: patch.notes ?? loan.notes,
      accountRef: patch.accountRef !== undefined ? patch.accountRef : undefined,
      reminderDays: patch.reminderDays ?? loan.reminderDays,
      refinancedFrom: loan.refinancedFrom,
      schedule: null,
    };
    validate({ ...merged, accountId: account.id });
    const fields = loanFields(merged);
    await db.loans.put({
      ...loan,
      ...fields,
      // Masking an already-masked reference would drop it; keep the stored one unless a new one was typed.
      accountRef: patch.accountRef !== undefined ? fields.accountRef : loan.accountRef,
      defaultAccountId: loan.defaultAccountId,
      updatedAt: Date.now(),
    });
    if (patch.name || patch.icon || patch.color) {
      await db.accounts.put({ ...account, name: (patch.name ?? account.name).trim().slice(0, 80) || account.name, icon: patch.icon ?? account.icon, color: patch.color ?? account.color, updatedAt: Date.now() });
    }
    if (loan.recurringId && 'maturityDate' in patch) {
      const entry = await db.recurringEntries.get(loan.recurringId);
      if (entry) {
        const { endDate: _e, ...rest } = entry;
        await db.recurringEntries.put({ ...rest, ...(patch.maturityDate ? { endDate: patch.maturityDate } : {}), updatedAt: Date.now() });
      }
    }
  });
}

/** Sets up, changes or removes the repayment schedule. Past occurrences keep their logged rows. */
export async function setLoanSchedule(loanId: string, schedule: ScheduleInput | null): Promise<void> {
  if (schedule && schedule.amount <= 0) throw new Error('Enter the regular payment amount.');
  await db.transaction('rw', [db.loans, db.accounts, db.recurringEntries], async () => {
    const loan = await db.loans.get(loanId);
    const account = loan ? await db.accounts.get(loan.accountId) : null;
    if (!loan || !account) throw new Error('That loan no longer exists.');
    const existing = loan.recurringId ? await db.recurringEntries.get(loan.recurringId) : null;
    if (!schedule) {
      if (existing && !existing.deleted) {
        recordUndo('recurringEntries', existing.id, existing, 'delete');
        await db.recurringEntries.put({ ...existing, deleted: true, updatedAt: Date.now() });
      }
      await db.loans.put({ ...loan, recurringId: null, updatedAt: Date.now() });
      return;
    }
    const fields = scheduleRow(account.name, account.id, schedule, account.color, account.icon ?? LOAN_TYPE_META[loan.loanType].icon, loan.maturityDate);
    if (existing && !existing.deleted) {
      recordUndo('recurringEntries', existing.id, existing, 'edit');
      const { intervalMonths: _i, endDate: _e, ...rest } = existing;
      // Keep skipped and rescheduled occurrences; they're keyed by scheduled date.
      await db.recurringEntries.put({ ...rest, ...fields, name: existing.name, skipped: existing.skipped ?? [], updatedAt: Date.now() });
      await db.loans.put({ ...loan, defaultAccountId: schedule.fromAccountId, updatedAt: Date.now() });
    } else {
      const id = uid();
      await db.recurringEntries.put({ id, ...fields, order: await db.recurringEntries.count(), ...stamp() });
      await db.loans.put({ ...loan, recurringId: id, defaultAccountId: schedule.fromAccountId, updatedAt: Date.now() });
    }
  });
}

/** A new rate from a date. Earlier periods keep the rates they had. */
export async function addRateChange(loanId: string, date: ISODate, rate: number, note = ''): Promise<void> {
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('Enter a rate between 0 and 100%.');
  if (!date) throw new Error('Pick the date the new rate starts.');
  await db.loanEvents.put({ id: uid(), loanId, type: 'rate', date, rate, note: note.trim().slice(0, 200), ...stamp() });
}

/** A new regular payment and/or term from a date. Updates the schedule's amount for occurrences from then on. */
export async function addTermsChange(loanId: string, date: ISODate, payment: Cents | null, termMonths: number | null, note = ''): Promise<void> {
  if (payment == null && termMonths == null) throw new Error('Enter a new payment or a new term.');
  await db.transaction('rw', [db.loans, db.loanEvents, db.recurringEntries], async () => {
    const loan = await db.loans.get(loanId);
    if (!loan) throw new Error('That loan no longer exists.');
    await db.loanEvents.put({ id: uid(), loanId, type: 'terms', date, payment, termMonths, note: note.trim().slice(0, 200), ...stamp() });
    if (termMonths != null) await db.loans.put({ ...loan, termMonths, updatedAt: Date.now() });
    if (payment != null && loan.recurringId) {
      const entry = await db.recurringEntries.get(loan.recurringId);
      if (entry && !entry.deleted) await db.recurringEntries.put({ ...entry, amount: payment, updatedAt: Date.now() });
    }
  });
}

export async function deleteLoanEvent(id: string): Promise<void> {
  const existing = await db.loanEvents.get(id);
  if (!existing) return;
  if (existing.type === 'statement' && existing.adjustmentId) throw new Error('This statement made a balance adjustment. Delete the adjustment in the payment history first.');
  recordUndo('loanEvents', id, existing, 'delete');
  await db.loanEvents.put({ ...existing, deleted: true, updatedAt: Date.now() });
}

/* -------------------------------- Payments -------------------------------- */

export interface PaymentInput {
  loanId: string;
  date: ISODate;
  /** What left the paying account (in its currency), or what was paid when no tracked account paid. */
  amount: Cents;
  source: 'tracked' | 'untracked' | 'third_party';
  fromAccountId: string | null;
  /** null = the split isn't known yet; the payment is saved and flagged. */
  interest: Cents | null;
  fees: Cents | null;
  /** Cross-currency only: what the lender credited, in the loan's currency. */
  toAmount?: Cents | null;
  fxFee?: Cents | null;
  fxRate?: number | null;
  payer?: string;
  payerTerms?: PayerTerms | null;
  paymentType?: LoanPaymentType;
  reference?: string;
  note?: string;
  /** The scheduled due date this pays, if any (one occurrence = one row, however often it's logged). */
  dueDate?: ISODate | null;
  name?: string;
}

export type PaymentResult = 'logged' | 'already-logged';

async function paymentTransfer(input: PaymentInput): Promise<{ loan: Loan; account: Account; transfer: TransferInput }> {
  const loan = await db.loans.get(input.loanId);
  const account = loan ? await db.accounts.get(loan.accountId) : null;
  if (!loan || !account || loan.deleted) throw new Error('That loan no longer exists.');
  if (!(input.amount > 0)) throw new Error('Enter the payment amount.');
  if (input.source === 'tracked' && !input.fromAccountId) throw new Error('Choose the account the payment came from.');
  const from = input.source === 'tracked' && input.fromAccountId ? await db.accounts.get(input.fromAccountId) : null;
  if (input.source === 'tracked' && !from) throw new Error('That account no longer exists.');
  const cross = !!from && from.currency !== account.currency;
  if (cross && !(input.toAmount && input.toAmount > 0)) throw new Error(`Enter the amount credited to the loan in ${account.currency}.`);
  if (account.openingDate && input.date <= account.openingDate) {
    throw new Error('That date is on or before this loan’s opening balance date, which already includes it. Use a later date, or link the older transaction instead.');
  }
  const thirdParty = input.source === 'third_party';
  return {
    loan,
    account,
    transfer: {
      name: (input.name ?? '').trim() || (thirdParty && input.payer?.trim() ? `${account.name} payment by ${input.payer.trim()}` : `${account.name} payment`),
      amount: input.amount,
      date: input.date,
      fromAccountId: input.source === 'tracked' ? input.fromAccountId : null,
      toAccountId: account.id,
      kind: 'loan_repayment',
      interest: input.interest,
      fees: input.fees,
      categoryId: thirdParty ? null : loan.categoryId,
      funding: thirdParty ? 'third_party' : null,
      payer: thirdParty ? (input.payer ?? '') : '',
      payerTerms: thirdParty ? (input.payerTerms ?? null) : null,
      toAmount: cross ? input.toAmount : null,
      fxFee: cross ? (input.fxFee ?? null) : null,
      fxRate: cross ? (input.fxRate ?? null) : null,
      note: input.note ?? '',
      reference: input.reference ?? '',
      paymentType: input.paymentType ?? 'regular',
    },
  };
}

/**
 * Records a payment. A payment for a scheduled due date gets the id
 * derived from (schedule, due date), so logging the same occurrence twice
 * (a double tap, a refresh, a second device) can't create two payments.
 */
export async function logLoanPayment(input: PaymentInput): Promise<PaymentResult> {
  const { loan, transfer } = await paymentTransfer(input);
  if (input.dueDate && loan.recurringId) {
    const id = occurrenceRowId(loan.recurringId, input.dueDate);
    const existing = await db.transfers.get(id);
    if (existing && !existing.deleted) return 'already-logged';
    await addTransfer({ ...transfer, id, recurringId: loan.recurringId, occurrence: input.dueDate });
  } else {
    await addTransfer(transfer);
  }
  return 'logged';
}

/** Rewrites a payment in place: its old effect is gone and the new one applies once. */
export async function updateLoanPayment(id: string, input: PaymentInput): Promise<void> {
  const { transfer } = await paymentTransfer(input);
  await updateTransfer(id, transfer);
}

/** Records (or corrects) the principal / interest / fee split of a payment saved without one. */
export async function setPaymentSplit(table: 'transfers' | 'expenses', id: string, interest: Cents | null, fees: Cents | null): Promise<void> {
  if (table === 'transfers') {
    const t = await db.transfers.get(id);
    if (!t) return;
    const arrived = t.toAmount && t.toAmount > 0 ? t.toAmount : t.amount;
    if ((interest ?? 0) + (fees ?? 0) > arrived) throw new Error('Interest and fees can’t be more than the payment itself.');
    recordUndo('transfers', id, t, 'edit');
    const { interest: _i, fees: _f, ...rest } = t;
    await db.transfers.put({ ...rest, ...(interest != null ? { interest } : {}), ...(fees != null ? { fees } : {}), updatedAt: Date.now() });
  } else {
    const e = await db.expenses.get(id);
    if (!e) return;
    if ((interest ?? 0) + (fees ?? 0) > e.amount) throw new Error('Interest and fees can’t be more than the payment itself.');
    recordUndo('expenses', id, e, 'edit');
    const { interest: _i, fees: _f, ...rest } = e;
    await db.expenses.put({ ...rest, ...(interest != null ? { interest } : {}), ...(fees != null ? { fees } : {}), updatedAt: Date.now() });
  }
}

/** Interest or a fee the lender added to the balance (capitalized), recorded on the loan account. */
export async function addLoanCharge(loanId: string, input: { date: ISODate; amount: Cents; kind: 'interest' | 'fee'; note?: string }): Promise<void> {
  if (!(input.amount > 0)) throw new Error('Enter the amount added to the balance.');
  const loan = await db.loans.get(loanId);
  const account = loan ? await db.accounts.get(loan.accountId) : null;
  if (!loan || !account) throw new Error('That loan no longer exists.');
  if (account.openingDate && input.date <= account.openingDate) throw new Error('That date is before this loan’s opening balance, which already includes it.');
  await db.expenses.put({
    id: uid(),
    name: input.kind === 'interest' ? `Interest added to ${account.name}` : `Fee added to ${account.name}`,
    amount: Math.abs(input.amount),
    date: input.date,
    categoryId: null,
    accountId: account.id,
    text: (input.note ?? '').trim().slice(0, 500),
    recurringId: null,
    kind: input.kind,
    ...stamp(),
  });
}

/* ------------------------------- Occurrences ------------------------------ */

/** Moves one occurrence to another day (or back, with null). Its identity stays the scheduled date. */
export async function rescheduleOccurrence(entryId: string, dueDate: ISODate, newDate: ISODate | null): Promise<void> {
  const entry = await db.recurringEntries.get(entryId);
  if (!entry) return;
  recordUndo('recurringEntries', entryId, entry, 'edit');
  const map = { ...(entry.rescheduled ?? {}) };
  if (newDate && newDate !== dueDate) map[dueDate] = newDate;
  else delete map[dueDate];
  const { rescheduled: _r, ...rest } = entry;
  await db.recurringEntries.put({ ...rest, ...(Object.keys(map).length ? { rescheduled: map } : {}), updatedAt: Date.now() });
}

/* --------------------------------- Linking -------------------------------- */

/**
 * Links an existing transaction to the loan. An expense keeps its row and
 * its account; it now counts as a repayment (principal reduces the loan,
 * interest and fees are spending). A transfer that went to an untracked
 * destination now goes to the loan. Neither creates a second outflow.
 */
export async function linkTransaction(loanId: string, table: 'expenses' | 'transfers', id: string, split: { interest: Cents | null; fees: Cents | null }): Promise<void> {
  await db.transaction('rw', [db.loans, db.accounts, db.expenses, db.transfers], async () => {
    const loan = await db.loans.get(loanId);
    const account = loan ? await db.accounts.get(loan.accountId) : null;
    if (!loan || !account) throw new Error('That loan no longer exists.');
    if (table === 'expenses') {
      const e = await db.expenses.get(id);
      if (!e || e.deleted) throw new Error('That transaction no longer exists.');
      if (e.loanAccountId && e.loanAccountId !== account.id) throw new Error('That transaction is already linked to another loan.');
      if ((split.interest ?? 0) + (split.fees ?? 0) > e.amount) throw new Error('Interest and fees can’t be more than the payment itself.');
      recordUndo('expenses', id, e, 'edit');
      const { interest: _i, fees: _f, ...rest } = e;
      await db.expenses.put({ ...rest, loanAccountId: account.id, ...(split.interest != null ? { interest: split.interest } : {}), ...(split.fees != null ? { fees: split.fees } : {}), updatedAt: Date.now() });
    } else {
      const t = await db.transfers.get(id);
      if (!t || t.deleted) throw new Error('That transaction no longer exists.');
      if (t.toAccountId && t.toAccountId !== account.id) throw new Error('That transfer went to another tracked account, so it can’t also be this loan’s payment.');
      if ((split.interest ?? 0) + (split.fees ?? 0) > t.amount) throw new Error('Interest and fees can’t be more than the payment itself.');
      recordUndo('transfers', id, t, 'edit');
      const { interest: _i, fees: _f, ...rest } = t;
      await db.transfers.put({ ...rest, toAccountId: account.id, kind: 'loan_repayment', ...(split.interest != null ? { interest: split.interest } : {}), ...(split.fees != null ? { fees: split.fees } : {}), ...(loan.categoryId && !t.categoryId ? { categoryId: loan.categoryId } : {}), updatedAt: Date.now() });
    }
  });
}

/** Undoes a link made with linkTransaction (an expense goes back to an ordinary expense). */
export async function unlinkExpense(id: string): Promise<void> {
  const e = await db.expenses.get(id);
  if (!e) return;
  recordUndo('expenses', id, e, 'edit');
  const { loanAccountId: _l, interest: _i, fees: _f, ...rest } = e;
  await db.expenses.put({ ...(rest as Expense), updatedAt: Date.now() });
}

export async function dismissMatch(loanId: string, key: string): Promise<void> {
  const loan = await db.loans.get(loanId);
  if (!loan) return;
  await db.loans.put({ ...loan, dismissedMatches: [...new Set([...loan.dismissedMatches, key])], updatedAt: Date.now() });
}

/* ------------------------------ Reconciliation ---------------------------- */

export interface StatementInput {
  loanId: string;
  date: ISODate;
  principal: Cents;
  interest: Cents | null;
  fees: Cents | null;
  total: Cents | null;
  /** Tracked principal on the statement date, as shown to the user. */
  tracked: Cents;
  /** Record a balance adjustment for the difference (explicit choice, with a reason). */
  adjust: boolean;
  note: string;
}

/**
 * Saves a lender statement beside the loan. With `adjust`, the difference
 * becomes one visible, labeled adjustment row dated on the statement date.
 * No payment is changed or invented either way.
 */
export async function reconcileLoan(input: StatementInput): Promise<void> {
  if (input.principal < 0) throw new Error('Enter the principal from the statement.');
  await db.transaction('rw', [db.loans, db.loanEvents, db.accounts, db.expenses, db.incomes], async () => {
    const loan = await db.loans.get(input.loanId);
    const account = loan ? await db.accounts.get(loan.accountId) : null;
    if (!loan || !account) throw new Error('That loan no longer exists.');
    const diff = input.principal - input.tracked; // positive: the lender says you owe more
    let adjustmentId: string | null = null;
    if (input.adjust && diff !== 0) {
      const note = input.note.trim();
      if (!note) throw new Error('Add a short reason for the adjustment, such as “Matched to lender statement”.');
      if (account.openingDate && input.date <= account.openingDate) throw new Error('The statement date is on or before the opening balance date. Edit the opening balance instead.');
      adjustmentId = uid();
      const name = `Balance adjustment: ${note}`.slice(0, 120);
      if (diff > 0) {
        await db.expenses.put({ id: adjustmentId, name, amount: diff, date: input.date, categoryId: null, accountId: account.id, text: note, recurringId: null, kind: 'adjustment', ...stamp() });
      } else {
        await db.incomes.put({ id: adjustmentId, name, amount: -diff, date: input.date, accountId: account.id, sourceId: null, recurringId: null, kind: 'adjustment', ...stamp() });
      }
    }
    const event: LoanEvent = {
      id: uid(),
      loanId: loan.id,
      type: 'statement',
      date: input.date,
      principal: input.principal,
      interest: input.interest,
      fees: input.fees,
      total: input.total,
      tracked: input.tracked,
      adjustmentId,
      note: input.note.trim().slice(0, 200),
      ...stamp(),
    };
    await db.loanEvents.put(event);
    if (input.interest != null || input.fees != null) {
      await db.loans.put({ ...loan, accrued: { interest: input.interest, fees: input.fees, asOf: input.date }, updatedAt: Date.now() });
    }
    await db.accounts.put({ ...account, lastReconciled: { date: input.date, actual: -input.principal, recorded: -(adjustmentId ? input.principal : input.tracked), at: Date.now() }, updatedAt: Date.now() });
  });
}

/* -------------------------------- Lifecycle ------------------------------- */

export async function setLoanStatus(loanId: string, status: LoanStatus): Promise<void> {
  const loan = await db.loans.get(loanId);
  if (!loan) return;
  recordUndo('loans', loanId, loan, 'edit');
  await db.loans.put({ ...loan, status, updatedAt: Date.now() });
}

/**
 * Refinancing: a new loan pays off (part of) the old one. Both stay tracked
 * separately; the payoff is a transfer from the new loan to the old one, so
 * the new debt goes up, the old one goes down, and nothing counts as income.
 */
export async function refinanceLoan(oldLoanId: string, input: LoanInput, payoff: { date: ISODate; amount: Cents; interest: Cents | null; fees: Cents | null }): Promise<string> {
  const old = await db.loans.get(oldLoanId);
  const oldAccount = old ? await db.accounts.get(old.accountId) : null;
  if (!old || !oldAccount) throw new Error('That loan no longer exists.');
  if (input.currency !== oldAccount.currency) throw new Error('Refinance into a loan in the same currency.');
  if (!(payoff.amount > 0)) throw new Error('Enter the amount used to pay off the old loan.');
  const newId = await createLoan({ ...input, origin: 'new', refinancedFrom: oldLoanId, accountId: null });
  await db.transaction('rw', [db.loans, db.transfers], async () => {
    const fresh = await db.loans.get(newId);
    if (!fresh) return;
    await db.transfers.put({
      id: uid(),
      name: `Refinanced ${oldAccount.name}`,
      amount: payoff.amount,
      date: payoff.date,
      fromAccountId: fresh.accountId,
      toAccountId: oldAccount.id,
      kind: 'loan_repayment',
      ...(payoff.interest != null ? { interest: payoff.interest } : {}),
      ...(payoff.fees != null ? { fees: payoff.fees } : {}),
      note: 'Paid by refinancing',
      ...stamp(),
    });
    const current = await db.loans.get(oldLoanId);
    if (current) await db.loans.put({ ...current, status: 'refinanced', refinancedInto: newId, updatedAt: Date.now() });
  });
  return newId;
}

/**
 * Removes a loan's details. Its wallet account and every transaction stay
 * (history is never deleted here); an account with no transactions at all
 * is removed too, since nothing would be lost.
 */
export async function deleteLoan(loanId: string): Promise<{ keptAccount: boolean }> {
  let keptAccount = true;
  await db.transaction('rw', [db.loans, db.loanEvents, db.accounts, db.recurringEntries, db.expenses, db.incomes, db.transfers], async () => {
    const loan = await db.loans.get(loanId);
    if (!loan) return;
    const now = Date.now();
    recordUndo('loans', loanId, loan, 'delete');
    await db.loans.put({ ...loan, deleted: true, updatedAt: now });
    for (const e of await db.loanEvents.where('loanId').equals(loanId).toArray()) {
      if (!e.deleted) await db.loanEvents.put({ ...e, deleted: true, updatedAt: now });
    }
    const id = loan.accountId;
    const used =
      (await db.expenses.filter((e) => !e.deleted && (e.accountId === id || e.loanAccountId === id)).count()) +
      (await db.incomes.filter((i) => !i.deleted && i.accountId === id).count()) +
      (await db.transfers.filter((t) => !t.deleted && (t.fromAccountId === id || t.toAccountId === id)).count());
    if (loan.recurringId) {
      const entry = await db.recurringEntries.get(loan.recurringId);
      if (entry && !entry.deleted && used === 0) await db.recurringEntries.put({ ...entry, deleted: true, updatedAt: now });
    }
    const account = await db.accounts.get(id);
    if (account && used === 0 && account.initialAmount === 0) {
      await db.accounts.put({ ...account, deleted: true, updatedAt: now });
      keptAccount = false;
    }
  });
  return { keptAccount };
}

export async function reorderLoans(orderedIds: string[]): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.loans, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      const l = await db.loans.get(orderedIds[i]);
      if (l && l.order !== i) await db.loans.put({ ...l, order: i, updatedAt: now });
    }
  });
}
