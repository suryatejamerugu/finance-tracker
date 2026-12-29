/**
 * Writes for investments. Each action is one IndexedDB transaction, so it
 * lands whole or not at all.
 *
 * - An activity that moves a tracked account gets ordinary ledger rows
 *   (lib/investments.ts planLedger), written here with the activity and kept
 *   in step with it: editing the activity rewrites the same rows, deleting
 *   it deletes them. Balances change exactly once.
 * - Historical records never get ledger rows.
 * - Linking records an existing transaction against a platform. The
 *   transaction itself is never changed, and unlinking never deletes it.
 *   One transaction can be linked to one investment (stable link id), and
 *   never to an investment and a loan at the same time.
 */
import { db } from './db';
import { uid } from './money';
import { recordUndo, recordUndoMany, type Soft } from './undo';
import { linkId } from './accounting';
import { occurrenceRowId } from './recurrence';
import {
  categoryFor,
  defaultInvestmentCategory,
  duplicatePlatform,
  duplicateType,
  investmentLinkId,
  investmentTypeList,
  linkDraftProblem,
  occurrenceActivityId,
  planLedger,
  BUILTIN_TYPE_IDS,
  type LinkDraft,
} from './investments';
import { cleanName } from './names';
import type {
  Cents,
  Expense,
  Income,
  InvestmentActivity,
  InvestmentActivityKind,
  InvestmentFunding,
  InvestmentPlatform,
  InvestmentType,
  ISODate,
  PlatformType,
  RecurrenceFrequency,
  RecurringEntry,
  Transfer,
} from '../types';

const stamp = () => ({ updatedAt: Date.now(), deleted: false });

/* -------------------------------- Platforms ------------------------------- */

export interface PlatformInput {
  name: string;
  accountName?: string;
  currency: string;
  platformType: PlatformType;
  icon: string;
  color: string;
  notes?: string;
  accountId?: string | null;
  categoryId?: string | null;
}

export async function savePlatform(input: PlatformInput, id?: string): Promise<string> {
  const name = cleanName(input.name);
  if (!name) throw new Error('Give the platform a name.');
  const accountName = cleanName(input.accountName ?? '');
  return db.transaction('rw', [db.investmentPlatforms, db.accounts, db.investmentActivities], async () => {
    const all = await db.investmentPlatforms.toArray();
    const dup = duplicatePlatform(all, name, accountName, id);
    if (dup) throw new Error(`${dup.name}${dup.accountName ? ` (${dup.accountName})` : ''} is already a platform${dup.status === 'archived' ? ', archived. Restore it instead' : ''}.`);
    const account = input.accountId ? await db.accounts.get(input.accountId) : null;
    if (input.accountId && (!account || account.deleted)) throw new Error('That account no longer exists.');
    if (account && account.type === 'loan') throw new Error('Choose an investment, savings or bank account, not a loan.');
    if (account && all.some((p) => !p.deleted && p.id !== id && p.accountId === account.id)) throw new Error(`${account.name} already belongs to another platform.`);
    const currency = account?.currency ?? input.currency;
    const existing = id ? all.find((p) => p.id === id) : undefined;
    if (existing && existing.currency !== currency) {
      const used = await db.investmentActivities.where('platformId').equals(existing.id).filter((a) => !a.deleted).count();
      if (used) throw new Error(`This platform already has activity in ${existing.currency}. Add a separate platform for ${currency}.`);
    }
    if (existing) recordUndo('investmentPlatforms', existing.id, existing, 'edit');
    const row: InvestmentPlatform = {
      ...(existing ?? { id: uid(), status: 'active' as const, order: all.filter((p) => !p.deleted).length }),
      name,
      accountName,
      currency,
      platformType: input.platformType,
      icon: input.icon,
      color: input.color,
      notes: input.notes?.trim() ?? '',
      accountId: account?.id ?? null,
      categoryId: input.categoryId ?? null,
      ...stamp(),
    };
    await db.investmentPlatforms.put(row);
    return row.id;
  });
}

export async function setPlatformStatus(id: string, status: 'active' | 'archived'): Promise<void> {
  const p = await db.investmentPlatforms.get(id);
  if (!p) return;
  recordUndo('investmentPlatforms', id, p, 'edit');
  await db.investmentPlatforms.put({ ...p, status, updatedAt: Date.now() });
}

export async function reorderPlatforms(ids: string[]): Promise<void> {
  await db.transaction('rw', db.investmentPlatforms, async () => {
    const now = Date.now();
    for (const [i, id] of ids.entries()) {
      const p = await db.investmentPlatforms.get(id);
      if (p && p.order !== i) await db.investmentPlatforms.put({ ...p, order: i, updatedAt: now });
    }
  });
}

/** Removes a platform with no activity. A platform with history can only be archived, so nothing recorded is lost. */
export async function deletePlatform(id: string): Promise<void> {
  await db.transaction('rw', [db.investmentPlatforms, db.investmentActivities], async () => {
    const p = await db.investmentPlatforms.get(id);
    if (!p) return;
    const used = await db.investmentActivities.filter((a) => !a.deleted && (a.platformId === id || a.toPlatformId === id)).count();
    if (used) throw new Error('This platform has recorded activity. Archive it instead to keep the history.');
    recordUndo('investmentPlatforms', id, p, 'delete');
    await db.investmentPlatforms.put({ ...p, deleted: true, updatedAt: Date.now() });
  });
}

/* ---------------------------------- Types --------------------------------- */

export interface TypeInput {
  name: string;
  icon: string;
  color: string;
  categoryId?: string | null;
}

/** Adds a custom type, or saves changes to one (built-in types keep their id, so there is never a second copy). */
export async function saveType(input: TypeInput, id?: string): Promise<string> {
  const name = cleanName(input.name);
  if (!name) throw new Error('Give the type a name.');
  return db.transaction('rw', db.investmentTypes, async () => {
    const stored = await db.investmentTypes.toArray();
    const list = investmentTypeList(stored);
    const dup = duplicateType(list, name, id);
    if (dup) throw new Error(`“${dup.name}” already exists${dup.hidden ? ' (hidden). Show it again instead' : ''}.`);
    const existing = id ? stored.find((t) => t.id === id) : undefined;
    const resolved = id ? list.find((t) => t.id === id) : undefined;
    if (existing) recordUndo('investmentTypes', existing.id, existing, 'edit');
    const row: InvestmentType = {
      id: id ?? `invtype_${uid()}`,
      name,
      icon: input.icon,
      color: input.color,
      order: resolved?.order ?? list.length,
      categoryId: input.categoryId ?? null,
      hidden: existing?.hidden ?? false,
      ...stamp(),
    };
    await db.investmentTypes.put(row);
    return row.id;
  });
}

/** Built-in types are hidden rather than removed; a custom type can be removed when nothing uses it. */
export async function removeType(id: string): Promise<'hidden' | 'removed'> {
  return db.transaction('rw', [db.investmentTypes, db.investmentActivities, db.recurringEntries], async () => {
    const stored = await db.investmentTypes.toArray();
    const resolved = investmentTypeList(stored).find((t) => t.id === id);
    if (!resolved) return 'removed';
    const existing = stored.find((t) => t.id === id);
    const used = (await db.investmentActivities.filter((a) => !a.deleted && a.typeId === id).count()) + (await db.recurringEntries.filter((e) => !e.deleted && e.investment?.typeId === id).count());
    if (BUILTIN_TYPE_IDS.has(id) || used) {
      if (existing) recordUndo('investmentTypes', id, existing, 'edit');
      await db.investmentTypes.put({ id, name: resolved.name, icon: resolved.icon, color: resolved.color, order: resolved.order, categoryId: resolved.categoryId, hidden: true, ...stamp() });
      return 'hidden';
    }
    if (existing) {
      recordUndo('investmentTypes', id, existing, 'delete');
      await db.investmentTypes.put({ ...existing, deleted: true, updatedAt: Date.now() });
    }
    return 'removed';
  });
}

export async function showType(id: string): Promise<void> {
  const t = await db.investmentTypes.get(id);
  if (t) await db.investmentTypes.put({ ...t, hidden: false, updatedAt: Date.now() });
}

export async function reorderTypes(ids: string[]): Promise<void> {
  await db.transaction('rw', db.investmentTypes, async () => {
    const list = investmentTypeList(await db.investmentTypes.toArray());
    const now = Date.now();
    for (const [i, id] of ids.entries()) {
      const t = list.find((x) => x.id === id);
      if (!t || t.order === i) continue;
      const stored = await db.investmentTypes.get(id);
      await db.investmentTypes.put({ ...(stored ?? { id, name: t.name, icon: t.icon, color: t.color, categoryId: t.categoryId, hidden: t.hidden, deleted: false }), order: i, updatedAt: now });
    }
  });
}

/* -------------------------------- Activities ------------------------------ */

export interface ActivityInput {
  kind: InvestmentActivityKind;
  platformId: string;
  typeId?: string | null;
  date: ISODate;
  amount: Cents;
  asset?: string;
  quantity?: number | null;
  fees?: Cents | null;
  note?: string;
  reference?: string;
  funding?: InvestmentFunding | null;
  accountId?: string | null;
  contributor?: InvestmentActivity['contributor'];
  payer?: string;
  sourceAmount?: Cents | null;
  fxRate?: number | null;
  fxFee?: Cents | null;
  received?: Cents | null;
  toPlatformId?: string | null;
  direction?: 'in' | 'out' | null;
  sourceId?: string | null;
  /** A record of something that already happened, already in your balances: no account changes. */
  historical?: boolean;
  recurringId?: string | null;
  occurrence?: ISODate | null;
}

export type SaveResult = { id: string; status: 'saved' | 'already-logged' };

const TABLES = () => [db.investmentActivities, db.investmentPlatforms, db.investmentTypes, db.accounts, db.categories, db.settings, db.transfers, db.expenses, db.incomes];

function problemOf(input: ActivityInput, crossFunding: boolean, crossWithdrawal: boolean): string | null {
  if (!(input.amount > 0)) return 'Enter an amount greater than zero.';
  if (!input.date) return 'Choose a date.';
  if (input.fees != null && input.fees < 0) return 'Fees can’t be negative.';
  if (input.kind === 'move' && (!input.toPlatformId || input.toPlatformId === input.platformId)) return 'Choose the platform the money moved to.';
  if (!input.historical && crossFunding && !(input.sourceAmount && input.sourceAmount > 0)) return 'Enter how much left your account, in its currency.';
  if (!input.historical && crossWithdrawal && !(input.received && input.received > 0)) return 'Enter how much arrived in your account, in its currency.';
  if (input.kind === 'withdrawal' && (input.fees ?? 0) > input.amount) return 'Fees can’t be more than the amount withdrawn.';
  return null;
}

/**
 * Records a new activity, or saves changes to one. A created activity's
 * ledger rows are rewritten in place (same ids), so its old effect is
 * replaced, never added to. A linked activity's transaction is never touched.
 */
export async function saveActivity(input: ActivityInput, id?: string): Promise<SaveResult> {
  return db.transaction('rw', TABLES(), async () => {
    const platform = await db.investmentPlatforms.get(input.platformId);
    if (!platform || platform.deleted) throw new Error('That platform no longer exists.');
    const existing = id ? await db.investmentActivities.get(id) : undefined;
    if (id && (!existing || existing.deleted)) throw new Error('That investment no longer exists.');
    const accounts = await db.accounts.toArray();
    const own = input.accountId ? accounts.find((a) => a.id === input.accountId && !a.deleted) : null;
    if (input.accountId && !own) throw new Error('That account no longer exists.');
    const toPlatform = input.toPlatformId ? await db.investmentPlatforms.get(input.toPlatformId) : null;
    if (input.kind === 'move' && (!toPlatform || toPlatform.deleted)) throw new Error('Choose the platform the money moved to.');
    const linked = !!existing && !!existing.txTable && !existing.managed;
    const crossFunding = !linked && (input.kind === 'invest' || input.kind === 'deposit') && input.funding === 'tracked' && !!own && own.currency !== platform.currency;
    const crossWithdrawal = !linked && (input.kind === 'withdrawal' || input.kind === 'dividend') && !!own && own.currency !== platform.currency;
    const problem = problemOf(input, crossFunding, crossWithdrawal);
    if (problem) throw new Error(problem);
    if ((input.kind === 'invest' || input.kind === 'deposit') && input.funding === 'tracked' && !own && !input.historical && !linked) throw new Error('Choose the account the money came from.');

    const newId = id ?? (input.recurringId && input.occurrence ? occurrenceActivityId(input.recurringId, input.occurrence) : uid());
    if (!id) {
      const clash = await db.investmentActivities.get(newId);
      if (clash && !clash.deleted) return { id: newId, status: 'already-logged' as const };
    }

    const types = investmentTypeList(await db.investmentTypes.toArray());
    const settings = await db.settings.get('settings');
    const fallback = defaultInvestmentCategory(await db.categories.toArray(), { investmentCategoryId: settings?.investmentCategoryId ?? null });
    const categoryId = categoryFor(input.typeId ?? null, platform, types, fallback);

    const base: InvestmentActivity = {
      ...(existing ?? {}),
      id: newId,
      kind: input.kind,
      platformId: platform.id,
      typeId: input.typeId ?? null,
      date: input.date,
      amount: input.amount,
      currency: platform.currency,
      asset: input.asset?.trim() ?? '',
      quantity: input.quantity ?? null,
      fees: input.fees && input.fees > 0 ? input.fees : null,
      note: input.note?.trim() ?? '',
      reference: input.reference?.trim() || undefined,
      funding: input.funding ?? null,
      accountId: own?.id ?? null,
      contributor: input.contributor ?? null,
      payer: input.payer?.trim() || undefined,
      sourceAmount: crossFunding ? (input.sourceAmount ?? null) : null,
      sourceCurrency: crossFunding ? own!.currency : null,
      fxRate: input.fxRate ?? null,
      fxFee: crossFunding ? (input.fxFee ?? null) : null,
      received: crossWithdrawal || (input.kind === 'move' && input.received) ? (input.received ?? null) : null,
      toPlatformId: input.kind === 'move' ? (toPlatform?.id ?? null) : null,
      direction: input.kind === 'adjustment' ? (input.direction ?? 'in') : null,
      sourceId: input.kind === 'dividend' ? (input.sourceId ?? null) : null,
      historical: linked ? false : !!input.historical,
      recurringId: input.recurringId ?? existing?.recurringId ?? null,
      occurrence: input.occurrence ?? existing?.occurrence ?? null,
      ...stamp(),
    };

    const undo: Array<{ table: Soft; previous: never }> = [];
    if (existing) undo.push({ table: 'investmentActivities', previous: existing as never });

    if (linked) {
      // Linked: metadata only. The transaction keeps its own amount, date and accounts.
      await db.investmentActivities.put({ ...base, txTable: existing!.txTable, txId: existing!.txId, managed: false, feeTxId: null });
      if (undo.length) recordUndoMany(undo, 'edit');
      return { id: newId, status: 'saved' as const };
    }

    const plan = planLedger(base, platform, accounts, categoryId, toPlatform);
    const occurrenceTxId = base.recurringId && base.occurrence ? occurrenceRowId(base.recurringId, base.occurrence) : null;
    const now = Date.now();

    // The main row: a transfer, or an income (dividend), or the fee expense when that is all there is.
    const oldMain = existing?.managed && existing.txTable && existing.txId ? { table: existing.txTable, id: existing.txId } : null;
    const oldFee = existing?.managed ? (existing.feeTxId ?? null) : null;
    let main: { table: 'transfers' | 'incomes' | 'expenses'; id: string } | null = null;
    let feeId: string | null = null;

    const pick = (table: 'transfers' | 'incomes' | 'expenses') => (oldMain && oldMain.table === table ? oldMain.id : table === 'transfers' && occurrenceTxId ? occurrenceTxId : uid());
    const remember = async (table: 'transfers' | 'incomes' | 'expenses', rowId: string) => {
      const prev = await (db[table] as typeof db.transfers).get(rowId);
      if (prev) undo.push({ table, previous: prev as never });
    };

    if (plan.transfer) {
      const rowId = pick('transfers');
      await remember('transfers', rowId);
      const prev = await db.transfers.get(rowId);
      const row: Transfer = { ...(prev && !prev.deleted ? prev : {}), ...plan.transfer, id: rowId, updatedAt: now, deleted: false };
      await db.transfers.put(row);
      main = { table: 'transfers', id: rowId };
    } else if (plan.income) {
      const rowId = pick('incomes');
      await remember('incomes', rowId);
      const row: Income = { ...plan.income, id: rowId, updatedAt: now, deleted: false };
      await db.incomes.put(row);
      main = { table: 'incomes', id: rowId };
    }
    if (plan.fee) {
      const rowId = main ? (oldFee ?? (oldMain?.table === 'expenses' ? oldMain.id : uid())) : pick('expenses');
      await remember('expenses', rowId);
      const row: Expense = { ...plan.fee, id: rowId, updatedAt: now, deleted: false };
      await db.expenses.put(row);
      if (main) feeId = rowId;
      else main = { table: 'expenses', id: rowId };
    }
    // Rows the new plan no longer needs are deleted (their effect goes away with them).
    const keep = new Set([main && `${main.table}:${main.id}`, feeId && `expenses:${feeId}`].filter(Boolean) as string[]);
    for (const old of [oldMain, oldFee ? { table: 'expenses' as const, id: oldFee } : null]) {
      if (!old || keep.has(`${old.table}:${old.id}`)) continue;
      const prev = await (db[old.table] as typeof db.transfers).get(old.id);
      if (prev && !prev.deleted) {
        undo.push({ table: old.table, previous: prev as never });
        await (db[old.table] as typeof db.transfers).put({ ...prev, deleted: true, updatedAt: now });
      }
    }

    await db.investmentActivities.put({ ...base, txTable: main?.table ?? null, txId: main?.id ?? null, managed: !!main, feeTxId: feeId });
    if (undo.length) recordUndoMany(undo, 'edit');
    return { id: newId, status: 'saved' as const };
  });
}

/** Deletes an activity. Rows it created go with it (Undo brings both back); a linked transaction is kept as it is. */
export async function deleteActivity(id: string): Promise<void> {
  await db.transaction('rw', [db.investmentActivities, db.transfers, db.expenses, db.incomes], async () => {
    const a = await db.investmentActivities.get(id);
    if (!a || a.deleted) return;
    const now = Date.now();
    const undo: Array<{ table: Soft; previous: never }> = [{ table: 'investmentActivities', previous: a as never }];
    if (a.managed) {
      const rows: Array<{ table: 'transfers' | 'expenses' | 'incomes'; id: string }> = [];
      if (a.txTable && a.txId) rows.push({ table: a.txTable, id: a.txId });
      if (a.feeTxId) rows.push({ table: 'expenses', id: a.feeTxId });
      for (const r of rows) {
        const prev = await (db[r.table] as typeof db.transfers).get(r.id);
        if (prev && !prev.deleted) {
          undo.push({ table: r.table, previous: prev as never });
          await (db[r.table] as typeof db.transfers).put({ ...prev, deleted: true, updatedAt: now });
        }
      }
    }
    await db.investmentActivities.put({ ...a, deleted: true, updatedAt: now });
    recordUndoMany(undo, 'delete', a.managed ? 'Deleted investment and its transaction' : a.txTable ? 'Unlinked transaction' : 'Deleted investment');
  });
}

/* --------------------------------- Linking -------------------------------- */

/**
 * Links existing transactions to a platform, all or nothing. Each becomes an
 * investment activity with a stable id (one per transaction, on every
 * device). The transactions are not changed. Undo with unlinkBatch.
 */
export async function linkTransactions(platformId: string, drafts: LinkDraft[]): Promise<{ batch: string; linked: number }> {
  if (!drafts.length) throw new Error('Choose at least one transaction.');
  const batch = uid();
  await db.transaction('rw', [db.investmentActivities, db.investmentPlatforms, db.accounts, db.expenses, db.transfers, db.incomes, db.loanEvents], async () => {
    const platform = await db.investmentPlatforms.get(platformId);
    if (!platform || platform.deleted) throw new Error('That platform no longer exists.');
    const accounts = new Map((await db.accounts.toArray()).map((a) => [a.id, a]));
    const managed = new Set((await db.investmentActivities.toArray()).filter((a) => !a.deleted && a.managed).flatMap((a) => [`${a.txTable}:${a.txId}`, `expenses:${a.feeTxId}`]));
    const seen = new Set<string>();
    const rows: InvestmentActivity[] = [];
    for (const d of drafts) {
      const key = `${d.table}:${d.id}`;
      if (seen.has(key)) throw new Error('The same transaction is selected twice.');
      seen.add(key);
      const tx = await (db[d.table] as typeof db.expenses).get(d.id);
      if (!tx || tx.deleted) throw new Error('One of the transactions no longer exists. Refresh the list and try again.');
      const label = `“${tx.name}” on ${tx.date}`;
      if (managed.has(key)) throw new Error(`${label} was created by an investment already.`);
      const id = investmentLinkId(d.table, d.id);
      const existing = await db.investmentActivities.get(id);
      if (existing && !existing.deleted) throw new Error(`${label} is already linked to an investment.`);
      if (d.table !== 'incomes') {
        const loanLink = await db.loanEvents.get(linkId(d.table, d.id));
        if (loanLink && !loanLink.deleted) throw new Error(`${label} is linked to a loan. Unlink it there first.`);
      }
      if (d.table === 'expenses' && (tx as Expense).loanAccountId) throw new Error(`${label} is counted as a loan payment.`);
      if (d.table === 'transfers' && (tx as unknown as Transfer).reversed) throw new Error(`${label} is marked as reversed.`);
      const problem = linkDraftProblem(d, tx.amount);
      if (problem) throw new Error(`${label}: ${problem}`);
      let accountId: string | null = null;
      if (d.table === 'expenses') accountId = (tx as Expense).accountId;
      else if (d.table === 'incomes') accountId = (tx as unknown as Income).accountId;
      else {
        const t = tx as unknown as Transfer;
        accountId = d.kind === 'withdrawal' || d.kind === 'dividend' ? t.toAccountId : (t.fromAccountId ?? t.toAccountId);
        if (accountId && accounts.get(accountId)?.id === platform.accountId) accountId = d.kind === 'withdrawal' ? t.toAccountId : t.fromAccountId;
      }
      const spendingExpense = d.table === 'expenses';
      rows.push({
        ...(existing ?? {}),
        id,
        kind: d.kind,
        platformId,
        typeId: d.typeId,
        date: tx.date,
        amount: d.amount,
        currency: platform.currency,
        asset: d.asset.trim(),
        quantity: null,
        fees: null,
        note: '',
        funding: d.kind === 'contribution' ? 'third_party' : d.kind === 'invest' || d.kind === 'deposit' ? (accountId ? 'tracked' : 'untracked') : null,
        accountId: accountId && accounts.has(accountId) ? accountId : null,
        txTable: d.table,
        txId: d.id,
        managed: false,
        feeTxId: null,
        allocated: d.allocated,
        reclassify: spendingExpense && (d.kind === 'invest' || d.kind === 'deposit') ? d.reclassify : false,
        historical: false,
        batch,
        ...stamp(),
      });
    }
    await db.investmentActivities.bulkPut(rows);
  });
  return { batch, linked: drafts.length };
}

/** Changes how a linked transaction is recorded (kind, amount, type, whether it counts as investing). The transaction stays as it is. */
export async function updateLink(id: string, d: Omit<LinkDraft, 'table' | 'id'> & { platformId?: string }): Promise<void> {
  await db.transaction('rw', [db.investmentActivities, db.investmentPlatforms, db.expenses, db.transfers, db.incomes], async () => {
    const a = await db.investmentActivities.get(id);
    if (!a || a.deleted || !a.txTable || !a.txId || a.managed) throw new Error('That link no longer exists.');
    const tx = await (db[a.txTable] as typeof db.expenses).get(a.txId);
    if (!tx) throw new Error('The linked transaction no longer exists.');
    const problem = linkDraftProblem({ ...d, table: a.txTable, id: a.txId }, tx.amount);
    if (problem) throw new Error(problem);
    const platform = d.platformId ? await db.investmentPlatforms.get(d.platformId) : await db.investmentPlatforms.get(a.platformId);
    if (!platform || platform.deleted) throw new Error('That platform no longer exists.');
    recordUndo('investmentActivities', id, a, 'edit');
    await db.investmentActivities.put({
      ...a,
      platformId: platform.id,
      currency: platform.currency,
      kind: d.kind,
      amount: d.amount,
      allocated: d.allocated,
      typeId: d.typeId,
      asset: d.asset.trim(),
      reclassify: a.txTable === 'expenses' && (d.kind === 'invest' || d.kind === 'deposit') ? d.reclassify : false,
      updatedAt: Date.now(),
    });
  });
}

/** Undoes a bulk link: every link saved in that batch is removed. The transactions stay. */
export async function unlinkBatch(batch: string): Promise<number> {
  const rows = (await db.investmentActivities.toArray()).filter((a) => !a.deleted && !a.managed && a.batch === batch);
  const now = Date.now();
  await db.investmentActivities.bulkPut(rows.map((r) => ({ ...r, deleted: true, updatedAt: now })));
  return rows.length;
}

/* -------------------------------- Recurring ------------------------------- */

export interface RecurringInvestmentInput {
  platformId: string;
  typeId: string | null;
  amount: Cents;
  frequency: RecurrenceFrequency;
  intervalMonths?: number | null;
  /** The next (or first) due date. */
  nextDate: ISODate;
  funding: InvestmentFunding;
  /** Default funding account (tracked funding). */
  accountId: string | null;
  name?: string;
}

/** Creates or edits a recurring investment. It is a schedule only: nothing is recorded until each occurrence is logged. */
export async function saveRecurringInvestment(input: RecurringInvestmentInput, entryId?: string): Promise<string> {
  if (!(input.amount > 0)) throw new Error('Enter an amount greater than zero.');
  return db.transaction('rw', [db.recurringEntries, db.investmentPlatforms, db.accounts], async () => {
    const platform = await db.investmentPlatforms.get(input.platformId);
    if (!platform || platform.deleted) throw new Error('That platform no longer exists.');
    const account = input.accountId ? await db.accounts.get(input.accountId) : null;
    if (input.funding === 'tracked' && (!account || account.deleted)) throw new Error('Choose the account it is paid from.');
    const existing = entryId ? await db.recurringEntries.get(entryId) : undefined;
    if (existing) recordUndo('recurringEntries', existing.id, existing, 'edit');
    const day = Number(input.nextDate.slice(8, 10));
    // From an account in another currency, the amount is what leaves that account; the amount invested is entered when each one is logged.
    const cross = input.funding === 'tracked' && !!account && account.currency !== platform.currency;
    const entry: RecurringEntry = {
      ...(existing ?? { id: uid(), order: await db.recurringEntries.count(), skipped: [] }),
      name: input.name?.trim() || `Invest · ${platform.name}`,
      type: 'transfer',
      amount: input.amount,
      accountId: input.funding === 'tracked' ? account!.id : null,
      toAccountId: cross ? null : (platform.accountId ?? null),
      transferKind: 'transfer',
      categoryId: null,
      frequency: input.frequency,
      intervalMonths: input.frequency === 'every_n_months' ? (input.intervalMonths ?? 2) : null,
      monthOfYear: input.frequency === 'yearly' ? Number(input.nextDate.slice(5, 7)) : null,
      anchorDate: input.nextDate,
      dayOfMonth: day,
      icon: platform.icon,
      color: platform.color,
      investment: { platformId: platform.id, typeId: input.typeId, funding: input.funding },
      ...stamp(),
    };
    await db.recurringEntries.put(entry);
    return entry.id;
  });
}

/**
 * Logs one occurrence of a recurring investment. The activity's id comes from
 * (entry, due date), so logging the same occurrence twice, from a double
 * click or a second device, records it once.
 */
export async function logRecurringInvestment(entry: RecurringEntry, dueDate: ISODate, overrides: Partial<ActivityInput> = {}): Promise<SaveResult> {
  if (!entry.investment) throw new Error('This isn’t a recurring investment.');
  const id = occurrenceActivityId(entry.id, dueDate);
  const existing = await db.investmentActivities.get(id);
  if (existing && !existing.deleted) return { id, status: 'already-logged' };
  const txExisting = await db.transfers.get(occurrenceRowId(entry.id, dueDate));
  if (txExisting && !txExisting.deleted) return { id, status: 'already-logged' };
  const account = entry.accountId ? await db.accounts.get(entry.accountId) : null;
  const platform = await db.investmentPlatforms.get(entry.investment.platformId);
  const cross = entry.investment.funding === 'tracked' && !!account && !!platform && account.currency !== platform.currency;
  if (cross && overrides.amount == null) throw new Error(`Open the form to enter how much was invested in ${platform!.currency}.`);
  return saveActivity({
    kind: 'invest',
    ...(cross ? { sourceAmount: entry.amount } : {}),
    platformId: entry.investment.platformId,
    typeId: entry.investment.typeId,
    date: dueDate,
    amount: entry.amount,
    funding: entry.investment.funding,
    accountId: entry.investment.funding === 'tracked' ? entry.accountId : null,
    recurringId: entry.id,
    occurrence: dueDate,
    ...overrides,
  });
}

/** Sets the default budget category for investments. */
export async function setInvestmentCategory(categoryId: string | null): Promise<void> {
  const s = await db.settings.get('settings');
  if (s) await db.settings.put({ ...s, investmentCategoryId: categoryId, updatedAt: Date.now() });
}
