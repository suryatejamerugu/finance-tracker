/**
 * The database side of data repair: dry run, apply (always after a local
 * backup), and undo. All the decisions live in integrity.ts; this file only
 * reads and writes.
 */
import { buildSnapshot, db, getSettings, type RepairBackup } from './db';
import { uid } from './money';
import {
  applyRepairPlan,
  buildRepairPlan,
  type Dataset,
  type RepairDecisions,
  type RepairPlan,
} from './integrity';

export async function loadDataset(): Promise<Dataset> {
  const [accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries] = await Promise.all([
    db.accounts.toArray(),
    db.categories.toArray(),
    db.incomeCategories.toArray(),
    db.expenses.toArray(),
    db.incomes.toArray(),
    db.transfers.toArray(),
    db.recurringEntries.toArray(),
  ]);
  return { accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries };
}

/** Reads only. Builds the report of what a repair would do. */
export async function dryRun(): Promise<RepairPlan> {
  const [data, settings] = await Promise.all([loadDataset(), getSettings()]);
  return buildRepairPlan(data, settings.currency);
}

const TABLES = ['accounts', 'categories', 'incomeCategories', 'expenses', 'incomes', 'transfers', 'recurringEntries'] as const;

/**
 * Applies a plan with your decisions. Order of operations:
 *  1. a full snapshot is saved locally (repairBackups) — nothing is written before it exists;
 *  2. the plan is RE-BUILT from current data (so a change made since the
 *     dry run can't be overwritten by a stale plan), keeping only your
 *     decisions for items that still exist;
 *  3. the changed rows are written in one transaction.
 */
export async function applyRepair(decisions: RepairDecisions): Promise<{ backupId: string; log: string[]; writes: number }> {
  const [data, settings, snapshot] = await Promise.all([loadDataset(), getSettings(), buildSnapshot()]);
  const plan = buildRepairPlan(data, settings.currency);
  const changes = applyRepairPlan(data, plan, decisions);
  const writes = TABLES.reduce((t, k) => t + changes.writes[k].length, 0);
  const backup: RepairBackup = {
    id: `repair-${Date.now()}-${uid().slice(0, 6)}`,
    createdAt: Date.now(),
    label: `Before repair · ${writes} rows`,
    snapshot,
    createdIds: changes.createdIds,
    applied: false,
    log: changes.log,
  };
  await db.repairBackups.put(backup);
  if (writes === 0) return { backupId: backup.id, log: changes.log, writes };

  await db.transaction('rw', [...TABLES.map((t) => db[t]), db.repairBackups], async () => {
    for (const t of TABLES) {
      const rows = changes.writes[t] as unknown[];
      if (rows.length) await (db[t] as unknown as { bulkPut: (r: unknown[]) => Promise<unknown> }).bulkPut(rows);
    }
    await db.repairBackups.update(backup.id, { applied: true });
  });
  return { backupId: backup.id, log: changes.log, writes };
}

export async function listRepairBackups(): Promise<RepairBackup[]> {
  return (await db.repairBackups.orderBy('createdAt').reverse().toArray()).filter((b) => b.applied);
}

/**
 * Undoes a repair: every row as it was in the backup is written back with a
 * fresh timestamp (so it also wins on your other devices at the next sync),
 * and rows the repair created are archived. Anything you added AFTER the
 * repair is left exactly as it is.
 */
export async function undoRepair(backupId: string): Promise<void> {
  const backup = await db.repairBackups.get(backupId);
  if (!backup) throw new Error('That backup no longer exists on this device.');
  const now = Date.now();
  const snap = backup.snapshot;
  await db.transaction('rw', [...TABLES.map((t) => db[t]), db.repairBackups], async () => {
    for (const t of TABLES) {
      const rows = ((snap as unknown as Record<string, Array<{ updatedAt: number }>>)[t] ?? []).map((r) => ({ ...r, updatedAt: now }));
      if (rows.length) await (db[t] as unknown as { bulkPut: (r: unknown[]) => Promise<unknown> }).bulkPut(rows);
    }
    for (const ref of backup.createdIds) {
      const [table, id] = ref.split(':');
      const tbl = db[table as (typeof TABLES)[number]] as unknown as {
        get: (id: string) => Promise<{ deleted: boolean } | undefined>;
        put: (r: unknown) => Promise<unknown>;
      };
      const row = await tbl?.get(id);
      if (row) await tbl.put({ ...row, deleted: true, updatedAt: now });
    }
    await db.repairBackups.update(backupId, { applied: false, label: `${backup.label} · undone` });
  });
}

/** The backup as a downloadable file in the normal backup format (restorable from "Restore from a backup file"). */
export function backupFileBlob(backup: RepairBackup): Blob {
  return new Blob([JSON.stringify(backup.snapshot, null, 2)], { type: 'application/json' });
}
