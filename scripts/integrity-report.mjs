#!/usr/bin/env node
// Read-only dry run against a backup file — for checking a real backup on
// your own machine without opening the app:
//
//   node scripts/integrity-report.mjs path/to/finance-tracker-backup.json > dry-run.md
//
// It prints the same Markdown report as "Data health → Download report".
// It never writes to the backup, never touches the app's database, and makes
// no network requests. The report contains your own names and amounts, so
// keep it private.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from '../tests/_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/integrity-report.mjs <backup.json>');
  process.exit(2);
}
const snap = JSON.parse(readFileSync(file, 'utf8'));
for (const k of ['accounts', 'categories', 'incomeCategories', 'expenses', 'incomes', 'transfers']) {
  if (!Array.isArray(snap[k])) {
    console.error(`That doesn't look like a Finance Tracker backup (missing "${k}").`);
    process.exit(2);
  }
}
const integ = load(resolve(here, '../src/lib/integrity.ts'));
const data = {
  accounts: snap.accounts,
  categories: snap.categories,
  incomeCategories: snap.incomeCategories,
  expenses: snap.expenses,
  incomes: snap.incomes,
  transfers: snap.transfers,
  recurringEntries: snap.recurringEntries ?? [],
};
const plan = integ.buildRepairPlan(data, snap.settings?.currency ?? 'USD');
process.stdout.write(integ.formatRepairReport(plan) + '\n');
