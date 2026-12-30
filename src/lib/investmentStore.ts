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
 * - Changing only what an activity is about (its asset, a split, quantity)
 *   writes the activity alone: no transaction is created, rewritten or
 *   deleted, so no balance, budget or date can change.
 * - Moving records between platforms (reassign, merge, delete) changes
 *   which platform they belong to. Their transactions are left exactly as
 *   they are, so balances stay the same.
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
  ledgerDrift,
  ledgerSignature,
  linkDraftProblem,
  occurrenceActivityId,
  planLedger,
  BUILTIN_TYPE_IDS,
  type LinkDraft,
} from './investments';
import { cleanName } from './names';
import { ASSET_KINDS, cleanTicker, duplicateAsset, PURCHASE_KINDS, splitProblem, assetLabel, type AssetRef } from './investmentAssets';
import type {
  Cents,
  Expense,
  Income,
  InvestmentActivity,
  InvestmentActivityKind,
  InvestmentAsset,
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

/**
 * Deletes a platform with no recorded activity, after the user confirmed.
 * Any recurring schedule on it stops (Undo brings both back). A platform
 * with history can't be deleted: archive it, or move its records to another
 * platform first (reassignPlatform), so nothing recorded is ever lost.
 */
export async function deletePlatform(id: string): Promise<void> {
  await db.transaction('rw', [db.investmentPlatforms, db.investmentActivities, db.recurringEntries], async () => {
    const p = await db.investmentPlatforms.get(id);
    if (!p || p.deleted) return;
    const used = await db.investmentActivities.filter((a) => !a.deleted && (a.platformId === id || a.toPlatformId === id)).count();
    if (used) throw new Error(`This platform has ${used} investment ${used === 1 ? 'record' : 'records'}. Archive it, or move the records to another platform first.`);
    const now = Date.now();
    const undo: Array<{ table: Soft; previous: never }> = [{ table: 'investmentPlatforms', previous: p as never }];
    for (const e of await db.recurringEntries.filter((e) => !e.deleted && e.investment?.platformId === id).toArray()) {
      undo.push({ table: 'recurringEntries', previous: e as never });
      await db.recurringEntries.put({ ...e, deleted: true, updatedAt: now });
    }
    await db.investmentPlatforms.put({ ...p, deleted: true, updatedAt: now });
    recordUndoMany(undo, 'delete', `Deleted platform "${p.name}"`);
  });
}

/**
 * Moves every record on one platform to another platform in the same
 * currency: activities (including moves to or from it) and recurring
 * schedules. Optionally deletes the emptied platform (a merge, or a delete
 * after reassigning). Transactions are not touched, so no balance changes;
 * amounts never change because both platforms share a currency.
 */
export async function reassignPlatform(fromId: string, toId: string, opts: { deleteSource: boolean }): Promise<{ moved: number; recurring: number }> {
  return db.transaction('rw', [db.investmentPlatforms, db.investmentActivities, db.recurringEntries], async () => {
    const from = await db.investmentPlatforms.get(fromId);
    const to = await db.investmentPlatforms.get(toId);
    if (!from || from.deleted) throw new Error('That platform no longer exists.');
    if (!to || to.deleted) throw new Error('Choose the platform to move the records to.');
    if (to.id === from.id) throw new Error('Choose a different platform.');
    if (to.currency !== from.currency) throw new Error(`${to.name} is in ${to.currency}. Records in ${from.currency} can only move to a ${from.currency} platform.`);
    const acts = await db.investmentActivities.filter((a) => !a.deleted && (a.platformId === fromId || a.toPlatformId === fromId)).toArray();
    if (acts.some((a) => a.kind === 'move' && (a.toPlatformId === toId || a.platformId === toId))) throw new Error(`There are moves between ${from.name} and ${to.name}. Delete those first.`);
    const entries = await db.recurringEntries.filter((e) => !e.deleted && e.investment?.platformId === fromId).toArray();
    const now = Date.now();
    const undo: Array<{ table: Soft; previous: never }> = [];
    for (const a of acts) {
      undo.push({ table: 'investmentActivities', previous: a as never });
      await db.investmentActivities.put({ ...a, platformId: a.platformId === fromId ? toId : a.platformId, toPlatformId: a.toPlatformId === fromId ? toId : a.toPlatformId, updatedAt: now });
    }
    for (const e of entries) {
      undo.push({ table: 'recurringEntries', previous: e as never });
      await db.recurringEntries.put({ ...e, investment: { ...e.investment!, platformId: toId }, toAccountId: e.toAccountId === from.accountId ? (to.accountId ?? null) : e.toAccountId, icon: to.icon, color: to.color, updatedAt: now });
    }
    if (opts.deleteSource) {
      undo.unshift({ table: 'investmentPlatforms', previous: from as never });
      await db.investmentPlatforms.put({ ...from, deleted: true, updatedAt: now });
    }
    if (undo.length) recordUndoMany(undo, opts.deleteSource ? 'delete' : 'edit', opts.deleteSource ? `Merged ${from.name} into ${to.name}` : `Moved records to ${to.name}`);
    return { moved: acts.length, recurring: entries.length };
  });
}

/* --------------------------------- Assets --------------------------------- */

export interface AssetInput {
  name: string;
  ticker?: string;
  typeId?: string | null;
  notes?: string;
}

function duplicateMessage(dup: { asset: InvestmentAsset; by: 'name' | 'ticker' }): string {
  const label = assetLabel(dup.asset);
  return dup.by === 'ticker' ? `${dup.asset.ticker} is already used by ${label}${dup.asset.status === 'archived' ? ' (archived)' : ''}.` : `${label} already exists${dup.asset.status === 'archived' ? ', archived. Restore it instead' : ''}.`;
}

/** Adds an asset, or saves changes to one. Renaming keeps its id, so every record that uses it shows the new name. */
export async function saveAsset(input: AssetInput, id?: string): Promise<string> {
  const name = cleanName(input.name);
  if (!name) throw new Error('Give the asset a name.');
  const ticker = cleanTicker(input.ticker ?? '');
  return db.transaction('rw', db.investmentAssets, async () => {
    const all = await db.investmentAssets.toArray();
    const dup = duplicateAsset(all, name, ticker, input.typeId ?? null, id);
    if (dup) throw new Error(duplicateMessage(dup));
    const existing = id ? all.find((a) => a.id === id && !a.deleted) : undefined;
    if (id && !existing) throw new Error('That asset no longer exists.');
    if (existing) recordUndo('investmentAssets', existing.id, existing, 'edit');
    const row: InvestmentAsset = { ...(existing ?? { id: `asset_${uid()}`, status: 'active' as const }), name, ticker, typeId: input.typeId ?? null, notes: input.notes?.trim() ?? '', ...stamp() };
    await db.investmentAssets.put(row);
    return row.id;
  });
}

/** Resolves a chosen or new asset to an id inside a write transaction. A new name that matches an existing asset reuses it. */
async function resolveAssetRef(ref: AssetRef, typeId: string | null): Promise<string> {
  if ('id' in ref) {
    const a = await db.investmentAssets.get(ref.id);
    if (!a || a.deleted) throw new Error('That asset no longer exists. Choose it again.');
    return a.id;
  }
  const name = cleanName(ref.name);
  if (!name) throw new Error('Give the asset a name.');
  const ticker = cleanTicker(ref.ticker ?? '');
  const type = ref.typeId === undefined ? typeId : ref.typeId;
  const dup = duplicateAsset(await db.investmentAssets.toArray(), name, ticker, type);
  if (dup) return dup.asset.id;
  const row: InvestmentAsset = { id: `asset_${uid()}`, name, ticker, typeId: type, notes: '', status: 'active', ...stamp() };
  await db.investmentAssets.put(row);
  return row.id;
}

/** How many records use an asset (directly or as part of a split). */
async function assetUseCount(id: string): Promise<number> {
  return db.investmentActivities.filter((a) => !a.deleted && (a.assetId === id || !!a.allocations?.some((p) => p.assetId === id))).count();
}

export async function setAssetStatus(id: string, status: 'active' | 'archived'): Promise<void> {
  const a = await db.investmentAssets.get(id);
  if (!a || a.deleted) return;
  recordUndo('investmentAssets', id, a, 'edit');
  await db.investmentAssets.put({ ...a, status, updatedAt: Date.now() });
}

/** Deletes an asset no record uses. One with history can be archived or merged into another asset instead. */
export async function deleteAsset(id: string): Promise<void> {
  await db.transaction('rw', [db.investmentAssets, db.investmentActivities], async () => {
    const a = await db.investmentAssets.get(id);
    if (!a || a.deleted) return;
    const used = await assetUseCount(id);
    if (used) throw new Error(`${a.name} is used by ${used} ${used === 1 ? 'record' : 'records'}. Archive it, or merge it into another asset.`);
    recordUndo('investmentAssets', id, a, 'delete');
    await db.investmentAssets.put({ ...a, deleted: true, updatedAt: Date.now() });
  });
}

/**
 * Merges a duplicate asset into another: every record that names it, or has
 * it in a split, names the other asset instead (two parts for the same
 * asset become one). Amounts, dates and transactions don't change.
 */
export async function mergeAssets(fromId: string, toId: string): Promise<number> {
  return db.transaction('rw', [db.investmentAssets, db.investmentActivities], async () => {
    const from = await db.investmentAssets.get(fromId);
    const to = await db.investmentAssets.get(toId);
    if (!from || from.deleted) throw new Error('That asset no longer exists.');
    if (!to || to.deleted || to.id === from.id) throw new Error('Choose a different asset to merge into.');
    const acts = await db.investmentActivities.filter((a) => !a.deleted && (a.assetId === fromId || !!a.allocations?.some((p) => p.assetId === fromId))).toArray();
    const now = Date.now();
    const undo: Array<{ table: Soft; previous: never }> = [{ table: 'investmentAssets', previous: from as never }];
    for (const a of acts) {
      undo.push({ table: 'investmentActivities', previous: a as never });
      let next: InvestmentActivity = { ...a, updatedAt: now };
      if (a.assetId === fromId) next.assetId = toId;
      if (a.allocations?.length) {
        const sums = new Map<string, Cents>();
        for (const p of a.allocations) {
          const k = p.assetId === fromId ? toId : p.assetId;
          sums.set(k, (sums.get(k) ?? 0) + p.amount);
        }
        const parts = [...sums.entries()].map(([assetId, amount]) => ({ assetId, amount }));
        next = parts.length === 1 ? { ...next, assetId: parts[0].assetId, allocations: null } : { ...next, allocations: parts };
      }
      await db.investmentActivities.put(next);
    }
    await db.investmentAssets.put({ ...from, deleted: true, updatedAt: now });
    recordUndoMany(undo, 'delete', `Merged ${from.name} into ${to.name}`);
    return acts.length;
  });
}

export interface AssetAssignment {
  /** One asset, or null for none. Ignored when allocations are given. */
  assetRef: AssetRef | null;
  /** A split across several assets, adding up to the activity's amount. */
  allocations?: Array<{ asset: AssetRef; amount: Cents }> | null;
}

/** Resolves an assignment to the fields stored on the activity. Throws when a split doesn't add up. */
async function assignmentFields(kind: InvestmentActivityKind, amount: Cents, typeId: string | null, as: AssetAssignment): Promise<Pick<InvestmentActivity, 'assetId' | 'allocations'>> {
  if (as.allocations?.length) {
    if (!PURCHASE_KINDS.has(kind)) throw new Error('Only an investment or a purchase can be split across assets.');
    const ids: string[] = [];
    for (const p of as.allocations) ids.push(await resolveAssetRef(p.asset, typeId));
    const parts = as.allocations.map((p, i) => ({ key: ids[i], amount: p.amount }));
    const problem = splitProblem(amount, parts);
    if (problem) throw new Error(problem);
    return { assetId: null, allocations: parts.map((p) => ({ assetId: p.key, amount: p.amount })) };
  }
  if (as.assetRef && ASSET_KINDS.has(kind)) return { assetId: await resolveAssetRef(as.assetRef, typeId), allocations: null };
  return { assetId: null, allocations: null };
}

/**
 * Sets what an existing record bought, and nothing else: one asset, a split,
 * or none. Writes the investment record only. No transaction is created or
 * changed, and the amount, date, accounts and budget stay exactly as they were.
 */
export async function setActivityAssets(id: string, as: AssetAssignment): Promise<void> {
  await db.transaction('rw', [db.investmentActivities, db.investmentAssets], async () => {
    const a = await db.investmentActivities.get(id);
    if (!a || a.deleted) throw new Error('That investment no longer exists.');
    const fields = await assignmentFields(a.kind, a.amount, a.typeId, as);
    recordUndo('investmentActivities', id, a, 'edit');
    await db.investmentActivities.put({ ...a, ...fields, asset: fields.assetId || fields.allocations ? '' : a.asset, updatedAt: Date.now() });
  });
}

/**
 * Corrects an investment record to match the transaction behind it, after
 * that transaction was edited in your history. Only the investment record
 * changes: the transaction, balances and budget already reflect it. Refused
 * unless the correction is a plain amount or date (no fees, conversion,
 * split or partial link to reconcile by hand).
 */
export async function matchRecordToTransaction(id: string): Promise<{ amount: Cents; date: ISODate }> {
  return db.transaction('rw', [db.investmentActivities, db.investmentPlatforms, db.accounts, db.expenses, db.incomes, db.transfers], async () => {
    const a = await db.investmentActivities.get(id);
    if (!a || a.deleted) throw new Error('That investment no longer exists.');
    const [investmentPlatforms, accounts, expenses, incomes, transfers] = await Promise.all([db.investmentPlatforms.toArray(), db.accounts.toArray(), db.expenses.toArray(), db.incomes.toArray(), db.transfers.toArray()]);
    const drift = ledgerDrift(a, { investmentPlatforms, accounts, expenses, incomes, transfers });
    if (!drift) throw new Error('This record already matches its transaction.');
    if (!drift.fixable) throw new Error('This one needs a look by hand: it has fees, a currency conversion, a split or a partial link. Edit the record instead.');
    const amount = drift.amountDiffers ? drift.txAmount : a.amount;
    if (!(amount > 0)) throw new Error('The transaction’s amount is not above zero.');
    recordUndo('investmentActivities', id, a, 'edit');
    await db.investmentActivities.put({ ...a, amount, date: drift.txDate, updatedAt: Date.now() });
    return { amount, date: drift.txDate };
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
  /** Free-text asset name. Kept only when no asset is chosen (records from before the asset list). */
  asset?: string;
  /** The asset: chosen, new, or null for none. Leave out to keep what an edited record has. */
  assetRef?: AssetRef | null;
  /** A split across assets. Leave out to keep what an edited record has. */
  allocations?: Array<{ asset: AssetRef; amount: Cents }> | null;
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

const TABLES = () => [db.investmentActivities, db.investmentAssets, db.investmentPlatforms, db.investmentTypes, db.accounts, db.categories, db.settings, db.transfers, db.expenses, db.incomes];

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

    // The asset: given in the input, or kept from the record being edited.
    const assigned = 'assetRef' in input || 'allocations' in input;
    const assetFields: Pick<InvestmentActivity, 'assetId' | 'allocations'> = assigned
      ? await assignmentFields(input.kind, input.amount, input.typeId ?? null, { assetRef: input.assetRef ?? null, allocations: input.allocations ?? null })
      : { assetId: existing?.assetId ?? null, allocations: existing?.allocations ?? null };
    if (assetFields.allocations?.length && assetFields.allocations.reduce((n, p) => n + p.amount, 0) !== input.amount) throw new Error('The split no longer adds up to the amount. Update the parts.');
    const assetText = assetFields.assetId || assetFields.allocations?.length ? '' : (input.asset ?? existing?.asset ?? '').trim();

    const base: InvestmentActivity = {
      ...(existing ?? {}),
      id: newId,
      kind: input.kind,
      platformId: platform.id,
      typeId: input.typeId ?? null,
      date: input.date,
      amount: input.amount,
      currency: platform.currency,
      asset: assetText,
      ...assetFields,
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

    // Only the asset, split, quantity or the like changed: the record alone is written. Its transactions stay as they are.
    if (existing && ledgerSignature(existing) === ledgerSignature(base)) {
      await db.investmentActivities.put({ ...base, txTable: existing.txTable ?? null, txId: existing.txId ?? null, managed: !!existing.managed, feeTxId: existing.feeTxId ?? null });
      if (undo.length) recordUndoMany(undo, 'edit');
      return { id: newId, status: 'saved' as const };
    }

    const assetName = await ledgerAssetName(base);
    const plan = planLedger({ ...base, asset: assetName }, platform, accounts, categoryId, toPlatform);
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

/** The asset name used in a created transaction's description ("Investment · Robinhood · Apple"). */
async function ledgerAssetName(a: InvestmentActivity): Promise<string> {
  if (a.assetId) return (await db.investmentAssets.get(a.assetId))?.name ?? '';
  if (a.allocations?.length) {
    const names = await Promise.all(a.allocations.map(async (p) => (await db.investmentAssets.get(p.assetId))?.name ?? ''));
    return names.length <= 2 ? names.filter(Boolean).join(' + ') : `${names.length} assets`;
  }
  return a.asset;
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
  await db.transaction('rw', [db.investmentActivities, db.investmentAssets, db.investmentPlatforms, db.accounts, db.expenses, db.transfers, db.incomes, db.loanEvents], async () => {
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
      const assetId = d.assetRef && ASSET_KINDS.has(d.kind) ? await resolveAssetRef(d.assetRef, d.typeId) : null;
      rows.push({
        ...(existing ?? {}),
        id,
        kind: d.kind,
        platformId,
        typeId: d.typeId,
        date: tx.date,
        amount: d.amount,
        currency: platform.currency,
        asset: assetId ? '' : d.asset.trim(),
        assetId,
        allocations: null,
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
  await db.transaction('rw', [db.investmentActivities, db.investmentAssets, db.investmentPlatforms, db.expenses, db.transfers, db.incomes], async () => {
    const a = await db.investmentActivities.get(id);
    if (!a || a.deleted || !a.txTable || !a.txId || a.managed) throw new Error('That link no longer exists.');
    const tx = await (db[a.txTable] as typeof db.expenses).get(a.txId);
    if (!tx) throw new Error('The linked transaction no longer exists.');
    const problem = linkDraftProblem({ ...d, table: a.txTable, id: a.txId }, tx.amount);
    if (problem) throw new Error(problem);
    const platform = d.platformId ? await db.investmentPlatforms.get(d.platformId) : await db.investmentPlatforms.get(a.platformId);
    if (!platform || platform.deleted) throw new Error('That platform no longer exists.');
    const assetId = d.assetRef === undefined ? (a.assetId ?? null) : d.assetRef && ASSET_KINDS.has(d.kind) ? await resolveAssetRef(d.assetRef, d.typeId) : null;
    recordUndo('investmentActivities', id, a, 'edit');
    await db.investmentActivities.put({
      ...a,
      platformId: platform.id,
      currency: platform.currency,
      kind: d.kind,
      amount: d.amount,
      allocated: d.allocated,
      typeId: d.typeId,
      assetId,
      allocations: d.assetRef === undefined && a.amount === d.amount ? (a.allocations ?? null) : null,
      asset: assetId ? '' : d.asset.trim() || (d.assetRef === undefined ? a.asset : ''),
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
