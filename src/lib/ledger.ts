import type { LucideIcon } from 'lucide-react';
import type { Account, Category, Cents, Expense, Income, IncomeCategory, InvestmentActivity, ISODate, Transfer } from '../types';
import { live } from './selectors';
import { accountIcon, iconFor } from './icons';
import { canonicalAliases, buildMovements, MOVEMENT_LABELS, type MovementKind } from './accounting';

/**
 * The unified, chronological view across Expenses/Incomes/Transfers —
 * the "full history" a Notion database view gives you, that the three
 * separate ledger panels don't. Amount is signed: expenses negative,
 * everything else positive.
 */
export type LedgerEntryType = 'expense' | 'income' | 'transfer';

export interface LedgerEntry {
  id: string;
  type: LedgerEntryType;
  date: ISODate;
  name: string;
  amount: Cents;
  /** Category name for an expense, Source for an income, null for a transfer. */
  detail: string | null;
  /** Account name, or "From → To" for a transfer. */
  account: string | null;
  /** The expense's category id or the income's source id — null for a transfer. */
  categoryId: string | null;
  /** The account id (a transfer's "from" side). */
  accountId: string | null;
  /** A transfer's "to" side — null for everything else. */
  toAccountId: string | null;
  note: string;
  /** The account's currency (a transfer's "from" side, since both sides always match), or the home currency when unlinked. */
  currency: string;
  /** Category icon for an expense, income-category icon for an income, from-account type icon for a transfer. */
  icon: LucideIcon;
  color: string;
  /** What this row means financially (lib/accounting.ts): "Card payment", "Refund", "Card purchase"… */
  kind: MovementKind;
  classification: string;
  /** A transfer kept for the record but reversed — it no longer moves any balance. */
  reversed: boolean;
  /** What this row adds to earned income and to spending under lib/accounting.ts (refunds subtract from spending). */
  income: Cents;
  spending: Cents;
}

export function buildLedger(
  expenses: Expense[],
  incomes: Income[],
  transfers: Transfer[],
  categories: Category[],
  accounts: Account[],
  incomeCategories: IncomeCategory[] = [],
  homeCurrency = 'USD',
  /** Optional: so rows that carry an investment are classified as investing, as everywhere else. */
  investmentActivities?: InvestmentActivity[],
): LedgerEntry[] {
  // Archived duplicates resolve to the category they were merged into.
  const catAlias = canonicalAliases(categories);
  const srcAlias = canonicalAliases(incomeCategories);
  const canonCat = (id: string | null | undefined) => (id ? (catAlias.get(id) ?? id) : '');
  const canonSrc = (id: string | null | undefined) => (id ? (srcAlias.get(id) ?? id) : '');
  const moves = new Map(
    buildMovements({ accounts, categories, incomeCategories, expenses, incomes, transfers, investmentActivities }, homeCurrency).map((m) => [`${m.table}:${m.id}`, m]),
  );
  const classify = (table: string, id: string, fallback: MovementKind) => {
    const m = moves.get(`${table}:${id}`);
    const kind = m?.kind ?? fallback;
    return { kind, classification: MOVEMENT_LABELS[kind], reversed: !!m?.reversed, income: m?.income ?? 0, spending: m?.spending ?? 0 };
  };
  const catById = new Map(categories.map((c) => [c.id, c]));
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const acctName = new Map(accounts.map((a) => [a.id, a.name]));
  const acctById = new Map(accounts.map((a) => [a.id, a]));
  const sourceById = new Map(incomeCategories.map((c) => [c.id, c]));
  const sourceName = new Map(incomeCategories.map((c) => [c.id, c.name]));
  const currencyOf = (accountId: string | null) =>
    (accountId && acctById.get(accountId)?.currency) || homeCurrency;
  const FALLBACK_COLOR = '#9A9DA3';

  const expenseRows: LedgerEntry[] = live(expenses).map((e) => {
    const category = catById.get(canonCat(e.categoryId));
    return {
      ...classify('expenses', e.id, 'expense'),
      id: e.id,
      type: 'expense',
      date: e.date,
      name: e.name,
      amount: -e.amount,
      detail: catName.get(canonCat(e.categoryId)) ?? 'Uncategorised',
      account: acctName.get(e.accountId ?? '') ?? null,
      categoryId: canonCat(e.categoryId) || null,
      accountId: e.accountId ?? null,
      toAccountId: null,
      note: e.text,
      currency: currencyOf(e.accountId),
      icon: iconFor(category?.icon ?? 'tag'),
      color: category?.color ?? FALLBACK_COLOR,
    };
  });

  const incomeRows: LedgerEntry[] = live(incomes).map((i) => {
    const source = sourceById.get(canonSrc(i.sourceId));
    return {
      ...classify('incomes', i.id, 'income'),
      id: i.id,
      type: 'income',
      date: i.date,
      name: i.name,
      amount: i.amount,
      detail: sourceName.get(canonSrc(i.sourceId)) ?? 'Uncategorised',
      account: acctName.get(i.accountId ?? '') ?? null,
      categoryId: canonSrc(i.sourceId) || null,
      accountId: i.accountId ?? null,
      toAccountId: null,
      note: '',
      currency: currencyOf(i.accountId),
      icon: iconFor(source?.icon ?? 'tag'),
      color: source?.color ?? FALLBACK_COLOR,
    };
  });

  const transferRows: LedgerEntry[] = live(transfers).map((t) => {
    const fromAccount = acctById.get(t.fromAccountId ?? '');
    return {
      ...classify('transfers', t.id, 'transfer'),
      id: t.id,
      type: 'transfer',
      date: t.date,
      name: t.name,
      amount: t.amount,
      detail: null,
      account: `${acctName.get(t.fromAccountId ?? '') ?? '—'} → ${acctName.get(t.toAccountId ?? '') ?? '—'}`,
      categoryId: null,
      accountId: t.fromAccountId ?? null,
      toAccountId: t.toAccountId ?? null,
      note: '',
      currency: currencyOf(t.fromAccountId),
      icon: fromAccount ? accountIcon(fromAccount) : iconFor('tag'),
      color: fromAccount?.color ?? FALLBACK_COLOR,
    };
  });

  return [...expenseRows, ...incomeRows, ...transferRows].sort((a, b) => b.date.localeCompare(a.date));
}
