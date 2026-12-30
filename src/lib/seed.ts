import { db, DEFAULT_SETTINGS, LEGACY_SOURCE_COLORS } from './db';
import { stableId } from './names';
import { guessDefaultCurrency } from './currency';
import { guessIncomeIcon } from './iconGuess';
import { DEFAULT_INCOME_CATEGORIES } from '../types';
import { IS_DEMO } from './mode';
import { todayISO } from './money';
import type { Account, AccountType, Category, IncomeCategory } from '../types';

/** [name, monthly budget in dollars, swatch, icon] */
const CATEGORIES: Array<[string, number, string, string]> = [
  ['Bills/Utilities', 0, '#3B37C4', 'receipt'],
  ['Subscriptions', 0, '#6E63D8', 'repeat'],
  ['Groceries', 300, '#2F7A55', 'cart'],
  ['Transportation/Fuel', 0, '#4C8FB5', 'car'],
  ['Health & Self Care', 100, '#B5734C', 'heart-pulse'],
  ['Dining Out/Coffee', 0, '#C0654B', 'coffee'],
  ['Entertainment/Shopping', 0, '#9B5FA8', 'film'],
  ['Emergency Fund', 0, '#5E8C6A', 'shield-alert'],
  ['Travel Fund', 0, '#7FA8C4', 'plane'],
  ['Investment', 0, '#4F6D8C', 'trending-up'],
  ['Education/Learning', 0, '#8A8F98', 'graduation-cap'],
];

/** [name, initial amount in dollars, swatch, type] */
const ACCOUNTS: Array<[string, number, string, AccountType]> = [
  ['Checking', 0, '#3B37C4', 'checking'],
  ['Savings', 0, '#2F7A55', 'savings'],
  ['Credit Card', 0, '#C0654B', 'credit_card'],
];

/** Older than any real edit, so a seeded default always loses a sync conflict. */
export const SEED_TIMESTAMP = 1;

export async function seedIfEmpty(): Promise<void> {
  if (IS_DEMO) return seedDemoIfEmpty();
  // A transaction, not a bare check-then-write: React StrictMode (and a fast
  // double-click of "reload") invokes this twice concurrently in dev, and
  // two un-serialized calls both see an empty table and both seed, doubling
  // every row. Dexie serializes transactions that touch the same tables, so
  // the second call's count() only runs after the first has committed.
  await db.transaction('rw', db.categories, db.accounts, db.incomeCategories, db.settings, async () => {
    if ((await db.categories.count()) > 0 || (await db.accounts.count()) > 0) return;

    // Seeded rows get name-derived ids and the oldest possible timestamp.
    // The id makes the same default created on two devices (each opened
    // before connecting Drive) the SAME row, so sync can't turn it into two
    // — the root cause of the duplicate default categories and income
    // sources. The timestamp makes any real version of that row, including
    // a deletion made on another device, win the merge: a default you
    // deleted is never resurrected by a fresh device's seed.
    const now = SEED_TIMESTAMP;
    // Guessed from the browser's locale, not asked — a brand-new install from
    // India should see INR from the first screen, not have to go find the
    // setting and change it away from a hardcoded USD.
    const currency = guessDefaultCurrency();
    const categories: Category[] = CATEGORIES.map(([name, budget, color, icon], order) => ({
      id: stableId('category', name),
      name,
      budgets: budget > 0 ? { [currency]: Math.round(budget * 100) } : {},
      icon,
      color,
      order,
      updatedAt: now,
      deleted: false,
    }));
    const accounts: Account[] = ACCOUNTS.map(([name, initial, color, type], order) => ({
      id: stableId('account', name),
      name,
      initialAmount: Math.round(initial * 100),
      currency,
      type,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      color,
      order,
      updatedAt: now,
      deleted: false,
    }));
    const incomeCategories: IncomeCategory[] = DEFAULT_INCOME_CATEGORIES.map((name, order) => ({
      id: stableId('income-source', name),
      name,
      icon: guessIncomeIcon(name),
      color: LEGACY_SOURCE_COLORS[name] ?? '#9A9DA3',
      order,
      updatedAt: now,
      deleted: false,
    }));

    await db.categories.bulkPut(categories);
    await db.accounts.bulkPut(accounts);
    await db.incomeCategories.bulkPut(incomeCategories);
    await db.settings.put({ ...DEFAULT_SETTINGS, currency, updatedAt: SEED_TIMESTAMP });
  });
}

/** Demo mode: fill the (separate, demo-only) database with the fictional dataset the first time it opens. */
async function seedDemoIfEmpty(): Promise<void> {
  const { buildDemoSnapshot } = await import('./demoSeed');
  await db.transaction('rw', [db.accounts, db.categories, db.incomeCategories, db.expenses, db.incomes, db.transfers, db.savingsGoals, db.recurringEntries, db.loans, db.loanEvents, db.investmentPlatforms, db.investmentTypes, db.investmentActivities, db.investmentAssets, db.settings], async () => {
    if ((await db.accounts.count()) > 0) return;
    const snap = buildDemoSnapshot(todayISO());
    await db.accounts.bulkPut(snap.accounts);
    await db.categories.bulkPut(snap.categories);
    await db.incomeCategories.bulkPut(snap.incomeCategories);
    await db.expenses.bulkPut(snap.expenses);
    await db.incomes.bulkPut(snap.incomes);
    await db.transfers.bulkPut(snap.transfers);
    await db.savingsGoals.bulkPut(snap.savingsGoals);
    await db.recurringEntries.bulkPut(snap.recurringEntries);
    await db.loans.bulkPut(snap.loans ?? []);
    await db.loanEvents.bulkPut(snap.loanEvents ?? []);
    await db.investmentPlatforms.bulkPut(snap.investmentPlatforms ?? []);
    await db.investmentTypes.bulkPut(snap.investmentTypes ?? []);
    await db.investmentActivities.bulkPut(snap.investmentActivities ?? []);
    await db.investmentAssets.bulkPut(snap.investmentAssets ?? []);
    await db.settings.put(snap.settings);
  });
}
