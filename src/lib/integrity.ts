/**
 * Data integrity: finding and safely repairing duplicate categories and
 * income sources, orphaned references and likely misclassified history.
 *
 * Everything here is PURE: `buildRepairPlan()` reads a dataset and returns
 * a reviewable plan (the dry-run report); `applyRepairPlan()` turns a plan
 * plus your decisions into the exact rows to write. Nothing touches the
 * database — lib/repair.ts does that, after taking a backup.
 *
 * Principles:
 *  - Duplicates are names that are EQUIVALENT (names.ts), within one table
 *    only. Budget categories and income sources are never merged with each
 *    other, and similar-but-different names are never merged.
 *  - Nothing is hard-deleted. A duplicate is archived (deleted: true) with
 *    `mergedInto` pointing at the surviving row, so any reference that
 *    still names it (another device, an old backup) keeps resolving.
 *  - Transactions only ever have their category/source id rewritten; dates,
 *    amounts, currencies, notes and accounts are untouched.
 *  - Where budgets disagree, the group is NOT merged until you choose.
 *  - Re-running on repaired data finds nothing: the process is idempotent.
 */
import type {
  Account,
  Category,
  Cents,
  Expense,
  Income,
  IncomeCategory,
  RecurringEntry,
  Transfer,
} from '../types';
import { nameKey, hash64 } from './names';
import {
  aliasMap,
  buildMovements,
  isCashAccount,
  MOVEMENT_LABELS,
  sourceTreatment,
  totalsOf,
  type Movement,
  type Totals,
} from './accounting';

export interface Dataset {
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  recurringEntries: RecurringEntry[];
}

type NamedTableName = 'categories' | 'incomeCategories';

/* ------------------------------- References ------------------------------- */

export interface RefCount {
  expenses: number;
  incomes: number;
  transfers: number;
  recurring: number;
}

const emptyRefs = (): RefCount => ({ expenses: 0, incomes: 0, transfers: 0, recurring: 0 });
export const totalRefs = (r: RefCount) => r.expenses + r.incomes + r.transfers + r.recurring;

/** How many LIVE rows point at each category id and each income-source id. */
export function referenceCounts(data: Pick<Dataset, 'expenses' | 'incomes' | 'transfers' | 'recurringEntries'>) {
  const categories = new Map<string, RefCount>();
  const sources = new Map<string, RefCount>();
  const accounts = new Map<string, number>();
  const bump = (map: Map<string, RefCount>, id: string | null | undefined, field: keyof RefCount) => {
    if (!id) return;
    const r = map.get(id) ?? emptyRefs();
    r[field] += 1;
    map.set(id, r);
  };
  const acct = (id: string | null | undefined) => id && accounts.set(id, (accounts.get(id) ?? 0) + 1);
  for (const e of data.expenses) {
    if (e.deleted) continue;
    bump(categories, e.categoryId, 'expenses');
    acct(e.accountId);
    acct(e.loanAccountId);
  }
  for (const i of data.incomes) {
    if (i.deleted) continue;
    bump(sources, i.sourceId, 'incomes');
    bump(categories, i.categoryId, 'incomes');
    acct(i.accountId);
  }
  for (const t of data.transfers) {
    if (t.deleted) continue;
    bump(categories, t.categoryId, 'transfers');
    acct(t.fromAccountId);
    acct(t.toAccountId);
  }
  for (const r of data.recurringEntries) {
    if (r.deleted) continue;
    bump(r.type === 'expense' ? categories : sources, r.categoryId, 'recurring');
    acct(r.accountId);
    acct(r.toAccountId);
  }
  return { categories, sources, accounts };
}

/* ------------------------ Sync-time default cleanup ----------------------- */

type Retirable = { id: string; name: string; deleted: boolean; updatedAt: number; order: number; mergedInto?: string | null };

/**
 * Run after every sync merge. A *pristine default* is a row the app seeded
 * by itself (stable name-derived id, seed timestamp, never edited) that no
 * live row references. When a pristine default sits next to an equivalent
 * row that is real (edited or used), the default is just noise from a
 * device that seeded before its first sync — it is archived into the real
 * row. Rows with any history are never touched here; real duplicates go
 * through the reviewed repair instead.
 */
export function retirePristineDefaults<T extends Retirable>(
  rows: T[],
  idPrefix: string,
  refCount: (id: string) => number,
  now: number,
): T[] {
  const changed: T[] = [];
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    if (r.deleted) continue;
    const k = nameKey(r.name);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const pristine = (r: T) => r.id.startsWith(idPrefix) && r.updatedAt <= 1 && refCount(r.id) === 0;
    const real = members.filter((r) => !pristine(r));
    if (real.length === 0) continue;
    const keeper = [...real].sort((a, b) => refCount(b.id) - refCount(a.id) || a.order - b.order || a.id.localeCompare(b.id))[0];
    for (const r of members) {
      if (r === keeper || !pristine(r)) continue;
      changed.push({ ...r, deleted: true, mergedInto: keeper.id, updatedAt: now });
    }
  }
  return changed;
}

/* ------------------------------ Repair plan -------------------------------- */

export interface GroupMember {
  id: string;
  name: string;
  deleted: boolean;
  refs: RefCount;
  budgets?: Record<string, Cents>;
  treatment?: string;
  kind?: string;
  /** This member's budget usage (categories) or earned/credited amount (sources), per "CUR YYYY-MM". */
  byMonth: Record<string, Cents>;
}

export interface BudgetConflict {
  currency: string;
  values: Cents[];
}

export interface DuplicateGroup {
  key: string;
  table: NamedTableName;
  name: string;
  canonicalId: string;
  members: GroupMember[];
  /** Live duplicates that will be archived into the canonical row. */
  duplicateIds: string[];
  /** Previously deleted rows with the same name whose transactions will be reconnected. */
  reconnectIds: string[];
  /** The canonical row's budgets after the merge (null while a conflict is unresolved). */
  mergedBudgets: Record<string, Cents> | null;
  budgetConflicts: BudgetConflict[];
  settingConflict: string | null;
  affected: RefCount;
  status: 'ready' | 'needs-decision';
}

export interface OrphanRef {
  table: 'expenses' | 'incomes' | 'transfers' | 'recurringEntries';
  rowId: string;
  rowName: string;
  date: string | null;
  amount: Cents;
  field: 'categoryId' | 'sourceId';
  missingId: string;
  /** 'deleted' = points at a row you deleted; 'missing' = points at an id that doesn't exist at all. */
  reason: 'deleted' | 'missing';
  deletedName: string | null;
  /** The live row it can be reconnected to, when there is reliable evidence (an equivalent name). */
  reconnectTo: string | null;
}

export type FindingType =
  | 'credit-limit-as-income'
  | 'paired-entries'
  | 'possible-duplicate'
  | 'name-suggests-card-payment'
  | 'account-opening-balance';

export interface Finding {
  id: string;
  type: FindingType;
  rows: Array<{ table: 'expenses' | 'incomes' | 'transfers' | 'accounts'; id: string; name: string; date: string | null; amount: Cents; account: string | null }>;
  original: string;
  proposed: string;
  reason: string;
  impact: {
    balances: Array<{ account: string; delta: Cents }>;
    income: Cents;
    spending: Cents;
    budget: Cents;
    currency: string;
    months: string[];
  };
  requiresApproval: true;
  /** False when the finding is review-only: there is no safe automatic change to offer. */
  actionable: boolean;
}

export interface RuleImpact {
  sourceId: string;
  sourceName: string;
  treatment: string;
  derived: boolean;
  rows: number;
  /** Amount per currency that is no longer counted as earned income under the documented rules. */
  notIncome: Record<string, Cents>;
}

export interface RepairPlan {
  generatedAt: number;
  groups: DuplicateGroup[];
  orphans: OrphanRef[];
  findings: Finding[];
  ruleImpacts: RuleImpact[];
  /** Totals per currency, before and after applying every READY group and orphan reconnection (findings excluded). */
  totals: Record<string, { before: Totals; after: Totals }>;
  /** Legacy (pre-fix) vs current rules, per currency and month: what the headline cards used to show and now show. */
  ruleComparison: Array<{ currency: string; month: string; legacyIncome: Cents; income: Cents; legacySpending: Cents; spending: Cents }>;
  summary: {
    duplicateGroups: number;
    readyGroups: number;
    affectedTransactions: number;
    orphans: number;
    reconnectableOrphans: number;
    findings: number;
    unresolved: number;
  };
}

const byKey = <T extends { name: string; deleted: boolean }>(rows: T[]) => {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const k = nameKey(r.name);
    if (!k) continue;
    map.set(k, [...(map.get(k) ?? []), r]);
  }
  return map;
};

function usageByMember(movements: Movement[], field: 'categoryId' | 'sourceId', rawIdOf: Map<string, string | null>) {
  // movements carry the RESOLVED id; for per-member usage we need the raw stored id.
  const out = new Map<string, Record<string, Cents>>();
  for (const m of movements) {
    const raw = rawIdOf.get(`${m.table}:${m.id}`);
    if (!raw) continue;
    const value = field === 'categoryId' ? m.budget : m.income || -m.spending;
    if (!value) continue;
    const key = `${m.currency} ${m.month}`;
    const rec = out.get(raw) ?? {};
    rec[key] = (rec[key] ?? 0) + value;
    out.set(raw, rec);
  }
  return out;
}

function planGroups(data: Dataset, movements: Movement[]): DuplicateGroup[] {
  const refs = referenceCounts(data);
  const groups: DuplicateGroup[] = [];

  const rawCat = new Map<string, string | null>();
  for (const e of data.expenses) rawCat.set(`expenses:${e.id}`, e.categoryId);
  for (const i of data.incomes) rawCat.set(`incomes:${i.id}`, i.categoryId ?? null);
  for (const t of data.transfers) rawCat.set(`transfers:${t.id}`, t.categoryId ?? null);
  const rawSrc = new Map<string, string | null>();
  for (const i of data.incomes) rawSrc.set(`incomes:${i.id}`, i.sourceId);
  const catUsage = usageByMember(movements, 'categoryId', rawCat);
  const srcUsage = usageByMember(movements, 'sourceId', rawSrc);

  const tables: Array<[NamedTableName, Array<Category | IncomeCategory>, Map<string, RefCount>, Map<string, Record<string, Cents>>]> = [
    ['categories', data.categories, refs.categories, catUsage],
    ['incomeCategories', data.incomeCategories, refs.sources, srcUsage],
  ];

  for (const [table, rows, refMap, usage] of tables) {
    for (const [key, members] of byKey(rows)) {
      const live = members.filter((m) => !m.deleted);
      // Deleted members already merged elsewhere are resolved by alias; only
      // plain deletions that still have live references need reconnecting.
      const reconnect = members.filter((m) => m.deleted && !m.mergedInto && totalRefs(refMap.get(m.id) ?? emptyRefs()) > 0);
      if (live.length < 2 && !(live.length === 1 && reconnect.length > 0)) continue;

      const refsOf = (id: string) => refMap.get(id) ?? emptyRefs();
      const canonical = [...live].sort(
        (a, b) => totalRefs(refsOf(b.id)) - totalRefs(refsOf(a.id)) || a.order - b.order || a.id.localeCompare(b.id),
      )[0];
      const duplicates = live.filter((m) => m.id !== canonical.id);

      let mergedBudgets: Record<string, Cents> | null = null;
      const budgetConflicts: BudgetConflict[] = [];
      let settingConflict: string | null = null;
      if (table === 'categories') {
        const cats = live as Category[];
        const currencies = new Set(cats.flatMap((c) => Object.keys(c.budgets ?? {})));
        mergedBudgets = {};
        for (const cur of currencies) {
          const values = [...new Set(cats.map((c) => c.budgets?.[cur] ?? 0).filter((v) => v > 0))];
          if (values.length === 1) mergedBudgets[cur] = values[0];
          else if (values.length > 1) budgetConflicts.push({ currency: cur, values: values.sort((a, b) => a - b) });
        }
        const kinds = [...new Set(cats.map((c) => c.kind ?? 'spending'))];
        if (kinds.length > 1) settingConflict = `Different category types: ${kinds.join(', ')}`;
        if (budgetConflicts.length) mergedBudgets = null;
      } else {
        const treatments = [...new Set((live as IncomeCategory[]).map((c) => sourceTreatment(c)))];
        if (treatments.length > 1) settingConflict = `Different treatments: ${treatments.join(', ')}`;
      }

      const affected = emptyRefs();
      for (const m of [...duplicates, ...reconnect]) {
        const r = refsOf(m.id);
        affected.expenses += r.expenses;
        affected.incomes += r.incomes;
        affected.transfers += r.transfers;
        affected.recurring += r.recurring;
      }

      groups.push({
        key: `${table}:${key}`,
        table,
        name: canonical.name,
        canonicalId: canonical.id,
        members: [...live, ...reconnect].map((m) => ({
          id: m.id,
          name: m.name,
          deleted: m.deleted,
          refs: refsOf(m.id),
          budgets: table === 'categories' ? (m as Category).budgets : undefined,
          kind: table === 'categories' ? ((m as Category).kind ?? 'spending') : undefined,
          treatment: table === 'incomeCategories' ? sourceTreatment(m as IncomeCategory) : undefined,
          byMonth: usage.get(m.id) ?? {},
        })),
        duplicateIds: duplicates.map((m) => m.id),
        reconnectIds: reconnect.map((m) => m.id),
        mergedBudgets,
        budgetConflicts,
        settingConflict,
        affected,
        status: budgetConflicts.length || settingConflict ? 'needs-decision' : 'ready',
      });
    }
  }
  return groups.sort((a, b) => a.table.localeCompare(b.table) || a.name.localeCompare(b.name));
}

function planOrphans(data: Dataset, groups: DuplicateGroup[]): OrphanRef[] {
  const cats = new Map(data.categories.map((c) => [c.id, c]));
  const srcs = new Map(data.incomeCategories.map((c) => [c.id, c]));
  const catAlias = aliasMap(data.categories);
  const srcAlias = aliasMap(data.incomeCategories);
  // A deleted row's references can be reconnected only when a live row with
  // an equivalent name exists — that is the "reliable evidence".
  const liveByKey = (rows: Array<Category | IncomeCategory>) => {
    const m = new Map<string, string>();
    for (const r of rows) if (!r.deleted && !m.has(nameKey(r.name))) m.set(nameKey(r.name), r.id);
    return m;
  };
  const liveCat = liveByKey(data.categories);
  const liveSrc = liveByKey(data.incomeCategories);
  const canonicalOf = new Map<string, string>();
  for (const g of groups) for (const id of [...g.duplicateIds, ...g.reconnectIds]) canonicalOf.set(`${g.table}:${id}`, g.canonicalId);

  const out: OrphanRef[] = [];
  const check = (
    table: OrphanRef['table'],
    row: { id: string; name: string; date?: string; amount: Cents },
    field: OrphanRef['field'],
    id: string | null | undefined,
    kind: NamedTableName,
  ) => {
    if (!id) return;
    const lookup = kind === 'categories' ? cats : srcs;
    const alias = kind === 'categories' ? catAlias : srcAlias;
    if (alias.has(id)) return; // archived duplicate: resolves automatically
    const target = lookup.get(id);
    if (target && !target.deleted) return;
    const reconnectTo =
      (target && (canonicalOf.get(`${kind}:${id}`) ?? (kind === 'categories' ? liveCat : liveSrc).get(nameKey(target.name)))) || null;
    out.push({
      table,
      rowId: row.id,
      rowName: row.name,
      date: row.date ?? null,
      amount: row.amount,
      field,
      missingId: id,
      reason: target ? 'deleted' : 'missing',
      deletedName: target?.name ?? null,
      reconnectTo,
    });
  };
  for (const e of data.expenses) if (!e.deleted) check('expenses', e, 'categoryId', e.categoryId, 'categories');
  for (const i of data.incomes) {
    if (i.deleted) continue;
    check('incomes', i, 'sourceId', i.sourceId, 'incomeCategories');
    check('incomes', i, 'categoryId', i.categoryId, 'categories');
  }
  for (const t of data.transfers) if (!t.deleted) check('transfers', t, 'categoryId', t.categoryId, 'categories');
  for (const r of data.recurringEntries) {
    if (r.deleted) continue;
    check('recurringEntries', { ...r, date: undefined }, r.type === 'expense' ? 'categoryId' : 'sourceId', r.categoryId, r.type === 'expense' ? 'categories' : 'incomeCategories');
  }
  return out;
}

const CARD_PAYMENT_WORDS = /\b(credit\s*card|card\s*payment|cc\s*(bill|payment|pmt)|autopay|statement\s*payment|payment\s*thank\s*you)\b/i;
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

function planFindings(data: Dataset, movements: Movement[], homeCurrency: string): Finding[] {
  const accountById = new Map(data.accounts.map((a) => [a.id, a]));
  const acctName = (id: string | null | undefined) => (id ? (accountById.get(id)?.name ?? 'Unknown account') : null);
  const currencyOf = (id: string | null | undefined) => (id && accountById.get(id)?.currency) || homeCurrency;
  const moveById = new Map(movements.map((m) => [`${m.table}:${m.id}`, m]));
  const findings: Finding[] = [];
  const srcAlias = aliasMap(data.incomeCategories);
  const sourceById = new Map(data.incomeCategories.map((s) => [s.id, s]));
  const used = new Set<string>();

  // 1. Credit limit increases recorded as income.
  for (const i of data.incomes) {
    if (i.deleted || i.kind) continue;
    const src = sourceById.get(srcAlias.get(i.sourceId ?? '') ?? i.sourceId ?? '');
    if (sourceTreatment(src) !== 'credit_limit') continue;
    findings.push({
      id: `credit-limit:${i.id}`,
      type: 'credit-limit-as-income',
      rows: [{ table: 'incomes', id: i.id, name: i.name, date: i.date, amount: i.amount, account: acctName(i.accountId) }],
      original: 'Income (source: Credit Limit Increased)',
      proposed: 'Credit limit change. Not money, and moves no balance.',
      reason:
        'A higher limit is not money arriving. It is already excluded from income; confirming also stops it adding to this account’s balance. Check the card’s credit limit in its settings afterwards.',
      impact: {
        balances: i.accountId ? [{ account: acctName(i.accountId) as string, delta: -i.amount }] : [],
        income: 0,
        spending: 0,
        budget: 0,
        currency: currencyOf(i.accountId),
        months: [i.date.slice(0, 7)],
      },
      requiresApproval: true,
      actionable: true,
    });
  }

  // 2. The two halves of one movement entered as an expense + an income.
  const incomes = data.incomes.filter((i) => !i.deleted && i.accountId && !i.kind);
  const expenses = data.expenses.filter((e) => !e.deleted && e.accountId && !e.kind);
  for (const inc of incomes) {
    const incMove = moveById.get(`incomes:${inc.id}`);
    if (!incMove || !['transfer_in', 'income', 'card_refund', 'refund'].includes(incMove.kind)) continue;
    const toAcct = accountById.get(inc.accountId as string);
    const candidates = expenses.filter(
      (e) =>
        !used.has(e.id) &&
        e.amount === inc.amount &&
        e.accountId !== inc.accountId &&
        currencyOf(e.accountId) === currencyOf(inc.accountId) &&
        daysBetween(e.date, inc.date) <= 3,
    );
    if (candidates.length !== 1) continue; // none, or ambiguous — never guess
    const exp = candidates[0];
    const fromAcct = accountById.get(exp.accountId as string);
    // Only propose where the account pair itself is evidence: money left one
    // of your accounts and the same amount arrived in another.
    const toCard = toAcct?.type === 'credit_card';
    if (!toCard && incMove.kind !== 'transfer_in') continue;
    used.add(exp.id);
    const expMove = moveById.get(`expenses:${exp.id}`);
    findings.push({
      id: `pair:${exp.id}:${inc.id}`,
      type: 'paired-entries',
      rows: [
        { table: 'expenses', id: exp.id, name: exp.name, date: exp.date, amount: exp.amount, account: acctName(exp.accountId) },
        { table: 'incomes', id: inc.id, name: inc.name, date: inc.date, amount: inc.amount, account: acctName(inc.accountId) },
      ],
      original: `${MOVEMENT_LABELS[expMove?.kind ?? 'expense']} from ${fromAcct?.name ?? '?'} + ${MOVEMENT_LABELS[incMove.kind]} into ${toAcct?.name ?? '?'}`,
      proposed: toCard && !isCashAccount(fromAcct) ? 'One transfer' : toCard ? 'One credit card payment' : 'One internal transfer',
      reason: `Same amount left ${fromAcct?.name ?? 'one account'} and arrived in ${toAcct?.name ?? 'another'} ${daysBetween(exp.date, inc.date) === 0 ? 'the same day' : `${daysBetween(exp.date, inc.date)} days apart`}. It may be one movement recorded twice, counted as both spending and money in.`,
      impact: {
        balances: [],
        income: -(incMove.income ?? 0),
        spending: -(expMove?.spending ?? 0) + (incMove.spending < 0 ? -incMove.spending : 0),
        budget: -(expMove?.budget ?? 0),
        currency: currencyOf(inc.accountId),
        months: [...new Set([exp.date.slice(0, 7), inc.date.slice(0, 7)])],
      },
      requiresApproval: true,
      actionable: true,
    });
  }

  // 3. Exact duplicate rows (often from restoring a backup while sync still held the old copy).
  const dupKey = (parts: Array<string | number | null | undefined>) => parts.map((p) => p ?? '').join('|');
  const scan = <T extends { id: string; deleted: boolean; name: string; date: string; amount: Cents }>(
    table: 'expenses' | 'incomes' | 'transfers',
    rows: T[],
    key: (r: T) => string,
    account: (r: T) => string | null,
  ) => {
    const seen = new Map<string, T>();
    for (const r of [...rows].filter((x) => !x.deleted).sort((a, b) => a.id.localeCompare(b.id))) {
      const k = key(r);
      const first = seen.get(k);
      if (!first) {
        seen.set(k, r);
        continue;
      }
      const m = moveById.get(`${table}:${r.id}`);
      findings.push({
        id: `dup:${table}:${r.id}`,
        type: 'possible-duplicate',
        rows: [
          { table, id: first.id, name: first.name, date: first.date, amount: first.amount, account: acctName(account(first)) },
          { table, id: r.id, name: r.name, date: r.date, amount: r.amount, account: acctName(account(r)) },
        ],
        original: 'Two identical entries',
        proposed: 'Archive the second copy',
        reason:
          'Same date, amount, account, name and category. This can be legitimate (two identical purchases), so it is only changed if you confirm.',
        impact: {
          balances: (m?.effects ?? []).map(([id, d]) => ({ account: acctName(id) as string, delta: -d })),
          income: -(m?.income ?? 0),
          spending: -(m?.spending ?? 0),
          budget: -(m?.budget ?? 0),
          currency: m?.currency ?? homeCurrency,
          months: [r.date.slice(0, 7)],
        },
        requiresApproval: true,
        actionable: true,
      });
    }
  };
  scan('expenses', data.expenses, (e) => dupKey([e.date, e.amount, e.accountId, nameKey(e.name), e.categoryId, e.kind]), (e) => e.accountId);
  scan('incomes', data.incomes, (i) => dupKey([i.date, i.amount, i.accountId, nameKey(i.name), i.sourceId, i.kind]), (i) => i.accountId);
  scan('transfers', data.transfers, (t) => dupKey([t.date, t.amount, t.fromAccountId, t.toAccountId, nameKey(t.name)]), (t) => t.fromAccountId);

  // 4. Name-only hints — review, never changed automatically.
  for (const e of data.expenses) {
    if (e.deleted || used.has(e.id) || e.kind) continue;
    const acct = e.accountId ? accountById.get(e.accountId) : null;
    if (!isCashAccount(acct) || !CARD_PAYMENT_WORDS.test(`${e.name} ${e.text ?? ''}`)) continue;
    const m = moveById.get(`expenses:${e.id}`);
    findings.push({
      id: `hint:${e.id}`,
      type: 'name-suggests-card-payment',
      rows: [{ table: 'expenses', id: e.id, name: e.name, date: e.date, amount: e.amount, account: acctName(e.accountId) }],
      original: 'Expense',
      proposed: 'Possibly a credit card payment (edit it as a transfer to the card)',
      reason:
        'Only the name suggests a card payment, which is not enough evidence to change it automatically. If it is, the purchases on the card were already counted, so this counts the same money twice.',
      impact: {
        balances: [],
        income: 0,
        spending: -(m?.spending ?? 0),
        budget: -(m?.budget ?? 0),
        currency: m?.currency ?? homeCurrency,
        months: [e.date.slice(0, 7)],
      },
      requiresApproval: true,
      actionable: false,
    });
  }

  // 5. Opening balances whose sign is ambiguous for a liability.
  for (const a of data.accounts) {
    if (a.deleted || a.initialAmount <= 0 || (a.type !== 'credit_card' && a.type !== 'loan')) continue;
    findings.push({
      id: `opening:${a.id}`,
      type: 'account-opening-balance',
      rows: [{ table: 'accounts', id: a.id, name: a.name, date: null, amount: a.initialAmount, account: a.name }],
      original: `${a.type === 'loan' ? 'Loan' : 'Credit card'} with a positive starting amount`,
      proposed: 'Review: a positive starting amount counts as money you HAVE (a credit). If it is what you owed, or the card’s limit, edit the account.',
      reason: 'For cards and loans the app counts a negative balance as owed. A positive opening amount is unusual and can make owed/available figures wrong.',
      impact: { balances: [], income: 0, spending: 0, budget: 0, currency: a.currency, months: [] },
      requiresApproval: true,
      actionable: false,
    });
  }

  return findings;
}

function ruleImpacts(data: Dataset, movements: Movement[]): RuleImpact[] {
  const srcAlias = aliasMap(data.incomeCategories);
  const sourceById = new Map(data.incomeCategories.map((s) => [s.id, s]));
  const out = new Map<string, RuleImpact>();
  const byId = new Map(data.incomes.map((i) => [i.id, i]));
  for (const m of movements) {
    if (m.table !== 'incomes' || m.income !== 0) continue;
    const raw = byId.get(m.id);
    const id = srcAlias.get(raw?.sourceId ?? '') ?? raw?.sourceId ?? 'none';
    const src = sourceById.get(id);
    const imp = out.get(id) ?? {
      sourceId: id,
      sourceName: src?.name ?? 'No source',
      treatment: raw?.kind ?? sourceTreatment(src),
      derived: !src?.treatment && !raw?.kind,
      rows: 0,
      notIncome: {},
    };
    imp.rows += 1;
    imp.notIncome[m.currency] = (imp.notIncome[m.currency] ?? 0) + m.amount;
    out.set(id, imp);
  }
  return [...out.values()].sort((a, b) => b.rows - a.rows);
}

function currencyTotals(movements: Movement[]): Record<string, Totals> {
  const by = new Map<string, Movement[]>();
  for (const m of movements) by.set(m.currency, [...(by.get(m.currency) ?? []), m]);
  return Object.fromEntries([...by.entries()].map(([c, ms]) => [c, totalsOf(ms)]));
}

export function buildRepairPlan(data: Dataset, homeCurrency: string, now = Date.now()): RepairPlan {
  const movements = buildMovements(data, homeCurrency);
  const groups = planGroups(data, movements);
  const orphans = planOrphans(data, groups);
  const findings = planFindings(data, movements, homeCurrency);

  const after = applyRepairPlan(data, { groups, orphans, findings }, { approvedFindings: new Set(), budgetChoices: {} }, now);
  const afterMovements = buildMovements(after.data, homeCurrency);
  const before = currencyTotals(movements);
  const aft = currencyTotals(afterMovements);
  const totals: RepairPlan['totals'] = {};
  for (const c of new Set([...Object.keys(before), ...Object.keys(aft)])) {
    totals[c] = { before: before[c] ?? totalsOf([]), after: aft[c] ?? totalsOf([]) };
  }

  // What the old (pre-fix) headline cards showed: every income row was income, every expense was spending.
  const accountById = new Map(data.accounts.map((a) => [a.id, a]));
  const cur = (id: string | null) => (id && accountById.get(id)?.currency) || homeCurrency;
  const cmp = new Map<string, { currency: string; month: string; legacyIncome: Cents; income: Cents; legacySpending: Cents; spending: Cents }>();
  const slot = (currency: string, month: string) => {
    const k = `${currency} ${month}`;
    if (!cmp.has(k)) cmp.set(k, { currency, month, legacyIncome: 0, income: 0, legacySpending: 0, spending: 0 });
    return cmp.get(k) as { currency: string; month: string; legacyIncome: Cents; income: Cents; legacySpending: Cents; spending: Cents };
  };
  for (const i of data.incomes) if (!i.deleted) slot(cur(i.accountId), i.date.slice(0, 7)).legacyIncome += i.amount;
  for (const e of data.expenses) if (!e.deleted) slot(cur(e.accountId), e.date.slice(0, 7)).legacySpending += e.amount;
  for (const m of movements) {
    const s = slot(m.currency, m.month);
    s.income += m.income;
    s.spending += m.spending;
  }
  const ruleComparison = [...cmp.values()].sort((a, b) => a.currency.localeCompare(b.currency) || b.month.localeCompare(a.month));

  const unresolved =
    groups.filter((g) => g.status !== 'ready').length +
    orphans.filter((o) => !o.reconnectTo).length +
    findings.filter((f) => !f.actionable).length;
  return {
    generatedAt: now,
    groups,
    orphans,
    findings,
    ruleImpacts: ruleImpacts(data, movements),
    totals,
    ruleComparison,
    summary: {
      duplicateGroups: groups.length,
      readyGroups: groups.filter((g) => g.status === 'ready').length,
      affectedTransactions: groups.reduce((t, g) => t + g.affected.expenses + g.affected.incomes + g.affected.transfers, 0),
      orphans: orphans.length,
      reconnectableOrphans: orphans.filter((o) => o.reconnectTo).length,
      findings: findings.length,
      unresolved,
    },
  };
}

/* ------------------------------- Applying it ------------------------------- */

export interface RepairDecisions {
  /** Finding ids you explicitly approved. Nothing in `findings` is applied otherwise. */
  approvedFindings: Set<string>;
  /** For groups with conflicting budgets: the budget to keep, per currency. Groups without a choice stay unmerged. */
  budgetChoices: Record<string, Record<string, Cents>>;
  /** For groups with a type/treatment conflict: the value to keep. */
  settingChoices?: Record<string, string>;
  /** Group keys you chose to leave exactly as they are. */
  skipGroups?: Set<string>;
  /** Orphan reconnections you declined, as `${field}:${missingId}` (see orphanKey). */
  skipOrphans?: Set<string>;
}

export const orphanKey = (o: Pick<OrphanRef, 'field' | 'missingId'>) => `${o.field}:${o.missingId}`;

export interface RepairChanges {
  data: Dataset;
  /** Only the rows that changed or were created, by table — what gets written. */
  writes: { [K in keyof Dataset]: Dataset[K] };
  createdIds: string[];
  log: string[];
}

export function applyRepairPlan(
  data: Dataset,
  plan: Pick<RepairPlan, 'groups' | 'orphans' | 'findings'>,
  decisions: RepairDecisions,
  now = Date.now(),
): RepairChanges {
  const clone = <T>(rows: T[]) => rows.map((r) => ({ ...r }));
  const d: Dataset = {
    accounts: clone(data.accounts),
    categories: clone(data.categories),
    incomeCategories: clone(data.incomeCategories),
    expenses: clone(data.expenses),
    incomes: clone(data.incomes),
    transfers: clone(data.transfers),
    recurringEntries: clone(data.recurringEntries),
  };
  const touched: { [K in keyof Dataset]: Set<string> } = {
    accounts: new Set(),
    categories: new Set(),
    incomeCategories: new Set(),
    expenses: new Set(),
    incomes: new Set(),
    transfers: new Set(),
    recurringEntries: new Set(),
  };
  const log: string[] = [];
  const createdIds: string[] = [];
  const idx = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
  const maps = {
    categories: idx(d.categories),
    incomeCategories: idx(d.incomeCategories),
    expenses: idx(d.expenses),
    incomes: idx(d.incomes),
    transfers: idx(d.transfers),
  };
  const touch = <K extends keyof Dataset>(table: K, row: { id: string; updatedAt: number }) => {
    row.updatedAt = now;
    touched[table].add(row.id);
  };

  // 1. Merge duplicate groups (and reconnect same-name deleted rows).
  const remap = { categories: new Map<string, string>(), incomeCategories: new Map<string, string>() };
  const blocked = new Set<string>();
  for (const g of plan.groups) {
    const choice = decisions.budgetChoices[g.key];
    const setting = decisions.settingChoices?.[g.key];
    if (decisions.skipGroups?.has(g.key) || (g.budgetConflicts.length && !choice) || (g.settingConflict && !setting)) {
      for (const id of [...g.duplicateIds, ...g.reconnectIds, g.canonicalId]) blocked.add(`${g.table}:${id}`);
      continue;
    }
    const canonical = maps[g.table].get(g.canonicalId);
    if (!canonical || canonical.deleted) continue;
    for (const id of [...g.duplicateIds, ...g.reconnectIds]) remap[g.table].set(id, g.canonicalId);
    if (g.table === 'categories') {
      const c = canonical as Category;
      const budgets = { ...(g.mergedBudgets ?? {}), ...(choice ?? {}) };
      for (const k of Object.keys(budgets)) if (!(budgets[k] > 0)) delete budgets[k];
      const kind = (setting as Category['kind']) ?? c.kind;
      if (JSON.stringify(budgets) !== JSON.stringify(c.budgets ?? {}) || kind !== c.kind) {
        c.budgets = budgets;
        if (kind && kind !== 'spending') c.kind = kind;
        else delete c.kind;
        touch('categories', c);
      }
    } else if (setting) {
      (canonical as IncomeCategory).treatment = setting as IncomeCategory['treatment'];
      touch('incomeCategories', canonical as IncomeCategory);
    }
    for (const id of g.duplicateIds) {
      const dup = maps[g.table].get(id);
      if (!dup) continue;
      dup.deleted = true;
      dup.mergedInto = g.canonicalId;
      touch(g.table, dup);
    }
    for (const id of g.reconnectIds) {
      const old = maps[g.table].get(id);
      if (!old) continue;
      old.mergedInto = g.canonicalId;
      touch(g.table, old);
    }
    log.push(`Merged ${g.duplicateIds.length} duplicate(s) of "${g.name}" (${g.table}) into ${g.canonicalId}`);
  }

  // 2. Reconnect orphans that have reliable evidence.
  for (const o of plan.orphans) {
    if (!o.reconnectTo || decisions.skipOrphans?.has(orphanKey(o))) continue;
    const table = o.field === 'sourceId' ? 'incomeCategories' : 'categories';
    if (blocked.has(`${table}:${o.missingId}`) || blocked.has(`${table}:${o.reconnectTo}`)) continue;
    remap[table].set(o.missingId, remap[table].get(o.reconnectTo) ?? o.reconnectTo);
  }

  // 3. Rewrite references (only the id field; nothing else on the row changes).
  const rewrite = <T extends { id: string; updatedAt: number; deleted: boolean }>(
    table: 'expenses' | 'incomes' | 'transfers' | 'recurringEntries',
    rows: T[],
    fields: Array<[keyof T & string, 'categories' | 'incomeCategories']>,
  ) => {
    for (const r of rows) {
      if (r.deleted) continue; // archived rows resolve through aliases; leave them as they were
      let changed = false;
      for (const [field, kind] of fields) {
        const cur = r[field] as unknown as string | null | undefined;
        if (!cur) continue;
        const next = remap[kind].get(cur);
        if (next && next !== cur) {
          (r as Record<string, unknown>)[field] = next;
          changed = true;
        }
      }
      if (changed) touch(table, r);
    }
  };
  rewrite('expenses', d.expenses, [['categoryId', 'categories']]);
  rewrite('incomes', d.incomes, [
    ['sourceId', 'incomeCategories'],
    ['categoryId', 'categories'],
  ]);
  rewrite('transfers', d.transfers, [['categoryId', 'categories']]);
  for (const r of d.recurringEntries) {
    if (r.deleted) continue;
    const kind = r.type === 'expense' ? 'categories' : 'incomeCategories';
    const next = r.categoryId ? remap[kind].get(r.categoryId) : undefined;
    if (next && next !== r.categoryId) {
      r.categoryId = next;
      touch('recurringEntries', r);
    }
  }

  // 4. Approved transaction findings.
  for (const f of plan.findings) {
    if (!f.actionable || !decisions.approvedFindings.has(f.id)) continue;
    if (f.type === 'credit-limit-as-income') {
      const inc = maps.incomes.get(f.rows[0].id);
      if (inc && !inc.kind) {
        inc.kind = 'credit_limit';
        touch('incomes', inc);
        log.push(`Reclassified income ${inc.id} as a credit limit change`);
      }
    } else if (f.type === 'paired-entries') {
      const exp = maps.expenses.get(f.rows[0].id);
      const inc = maps.incomes.get(f.rows[1].id);
      if (!exp || !inc || exp.deleted || inc.deleted) continue;
      const id = `transfer-${hash64(`${exp.id}|${inc.id}`)}`;
      if (!maps.transfers.has(id)) {
        const t: Transfer = {
          id,
          name: exp.name,
          amount: exp.amount,
          date: exp.date,
          fromAccountId: exp.accountId,
          toAccountId: inc.accountId,
          updatedAt: now,
          deleted: false,
        };
        d.transfers.push(t);
        maps.transfers.set(id, t);
        touched.transfers.add(id);
        createdIds.push(`transfers:${id}`);
      }
      for (const [table, row] of [
        ['expenses', exp],
        ['incomes', inc],
      ] as const) {
        row.deleted = true;
        (row as { convertedTo?: string }).convertedTo = id;
        touch(table, row);
      }
      log.push(`Combined expense ${exp.id} + income ${inc.id} into transfer ${id}`);
    } else if (f.type === 'possible-duplicate') {
      const { table, id } = f.rows[1];
      const row = (maps as Record<string, Map<string, { deleted: boolean; updatedAt: number; id: string }>>)[table]?.get(id);
      if (row && !row.deleted) {
        row.deleted = true;
        (row as { duplicateOf?: string }).duplicateOf = f.rows[0].id;
        touch(table as 'expenses', row as unknown as Expense);
        log.push(`Archived duplicate ${table} ${id}`);
      }
    }
  }

  const pick = <K extends keyof Dataset>(k: K) => (d[k] as Array<{ id: string }>).filter((r) => touched[k].has(r.id)) as Dataset[K];
  return {
    data: d,
    writes: {
      accounts: pick('accounts'),
      categories: pick('categories'),
      incomeCategories: pick('incomeCategories'),
      expenses: pick('expenses'),
      incomes: pick('incomes'),
      transfers: pick('transfers'),
      recurringEntries: pick('recurringEntries'),
    },
    createdIds,
    log,
  };
}

/* ------------------------------ Human report ------------------------------ */

const money = (c: Cents, cur: string) => {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, minimumFractionDigits: 2 }).format((c || 0) / 100 + 0);
  } catch {
    return `${(c / 100).toFixed(2)} ${cur}`;
  }
};

/** A plain-text (Markdown) dry-run report. Contains your names and amounts: it is for you, and never sent anywhere. */
export function formatRepairReport(plan: RepairPlan): string {
  const L: string[] = [];
  const s = plan.summary;
  L.push('# Finance Tracker data repair preview', '', `Generated ${new Date(plan.generatedAt).toISOString()}. Nothing has been changed.`, '');
  L.push(
    `- Duplicate groups: ${s.duplicateGroups} (${s.readyGroups} ready, ${s.duplicateGroups - s.readyGroups} need a decision)`,
    `- Transactions whose category/source id would be rewritten: ${s.affectedTransactions}`,
    `- Orphaned references: ${s.orphans} (${s.reconnectableOrphans} reconnectable)`,
    `- Transactions to review: ${s.findings}`,
    `- Unresolved items needing you: ${s.unresolved}`,
    '',
  );
  L.push('## Duplicate groups', '');
  if (!plan.groups.length) L.push('None found.', '');
  for (const g of plan.groups) {
    L.push(`### ${g.table === 'categories' ? 'Budget category' : 'Income source'}: ${g.name} (${g.status === 'ready' ? 'ready' : 'needs a decision'})`);
    L.push(`Canonical id: \`${g.canonicalId}\``);
    for (const m of g.members) {
      const refs = `${m.refs.expenses} expenses, ${m.refs.incomes} incomes, ${m.refs.transfers} transfers, ${m.refs.recurring} recurring`;
      const budgets = m.budgets ? Object.entries(m.budgets).map(([c, v]) => `${money(v, c)}`).join(', ') || 'no budget' : m.treatment;
      L.push(`- ${m.id === g.canonicalId ? '**keep**' : m.deleted ? 'reconnect (deleted earlier)' : 'archive'} \`${m.id}\` "${m.name}" — ${refs}; ${budgets}`);
      const months = Object.entries(m.byMonth).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 3);
      if (months.length) L.push(`  - recent: ${months.map(([k, v]) => `${k.split(' ')[1]} ${money(v, k.split(' ')[0])}`).join(' · ')}`);
    }
    const combined = new Map<string, Cents>();
    for (const m of g.members) for (const [k, v] of Object.entries(m.byMonth)) combined.set(k, (combined.get(k) ?? 0) + v);
    const recent = [...combined.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 3);
    if (recent.length) L.push(`- After merge: ${recent.map(([k, v]) => `${k.split(' ')[1]} ${money(v, k.split(' ')[0])}`).join(' · ')}`);
    if (g.mergedBudgets) L.push(`- Budget after merge: ${Object.entries(g.mergedBudgets).map(([c, v]) => money(v, c)).join(', ') || 'none'}`);
    for (const c of g.budgetConflicts) L.push(`- CONFLICT: ${c.currency} budgets differ (${c.values.map((v) => money(v, c.currency)).join(' vs ')}). Choose one before merging.`);
    if (g.settingConflict) L.push(`- CONFLICT: ${g.settingConflict}`);
    L.push('');
  }
  L.push('## Orphaned references', '');
  if (!plan.orphans.length) L.push('None found.', '');
  for (const o of plan.orphans) {
    L.push(`- ${o.table} "${o.rowName}" ${o.date ?? ''} → ${o.reason === 'deleted' ? `deleted "${o.deletedName}"` : `missing id ${o.missingId}`}: ${o.reconnectTo ? `reconnect to \`${o.reconnectTo}\`` : 'unresolved, needs your review'}`);
  }
  L.push('', '## Transactions to review', '');
  if (!plan.findings.length) L.push('None found.', '');
  for (const f of plan.findings) {
    L.push(`### ${f.type} ${f.actionable ? '' : '(review only)'}`);
    for (const r of f.rows) L.push(`- ${r.table} "${r.name}" ${r.date ?? ''} ${money(r.amount, f.impact.currency)} ${r.account ? `· ${r.account}` : ''}`);
    L.push(`- Now: ${f.original}`, `- Proposed: ${f.proposed}`, `- Why: ${f.reason}`);
    L.push(
      `- Impact: income ${money(f.impact.income, f.impact.currency)}, spending ${money(f.impact.spending, f.impact.currency)}, budget ${money(f.impact.budget, f.impact.currency)}${f.impact.balances.length ? `, balances ${f.impact.balances.map((b) => `${b.account} ${money(b.delta, f.impact.currency)}`).join(', ')}` : ', balances unchanged'}`,
      `- Requires your approval: yes`,
      '',
    );
  }
  L.push('## Income sources that are no longer counted as income', '');
  if (!plan.ruleImpacts.length) L.push('None.', '');
  for (const r of plan.ruleImpacts) {
    L.push(`- ${r.sourceName}: treated as ${r.treatment}${r.derived ? ' (built-in default; change it per source if this is wrong)' : ''}; ${r.rows} row(s); ${Object.entries(r.notIncome).map(([c, v]) => money(v, c)).join(', ')}`);
  }
  L.push('', '## Totals before → after repair (ready groups and reconnections only)', '');
  for (const [c, t] of Object.entries(plan.totals)) {
    L.push(`- ${c}: income ${money(t.before.income, c)} → ${money(t.after.income, c)}; spending ${money(t.before.spending, c)} → ${money(t.after.spending, c)}; net cash ${money(t.before.netCash, c)} → ${money(t.after.netCash, c)}`);
  }
  L.push('', '## Headline cards: old rules → corrected rules (last 6 months per currency)', '');
  const seen = new Map<string, number>();
  for (const r of plan.ruleComparison) {
    const n = seen.get(r.currency) ?? 0;
    if (n >= 6) continue;
    seen.set(r.currency, n + 1);
    L.push(`- ${r.currency} ${r.month}: income ${money(r.legacyIncome, r.currency)} → ${money(r.income, r.currency)}; spending ${money(r.legacySpending, r.currency)} → ${money(r.spending, r.currency)}`);
  }
  return L.join('\n');
}
