import type { Account, Cents, ISODate } from '../types';
import type { Movement } from './accounting';

/**
 * Reconciliation: compare what the ledger says an account held on a date
 * with what the bank or card statement says. This module only computes;
 * it never writes. A balance adjustment is a separate, explicit step the
 * user confirms (see ReconcileModal), recorded as an "adjustment" row that
 * the accounting engine excludes from income, spending and cash flow.
 */

/** Cards and loans are entered as an amount owed; the ledger stores them as negative balances. */
export function isOwedAccount(a: Pick<Account, 'type'>): boolean {
  return a.type === 'credit_card' || a.type === 'loan';
}

/** The ledger balance of one account at the end of `date` (inclusive). */
export function balanceAt(account: Account, movements: Movement[], date: ISODate): Cents {
  let b = account.initialAmount;
  for (const m of movements) {
    if (m.date > date) continue;
    for (const [id, delta] of m.effects) if (id === account.id) b += delta;
  }
  return b;
}

export interface ReconcileRow {
  id: string;
  table: Movement['table'];
  date: ISODate;
  /** Effect on this account's balance (positive raises it). */
  delta: Cents;
  kind: Movement['kind'];
  /** Why it's listed. */
  hint: 'in-period' | 'just-after' | 'matches-difference';
}

export interface Reconciliation {
  date: ISODate;
  /** Ledger balance on `date`, in the ledger's sign (cards/loans negative when owed). */
  recorded: Cents;
  /** Statement balance converted to the ledger's sign. */
  actual: Cents;
  /** actual − recorded. Positive: the ledger is too low. */
  difference: Cents;
  /** The day after the last reconciliation, or 45 days before `date`. */
  from: ISODate;
  rows: ReconcileRow[];
}

function addDays(date: ISODate, n: number): ISODate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * `statement` is what the user typed: a balance for bank accounts, or the
 * amount owed (positive) for cards and loans.
 */
export function reconcile(account: Account, movements: Movement[], date: ISODate, statement: Cents): Reconciliation {
  const recorded = balanceAt(account, movements, date);
  const actual = isOwedAccount(account) ? -statement : statement;
  const difference = actual - recorded;
  const last = account.lastReconciled?.date;
  const from = last && last < date ? addDays(last, 1) : addDays(date, -45);
  const justAfterEnd = addDays(date, 5);

  const rows: ReconcileRow[] = [];
  for (const m of movements) {
    const delta = m.effects.filter(([id]) => id === account.id).reduce((t, [, d]) => t + d, 0);
    if (delta === 0) continue;
    let hint: ReconcileRow['hint'] | null = null;
    if (difference !== 0 && Math.abs(delta) === Math.abs(difference) && m.date >= from && m.date <= justAfterEnd) hint = 'matches-difference';
    else if (m.date >= from && m.date <= date) hint = 'in-period';
    else if (m.date > date && m.date <= justAfterEnd) hint = 'just-after';
    if (hint) rows.push({ id: m.id, table: m.table, date: m.date, delta, kind: m.kind, hint });
  }
  const order = { 'matches-difference': 0, 'just-after': 1, 'in-period': 2 } as const;
  rows.sort((a, b) => order[a.hint] - order[b.hint] || b.date.localeCompare(a.date));
  return { date, recorded, actual, difference, from, rows };
}

/**
 * The row a confirmed adjustment would add so the ledger matches the
 * statement on `date`: money in (income, kind adjustment) when the ledger is
 * too low, money out (expense, kind adjustment) when it's too high. Neither
 * counts as income, spending or cash flow.
 */
export function adjustmentFor(r: Reconciliation): { table: 'incomes' | 'expenses'; amount: Cents } | null {
  if (r.difference === 0) return null;
  return r.difference > 0 ? { table: 'incomes', amount: r.difference } : { table: 'expenses', amount: -r.difference };
}
