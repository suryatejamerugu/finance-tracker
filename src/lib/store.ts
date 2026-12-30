import { logRecurringInvestment } from './investmentStore';
import { db, DEFAULT_SETTINGS } from './db';
import { uid } from './money';
import { recordUndo, type Soft } from './undo';
import { occurrenceRowId } from './recurrence';
import { suggestTransferKind } from './accounting';
import { cleanName, nameKey, stableId, type NamedTable } from './names';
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
  ISODate,
  LoanPaymentType,
  PayerTerms,
  RecurringEntry,
  SavingsGoal,
  Transfer,
  TransferKind,
} from '../types';

/** Thrown when a create or rename would produce a second category/source with an equivalent name. */
export class DuplicateNameError extends Error {
  constructor(
    public readonly existing: { id: string; name: string },
    kindLabel: string,
  ) {
    super(`A ${kindLabel} called "${existing.name}" already exists.`);
    this.name = 'DuplicateNameError';
  }
}

type NamedRow = { id: string; name: string; deleted: boolean; order: number };

/** The live row whose name is equivalent (see names.ts) to `name`, other than `exceptId`. */
export function findEquivalent<T extends NamedRow>(rows: T[], name: string, exceptId?: string): T | undefined {
  const key = nameKey(name);
  return rows.find((r) => !r.deleted && r.id !== exceptId && nameKey(r.name) === key);
}

/**
 * The id for a newly created named row: the stable, name-derived id when
 * it's free (so two devices creating the same category offline converge on
 * one row when they sync), otherwise a random one. A free stable id that
 * belonged to a DELETED row is never reused — re-creating a name you
 * deleted starts fresh instead of silently resurrecting the old row.
 */
function newNamedId(table: NamedTable, name: string, rows: Array<{ id: string }>): string {
  const id = stableId(table, name);
  return rows.some((r) => r.id === id) ? uid() : id;
}

const nextOrder = (rows: NamedRow[]) => rows.filter((r) => !r.deleted).reduce((m, r) => Math.max(m, r.order + 1), 0);

/**
 * Every mutation goes through here so `updatedAt` is always stamped and deletes
 * are always soft. A raw db.table.put() elsewhere would break the Drive merge.
 */

const stamp = () => ({ updatedAt: Date.now(), deleted: false });

export async function addExpense(input: {
  name: string;
  amount: Cents;
  date: ISODate;
  categoryId: string | null;
  accountId: string | null;
  text?: string;
  /** Set when logged from a recurring entry's "Log it" action. */
  recurringId?: string | null;
  kind?: ExpenseKind;
  /** A fixed id (recurring occurrences use one, so the same occurrence is one row). Default: random. */
  id?: string;
  occurrence?: ISODate | null;
}): Promise<void> {
  await db.expenses.put({
    ...(input.kind && input.kind !== 'purchase' ? { kind: input.kind } : {}),
    ...(input.occurrence ? { occurrence: input.occurrence } : {}),
    id: input.id ?? uid(),
    name: input.name.trim() || 'Expense',
    amount: Math.abs(input.amount),
    date: input.date,
    categoryId: input.categoryId,
    accountId: input.accountId,
    text: input.text?.trim() ?? '',
    recurringId: input.recurringId ?? null,
    ...stamp(),
  });
}

export async function updateExpense(
  id: string,
  input: {
    name: string;
    amount: Cents;
    date: ISODate;
    categoryId: string | null;
    accountId: string | null;
    text?: string;
    kind?: ExpenseKind;
  },
): Promise<void> {
  const existing = await db.expenses.get(id);
  if (!existing) return;
  recordUndo('expenses', id, existing, 'edit');
  const { kind: _oldKind, ...rest } = existing;
  const kind = input.kind !== undefined ? input.kind : existing.kind;
  await db.expenses.put({
    ...rest,
    ...(kind && kind !== 'purchase' ? { kind } : {}),
    name: input.name.trim() || existing.name,
    amount: Math.abs(input.amount),
    date: input.date,
    categoryId: input.categoryId,
    accountId: input.accountId,
    text: input.text?.trim() ?? '',
    updatedAt: Date.now(),
  });
}

export async function addIncome(input: {
  name: string;
  amount: Cents;
  date: ISODate;
  accountId: string | null;
  sourceId: string | null;
  /** Set when logged from a recurring entry's "Log it" action. */
  recurringId?: string | null;
  kind?: IncomeTreatment | null;
  categoryId?: string | null;
  refundOf?: string | null;
  id?: string;
  occurrence?: ISODate | null;
}): Promise<void> {
  await db.incomes.put({
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.occurrence ? { occurrence: input.occurrence } : {}),
    ...(input.categoryId ? { categoryId: input.categoryId } : {}),
    ...(input.refundOf ? { refundOf: input.refundOf } : {}),
    id: input.id ?? uid(),
    name: input.name.trim() || 'Income',
    amount: Math.abs(input.amount),
    date: input.date,
    accountId: input.accountId,
    sourceId: input.sourceId,
    recurringId: input.recurringId ?? null,
    ...stamp(),
  });
}

export async function updateIncome(
  id: string,
  input: {
    name: string;
    amount: Cents;
    date: ISODate;
    accountId: string | null;
    sourceId: string | null;
    /** null clears an explicit classification (back to the source's treatment); undefined leaves it. */
    kind?: IncomeTreatment | null;
    categoryId?: string | null;
    refundOf?: string | null;
  },
): Promise<void> {
  const existing = await db.incomes.get(id);
  if (!existing) return;
  recordUndo('incomes', id, existing, 'edit');
  const { kind: oldKind, categoryId: oldCat, refundOf: oldRefund, ...rest } = existing;
  const kind = input.kind !== undefined ? input.kind : oldKind;
  const categoryId = input.categoryId !== undefined ? input.categoryId : oldCat;
  const refundOf = input.refundOf !== undefined ? input.refundOf : oldRefund;
  await db.incomes.put({
    ...rest,
    ...(kind ? { kind } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(refundOf ? { refundOf } : {}),
    name: input.name.trim() || existing.name,
    amount: Math.abs(input.amount),
    date: input.date,
    accountId: input.accountId,
    sourceId: input.sourceId,
    updatedAt: Date.now(),
  });
}

/**
 * Both accounts a transfer touches must share a currency, unless the user
 * says exactly what arrived on the other side (toAmount): there is no
 * exchange rate to guess with, so none is ever invented.
 */
async function sameCurrency(fromAccountId: string | null, toAccountId: string | null, toAmount?: Cents | null): Promise<boolean> {
  if (!fromAccountId || !toAccountId) return true;
  const [from, to] = await Promise.all([db.accounts.get(fromAccountId), db.accounts.get(toAccountId)]);
  if (!from || !to) return true;
  return from.currency === to.currency || (toAmount != null && toAmount > 0);
}
const CURRENCY_ERROR = 'These accounts use different currencies. Enter the amount that arrived in the other currency.';

export interface TransferInput {
  name: string;
  amount: Cents;
  date: ISODate;
  fromAccountId: string | null;
  toAccountId: string | null;
  /** Explicit classification; omitted/null means "derive from the account types". */
  kind?: TransferKind | null;
  interest?: Cents | null;
  fees?: Cents | null;
  reversed?: boolean;
  categoryId?: string | null;
  /** Recurring occurrences only (see addExpense). */
  id?: string;
  recurringId?: string | null;
  occurrence?: ISODate | null;
  /** Loan payments: who paid when no tracked account did, and on what terms. */
  funding?: 'untracked' | 'third_party' | null;
  payer?: string;
  payerTerms?: PayerTerms | null;
  /** Cross-currency: what arrived, the sender's fee (part of amount) and the rate given. */
  toAmount?: Cents | null;
  fxFee?: Cents | null;
  fxRate?: number | null;
  note?: string;
  reference?: string;
  recipient?: string;
  paymentType?: LoanPaymentType | null;
}

/** Every optional field a transfer can carry; an edit clears them all before writing the new ones, so nothing stale survives. */
const TRANSFER_OPTIONAL = ['kind', 'interest', 'fees', 'reversed', 'categoryId', 'funding', 'payer', 'payerTerms', 'toAmount', 'fxFee', 'fxRate', 'note', 'reference', 'recipient', 'paymentType'] as const;

/** The optional classification fields, written only when they carry information. */
/**
 * What the ledger will treat the transfer as: the chosen kind, or the one the
 * two account types imply (accounting.buildMovements reads it the same way).
 * Interest and fees on a loan payment depend on it, so they are never dropped
 * just because the suggested type was accepted rather than picked.
 */
async function effectiveTransferKind(input: Pick<TransferInput, 'kind' | 'fromAccountId' | 'toAccountId'>): Promise<TransferInput['kind']> {
  if (input.kind) return input.kind;
  const [from, to] = await Promise.all([input.fromAccountId ? db.accounts.get(input.fromAccountId) : undefined, input.toAccountId ? db.accounts.get(input.toAccountId) : undefined]);
  const s = suggestTransferKind(from ?? null, to ?? null);
  return s.ambiguous ? null : s.kind;
}

function transferExtras(input: TransferInput, kind: TransferInput['kind'] = input.kind) {
  const amount = Math.abs(input.amount);
  const toAmount = input.toAmount != null && input.toAmount > 0 ? Math.abs(input.toAmount) : null;
  const arrived = toAmount ?? amount;
  const isLoan = kind === 'loan_repayment';
  const interest = isLoan && input.interest ? Math.abs(input.interest) : 0;
  const fees = isLoan && input.fees ? Math.abs(input.fees) : 0;
  if (interest + fees > arrived) throw new Error('Interest and fees can’t be more than the payment itself.');
  const fxFee = toAmount && input.fxFee ? Math.abs(input.fxFee) : 0;
  if (fxFee > amount) throw new Error('The transfer fee can’t be more than the amount sent.');
  const thirdParty = isLoan && !input.fromAccountId && input.funding === 'third_party';
  const text = (v: string | undefined, max: number) => (v ?? '').trim().slice(0, max);
  return {
    ...(input.kind ? { kind: input.kind } : {}),
    ...(isLoan && input.interest != null ? { interest } : {}),
    ...(isLoan && input.fees != null ? { fees } : {}),
    ...(input.reversed ? { reversed: true } : {}),
    // A payment someone else made never counts toward your budget.
    ...(input.categoryId && !thirdParty ? { categoryId: input.categoryId } : {}),
    ...(thirdParty ? { funding: 'third_party' as const } : {}),
    ...(thirdParty && text(input.payer, 80) ? { payer: text(input.payer, 80) } : {}),
    ...(thirdParty && input.payerTerms ? { payerTerms: input.payerTerms } : {}),
    ...(toAmount ? { toAmount } : {}),
    ...(toAmount && input.fxFee != null ? { fxFee } : {}),
    ...(toAmount && input.fxRate && Number.isFinite(input.fxRate) && input.fxRate > 0 ? { fxRate: input.fxRate } : {}),
    ...(text(input.note, 500) ? { note: text(input.note, 500) } : {}),
    ...(text(input.reference, 80) ? { reference: text(input.reference, 80) } : {}),
    ...(!input.toAccountId && text(input.recipient, 120) ? { recipient: text(input.recipient, 120) } : {}),
    ...(isLoan && input.paymentType && input.paymentType !== 'regular' ? { paymentType: input.paymentType } : {}),
  };
}

export async function addTransfer(input: TransferInput): Promise<void> {
  if (!(await sameCurrency(input.fromAccountId, input.toAccountId, input.toAmount))) {
    throw new Error(CURRENCY_ERROR);
  }
  await db.transfers.put({
    id: input.id ?? uid(),
    ...(input.recurringId ? { recurringId: input.recurringId, occurrence: input.occurrence ?? null } : {}),
    name: input.name.trim() || 'Transfer',
    amount: Math.abs(input.amount),
    date: input.date,
    fromAccountId: input.fromAccountId,
    toAccountId: input.toAccountId,
    ...transferExtras(input, await effectiveTransferKind(input)),
    ...stamp(),
  });
}

/**
 * Rewrites the row in place: balances are always recomputed from the
 * ledger (never adjusted incrementally), so the old effect disappears and
 * the new one applies exactly once — whatever changed (amount, accounts,
 * classification or reversal).
 */
export async function updateTransfer(id: string, input: TransferInput): Promise<void> {
  const existing = await db.transfers.get(id);
  if (!existing) return;
  // Loan-payment details the caller didn't mention (the general transfer form doesn't show them) are kept as they were.
  const kept: Partial<TransferInput> = {};
  for (const k of ['funding', 'payer', 'payerTerms', 'toAmount', 'fxFee', 'fxRate', 'note', 'reference', 'recipient', 'paymentType'] as const) {
    if (input[k] === undefined && existing[k] !== undefined) (kept as Record<string, unknown>)[k] = existing[k];
  }
  input = { ...kept, ...(Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as unknown as TransferInput) };
  if (!(await sameCurrency(input.fromAccountId, input.toAccountId, input.toAmount))) {
    throw new Error(CURRENCY_ERROR);
  }
  recordUndo('transfers', id, existing, 'edit');
  const rest: Record<string, unknown> = { ...existing };
  for (const k of TRANSFER_OPTIONAL) delete rest[k];
  await db.transfers.put({
    ...(rest as unknown as Transfer),
    name: input.name.trim() || existing.name,
    amount: Math.abs(input.amount),
    date: input.date,
    fromAccountId: input.fromAccountId,
    toAccountId: input.toAccountId,
    ...transferExtras({ ...input, reversed: input.reversed ?? existing.reversed }, await effectiveTransferKind(input)),
    updatedAt: Date.now(),
  });
}

/** Marks a payment as reversed (bounced) or restores it — it stays in the history either way. */
export async function setTransferReversed(id: string, reversed: boolean): Promise<void> {
  const existing = await db.transfers.get(id);
  if (!existing) return;
  recordUndo('transfers', id, existing, 'edit');
  const { reversed: _r, ...rest } = existing;
  await db.transfers.put({ ...rest, ...(reversed ? { reversed: true } : {}), updatedAt: Date.now() });
}

/**
 * Refuses an equivalent name (case, spacing, Unicode and punctuation
 * variants — see names.ts) instead of creating a second row, and appends
 * the new category after every existing one.
 */
export async function addCategory(input: {
  name: string;
  budget: Cents;
  color: string;
  currency: string;
  icon: string;
  kind?: CategoryKind;
}): Promise<Category> {
  const name = cleanName(input.name);
  if (!name) throw new Error('Give the category a name.');
  return db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray();
    const existing = findEquivalent(all, name);
    if (existing) throw new DuplicateNameError(existing, 'budget category');
    const row: Category = {
      id: newNamedId('category', name, all),
      name,
      budgets: input.budget > 0 ? { [input.currency]: Math.max(0, input.budget) } : {},
      icon: input.icon,
      color: input.color,
      order: nextOrder(all),
      ...(input.kind && input.kind !== 'spending' ? { kind: input.kind } : {}),
      ...stamp(),
    };
    await db.categories.put(row);
    return row;
  });
}

export async function addAccount(input: {
  name: string;
  initialAmount: Cents;
  color: string;
  currency: string;
  type: AccountType;
}): Promise<void> {
  const order = await db.accounts.count();
  await db.accounts.put({
    id: uid(),
    name: input.name.trim(),
    initialAmount: input.initialAmount,
    currency: input.currency,
    type: input.type,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    color: input.color,
    order,
    ...stamp(),
  });
}

export async function addIncomeCategory(input: {
  name: string;
  color: string;
  icon: string;
  treatment?: IncomeTreatment;
}): Promise<IncomeCategory> {
  const name = cleanName(input.name);
  if (!name) throw new Error('Give the income source a name.');
  return db.transaction('rw', db.incomeCategories, async () => {
    const all = await db.incomeCategories.toArray();
    const existing = findEquivalent(all, name);
    if (existing) throw new DuplicateNameError(existing, 'income source');
    const row: IncomeCategory = {
      id: newNamedId('income-source', name, all),
      name,
      icon: input.icon,
      color: input.color,
      order: nextOrder(all),
      ...(input.treatment ? { treatment: input.treatment } : {}),
      ...stamp(),
    };
    await db.incomeCategories.put(row);
    return row;
  });
}

export async function setCategoryBudget(categoryId: string, currency: string, budget: Cents): Promise<void> {
  const existing = await db.categories.get(categoryId);
  if (!existing) return;
  const budgets = { ...existing.budgets };
  if (budget > 0) budgets[currency] = budget;
  else delete budgets[currency];
  await db.categories.put({ ...existing, budgets, updatedAt: Date.now() });
}

export async function updateCategory(
  id: string,
  input: { name: string; color: string; icon?: string; kind?: CategoryKind },
): Promise<void> {
  const existing = await db.categories.get(id);
  if (!existing) return;
  const name = cleanName(input.name) || existing.name;
  const clash = findEquivalent(await db.categories.toArray(), name, id);
  if (clash) throw new DuplicateNameError(clash, 'budget category');
  recordUndo('categories', id, existing, 'edit');
  const { kind: oldKind, ...rest } = existing;
  const kind = input.kind ?? oldKind;
  await db.categories.put({
    ...rest,
    ...(kind && kind !== 'spending' ? { kind } : {}),
    name,
    color: input.color,
    icon: input.icon || existing.icon,
    updatedAt: Date.now(),
  });
}

export async function updateAccount(
  id: string,
  input: {
    name: string;
    color: string;
    currency?: string;
    type?: AccountType;
    initialAmount?: Cents;
    creditLimit?: Cents | null;
    statementDay?: number | null;
    paymentDueDay?: number | null;
    /** null clears a custom icon (back to the type's icon); undefined leaves it alone. */
    icon?: string | null;
  },
): Promise<void> {
  const existing = await db.accounts.get(id);
  if (!existing) return;
  recordUndo('accounts', id, existing, 'edit');
  await db.accounts.put({
    ...existing,
    name: input.name.trim() || existing.name,
    color: input.color,
    currency: input.currency || existing.currency,
    type: input.type || existing.type,
    initialAmount: input.initialAmount ?? existing.initialAmount,
    creditLimit: input.creditLimit !== undefined ? input.creditLimit : existing.creditLimit,
    statementDay: input.statementDay !== undefined ? input.statementDay : existing.statementDay,
    paymentDueDay: input.paymentDueDay !== undefined ? input.paymentDueDay : existing.paymentDueDay,
    icon: input.icon === null ? undefined : (input.icon ?? existing.icon),
    updatedAt: Date.now(),
  });
}

/**
 * Adds a merchant rule (or retargets an existing rule with the same text).
 * Rules only shape suggestions for new expenses; nothing already recorded
 * is changed.
 */
export async function saveCategoryRule(match: string, categoryId: string): Promise<void> {
  const text = match.trim().replace(/\s+/g, ' ');
  if (text.length < 2) throw new Error('Use at least two letters for the rule.');
  const settings = (await db.settings.get('settings')) ?? DEFAULT_SETTINGS;
  const rules = [...(settings.categoryRules ?? [])];
  const at = rules.findIndex((r) => r.match.toLowerCase() === text.toLowerCase());
  if (at >= 0) rules[at] = { ...rules[at], categoryId };
  else rules.push({ id: uid(), match: text, categoryId, createdAt: Date.now() });
  await db.settings.put({ ...settings, categoryRules: rules, updatedAt: Date.now() });
}

export async function deleteCategoryRule(id: string): Promise<void> {
  const settings = (await db.settings.get('settings')) ?? DEFAULT_SETTINGS;
  await db.settings.put({ ...settings, categoryRules: (settings.categoryRules ?? []).filter((r) => r.id !== id), updatedAt: Date.now() });
}

/**
 * Records that the user checked this account against a statement. With
 * `adjustment`, also adds one balance-adjustment row dated on the statement
 * date (money in when the ledger was too low, money out when too high).
 * Adjustment rows never count as income, spending or cash flow. Nothing
 * else about the account changes: its opening balance and history stay.
 */
export async function recordReconciliation(input: {
  accountId: string;
  date: ISODate;
  actual: Cents;
  recorded: Cents;
  adjustment?: { table: 'incomes' | 'expenses'; amount: Cents; note: string } | null;
}): Promise<void> {
  await db.transaction('rw', db.accounts, db.expenses, db.incomes, async () => {
    const account = await db.accounts.get(input.accountId);
    if (!account) throw new Error('That account no longer exists.');
    const adj = input.adjustment;
    if (adj && adj.amount > 0) {
      const note = adj.note.trim();
      if (!note) throw new Error('Add a short note explaining the adjustment.');
      const name = `Balance adjustment: ${note}`.slice(0, 120);
      if (adj.table === 'expenses') {
        await db.expenses.put({ id: uid(), name, amount: adj.amount, date: input.date, categoryId: null, accountId: account.id, text: note, recurringId: null, kind: 'adjustment', ...stamp() });
      } else {
        await db.incomes.put({ id: uid(), name, amount: adj.amount, date: input.date, accountId: account.id, sourceId: null, recurringId: null, kind: 'adjustment', ...stamp() });
      }
    }
    const recorded = adj && adj.amount > 0 ? input.actual : input.recorded;
    await db.accounts.put({ ...account, lastReconciled: { date: input.date, actual: input.actual, recorded, at: Date.now() }, updatedAt: Date.now() });
  });
}

export async function updateIncomeCategory(
  id: string,
  input: { name: string; color: string; icon?: string; treatment?: IncomeTreatment },
): Promise<void> {
  const existing = await db.incomeCategories.get(id);
  if (!existing) return;
  const name = cleanName(input.name) || existing.name;
  const clash = findEquivalent(await db.incomeCategories.toArray(), name, id);
  if (clash) throw new DuplicateNameError(clash, 'income source');
  recordUndo('incomeCategories', id, existing, 'edit');
  await db.incomeCategories.put({
    ...existing,
    ...(input.treatment ? { treatment: input.treatment } : {}),
    name,
    color: input.color,
    icon: input.icon || existing.icon,
    updatedAt: Date.now(),
  });
}

export async function softDelete(table: Soft, id: string): Promise<void> {
  const existing = await (db[table] as unknown as {
    get: (
      id: string,
    ) => Promise<
      Expense | Income | Transfer | Category | Account | IncomeCategory | SavingsGoal | RecurringEntry | undefined
    >;
  }).get(id);
  if (!existing) return;
  recordUndo(table, id, existing, 'delete');
  await (db[table] as unknown as { put: (row: unknown) => Promise<unknown> }).put({
    ...existing,
    deleted: true,
    updatedAt: Date.now(),
  });
}

type Orderable = 'categories' | 'accounts' | 'incomeCategories' | 'savingsGoals' | 'recurringEntries';

/** Persists a drag-and-drop reorder: `orderedIds` is the full list, top to bottom. */
/**
 * Persists a drag-and-drop reorder: `orderedIds` is the full visible list,
 * top to bottom. One transaction, and only rows whose position actually
 * changed are rewritten — so a reorder never bumps unrelated rows'
 * timestamps (which would make them win sync conflicts they shouldn't).
 * Rows not in the list (deleted ones) keep their old order, which never
 * collides with the visible sequence because it isn't displayed.
 */
export async function reorder(table: Orderable, orderedIds: string[]): Promise<void> {
  const coll = db[table] as unknown as {
    get: (id: string) => Promise<(Category | Account | IncomeCategory | SavingsGoal | RecurringEntry) | undefined>;
    put: (row: unknown) => Promise<unknown>;
  };
  const now = Date.now();
  await db.transaction('rw', db[table], async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      const existing = await coll.get(orderedIds[i]);
      if (!existing || existing.order === i) continue;
      await coll.put({ ...existing, order: i, updatedAt: now });
    }
  });
}

export async function addSavingsGoal(input: {
  name: string;
  targetAmount: Cents;
  currency: string;
  color: string;
  icon: string;
  accountId?: string | null;
  /** Manually-tracked goals only — ignored (and not meaningful) once accountId is set. */
  savedAmount?: Cents;
}): Promise<void> {
  const order = await db.savingsGoals.count();
  await db.savingsGoals.put({
    id: uid(),
    name: input.name.trim() || 'Goal',
    targetAmount: Math.abs(input.targetAmount),
    savedAmount: input.accountId ? 0 : Math.max(0, input.savedAmount ?? 0),
    currency: input.currency,
    icon: input.icon,
    color: input.color,
    order,
    accountId: input.accountId ?? null,
    ...stamp(),
  });
}

export async function updateSavingsGoal(
  id: string,
  input: {
    name: string;
    targetAmount: Cents;
    currency: string;
    color: string;
    icon: string;
    accountId?: string | null;
    savedAmount?: Cents;
  },
): Promise<void> {
  const existing = await db.savingsGoals.get(id);
  if (!existing) return;
  recordUndo('savingsGoals', id, existing, 'edit');
  const accountId = input.accountId !== undefined ? input.accountId : existing.accountId;
  await db.savingsGoals.put({
    ...existing,
    name: input.name.trim() || existing.name,
    targetAmount: Math.abs(input.targetAmount),
    currency: input.currency,
    color: input.color,
    icon: input.icon,
    accountId,
    savedAmount: accountId ? existing.savedAmount : Math.max(0, input.savedAmount ?? existing.savedAmount),
    updatedAt: Date.now(),
  });
}

/** The inline "saved so far" field on the dashboard — a quick correction like a budget amount, not undo-tracked (the same reasoning: frequent, low-stakes, and trivially re-typed). */
export async function setSavingsGoalProgress(id: string, savedAmount: Cents): Promise<void> {
  const existing = await db.savingsGoals.get(id);
  if (!existing) return;
  await db.savingsGoals.put({ ...existing, savedAmount: Math.max(0, savedAmount), updatedAt: Date.now() });
}

export interface RecurringInput {
  name: string;
  type: RecurringEntry['type'];
  amount: Cents;
  accountId: string | null;
  categoryId: string | null;
  dayOfMonth: number;
  color: string;
  icon: string;
  frequency?: RecurringEntry['frequency'];
  monthOfYear?: number | null;
  anchorDate?: ISODate | null;
  toAccountId?: string | null;
  transferKind?: TransferKind;
}

function recurringFields(input: RecurringInput) {
  return {
    name: input.name.trim() || 'Recurring entry',
    type: input.type,
    amount: Math.abs(input.amount),
    accountId: input.accountId,
    categoryId: input.type === 'transfer' ? null : input.categoryId,
    dayOfMonth: Math.min(31, Math.max(1, Math.round(input.dayOfMonth) || 1)),
    icon: input.icon,
    color: input.color,
    frequency: input.frequency ?? 'monthly',
    monthOfYear: input.frequency === 'yearly' ? Math.min(12, Math.max(1, input.monthOfYear ?? 1)) : null,
    anchorDate: input.anchorDate ?? null,
    toAccountId: input.type === 'transfer' ? (input.toAccountId ?? null) : null,
    ...(input.type === 'transfer' && input.transferKind ? { transferKind: input.transferKind } : {}),
  };
}

export async function addRecurringEntry(input: RecurringInput): Promise<void> {
  const order = await db.recurringEntries.count();
  await db.recurringEntries.put({ id: uid(), ...recurringFields(input), order, skipped: [], ...stamp() });
}

export async function updateRecurringEntry(id: string, input: RecurringInput): Promise<void> {
  const existing = await db.recurringEntries.get(id);
  if (!existing) return;
  recordUndo('recurringEntries', id, existing, 'edit');
  const { transferKind: _old, ...rest } = existing;
  await db.recurringEntries.put({ ...rest, ...recurringFields(input), updatedAt: Date.now() });
}

export type LogResult = 'logged' | 'already-logged';

/**
 * Turns one scheduled occurrence into a real transaction, exactly as if it
 * were typed in. The row's id is derived from (entry, due date), so logging
 * the same occurrence again, from a double click or a second device, writes
 * the same row instead of a duplicate; if it is already there, nothing
 * changes. `overrides` is the "log with changes" path (a different amount or
 * date this time); the occurrence it belongs to stays the scheduled one.
 */
export async function logRecurringEntry(
  entry: RecurringEntry,
  dueDate: ISODate,
  overrides: { amount?: Cents; date?: ISODate } = {},
): Promise<LogResult> {
  if (entry.investment) {
    // A recurring investment: recorded through investments, so it is counted as investing and never logged twice.
    const r = await logRecurringInvestment(entry, dueDate, overrides);
    return r.status === 'already-logged' ? 'already-logged' : 'logged';
  }
  const id = occurrenceRowId(entry.id, dueDate);
  const table = entry.type === 'expense' ? db.expenses : entry.type === 'income' ? db.incomes : db.transfers;
  const existing = await (table as typeof db.expenses).get(id);
  if (existing && !existing.deleted) return 'already-logged';
  const amount = overrides.amount ?? entry.amount;
  const date = overrides.date ?? dueDate;
  const common = { id, recurringId: entry.id, occurrence: dueDate, name: entry.name, amount, date };
  if (entry.type === 'expense') {
    await addExpense({ ...common, categoryId: entry.categoryId, accountId: entry.accountId });
  } else if (entry.type === 'income') {
    await addIncome({ ...common, accountId: entry.accountId, sourceId: entry.categoryId });
  } else {
    // A loan's schedule: the payment counts toward the loan's budget category. The split is left
    // unknown (flagged on the loan) unless logged from the loan's own payment form.
    const loan = await db.loans.filter((l) => !l.deleted && l.recurringId === entry.id).first();
    await addTransfer({
      ...common,
      fromAccountId: entry.accountId,
      toAccountId: entry.toAccountId ?? null,
      kind: entry.transferKind ?? (loan ? 'loan_repayment' : null),
      ...(loan?.categoryId ? { categoryId: loan.categoryId } : {}),
    });
  }
  return 'logged';
}

/** Marks one occurrence as skipped (or un-skips it). Nothing is logged for a skipped occurrence. */
export async function setOccurrenceSkipped(entryId: string, dueDate: ISODate, skipped: boolean): Promise<void> {
  const existing = await db.recurringEntries.get(entryId);
  if (!existing) return;
  recordUndo('recurringEntries', entryId, existing, 'edit');
  const list = new Set(existing.skipped ?? []);
  if (skipped) list.add(dueDate);
  else list.delete(dueDate);
  await db.recurringEntries.put({ ...existing, skipped: [...list].sort(), updatedAt: Date.now() });
}
