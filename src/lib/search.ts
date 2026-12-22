import type { Account, Category, Cents, Expense, Income, IncomeCategory, ISODate, RecurringEntry, SavingsGoal, Transfer } from '../types';

/**
 * Local search for the command menu. Everything runs in memory over the
 * rows already in IndexedDB; nothing is sent anywhere.
 *
 * Privacy mode: results never carry an amount or a note, and transactions
 * only appear once at least two characters are typed (no browsing a list of
 * recent purchases over someone's shoulder).
 */

export type SearchKind = 'transaction' | 'category' | 'source' | 'account' | 'recurring' | 'goal';

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  /** Secondary line: type, date, category or account. Never an amount or note in privacy mode. */
  detail: string;
  amount: Cents | null;
  currency: string | null;
  icon: string | null;
  color: string | null;
  date: ISODate | null;
  /** For transactions: which table it lives in. */
  table?: 'expenses' | 'incomes' | 'transfers';
  /** For accounts: credit cards get a "Pay" action. */
  accountType?: Account['type'];
}

export interface SearchData {
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  recurringEntries: RecurringEntry[];
  savingsGoals: SavingsGoal[];
  homeCurrency: string;
}

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Every query word must start a word in the text ("rent" finds "Rent" and
 * "Rental car", not "Parents"). Digits match anywhere, so "1750" finds
 * "#1750-B".
 */
function matches(hay: string, words: string[], tokens = tokenize(hay)): boolean {
  return words.every((w) => (/^\d+$/.test(w) ? hay.includes(w) : tokens.some((t) => t.startsWith(w))));
}

const tokenize = (hay: string) => hay.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Normalizing and splitting thousands of rows on every keystroke is the slow
 * part of a search, so each row's prepared text is kept until its source
 * text changes (an edit, or a renamed category or account).
 */
const prepared = new WeakMap<object, { raw: string; hay: string; tokens: string[] }>();
function rowMatches(row: object, raw: string, words: string[]): boolean {
  let p = prepared.get(row);
  if (!p || p.raw !== raw) {
    const hay = norm(raw);
    p = { raw, hay, tokens: tokenize(hay) };
    prepared.set(row, p);
  }
  return matches(p.hay, words, p.tokens);
}

export function searchAll(data: SearchData, query: string, hidden: boolean, limit = 8): Record<SearchKind, SearchHit[]> {
  const q = norm(query.trim());
  const words = q.split(/\s+/).filter(Boolean);
  const out: Record<SearchKind, SearchHit[]> = { transaction: [], category: [], source: [], account: [], recurring: [], goal: [] };
  const accountById = new Map(data.accounts.map((a) => [a.id, a]));
  const catById = new Map(data.categories.map((c) => [c.id, c]));
  const srcById = new Map(data.incomeCategories.map((c) => [c.id, c]));
  const cur = (accountId: string | null | undefined) => (accountId && accountById.get(accountId)?.currency) || data.homeCurrency;
  const acctName = (id: string | null | undefined) => (id ? (accountById.get(id)?.name ?? '') : '');

  const named = <T extends { id: string; name: string; deleted: boolean }>(rows: T[]) =>
    rows.filter((r) => !r.deleted && (words.length === 0 || matches(norm(r.name), words)));

  for (const c of named(data.categories).slice(0, limit))
    out.category.push({ kind: 'category', id: c.id, title: c.name, detail: 'Budget category', amount: null, currency: null, icon: c.icon, color: c.color, date: null });
  for (const c of named(data.incomeCategories).slice(0, limit))
    out.source.push({ kind: 'source', id: c.id, title: c.name, detail: 'Income source', amount: null, currency: null, icon: c.icon, color: c.color, date: null });
  for (const a of named(data.accounts).slice(0, limit))
    out.account.push({
      kind: 'account',
      id: a.id,
      title: a.name,
      detail: `${a.type === 'credit_card' ? 'Credit card' : a.type === 'loan' ? 'Loan' : 'Account'} · ${a.currency}`,
      amount: null,
      currency: a.currency,
      icon: a.icon ?? null,
      color: a.color,
      date: null,
      accountType: a.type,
    });
  for (const r of named(data.recurringEntries).slice(0, limit))
    out.recurring.push({
      kind: 'recurring',
      id: r.id,
      title: r.name,
      detail: r.type === 'income' ? 'Recurring income' : r.type === 'transfer' ? 'Recurring transfer' : 'Recurring bill',
      amount: hidden ? null : r.amount,
      currency: cur(r.accountId),
      icon: r.icon,
      color: r.color,
      date: null,
    });
  for (const g of named(data.savingsGoals).slice(0, limit))
    out.goal.push({ kind: 'goal', id: g.id, title: g.name, detail: 'Savings goal', amount: null, currency: g.currency, icon: g.icon, color: g.color, date: null });

  // Transactions: only with a query, newest first. In privacy mode at least two characters.
  if (words.length > 0 && (!hidden || q.length >= 2)) {
    // Keep only the newest `limit` matches as rows stream past, instead of
    // building and sorting every match (thousands on a one-letter query).
    const hits: SearchHit[] = [];
    const wanted = (date: string) => limit > 0 && (hits.length < limit || date > (hits[hits.length - 1].date ?? ''));
    const push = (h: SearchHit) => {
      let i = hits.length;
      while (i > 0 && (hits[i - 1].date ?? '') < (h.date ?? '')) i--;
      hits.splice(i, 0, h);
      if (hits.length > limit) hits.pop();
    };
    for (const e of data.expenses) {
      if (e.deleted || !wanted(e.date)) continue;
      const category = e.categoryId ? (catById.get(e.categoryId)?.name ?? '') : 'Uncategorized';
      if (!rowMatches(e, `${e.name} ${hidden ? '' : e.text} ${category} ${acctName(e.accountId)}`, words)) continue;
      push({ kind: 'transaction', table: 'expenses', id: e.id, title: e.name, detail: `Expense · ${category}`, amount: hidden ? null : e.amount, currency: cur(e.accountId), icon: catById.get(e.categoryId ?? '')?.icon ?? null, color: catById.get(e.categoryId ?? '')?.color ?? null, date: e.date });
    }
    for (const i of data.incomes) {
      if (i.deleted || !wanted(i.date)) continue;
      const source = i.sourceId ? (srcById.get(i.sourceId)?.name ?? '') : '';
      if (!rowMatches(i, `${i.name} ${source} ${acctName(i.accountId)}`, words)) continue;
      push({ kind: 'transaction', table: 'incomes', id: i.id, title: i.name, detail: `Income${source ? ` · ${source}` : ''}`, amount: hidden ? null : i.amount, currency: cur(i.accountId), icon: srcById.get(i.sourceId ?? '')?.icon ?? null, color: srcById.get(i.sourceId ?? '')?.color ?? null, date: i.date });
    }
    for (const t of data.transfers) {
      if (t.deleted || !wanted(t.date)) continue;
      const route = `${acctName(t.fromAccountId) || 'Unknown'} to ${acctName(t.toAccountId) || 'Unknown'}`;
      if (!rowMatches(t, `${t.name} ${route}`, words)) continue;
      push({ kind: 'transaction', table: 'transfers', id: t.id, title: t.name, detail: `Transfer · ${route}`, amount: hidden ? null : t.amount, currency: cur(t.fromAccountId), icon: 'arrow-left-right', color: null, date: t.date });
    }
    out.transaction = hits;
  }
  return out;
}
