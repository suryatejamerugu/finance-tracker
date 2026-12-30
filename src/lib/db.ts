import { DEMO_DB_NAME, IS_DEMO, REAL_DB_NAME } from './mode';
import Dexie, { type EntityTable } from 'dexie';
import {
  DEFAULT_INCOME_CATEGORIES,
  SCHEMA_VERSION,
  type Account,
  type Category,
  type Cents,
  type Expense,
  type Income,
  type IncomeCategory,
  type InvestmentActivity,
  type InvestmentAsset,
  type InvestmentPlatform,
  type InvestmentType,
  type Loan,
  type LoanEvent,
  type RecurringEntry,
  type SavingsGoal,
  type Settings,
  type Snapshot,
  type Transfer,
} from '../types';
import { suggestedColor } from './colors';
import { nameKey, stableId } from './names';
import { mergeRows, retireSeededCopies } from './merge';
import { guessAccountType, guessCategoryIcon, guessIncomeIcon } from './iconGuess';

/**
 * Colors income categories had *before* they were a real table — a hardcoded
 * map in IncomesPanel keyed by the fixed source name. Used once, during the
 * v3 migration, so nothing changes color the first time someone opens the
 * upgraded app. Any name outside this list (there shouldn't be any, since the
 * old UI only ever wrote these eight) falls back to the palette.
 */
export const LEGACY_SOURCE_COLORS: Record<string, string> = {
  Salary: '#2F7A55',
  'Money Transfer': '#4C8FB5',
  'Debt Repayment': '#3B37C4',
  'Credit Rewards': '#9B5FA8',
  'Return / Refund Credits': '#B5734C',
  Dividend: '#5E8C6A',
  'Credit Limit Increased': '#7FA8C4',
  Splitwise: '#8A6A4F',
};

/**
 * A full local copy of the data taken right before a repair runs. Lives
 * only in this browser (never synced, never uploaded) and is what "Undo
 * repair" restores from.
 */
export interface RepairBackup {
  id: string;
  createdAt: number;
  label: string;
  snapshot: Snapshot;
  /** `table:id` of rows the repair created, so undo can archive them again. */
  createdIds: string[];
  applied: boolean;
  log: string[];
}

class LedgerDB extends Dexie {
  repairBackups!: EntityTable<RepairBackup, 'id'>;
  accounts!: EntityTable<Account, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  incomeCategories!: EntityTable<IncomeCategory, 'id'>;
  expenses!: EntityTable<Expense, 'id'>;
  incomes!: EntityTable<Income, 'id'>;
  transfers!: EntityTable<Transfer, 'id'>;
  savingsGoals!: EntityTable<SavingsGoal, 'id'>;
  recurringEntries!: EntityTable<RecurringEntry, 'id'>;
  loans!: EntityTable<Loan, 'id'>;
  loanEvents!: EntityTable<LoanEvent, 'id'>;
  investmentPlatforms!: EntityTable<InvestmentPlatform, 'id'>;
  investmentTypes!: EntityTable<InvestmentType, 'id'>;
  investmentActivities!: EntityTable<InvestmentActivity, 'id'>;
  investmentAssets!: EntityTable<InvestmentAsset, 'id'>;
  settings!: EntityTable<Settings, 'id'>;

  constructor() {
    super(IS_DEMO ? DEMO_DB_NAME : REAL_DB_NAME);
    // v1 used a single signed `transactions` table. v2 splits it to match
    // Notion. The old store is dropped rather than migrated: it never shipped.
    this.version(2)
      .stores({
        accounts: 'id, order',
        categories: 'id, order',
        expenses: 'id, date, categoryId, accountId',
        incomes: 'id, date, accountId, source',
        transfers: 'id, date, fromAccountId, toAccountId',
        settings: 'id',
        transactions: null,
        budgets: null,
        goals: null,
      })
      .upgrade(async (tx) => {
        await tx.table('settings').clear();
      });

    // v3: income "source" (a hardcoded 8-value union) becomes a real,
    // user-editable table — Income Categories — the same shape as expense
    // Categories minus the budget field. Every existing income row's source
    // string is matched to a newly seeded category of the same name, so
    // nothing already logged loses its source or its color.
    this.version(3)
      .stores({
        incomeCategories: 'id, order',
        incomes: 'id, date, accountId, sourceId',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        const names = new Set<string>();
        await tx
          .table('incomes')
          .toCollection()
          .each((row: { source?: string | null }) => {
            if (row.source) names.add(row.source);
          });
        for (const name of DEFAULT_INCOME_CATEGORIES) names.add(name);

        const idByName = new Map<string, string>();
        const categories: IncomeCategory[] = [...names].map((name, order) => {
          // Name-derived (not random) so two devices upgrading separately
          // create the SAME source row rather than two that sync side by side.
          const id = stableId('income-source', name);
          idByName.set(name, id);
          return {
            id,
            name,
            icon: guessIncomeIcon(name),
            color: LEGACY_SOURCE_COLORS[name] ?? suggestedColor(order),
            order,
            updatedAt: now,
            deleted: false,
          };
        });
        await tx.table('incomeCategories').bulkAdd(categories);

        await tx
          .table('incomes')
          .toCollection()
          .modify((row: { source?: string | null; sourceId?: string | null }) => {
            row.sourceId = row.source ? (idByName.get(row.source) ?? null) : null;
            delete row.source;
          });
      });

    // v4: multi-currency. Every account gets a fixed currency (previously
    // implicit — the whole app assumed one global currency, settings.currency).
    // Every category's single monthlyBudget becomes a budget-per-currency map,
    // since the same category can now be used across more than one currency.
    // Existing numbers are not reinterpreted: an account that was implicitly
    // USD becomes explicitly USD, and a $50 budget becomes a $50 USD budget —
    // nothing changes for a user who never touches a second currency.
    this.version(4)
      .stores({ accounts: 'id, order, currency' })
      .upgrade(async (tx) => {
        const settings = await tx.table('settings').get('settings');
        const homeCurrency = settings?.currency ?? 'USD';
        await tx
          .table('accounts')
          .toCollection()
          .modify((row: { currency?: string }) => {
            row.currency = row.currency || homeCurrency;
          });
        await tx
          .table('categories')
          .toCollection()
          .modify((row: { monthlyBudget?: number; budgets?: Record<string, number> }) => {
            if (row.budgets) return;
            const budget = row.monthlyBudget ?? 0;
            row.budgets = budget > 0 ? { [homeCurrency]: budget } : {};
            delete row.monthlyBudget;
          });
      });

    // v5: account types (Checking/Savings/Credit Card/NRO/NRE/...) and icons
    // for categories/income categories, both purely cosmetic — a best guess
    // from each row's existing name, freely correctable afterward from its
    // edit pencil. Never overwrites a value that's already there, so this is
    // safe to run again against rows a v5+ Drive payload already touched.
    this.version(5).upgrade(async (tx) => {
      await tx
        .table('accounts')
        .toCollection()
        .modify((row: { type?: string; name: string }) => {
          if (!row.type) row.type = guessAccountType(row.name);
        });
      await tx
        .table('categories')
        .toCollection()
        .modify((row: { icon?: string; name: string }) => {
          if (!row.icon) row.icon = guessCategoryIcon(row.name);
        });
      await tx
        .table('incomeCategories')
        .toCollection()
        .modify((row: { icon?: string; name: string }) => {
          if (!row.icon) row.icon = guessIncomeIcon(row.name);
        });
    });

    // v6: credit-card billing details — limit, statement day, payment due day.
    // All three are nullable/unconfigured by default; every existing account
    // (of any type) just gets null, same as a brand-new account would.
    this.version(6).upgrade(async (tx) => {
      await tx
        .table('accounts')
        .toCollection()
        .modify((row: { creditLimit?: Cents | null; statementDay?: number | null; paymentDueDay?: number | null }) => {
          if (row.creditLimit === undefined) row.creditLimit = null;
          if (row.statementDay === undefined) row.statementDay = null;
          if (row.paymentDueDay === undefined) row.paymentDueDay = null;
        });
    });

    // v7: savings goals — a brand-new table, nothing existing to migrate.
    this.version(7).stores({ savingsGoals: 'id, order' });

    // v8: recurring entries — another brand-new table. Expense/Income also
    // gain an optional recurringId, but Dexie doesn't index or validate that
    // field, so existing rows simply read back without it (equivalent to
    // null everywhere it's checked) — no upgrade() needed for them.
    this.version(8).stores({ recurringEntries: 'id, order' });

    // v9: savings goals can link to an account for auto-updating progress.
    // Every existing goal gets accountId: null, i.e. stays exactly as
    // manually-tracked as it already was.
    this.version(9).upgrade(async (tx) => {
      await tx
        .table('savingsGoals')
        .toCollection()
        .modify((row: { accountId?: string | null }) => {
          if (row.accountId === undefined) row.accountId = null;
        });
    });

    // v10: a local-only table of pre-repair backups. Every new field added
    // alongside it (kind, mergedInto, treatment, refundOf, interest, fees,
    // reversed) is optional, so existing rows need no migration and are
    // never rewritten just because the app updated.
    this.version(10).stores({ repairBackups: 'id, createdAt' });

    // v11: loans. Two new tables (loan profiles and their rate, terms and
    // statement history). Every new field on existing rows (account
    // openingDate; transfer funding, payer, toAmount, fxFee, note...;
    // expense loanAccountId, interest, fees; recurring quarterly/once/
    // endDate/rescheduled) is optional and means "as before" when absent,
    // so no existing row is rewritten and the upgrade is safe to repeat.
    // Existing loan-type accounts are NOT turned into loan profiles
    // automatically: the Loans card offers that, and the user confirms it.
    this.version(11).stores({ loans: 'id, accountId, order', loanEvents: 'id, loanId, date' });

    // v12: investments. Three new tables: platforms, custom investment types
    // (built-in types live in code, so nothing is seeded) and investment
    // activity. Nothing existing is rewritten: recurring entries and settings
    // gain optional fields that mean "as before" when absent, and existing
    // investment-related transactions stay exactly as they are until the user
    // links them.
    this.version(12).stores({
      investmentPlatforms: 'id, order',
      investmentTypes: 'id, order',
      investmentActivities: 'id, platformId, date, txId',
    });

    // v13: investment assets. One new table (names and tickers of the things
    // you invest in). Activities gain optional assetId and allocations that
    // mean "no asset chosen" when absent, so no existing row is rewritten:
    // free-text asset names stay exactly as they were and still display.
    this.version(13).stores({ investmentAssets: 'id, name' });
  }
}

export const db = new LedgerDB();

/**
 * Demo mode only: deletes the DEMO database so the next load rebuilds the
 * fictional data from scratch. Refuses to run outside demo mode or against
 * any database but the demo one, so it can never touch real records.
 */
export async function resetDemoDatabase(): Promise<void> {
  if (!IS_DEMO || db.name !== DEMO_DB_NAME) throw new Error('Reset is only available in demo mode.');
  db.close();
  await Dexie.delete(DEMO_DB_NAME);
}

export const DEFAULT_SETTINGS: Settings = {
  id: 'settings',
  currency: 'USD',
  locale: 'en-US',
  updatedAt: 0,
};

export async function getSettings(): Promise<Settings> {
  return (await db.settings.get('settings')) ?? DEFAULT_SETTINGS;
}

export async function buildSnapshot(): Promise<Snapshot> {
  const [
    accounts,
    categories,
    incomeCategories,
    expenses,
    incomes,
    transfers,
    savingsGoals,
    recurringEntries,
    loans,
    loanEvents,
    investmentPlatforms,
    investmentTypes,
    investmentActivities,
    investmentAssets,
    settings,
  ] = await Promise.all([
    db.accounts.toArray(),
    db.categories.toArray(),
    db.incomeCategories.toArray(),
    db.expenses.toArray(),
    db.incomes.toArray(),
    db.transfers.toArray(),
    db.savingsGoals.toArray(),
    db.recurringEntries.toArray(),
    db.loans.toArray(),
    db.loanEvents.toArray(),
    db.investmentPlatforms.toArray(),
    db.investmentTypes.toArray(),
    db.investmentActivities.toArray(),
    db.investmentAssets.toArray(),
    getSettings(),
  ]);
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: Date.now(),
    accounts,
    categories,
    incomeCategories,
    expenses,
    incomes,
    transfers,
    savingsGoals,
    recurringEntries,
    loans,
    loanEvents,
    investmentPlatforms,
    investmentTypes,
    investmentActivities,
    investmentAssets,
    settings,
  };
}

/**
 * A snapshot written by a pre-v3 build (an older Drive backup, or a backup
 * file saved before this update) still has `income.source` strings instead
 * of `sourceId`. Rather than trust it blindly and silently lose every
 * income's category, resolve each legacy name against the categories already
 * known locally — creating one only if genuinely nothing matches — before
 * it's merged or restored. Rows already in the new shape pass through as-is.
 */
function normalizeIncomes(
  incomes: unknown[],
  localCategories: IncomeCategory[],
): { incomes: Income[]; newCategories: IncomeCategory[] } {
  const byName = new Map(localCategories.filter((c) => !c.deleted).map((c) => [nameKey(c.name), c.id]));
  const newCategories: IncomeCategory[] = [];
  const now = Date.now();
  let order = localCategories.length;

  const resolved = (incomes as Array<Income & { source?: string | null }>).map((row) => {
    if (row.sourceId !== undefined) return row as Income;
    const { source, ...rest } = row;
    let sourceId: string | null = null;
    if (source) {
      const key = nameKey(source);
      sourceId = byName.get(key) ?? null;
      if (!sourceId) {
        sourceId = stableId('income-source', source);
        byName.set(key, sourceId);
        newCategories.push({
          id: sourceId,
          name: source,
          icon: guessIncomeIcon(source),
          color: LEGACY_SOURCE_COLORS[source] ?? suggestedColor(order),
          order: order++,
          updatedAt: now,
          deleted: false,
        });
      }
    }
    return { ...rest, sourceId } as Income;
  });

  return { incomes: resolved, newCategories };
}

/**
 * A snapshot written by a pre-v4/v5 build (an older Drive backup, or a
 * backup file saved before these updates) has accounts with no `currency`
 * or `type`, and categories with `monthlyBudget` instead of `budgets` or no
 * `icon`. Normalized the same way the Dexie upgrades do it, so a stale
 * payload arriving via sync or restore can't leave a row missing a field
 * the current schema requires.
 */
function normalizeAccounts(accounts: unknown[], homeCurrency: string): Account[] {
  return (
    accounts as Array<
      Account & {
        currency?: string;
        type?: string;
        creditLimit?: Cents | null;
        statementDay?: number | null;
        paymentDueDay?: number | null;
      }
    >
  ).map((a) => ({
    ...a,
    currency: a.currency || homeCurrency,
    type: (a.type as Account['type']) || guessAccountType(a.name),
    creditLimit: a.creditLimit ?? null,
    statementDay: a.statementDay ?? null,
    paymentDueDay: a.paymentDueDay ?? null,
  }));
}

function normalizeCategories(categories: unknown[], homeCurrency: string): Category[] {
  return (categories as Array<Category & { monthlyBudget?: number; budgets?: Record<string, number>; icon?: string }>).map(
    (c) => {
      const budgets = c.budgets ?? (c.monthlyBudget && c.monthlyBudget > 0 ? { [homeCurrency]: c.monthlyBudget } : {});
      const { monthlyBudget: _monthlyBudget, ...rest } = c;
      return { ...rest, budgets, icon: c.icon || guessCategoryIcon(c.name) };
    },
  );
}

function normalizeIncomeCategories(categories: unknown[]): IncomeCategory[] {
  return (categories as Array<IncomeCategory & { icon?: string }>).map((c) => ({
    ...c,
    icon: c.icon || guessIncomeIcon(c.name),
  }));
}

function normalizeSavingsGoals(goals: unknown[]): SavingsGoal[] {
  return (goals as Array<SavingsGoal & { accountId?: string | null }>).map((g) => ({
    ...g,
    accountId: g.accountId ?? null,
  }));
}

/** Fills fields a loan row written by an earlier build of the loans feature may lack, with their "unknown" values. */
export function normalizeLoans(loans: unknown[]): Loan[] {
  return (loans as Array<Partial<Loan> & { id: string; accountId: string; updatedAt: number; deleted: boolean }>).map((l) => ({
    loanType: 'other',
    lender: '',
    origin: 'existing',
    approvedAmount: null,
    borrowedBefore: null,
    startDate: null,
    history: null,
    rateType: 'fixed',
    fixedUntil: null,
    benchmark: '',
    spread: null,
    reviewDate: null,
    resetDate: null,
    convention: 'monthly',
    termMonths: null,
    maturityDate: null,
    recurringId: null,
    defaultAccountId: null,
    categoryId: null,
    status: 'active',
    tracking: 'estimate',
    accrued: null,
    notes: '',
    accountRef: '',
    reminderDays: 3,
    refinancedFrom: null,
    refinancedInto: null,
    dismissedMatches: [],
    order: 0,
    ...l,
  })) as Loan[];
}

/** Fills fields an asset row may lack. */
export function normalizeAssets(rows: unknown[]): InvestmentAsset[] {
  return (rows as Array<Partial<InvestmentAsset> & { id: string; name: string; updatedAt: number; deleted: boolean }>).map((a) => ({
    ticker: '',
    typeId: null,
    notes: '',
    status: 'active',
    ...a,
  })) as InvestmentAsset[];
}

/** Fills fields a platform row from an earlier build may lack. */
export function normalizePlatforms(rows: unknown[]): InvestmentPlatform[] {
  return (rows as Array<Partial<InvestmentPlatform> & { id: string; name: string; updatedAt: number; deleted: boolean }>).map((p) => ({
    accountName: '',
    currency: 'USD',
    platformType: 'other',
    icon: 'trending-up',
    color: '#4F6D8C',
    notes: '',
    status: 'active',
    accountId: null,
    categoryId: null,
    order: 0,
    ...p,
  })) as InvestmentPlatform[];
}

const TABLES = [
  'accounts',
  'categories',
  'incomeCategories',
  'expenses',
  'incomes',
  'transfers',
  'savingsGoals',
  'recurringEntries',
  'loans',
  'loanEvents',
  'investmentPlatforms',
  'investmentTypes',
  'investmentActivities',
  'investmentAssets',
  'settings',
] as const;

export async function mergeSnapshot(remote: Snapshot): Promise<void> {
  if (remote.schemaVersion > SCHEMA_VERSION) {
    throw new Error(
      'This backup was written by a newer version of the app. Update before syncing so nothing is lost.',
    );
  }
  const local = await buildSnapshot();
  const homeCurrency = local.settings.currency;
  const { incomes: remoteIncomes, newCategories } = normalizeIncomes(remote.incomes ?? [], local.incomeCategories);
  const remoteAccounts = normalizeAccounts(remote.accounts ?? [], homeCurrency);
  const remoteCategories = normalizeCategories(remote.categories ?? [], homeCurrency);
  const remoteIncomeCategories = normalizeIncomeCategories(remote.incomeCategories ?? []);

  const merged = {
    accounts: mergeRows(local.accounts, remoteAccounts),
    categories: mergeRows(local.categories, remoteCategories),
    incomeCategories: mergeRows([...local.incomeCategories, ...newCategories], remoteIncomeCategories),
    expenses: mergeRows(local.expenses, remote.expenses ?? []),
    incomes: mergeRows(local.incomes, remoteIncomes),
    transfers: mergeRows(local.transfers, remote.transfers ?? []),
    savingsGoals: mergeRows(local.savingsGoals, normalizeSavingsGoals(remote.savingsGoals ?? [])),
    recurringEntries: mergeRows(local.recurringEntries, remote.recurringEntries ?? []),
    // Absent from snapshots older than schema 10: an older device simply has no loan rows to contribute.
    loans: mergeRows(local.loans ?? [], normalizeLoans(remote.loans ?? [])),
    loanEvents: mergeRows(local.loanEvents ?? [], remote.loanEvents ?? []),
    // Absent from snapshots older than schema 11.
    investmentPlatforms: mergeRows(local.investmentPlatforms ?? [], normalizePlatforms(remote.investmentPlatforms ?? [])),
    investmentTypes: mergeRows(local.investmentTypes ?? [], remote.investmentTypes ?? []),
    investmentActivities: mergeRows(local.investmentActivities ?? [], remote.investmentActivities ?? []),
    // Absent from snapshots older than schema 12.
    investmentAssets: mergeRows(local.investmentAssets ?? [], normalizeAssets(remote.investmentAssets ?? [])),
  };
  // A device that seeded its defaults before its first sync brings
  // untouched copies of rows the user already has. Archive those copies
  // into the real rows instead of letting them show up as duplicates.
  const cleanup = retireSeededCopies(merged);

  await db.transaction('rw', TABLES.map((t) => db[t]), async () => {
    await db.accounts.bulkPut(overlay(merged.accounts, cleanup.accounts));
    await db.categories.bulkPut(overlay(merged.categories, cleanup.categories));
    await db.incomeCategories.bulkPut(overlay(merged.incomeCategories, cleanup.incomeCategories));
    await db.expenses.bulkPut(merged.expenses);
    await db.incomes.bulkPut(merged.incomes);
    await db.transfers.bulkPut(merged.transfers);
    await db.savingsGoals.bulkPut(merged.savingsGoals);
    await db.recurringEntries.bulkPut(merged.recurringEntries);
    await db.loans.bulkPut(merged.loans);
    await db.loanEvents.bulkPut(merged.loanEvents);
    await db.investmentPlatforms.bulkPut(merged.investmentPlatforms);
    await db.investmentTypes.bulkPut(merged.investmentTypes);
    await db.investmentActivities.bulkPut(merged.investmentActivities);
    await db.investmentAssets.bulkPut(merged.investmentAssets);
    if (remote.settings && remote.settings.updatedAt > local.settings.updatedAt) {
      await db.settings.put(remote.settings);
    }
  });
}

function overlay<T extends { id: string }>(rows: T[], changed: T[]): T[] {
  if (!changed.length) return rows;
  const byId = new Map(changed.map((r) => [r.id, r]));
  return rows.map((r) => byId.get(r.id) ?? r);
}

/**
 * Replace local data with a backup file's contents. Used by file import,
 * where the user chose to.
 *
 * This used to clear the tables and write the file's rows as they were.
 * With Drive sync on, that silently undid itself: the very next sync merged
 * every row the restore had "removed" straight back in from Drive (they
 * were still there, with newer timestamps than the file's), which is how a
 * restored Notion import ended up alongside the default categories it was
 * meant to replace. Now a restore is authoritative everywhere:
 *  - every row from the file is written with a fresh timestamp, so it wins
 *    over older copies on other devices, and
 *  - every row that existed here but isn't in the file is kept as a
 *    deletion marker (soft-deleted), so sync propagates the removal instead
 *    of resurrecting it.
 */
export async function replaceWithSnapshot(snap: Snapshot): Promise<void> {
  const problem = snapshotProblem(snap);
  if (problem) throw new Error(problem);
  const homeCurrency = snap.settings?.currency ?? DEFAULT_SETTINGS.currency;
  const { incomes, newCategories } = normalizeIncomes(snap.incomes ?? [], snap.incomeCategories ?? []);
  const incoming: Record<(typeof TABLES)[number], Array<{ id: string; updatedAt: number; deleted?: boolean }>> = {
    accounts: normalizeAccounts(snap.accounts ?? [], homeCurrency),
    categories: normalizeCategories(snap.categories ?? [], homeCurrency),
    incomeCategories: normalizeIncomeCategories([...(snap.incomeCategories ?? []), ...newCategories]),
    expenses: snap.expenses ?? [],
    incomes,
    transfers: snap.transfers ?? [],
    savingsGoals: normalizeSavingsGoals(snap.savingsGoals ?? []),
    recurringEntries: snap.recurringEntries ?? [],
    loans: normalizeLoans(snap.loans ?? []),
    loanEvents: snap.loanEvents ?? [],
    investmentPlatforms: normalizePlatforms(snap.investmentPlatforms ?? []),
    investmentTypes: snap.investmentTypes ?? [],
    investmentActivities: snap.investmentActivities ?? [],
    investmentAssets: normalizeAssets(snap.investmentAssets ?? []),
    settings: [],
  };
  const now = Date.now();
  await db.transaction('rw', TABLES.map((t) => db[t]), async () => {
    for (const t of TABLES) {
      if (t === 'settings') continue;
      const table = db[t] as unknown as { toArray: () => Promise<Array<{ id: string; deleted: boolean }>>; bulkPut: (rows: unknown[]) => Promise<unknown>; clear: () => Promise<void> };
      const existing = await table.toArray();
      const keep = new Set(incoming[t].map((r) => r.id));
      const tombstones = existing.filter((r) => !keep.has(r.id)).map((r) => ({ ...r, deleted: true, updatedAt: now }));
      await table.clear();
      await table.bulkPut([...incoming[t].map((r) => ({ ...r, updatedAt: now })), ...tombstones]);
    }
    await db.settings.put({ ...DEFAULT_SETTINGS, ...snap.settings, id: 'settings', updatedAt: now });
  });
}

export function isSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<Snapshot>;
  return typeof v.schemaVersion === 'number' && Array.isArray(v.expenses);
}

/**
 * Why a backup file can't be restored, or null when it can. Checked before
 * anything is written, so a bad file never leaves a half-restored ledger:
 * a newer app's backup (whose extra fields this version would drop), rows
 * without an id, and amounts or dates that aren't valid.
 */
export function snapshotProblem(snap: Snapshot): string | null {
  if (snap.schemaVersion > SCHEMA_VERSION) return 'This backup was made by a newer version of the app. Reload to update, then restore it. Nothing was changed.';
  const money = ['expenses', 'incomes', 'transfers', 'investmentActivities'] as const;
  const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  for (const t of [...money, 'accounts', 'categories', 'incomeCategories', 'savingsGoals', 'recurringEntries', 'loans', 'loanEvents', 'investmentPlatforms', 'investmentTypes', 'investmentAssets'] as const) {
    const rows = (snap as unknown as Record<string, unknown>)[t];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) return `The backup's ${t} aren’t a list. Nothing was changed.`;
    for (const r of rows as Array<Record<string, unknown>>) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id) return `A row in ${t} has no id. Nothing was changed.`;
      if ((money as readonly string[]).includes(t)) {
        if (!Number.isSafeInteger(r.amount)) return `A row in ${t} (${String(r.id).slice(0, 40)}) has an amount that isn’t a whole number of cents. Nothing was changed.`;
        if (!isDate(r.date)) return `A row in ${t} (${String(r.id).slice(0, 40)}) has an invalid date. Nothing was changed.`;
      }
    }
  }
  return null;
}
