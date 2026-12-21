#!/usr/bin/env node
/**
 * Convert a Notion Finance Tracker CSV export into a backup file.
 *
 *   node scripts/notion-import.mjs ./notion-export > backup.json
 *
 * Point it at the folder Notion produced. It finds the five databases by
 * filename — Expenses, Incomes, Transfers, Categories, Accounts — and links
 * them back together by title, because Notion's CSV export writes relations as
 * the related page's *title*, not its ID.
 *
 * Export from Notion with: ••• → Export → Markdown & CSV → Include subpages.
 * Then open the app and choose "Restore from a backup file".
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/* ---------------------------- Stable identities --------------------------- */
// Mirrors src/lib/names.ts (tests/integrity.test.mjs checks they agree).
// Every id this script writes is derived from the data itself, so importing
// the same export twice — or restoring it on two devices — produces the SAME
// rows instead of a second copy with fresh random ids. A category, source or
// account also gets the same id the app would give it, so an import never
// sits next to an equivalent default.

export function normalizeName(raw) {
  return (raw ?? '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameKey(raw) {
  return normalizeName(raw).toLocaleLowerCase('en-US').replace(/\s*([/&+,-])\s*/g, '$1');
}

export function hash64(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (h1 >>> 7), 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export const stableId = (table, name) => `${table}-${hash64(nameKey(name))}`;

/** Same content + same position among identical rows = same id, on every run. */
function rowIdFactory(table) {
  const seen = new Map();
  return (parts) => {
    const base = `${table}|${parts.join('|')}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${table}-${hash64(`${base}|${n}`)}`;
  };
}

/* ------------------------------- CSV parsing ------------------------------ */

/** RFC 4180. Notion quotes any field containing a comma. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Turn a CSV into objects keyed by lowercased header. */
function readTable(path) {
  const rows = parseCsv(readFileSync(path, 'utf8'));
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => (obj[h] = (r[i] ?? '').trim()));
    return obj;
  });
}

/**
 * Notion's "Markdown & CSV" export (with Include subpages on) writes a relation
 * cell as `Title (relative/path/to/page.md)` rather than a bare title. Left
 * alone, that whole string becomes the name and every account and category gets
 * silently duplicated — one clean record from its own table, one path-suffixed
 * record from the relation cells — which splits balances in half.
 */
function relationTitle(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/\s*\([^()]*\.md\)/g, '')
    .trim();
}

const pick = (obj, ...names) => {
  for (const n of names) {
    const key = n.toLowerCase();
    if (obj[key] !== undefined && obj[key] !== '') return obj[key];
  }
  return '';
};

/* ------------------------------- Conversion ------------------------------- */

/** "$1,234.56", "(45.00)" and bare numbers all land as integer cents. */
function toCents(raw) {
  if (!raw) return 0;
  let s = String(raw).trim();
  let negative = s.startsWith('(') && s.endsWith(')');
  if (negative) s = s.slice(1, -1);
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  }
  s = s.replace(/[^0-9.]/g, '');
  if (!s) return 0;
  const value = Number(s);
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) * (negative ? -1 : 1);
}

/** Notion writes "September 3, 2026" or "2026-09-03" depending on format. */
function toISODate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const SOURCES = [
  'Salary',
  'Money Transfer',
  'Debt Repayment',
  'Credit Rewards',
  'Return / Refund Credits',
  'Dividend',
  'Credit Limit Increased',
  'Splitwise',
];

// Keep in sync with src/lib/colors.ts — this is a plain Node script and can't
// import that TS module directly. 16 colors rather than the original 11:
// with a real Notion category list (easily 12+ rows) the old palette cycled
// back around and gave two categories the exact same color.
const PALETTE = [
  '#5B4FE8', '#14B8A6', '#F59E0B', '#EC4899', '#22C55E', '#3B82F6',
  '#EF4444', '#A855F7', '#84CC16', '#06B6D4', '#F97316', '#E11D48',
  '#8B5CF6', '#10B981', '#D946EF', '#0EA5E9',
];

/* --------------------------------- Driver --------------------------------- */

const isCli = import.meta.url === `file://${process.argv[1]}`;
const args = isCli ? process.argv.slice(2) : [];
const dir = args.find((a) => !a.startsWith('--'));
if (isCli) main();

function main() {

/**
 * Rows with no Date are skipped by default. That is safe for expenses and
 * incomes, but NOT for transfers: Balance is a lifetime figure, so a dropped
 * transfer leaves both of its accounts wrong forever. `--undated=YYYY-MM-DD`
 * imports them on a stand-in date so the balances reconcile; fix the real dates
 * in the app afterwards.
 */
const undatedFlag = args.find((a) => a.startsWith('--undated='));
const UNDATED = undatedFlag ? undatedFlag.split('=')[1] : null;
if (UNDATED && !/^\d{4}-\d{2}-\d{2}$/.test(UNDATED)) {
  console.error('--undated needs a date like --undated=2026-01-01');
  process.exit(1);
}

if (!dir) {
  console.error('Usage: node scripts/notion-import.mjs <notion-export-folder> [--undated=YYYY-MM-DD] > backup.json');
  process.exit(1);
}

/** Notion names files like "Expenses 306de7d9....csv". Match on the prefix. */
function findCsv(root, name) {
  const hits = [];
  const walk = (p) => {
    for (const entry of readdirSync(p)) {
      const full = join(p, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.toLowerCase().endsWith('.csv') && entry.toLowerCase().startsWith(name)) {
        hits.push(full);
      }
    }
  };
  walk(root);
  // "Expenses.csv" beats "Expenses_all.csv"; shortest name is the main export.
  return hits.sort((a, b) => a.length - b.length)[0] ?? null;
}

const paths = {
  expenses: findCsv(dir, 'expenses'),
  incomes: findCsv(dir, 'incomes'),
  transfers: findCsv(dir, 'transfers'),
  categories: findCsv(dir, 'categories'),
  accounts: findCsv(dir, 'accounts'),
};

for (const [name, p] of Object.entries(paths)) {
  console.error(p ? `found ${name}: ${p}` : `no ${name}.csv found — that table will be empty`);
}
if (!paths.expenses && !paths.incomes) {
  console.error('\nNeither Expenses nor Incomes was found. Is this the right folder?');
  process.exit(1);
}

const now = Date.now();
const accounts = new Map(); // name -> record
const categories = new Map();
const incomeCategories = new Map();

/**
 * Look up or create an account, returning the RECORD (not just the id) so the
 * caller never has to re-derive the map key. Re-deriving it was the original
 * bug here: the key was stored one way and looked up another, so any name that
 * normalised differently came back undefined.
 *
 * No comma-splitting. Expense.Account, Income.Accounts and Expense.Category are
 * all single relations (limit 1) in this Notion schema, so a comma in a cell is
 * part of the name, not a separator.
 */
function upsertAccount(name) {
  const clean = normalizeName(name || '');
  if (!clean) return null;
  const key = nameKey(clean);
  if (!accounts.has(key)) {
    accounts.set(key, {
      id: stableId('account', clean),
      name: clean,
      initialAmount: 0,
      color: PALETTE[accounts.size % PALETTE.length],
      order: accounts.size,
      updatedAt: now,
      deleted: false,
    });
  }
  return accounts.get(key);
}

const accountId = (name) => upsertAccount(name)?.id ?? null;

function upsertCategory(name) {
  const clean = normalizeName(name || '');
  if (!clean) return null;
  const key = nameKey(clean);
  if (!categories.has(key)) {
    categories.set(key, {
      id: stableId('category', clean),
      name: clean,
      monthlyBudget: 0,
      color: PALETTE[categories.size % PALETTE.length],
      order: categories.size,
      updatedAt: now,
      deleted: false,
    });
  }
  return categories.get(key);
}

const categoryId = (name) => upsertCategory(name)?.id ?? null;

function upsertIncomeCategory(name) {
  const clean = normalizeName(name || '');
  if (!clean) return null;
  const key = nameKey(clean);
  if (!incomeCategories.has(key)) {
    incomeCategories.set(key, {
      id: stableId('income-source', clean),
      name: clean,
      color: PALETTE[incomeCategories.size % PALETTE.length],
      order: incomeCategories.size,
      updatedAt: now,
      deleted: false,
    });
  }
  return incomeCategories.get(key);
}

const incomeCategoryId = (name) => upsertIncomeCategory(name)?.id ?? null;

// Seed the starter income categories up front so their order/colors match the
// app's own defaults rather than whatever order Notion's rows happen to hit them in.
for (const s of SOURCES) upsertIncomeCategory(s);

// Seed the lookup tables first so budgets and initial amounts survive.
if (paths.categories) {
  for (const r of readTable(paths.categories)) {
    const record = upsertCategory(relationTitle(pick(r, 'category', 'name')));
    if (!record) continue;
    record.monthlyBudget = Math.abs(toCents(pick(r, 'monthly budget', 'budget')));
  }
}
if (paths.accounts) {
  for (const r of readTable(paths.accounts)) {
    const record = upsertAccount(relationTitle(pick(r, 'account', 'name')));
    if (!record) continue;
    record.initialAmount = toCents(pick(r, 'initial amount', 'initial'));
  }
}

const expenses = [];
const incomes = [];
const transfers = [];
const skipped = [];
const expenseId = rowIdFactory('expense');
const incomeId = rowIdFactory('income');
const transferId = rowIdFactory('transfer');

if (paths.expenses) {
  readTable(paths.expenses).forEach((r, i) => {
    const date = toISODate(pick(r, 'date')) ?? UNDATED;
    const amount = Math.abs(toCents(pick(r, 'amount')));
    if (!date || amount === 0) {
      skipped.push(`Expenses line ${i + 2}: ${!date ? 'unreadable date' : 'zero or unreadable amount'}`);
      return;
    }
    const name = pick(r, 'expense', 'name') || 'Expense';
    const cId = categoryId(relationTitle(pick(r, 'category')));
    const aId = accountId(relationTitle(pick(r, 'account')));
    const text = pick(r, 'text', 'note');
    expenses.push({
      id: expenseId([date, amount, nameKey(name), cId, aId, text]),
      name,
      amount,
      date,
      categoryId: cId,
      accountId: aId,
      text,
      updatedAt: now,
      deleted: false,
    });
  });
}

if (paths.incomes) {
  readTable(paths.incomes).forEach((r, i) => {
    const date = toISODate(pick(r, 'date')) ?? UNDATED;
    const amount = Math.abs(toCents(pick(r, 'amount')));
    if (!date || amount === 0) {
      skipped.push(`Incomes line ${i + 2}: ${!date ? 'unreadable date' : 'zero or unreadable amount'}`);
      return;
    }
    const raw = relationTitle(pick(r, 'source'));
    const matched = SOURCES.find((s) => nameKey(s) === nameKey(raw)) ?? raw;
    const name = pick(r, 'income', 'name') || 'Income';
    const aId = accountId(relationTitle(pick(r, 'accounts', 'account')));
    const sId = incomeCategoryId(matched);
    incomes.push({
      id: incomeId([date, amount, nameKey(name), aId, sId]),
      name,
      amount,
      date,
      accountId: aId,
      sourceId: sId,
      updatedAt: now,
      deleted: false,
    });
  });
}

if (paths.transfers) {
  readTable(paths.transfers).forEach((r, i) => {
    const date = toISODate(pick(r, 'date')) ?? UNDATED;
    const amount = Math.abs(toCents(pick(r, 'amount')));
    if (!date || amount === 0) {
      skipped.push(`Transfers line ${i + 2}: ${!date ? 'unreadable date' : 'zero or unreadable amount'}`);
      return;
    }
    const name = pick(r, 'transactions', 'name') || 'Transfer';
    const from = accountId(relationTitle(pick(r, 'from account', 'from')));
    const to = accountId(relationTitle(pick(r, 'to account', 'to')));
    transfers.push({
      id: transferId([date, amount, nameKey(name), from, to]),
      name,
      amount,
      date,
      fromAccountId: from,
      toAccountId: to,
      updatedAt: now,
      deleted: false,
    });
  });
}

process.stdout.write(
  JSON.stringify(
    {
      schemaVersion: 3,
      exportedAt: now,
      accounts: [...accounts.values()],
      categories: [...categories.values()],
      incomeCategories: [...incomeCategories.values()],
      expenses,
      incomes,
      transfers,
      settings: { id: 'settings', currency: 'USD', locale: 'en-US', updatedAt: now },
    },
    null,
    2,
  ),
);

console.error(
  `\n${expenses.length} expenses · ${incomes.length} incomes · ${transfers.length} transfers` +
    ` · ${categories.size} categories · ${accounts.size} accounts · ${incomeCategories.size} income categories`,
);
if (skipped.length) {
  console.error(`\nSkipped ${skipped.length} rows:`);
  for (const s of skipped.slice(0, 12)) console.error(`  ${s}`);
  if (skipped.length > 12) console.error(`  ...and ${skipped.length - 12} more`);

  const lostTransfers = skipped.filter((s) => s.startsWith('Transfers')).length;
  if (lostTransfers > 0 && !UNDATED) {
    console.error(
      `\n  WARNING: ${lostTransfers} skipped transfers means those account balances` +
        `\n  will NOT match Notion. Balance counts every transfer regardless of date.` +
        `\n  Either add the dates in Notion and re-export, or re-run with` +
        `\n  --undated=2026-01-01 to bring them in on a stand-in date.`,
    );
  }
}

// A name that appears only in relation cells and never in its own table usually
// means a spelling mismatch that would split one real account into two.
const orphanAccounts = [...accounts.values()].filter((a) => a.initialAmount === 0);
if (orphanAccounts.length > 0 && paths.accounts) {
  console.error(`\n${orphanAccounts.length} accounts have no Initial Amount — check for duplicates:`);
  for (const a of orphanAccounts.slice(0, 10)) console.error(`  ${JSON.stringify(a.name)}`);
}
console.error(
  '\nAll amounts imported as positive; direction comes from which table a row is in.' +
    '\nCheck a few account balances against Notion before you trust the totals.',
);
}
