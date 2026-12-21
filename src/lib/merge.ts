/**
 * Pure merge logic for sync (no database access, so it is unit-tested).
 */
import type { Account, Category, Expense, Income, IncomeCategory, RecurringEntry, Transfer } from '../types';
import { referenceCounts, retirePristineDefaults, totalRefs } from './integrity';

type Versioned = { id: string; updatedAt: number };

/**
 * Last-write-wins per row, not per file.
 *
 * The naive Drive sync overwrites the whole blob, so logging lunch on your
 * phone while the laptop tab is open loses one of them. Merging row by row
 * means the loser of a conflict is one edited field, not a day of entries.
 */
export function mergeRows<T extends Versioned>(local: T[], remote: T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of local) byId.set(row.id, row);
  for (const row of remote) {
    const existing = byId.get(row.id);
    if (!existing || row.updatedAt > existing.updatedAt) byId.set(row.id, row);
  }
  return [...byId.values()];
}

/** See integrity.retirePristineDefaults — only never-edited, never-used seeded rows are affected. */
export function retireSeededCopies(data: {
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  recurringEntries: RecurringEntry[];
}) {
  const refs = referenceCounts(data);
  const now = Date.now();
  const refOf = (map: Map<string, { expenses: number; incomes: number; transfers: number; recurring: number }>) => (id: string) =>
    map.has(id) ? totalRefs(map.get(id)!) : 0;
  return {
    categories: retirePristineDefaults(data.categories, 'category-', refOf(refs.categories), now),
    incomeCategories: retirePristineDefaults(data.incomeCategories, 'income-source-', refOf(refs.sources), now),
    accounts: retirePristineDefaults(
      data.accounts.map((a) => ({ ...a })) as Array<Account & { mergedInto?: string | null }>,
      'account-',
      (id) => refs.accounts.get(id) ?? 0,
      now,
    ).filter((a) => a.initialAmount === 0),
  };
}

