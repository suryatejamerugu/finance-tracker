import type { Account, Cents, Expense, Income, ISODate, RecurringEntry, Transfer } from '../types';
import { isCashAccount } from './accounting';
import { addDays, occurrenceRowId, occurrenceState, occurrencesBetween, indexLogged } from './recurrence';

/**
 * Upcoming cash flow for the next N days, built only from what the user set
 * up: recurring entries (bills, income, transfers) and, for information,
 * card statement balances coming due. Nothing is estimated or invented.
 *
 * Projected balances start from each account's current recorded balance
 * (which already includes everything logged) and add only the occurrences
 * that are still open, so a logged occurrence is never counted twice.
 */

export type FlowState = 'open' | 'logged' | 'skipped';

export interface FlowEvent {
  /** `${entryId}|${dueDate}`, or `card:${accountId}|${dueDate}`. */
  key: string;
  source: 'recurring' | 'card-statement';
  entry: RecurringEntry | null;
  dueDate: ISODate;
  status: 'overdue' | 'due today' | 'upcoming';
  state: FlowState;
  name: string;
  /** The planned amount (recurring) or statement balance (card). */
  amount: Cents;
  /** For logged occurrences: what was actually recorded, when it differs from the plan. */
  loggedAmount: Cents | null;
  loggedDate: ISODate | null;
  modified: boolean;
  accountId: string | null;
  toAccountId: string | null;
  currency: string;
  direction: 'in' | 'out' | 'move';
  /** Balance effects if this open occurrence is logged as planned. Empty for card statements (paying account unknown). */
  effects: Array<[string, Cents]>;
}

export interface CurrencyFlow {
  /** Into bank and cash accounts. */
  expectedIn: Cents;
  /** Out of bank and cash accounts: bills, card and loan payments, moves to investment accounts. Moves between two bank or cash accounts are left out of both. */
  expectedOut: Cents;
  net: Cents;
}

export interface ProjectedAccount {
  account: Account;
  current: Cents;
  projected: Cents;
  /** Lowest balance on any day in the window, and the first day it is reached. */
  lowest: Cents;
  lowestDate: ISODate;
}

export interface CashFlowProjection {
  from: ISODate;
  to: ISODate;
  days: number;
  events: FlowEvent[];
  byCurrency: Map<string, CurrencyFlow>;
  accounts: ProjectedAccount[];
  /** Open recurring occurrences with no account set (left out of balances). */
  unassigned: number;
}

export interface CashFlowInput {
  entries: RecurringEntry[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  accounts: Account[];
  /** Current recorded balance per account id. */
  balances: Map<string, Cents>;
  /** Card id → statement balance still unpaid and its next due date (from creditCardStatus). */
  cardsDue?: Map<string, { statementBalance: Cents | null; nextDueDate: ISODate | null }>;
  homeCurrency: string;
  /** Logged recurring investments, so an occurrence funded from an untracked account still reads as logged. */
  investmentActivities?: Array<Pick<Transfer, 'id' | 'deleted' | 'date' | 'recurringId' | 'occurrence' | 'amount'>>;
}

export function projectCashFlow(input: CashFlowInput, today: ISODate, days: number): CashFlowProjection {
  const to = addDays(today, days);
  const monthStart = `${today.slice(0, 7)}-01`;
  const accountById = new Map(input.accounts.filter((a) => !a.deleted).map((a) => [a.id, a]));
  const currencyOf = (id: string | null | undefined) => (id && accountById.get(id)?.currency) || input.homeCurrency;
  const rows = [...input.expenses, ...input.incomes, ...input.transfers];
  const logged = indexLogged([...rows, ...(input.investmentActivities ?? [])]);
  const rowById = new Map<string, Expense | Income | Transfer>();
  for (const r of rows) if (!r.deleted && r.recurringId) rowById.set(r.id, r);

  const events: FlowEvent[] = [];
  for (const entry of input.entries) {
    if (entry.deleted) continue;
    // Overdue ones from earlier this month stay visible until logged or skipped.
    for (const dueDate of occurrencesBetween(entry, monthStart, to)) {
      const state = occurrenceState(entry, dueDate, logged);
      if (dueDate < today && state !== 'open') continue;
      const row = rowById.get(occurrenceRowId(entry.id, dueDate)) ?? null;
      const loggedAmount = state === 'logged' && row ? row.amount : null;
      const loggedDate = state === 'logged' && row ? row.date : null;
      const from = entry.accountId && accountById.has(entry.accountId) ? entry.accountId : null;
      const dest = entry.type === 'transfer' && entry.toAccountId && accountById.has(entry.toAccountId) ? entry.toAccountId : null;
      const effects: Array<[string, Cents]> = [];
      if (state === 'open') {
        if (entry.type === 'expense' && from) effects.push([from, -entry.amount]);
        if (entry.type === 'income' && from) effects.push([from, entry.amount]);
        if (entry.type === 'transfer') {
          if (from) effects.push([from, -entry.amount]);
          if (dest) effects.push([dest, entry.amount]);
        }
      }
      events.push({
        key: `${entry.id}|${dueDate}`,
        source: 'recurring',
        entry,
        dueDate,
        status: dueDate < today ? 'overdue' : dueDate === today ? 'due today' : 'upcoming',
        state,
        name: entry.name,
        amount: entry.amount,
        loggedAmount,
        loggedDate,
        modified: loggedAmount != null && (loggedAmount !== entry.amount || loggedDate !== dueDate),
        accountId: from,
        toAccountId: dest,
        currency: currencyOf(entry.accountId ?? entry.toAccountId),
        direction: entry.type === 'income' ? 'in' : entry.type === 'expense' ? 'out' : 'move',
        effects,
      });
    }
  }

  // Card statements coming due, unless a recurring payment to that card is already in the window.
  const paidByRecurring = new Set(events.filter((e) => e.entry?.type === 'transfer' && e.toAccountId).map((e) => e.toAccountId as string));
  for (const [cardId, due] of input.cardsDue ?? []) {
    const card = accountById.get(cardId);
    if (!card || !due.nextDueDate || !due.statementBalance || due.statementBalance <= 0) continue;
    if (due.nextDueDate < today || due.nextDueDate > to || paidByRecurring.has(cardId)) continue;
    events.push({
      key: `card:${cardId}|${due.nextDueDate}`,
      source: 'card-statement',
      entry: null,
      dueDate: due.nextDueDate,
      status: due.nextDueDate === today ? 'due today' : 'upcoming',
      state: 'open',
      name: `${card.name} statement`,
      amount: due.statementBalance,
      loggedAmount: null,
      loggedDate: null,
      modified: false,
      accountId: null,
      toAccountId: cardId,
      currency: card.currency,
      direction: 'move',
      effects: [],
    });
  }
  events.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.entry?.order ?? 999) - (b.entry?.order ?? 999));

  // Totals: open recurring occurrences only, counted at bank and cash accounts.
  const byCurrency = new Map<string, CurrencyFlow>();
  let unassigned = 0;
  for (const e of events) {
    if (e.state !== 'open' || e.source !== 'recurring') continue;
    if (e.effects.length === 0) {
      unassigned += 1;
      continue;
    }
    // A move between two of the user's own bank or cash accounts is not money in or out.
    const cashSides = e.effects.map(([id]) => accountById.get(id)).filter((a) => a && isCashAccount(a));
    if (e.effects.length === 2 && cashSides.length === 2 && cashSides[0]!.currency === cashSides[1]!.currency) continue;
    for (const [id, delta] of e.effects) {
      const a = accountById.get(id);
      if (!a || !isCashAccount(a)) continue;
      const f = byCurrency.get(a.currency) ?? { expectedIn: 0, expectedOut: 0, net: 0 };
      if (delta > 0) f.expectedIn += delta;
      else f.expectedOut += -delta;
      f.net = f.expectedIn - f.expectedOut;
      byCurrency.set(a.currency, f);
    }
  }

  // Projected balances for every account an open occurrence touches, day by day.
  const touched = new Map<string, ProjectedAccount>();
  for (const e of events) {
    if (e.state !== 'open') continue;
    for (const [id, delta] of e.effects) {
      const account = accountById.get(id);
      if (!account) continue;
      let p = touched.get(id);
      if (!p) {
        const current = input.balances.get(id) ?? account.initialAmount;
        p = { account, current, projected: current, lowest: current, lowestDate: today };
        touched.set(id, p);
      }
      p.projected += delta;
      if (p.projected < p.lowest) {
        p.lowest = p.projected;
        p.lowestDate = e.dueDate < today ? today : e.dueDate;
      }
    }
  }
  const accounts = [...touched.values()].sort((a, b) => a.account.order - b.account.order);
  return { from: today, to, days, events, byCurrency, accounts, unassigned };
}
