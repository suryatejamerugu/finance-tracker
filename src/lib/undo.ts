import { db } from './db';
import type {
  Account,
  Category,
  Expense,
  Income,
  IncomeCategory,
  InvestmentActivity,
  InvestmentAsset,
  InvestmentPlatform,
  InvestmentType,
  Loan,
  LoanEvent,
  RecurringEntry,
  SavingsGoal,
  Transfer,
} from '../types';

export type Soft =
  | 'expenses'
  | 'incomes'
  | 'transfers'
  | 'categories'
  | 'accounts'
  | 'incomeCategories'
  | 'savingsGoals'
  | 'recurringEntries'
  | 'loans'
  | 'loanEvents'
  | 'investmentPlatforms'
  | 'investmentTypes'
  | 'investmentActivities'
  | 'investmentAssets';
type Row = Expense | Income | Transfer | Category | Account | IncomeCategory | SavingsGoal | RecurringEntry | Loan | LoanEvent | InvestmentPlatform | InvestmentType | InvestmentActivity | InvestmentAsset;

const TABLE_LABEL: Record<Soft, string> = {
  expenses: 'expense',
  incomes: 'income',
  transfers: 'transfer',
  categories: 'category',
  accounts: 'account',
  incomeCategories: 'income source',
  savingsGoals: 'savings goal',
  recurringEntries: 'recurring entry',
  loans: 'loan',
  loanEvents: 'loan update',
  investmentPlatforms: 'platform',
  investmentTypes: 'investment type',
  investmentActivities: 'investment',
  investmentAssets: 'asset',
};

export interface UndoState {
  table: Soft;
  id: string;
  previous: Row;
  label: string;
  /** Other rows changed by the same action (an investment and the ledger rows it created), restored together. */
  also?: Array<{ table: Soft; previous: Row }>;
}

export const DURATION_MS = 8000;

let state: UndoState | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

/**
 * Every edit and delete in store.ts calls this with the row exactly as it
 * stood a moment before — one slot, not a history, since the toast that
 * surfaces it only stays up for a few seconds and a second mutation replaces
 * whatever was pending rather than stacking.
 */
export function recordUndo(table: Soft, id: string, previous: Row, action: 'edit' | 'delete'): void {
  const name = (previous as { name?: string }).name || 'item';
  const label = `${action === 'delete' ? 'Deleted' : 'Edited'} ${TABLE_LABEL[table]} "${name}"`;
  state = { table, id, previous, label };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    state = null;
    notify();
  }, DURATION_MS);
  notify();
}

/** One undo for an action that changed several rows at once. The first row names the action. */
export function recordUndoMany(rows: Array<{ table: Soft; previous: Row }>, action: 'edit' | 'delete', label?: string): void {
  if (!rows.length) return;
  const [first, ...rest] = rows;
  recordUndo(first.table, (first.previous as { id: string }).id, first.previous, action);
  if (state) state = { ...state, also: rest, ...(label ? { label } : {}) };
  notify();
}

export function subscribeUndo(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getUndoState(): UndoState | null {
  return state;
}

/**
 * Puts the previous row back exactly as it was, except for `updatedAt` —
 * that gets a fresh timestamp, because the undo is itself a new edit for
 * Drive-sync purposes, not a time-travelling rewrite of the old one.
 */
export async function performUndo(): Promise<void> {
  if (!state) return;
  const { table, previous, also = [] } = state;
  if (timer) clearTimeout(timer);
  timer = null;
  state = null;
  const now = Date.now();
  const rows = [{ table, previous }, ...also];
  await db.transaction('rw', [...new Set(rows.map((r) => db[r.table]))], async () => {
    for (const r of rows) await (db[r.table] as unknown as { put: (row: unknown) => Promise<unknown> }).put({ ...r.previous, updatedAt: now });
  });
  notify();
}

export function dismissUndo(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  state = null;
  notify();
}
