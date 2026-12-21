// Duplicate prevention, consolidation, orphan reconnection, transaction audit,
// sync merging and import idempotency. Every name and amount here is invented;
// the scenario mirrors the reported one (two "Health & Self Care" categories,
// $90.85 + $29.13, both with a $100 budget) without using any real data.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const names = load(resolve(here, '../src/lib/names.ts'));
const integ = load(resolve(here, '../src/lib/integrity.ts'));
const merge = load(resolve(here, '../src/lib/merge.ts'));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const sel = load(resolve(here, '../src/lib/selectors.ts'));
const notion = await import(pathToFileURL(resolve(here, '../scripts/notion-import.mjs')).href);
const { eq, done } = harness();

// --- Name normalization
eq('case and outer spaces', names.nameKey('  SALARY '), names.nameKey('Salary'));
eq('repeated whitespace', names.nameKey('Health  &   Self Care'), names.nameKey('Health & Self Care'));
eq('spacing around separators', names.nameKey('Dining Out / Coffee'), names.nameKey('Dining Out/Coffee'));
eq('unicode full-width and NBSP', names.nameKey('Ｓａｌａｒｙ\u00A0'), names.nameKey('Salary'));
eq('composed vs decomposed accents', names.nameKey('Cafe\u0301'), names.nameKey('Café'));
eq('curly vs straight apostrophe', names.nameKey('Kid\u2019s Stuff'), names.nameKey("Kid's Stuff"));
eq('similar but different names are NOT equal', names.nameKey('Dining') === names.nameKey('Dining Out'), false);
eq('"and" is not "&" (no guessing)', names.nameKey('Health and Self Care') === names.nameKey('Health & Self Care'), false);
eq('display form keeps capitalization', names.cleanName('  Health   & Self Care '), 'Health & Self Care');
eq('stable id is deterministic and name-equivalence based', names.stableId('category', 'groceries '), names.stableId('category', 'Groceries'));
eq('stable id differs by table (categories never merge with sources)', names.stableId('category', 'Splitwise') === names.stableId('income-source', 'Splitwise'), false);
eq('Notion importer uses the identical id scheme', notion.stableId('income-source', ' Credit  Rewards'), names.stableId('income-source', 'Credit Rewards'));
eq('Notion importer hash matches the app', notion.hash64('abc'), names.hash64('abc'));

// --- Fixture: what two devices that each seeded defaults before syncing look like
const row = (o) => ({ updatedAt: 1000, deleted: false, ...o });
const cat = (id, name, budget, order, extra = {}) => row({ id, name, budgets: budget ? { USD: budget } : {}, icon: 'tag', color: '#000', order, ...extra });
const src = (id, name, order, extra = {}) => row({ id, name, icon: 'tag', color: '#000', order, ...extra });
const exp = (id, date, amount, categoryId, accountId = 'card') => row({ id, name: id, date, amount, categoryId, accountId, text: '' });
const inc = (id, date, amount, accountId, sourceId, extra = {}) => row({ id, name: id, date, amount, accountId, sourceId, ...extra });
const account = (id, type, initial = 0) => row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: 500000, statementDay: null, paymentDueDay: null });

function fixture() {
  return {
    accounts: [account('checking', 'checking', 100000), account('card', 'credit_card'), account('savings', 'savings')],
    categories: [
      cat('laptop-health', 'Health & Self Care', 10000, 4),
      cat('phone-health', 'Health & Self Care', 10000, 15),
      cat('laptop-dining', 'Dining Out/Coffee', 5000, 5),
      cat('phone-dining', 'dining out / coffee', 7500, 16),
      cat('laptop-groc', 'Groceries', 30000, 2),
      cat('phone-groc', 'Groceries', 30000, 13, { deleted: true }), // removed by hand earlier
      cat('gone', 'Pet Care', 0, 20, { deleted: true }), // deleted, nothing equivalent left
      cat('dining', 'Dining', 0, 21), // similar name, different category
    ],
    incomeCategories: [
      src('l-salary', 'Salary', 0),
      src('p-salary', 'Salary', 8),
      src('l-limit', 'Credit Limit Increased', 6),
      src('p-limit', 'Credit Limit Increased', 14),
      src('l-mt', 'Money Transfer', 1),
      src('p-mt', 'Money Transfer', 9),
      src('l-split', 'Splitwise', 7),
    ],
    expenses: [
      exp('h1', '2026-12-03', 4085, 'laptop-health'),
      exp('h2', '2026-12-09', 5000, 'laptop-health'),
      exp('h3', '2026-12-12', 2913, 'phone-health'),
      exp('g1', '2026-12-04', 6210, 'laptop-groc'),
      exp('g2', '2026-12-06', 1500, 'phone-groc'), // orphaned on the deleted copy
      exp('p1', '2026-12-07', 900, 'gone'), // orphan with no evidence
      exp('d1', '2026-12-08', 1200, 'phone-dining'),
      exp('mv', '2026-12-10', 20000, 'dining', 'checking'), // "Move to savings" logged as an expense…
      { ...exp('dupA', '2026-12-11', 450, 'laptop-groc'), name: 'Bagels' },
      { ...exp('dupB', '2026-12-11', 450, 'laptop-groc'), name: 'Bagels' }, // identical copy
    ],
    incomes: [
      inc('pay', '2026-12-01', 300000, 'checking', 'p-salary'),
      inc('mvIn', '2026-12-10', 20000, 'savings', 'l-mt'), // …and its other half as income
      inc('lim', '2026-12-02', 200000, 'card', 'p-limit'),
    ],
    transfers: [],
    recurringEntries: [row({ id: 'r1', name: 'Gym', type: 'expense', amount: 3000, accountId: 'card', categoryId: 'phone-health', dayOfMonth: 5, icon: 'tag', color: '#000', order: 0 })],
  };
}

const data = fixture();
const plan = integ.buildRepairPlan(data, 'USD', 5000);
const group = (name, table = 'categories') => plan.groups.find((g) => g.table === table && names.nameKey(g.name) === names.nameKey(name));

// --- Detection
const health = group('Health & Self Care');
eq('detects the duplicate Health & Self Care pair', health.members.map((m) => m.id).sort(), ['laptop-health', 'phone-health']);
eq('canonical is the most-used copy', health.canonicalId, 'laptop-health');
eq('identical $100 budgets reconcile to $100, not $200', health.mergedBudgets, { USD: 10000 });
eq('Health copy A spending', health.members.find((m) => m.id === 'laptop-health').byMonth['USD 2026-12'], 9085);
eq('Health copy B spending', health.members.find((m) => m.id === 'phone-health').byMonth['USD 2026-12'], 2913);
eq('affected references counted (1 expense + 1 recurring)', [health.affected.expenses, health.affected.recurring], [1, 1]);
const dining = group('Dining Out/Coffee');
eq('case/spacing variant detected as the same category', dining.members.length, 2);
eq('conflicting budgets are flagged, not guessed', [dining.status, dining.budgetConflicts[0].values], ['needs-decision', [5000, 7500]]);
eq('similar-but-different "Dining" is left alone', plan.groups.some((g) => g.members.some((m) => m.id === 'dining')), false);
const groc = group('Groceries');
eq('deleted duplicate with history is reconnected, not resurrected', [groc.duplicateIds, groc.reconnectIds], [[], ['phone-groc']]);
eq('income source duplicates detected', ['Salary', 'Credit Limit Increased', 'Money Transfer'].every((n) => group(n, 'incomeCategories')), true);
eq('budget categories and income sources never grouped together', plan.groups.every((g) => g.members.every((m) => (g.table === 'categories' ? data.categories : data.incomeCategories).some((r) => r.id === m.id))), true);
const petOrphan = plan.orphans.find((o) => o.rowId === 'p1');
eq('orphan without evidence is reported unresolved', [petOrphan.reason, petOrphan.reconnectTo], ['deleted', null]);
eq('orphan with an equivalent live category is reconnectable', plan.orphans.find((o) => o.rowId === 'g2').reconnectTo, 'laptop-groc');

// --- Findings
const types = plan.findings.map((f) => f.type).sort();
eq('flags credit-limit income, the paired transfer and the duplicate row', types, ['credit-limit-as-income', 'paired-entries', 'possible-duplicate']);
const pair = plan.findings.find((f) => f.type === 'paired-entries');
eq('pair impact: spending drops by the transfer, balances unchanged', [pair.impact.spending, pair.impact.balances.length], [-20000, 0]);
eq('every finding needs approval', plan.findings.every((f) => f.requiresApproval), true);
const limitFinding = plan.findings.find((f) => f.type === 'credit-limit-as-income');
eq('credit-limit finding shows its balance impact', limitFinding.impact.balances[0].delta, -200000);

// --- Dry run does not change totals for consolidation
eq('consolidation alone changes no totals', JSON.stringify(plan.totals.USD.before), JSON.stringify(plan.totals.USD.after));
eq('report renders', integ.formatRepairReport(plan).includes('Health & Self Care'), true);

// --- Apply (no findings approved, Dining unresolved)
const before = acc.buildMovements(data, 'USD');
const applied = integ.applyRepairPlan(data, plan, { approvedFindings: new Set(), budgetChoices: {} }, 6000);
const after = acc.buildMovements(applied.data, 'USD');
const usage = acc.categoryUsage(after, '2026-12', 'USD');
eq('merged Health & Self Care spending = 90.85 + 29.13 = 119.98', usage.get('laptop-health'), 11998);
eq('reconnected Groceries usage includes the orphaned row', usage.get('laptop-groc'), 6210 + 1500 + 450 + 450);
eq('duplicate archived with a pointer, not deleted', applied.data.categories.find((c) => c.id === 'phone-health'), { ...data.categories[1], deleted: true, mergedInto: 'laptop-health', updatedAt: 6000 });
eq('unresolved Dining group left untouched', applied.data.categories.filter((c) => c.id.endsWith('dining') && c.id !== 'dining').map((c) => c.deleted), [false, false]);
const h3 = applied.data.expenses.find((e) => e.id === 'h3');
eq('transaction keeps date, amount, account, notes', [h3.date, h3.amount, h3.accountId, h3.text, h3.categoryId], ['2026-12-12', 2913, 'card', '', 'laptop-health']);
eq('recurring bill reference preserved', applied.data.recurringEntries[0].categoryId, 'laptop-health');
eq('income source reference moved to the canonical Salary', applied.data.incomes.find((i) => i.id === 'pay').sourceId, group('Salary', 'incomeCategories').canonicalId);
eq('balances identical before and after consolidation', JSON.stringify([...acc.accountBalances(data.accounts, before)]), JSON.stringify([...acc.accountBalances(data.accounts, after)]));
eq('income identical before and after consolidation', acc.totalsOf(before).income, acc.totalsOf(after).income);
eq('only changed rows are written', applied.writes.expenses.map((e) => e.id).sort(), ['g2', 'h3']);

// --- Idempotency
const again = integ.buildRepairPlan(applied.data, 'USD', 7000);
eq('re-running finds only the unresolved Dining group', again.groups.map((g) => names.nameKey(g.name)), [names.nameKey('Dining Out/Coffee')]);
const second = integ.applyRepairPlan(applied.data, again, { approvedFindings: new Set(), budgetChoices: {} }, 8000);
eq('re-applying writes nothing', Object.values(second.writes).reduce((t, r) => t + r.length, 0), 0);

// --- Resolving a conflict, approving findings
const decided = integ.applyRepairPlan(
  data,
  plan,
  { approvedFindings: new Set(plan.findings.map((f) => f.id)), budgetChoices: { [dining.key]: { USD: 7500 } } },
  9000,
);
eq('chosen budget kept for the conflicting group', decided.data.categories.find((c) => c.id === dining.canonicalId).budgets, { USD: 7500 });
const decidedMoves = acc.buildMovements(decided.data, 'USD');
const t = acc.totalsOf(decidedMoves);
eq('approved pair becomes one transfer (no spending, no income)', [t.spending, t.income], [4085 + 5000 + 2913 + 6210 + 1500 + 900 + 1200 + 450, 300000]);
eq('approved pair keeps both balances', JSON.stringify([...acc.accountBalances(data.accounts, decidedMoves)].filter(([id]) => id !== 'card')), JSON.stringify([...acc.accountBalances(data.accounts, before)].filter(([id]) => id !== 'card')));
eq('approved credit-limit change stops moving the card balance', acc.accountBalances(data.accounts, decidedMoves).get('card'), acc.accountBalances(data.accounts, before).get('card') - 200000 + 450);
eq('converted rows are archived with a pointer', decided.data.incomes.find((i) => i.id === 'mvIn').convertedTo.startsWith('transfer-'), true);
eq('created transfer id is deterministic', decided.createdIds.length, 1);
eq('everything approved: nothing left but review-only items', integ.buildRepairPlan(decided.data, 'USD').summary.findings, 0);

// --- Previously deleted categories are not resurrected by sync or seeding
{
  const seeded = { ...cat(names.stableId('category', 'Groceries'), 'Groceries', 30000, 2), updatedAt: 1 };
  const deletedOnOtherDevice = { ...seeded, deleted: true, updatedAt: 5000 };
  const merged = merge.mergeRows([seeded], [deletedOnOtherDevice]);
  eq('a deletion on another device beats a fresh seed', merged[0].deleted, true);
  const merged2 = merge.mergeRows([deletedOnOtherDevice], [seeded]);
  eq('…in either merge direction', merged2[0].deleted, true);
}

// --- Sync: a fresh device's untouched defaults next to real data
{
  const pristine = { ...cat(names.stableId('category', 'Health & Self Care'), 'Health & Self Care', 10000, 4), updatedAt: 1 };
  const real = cat('old-random-id', 'Health & Self Care', 10000, 4);
  const used = { ...cat(names.stableId('category', 'Groceries'), 'Groceries', 30000, 2), updatedAt: 1 };
  const realGroc = cat('old-groc', 'Groceries', 30000, 2);
  const result = merge.retireSeededCopies({
    accounts: [],
    categories: [pristine, real, used, realGroc],
    incomeCategories: [],
    expenses: [exp('x', '2026-12-01', 100, used.id)],
    incomes: [],
    transfers: [],
    recurringEntries: [],
  });
  eq('untouched seeded copy is archived into the real row', result.categories.map((c) => [c.id, c.deleted, c.mergedInto]), [[pristine.id, true, 'old-random-id']]);
  eq('a seeded row with history is never auto-merged', result.categories.some((c) => c.id === used.id), false);
}

// --- Repeated seeding / initialization / rollover produce the same ids
{
  const a = names.stableId('income-source', 'Return / Refund Credits');
  const b = names.stableId('income-source', 'return/refund credits');
  eq('repeated initialization yields one id per default', a, b);
  const merged = merge.mergeRows([src(a, 'Return / Refund Credits', 4)], [src(b, 'Return / Refund Credits', 4)]);
  eq('two devices seeding the same default sync to ONE row', merged.length, 1);
  // Month changes never create rows: statuses are derived per month from the same rows.
  const cats = [cat('c1', 'A', 100, 1), cat('c2', 'B', 100, 0)];
  const nov = sel.buildCategoryStatuses(cats, [], [], '2026-11', 'USD', 'USD').map((s) => s.category.id);
  const dec = sel.buildCategoryStatuses(cats, [], [], '2026-12', 'USD', 'USD').map((s) => s.category.id);
  eq('rollover between months creates nothing and keeps order', [nov, dec], [['c2', 'c1'], ['c2', 'c1']]);
}

// --- Synchronization conflict on a merged category
{
  const merged = { ...cat('dupe', 'X', 0, 3), deleted: true, mergedInto: 'keep', updatedAt: 9000 };
  const staleEdit = { ...cat('dupe', 'X', 0, 3), updatedAt: 8000 };
  eq('the newer merge wins over an older edit from another device', merge.mergeRows([staleEdit], [merged])[0].mergedInto, 'keep');
  // Another device, not yet synced, logs an expense against the archived id:
  const m = acc.buildMovements({ accounts: [], categories: [cat('keep', 'X', 100, 0), merged], incomeCategories: [], expenses: [exp('late', '2026-12-20', 700, 'dupe', null)], incomes: [], transfers: [] }, 'USD');
  eq('…and a late expense on the archived id still lands in the survivor', acc.categoryUsage(m, '2026-12', 'USD').get('keep'), 700);
}

// --- Persistent custom order
{
  const cats = [cat('c1', 'A', 0, 2), cat('c2', 'B', 0, 0), cat('c3', 'C', 0, 1), cat('c4', 'D', 0, 1, { deleted: true })];
  eq('budget cards follow the saved order', sel.buildCategoryStatuses(cats, [], [], '2026-12', 'USD', 'USD').map((s) => s.category.name), ['B', 'C', 'A']);
  eq('a deleted category does not disturb the remaining order', sel.buildCategoryStatuses(cats, [], [], '2027-01', 'USD', 'USD').length, 3);
}

// --- Repeated Notion imports
{
  const run = () => {
    const { execFileSync } = require('node:child_process');
    return JSON.parse(execFileSync('node', [resolve(here, '../scripts/notion-import.mjs'), resolve(here, 'fixtures/notion-export')], { stdio: ['ignore', 'pipe', 'ignore'] }));
  };
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const first = run();
  const secondRun = run();
  const ids = (s) => ['accounts', 'categories', 'incomeCategories', 'expenses', 'incomes', 'transfers'].map((k) => s[k].map((r) => r.id).sort().join());
  eq('importing the same export twice yields identical ids', ids(first), ids(secondRun));
  eq('case/spacing variants in the export collapse to one category', first.categories.filter((c) => names.nameKey(c.name) === names.nameKey('Health & Self Care')).length, 1);
  eq('imported category uses the app’s id for that name', first.categories.find((c) => c.name === 'Groceries').id, names.stableId('category', 'Groceries'));
  const mergedTwice = merge.mergeRows(first.expenses, secondRun.expenses);
  eq('a second import merged by sync adds no rows', mergedTwice.length, first.expenses.length);
  const importPlan = integ.buildRepairPlan({ ...first, recurringEntries: [], categories: first.categories.map((c) => ({ ...c, budgets: { USD: c.monthlyBudget } })) }, 'USD');
  eq('identical lines within one export are flagged for review, never auto-removed', importPlan.findings.filter((f) => f.type === 'possible-duplicate').length, 1);
}

{
  // Declining items: a skipped group and a declined reconnection leave every row untouched.
  const skipped = integ.applyRepairPlan(
    data,
    plan,
    {
      approvedFindings: new Set(),
      budgetChoices: {},
      skipGroups: new Set([health.key]),
      skipOrphans: new Set(plan.orphans.filter((o) => o.reconnectTo).map(integ.orphanKey)),
    },
    6000,
  );
  const healthIds = new Set(health.members.map((m) => m.id));
  eq('a skipped group writes none of its rows', skipped.writes.categories.filter((c) => healthIds.has(c.id)).length, 0);
  eq('a skipped group re-points none of its transactions', skipped.writes.expenses.filter((e) => healthIds.has(e.categoryId) && e.categoryId !== health.canonicalId).length, 0);
  const covered = new Set(plan.groups.flatMap((g) => g.reconnectIds));
  const declined = plan.orphans.filter((o) => o.reconnectTo && !covered.has(o.missingId)).map((o) => o.rowId);
  eq('declined reconnections stay as they were', skipped.data.expenses.filter((e) => declined.includes(e.id)).map((e) => e.categoryId).join(), data.expenses.filter((e) => declined.includes(e.id)).map((e) => e.categoryId).join());
  eq('other ready groups still merge', skipped.log.some((l) => l.includes('Groceries')), true);
}

{
  // The CLI dry run is read-only and reproduces the reported pattern on the anonymised backup.
  const { execFileSync } = await import('node:child_process');
  const { readFileSync } = await import('node:fs');
  const file = resolve(here, 'fixtures/anonymized-backup.json');
  const before = readFileSync(file, 'utf8');
  const md = execFileSync('node', [resolve(here, '../scripts/integrity-report.mjs'), file], { encoding: 'utf8' });
  eq('CLI report says nothing was changed', md.includes('Nothing has been changed'), true);
  eq('CLI report finds the split Health & Self Care ($90.85 + $29.13 = $119.98)', md.includes('After merge: 2026-12 $119.98'), true);
  eq('CLI report keeps one $100 budget, never $200', md.includes('Budget after merge: $100.00') && !md.includes('$200.00 budget'), true);
  eq('CLI report never prints negative zero', md.includes('-$0.00'), false);
  eq('CLI leaves the backup file untouched', readFileSync(file, 'utf8'), before);
}

process.exit(done() ? 1 : 0);
