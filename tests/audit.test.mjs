// Regression tests for defects confirmed in the production-readiness audit.
// Each block names the defect it guards against. All data is invented.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const sel = load(resolve(here, '../src/lib/selectors.ts'));
const inv = load(resolve(here, '../src/lib/investments.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const chk = row({ id: 'chk', name: 'Checking', type: 'checking', initialAmount: 0, currency: 'USD', order: 0 });
const cat = (id, name, extra = {}) => row({ id, name, budgets: { USD: 10000 }, icon: 't', color: '#123', order: 0, ...extra });
const exp = (id, categoryId, amount = 1000, date = '2026-12-02') => row({ id, name: id, date, amount, categoryId, accountId: 'chk', text: '' });
const breakdown = (cats, expenses) => {
  const mv = acc.buildMovements({ accounts: [chk], categories: cats, incomeCategories: [], expenses, incomes: [], transfers: [] }, 'USD');
  return { b: sel.spendingBreakdown(cats, mv, '2026-12', 'USD'), st: sel.categoryStatusesFrom(cats, mv, '2026-12', 'USD') };
};

// AUD-01: a category merged into a copy that was later archived showed as a
// second slice with the same name, and its spending was missing from the live budget.
{
  const cats = [cat('a', 'Entertainment/Shopping'), cat('b', 'Ent', { deleted: true, mergedInto: 'x' }), cat('x', 'Entertainment/Shopping', { deleted: true })];
  const { b, st } = breakdown(cats, [exp('ea', 'a'), exp('eb', 'b'), exp('ex', 'x')]);
  eq('AUD-01 merged-into-archived resolves to the live category: one slice', b.slices.map((s) => [s.id, s.value]), [['a', 3000]]);
  eq('AUD-01 budget usage includes it', st.find((s) => s.category.id === 'a').expenseThisMonth, 3000);
  eq('AUD-01 alias chain', [...acc.canonicalAliases(cats)].sort(), [['b', 'a'], ['x', 'a']]);
  const cyc = acc.canonicalAliases([cat('p', 'P', { deleted: true, mergedInto: 'q' }), cat('q', 'Q', { deleted: true, mergedInto: 'p' })]);
  eq('AUD-01 merge cycles stop instead of looping', cyc.size, 2);
}

// AUD-02: slices that still share a name are told apart.
{
  const { b } = breakdown([cat('a', 'Entertainment/Shopping'), cat('b', 'Entertainment/Shopping'), cat('d', 'Entertainment/Shopping', { deleted: true })], [exp('1', 'a'), exp('2', 'b'), exp('3', 'd')]);
  eq('AUD-02 duplicate and archived slices are labeled', b.slices.map((s) => s.name).sort(), ['Entertainment/Shopping (archived)', 'Entertainment/Shopping (duplicate)', 'Entertainment/Shopping (duplicate)']);
  const { b: one } = breakdown([cat('a', 'Groceries')], [exp('1', 'a')]);
  eq('AUD-02 a normal slice keeps its plain name', one.slices[0].name, 'Groceries');
  eq('AUD-02 breakdown gross equals the sum of slices', breakdown([cat('a', 'A'), cat('b', 'B')], [exp('1', 'a', 1234), exp('2', 'b', 99), exp('3', null, 1)]).b.gross, 1334);
}

// AUD-03: the Investment budget can read $0 while Investments shows money put in
// this month. Not a calculation error; the budget card now says why.
{
  const M = '2026-12-05';
  const platform = row({ id: 'cash', name: 'Cash App', accountName: '', currency: 'USD', accountId: null, status: 'active', order: 0 });
  const invcat = cat('invcat', 'Investment', { kind: 'savings' });
  const act = (id, o) => row({ id, platformId: 'cash', kind: 'invest', date: M, amount: 2000, currency: 'USD', fees: 0, note: '', ...o });
  const base = { categories: [invcat], expenses: [], investmentPlatforms: [platform], investmentTypes: [], settings: { investmentCategoryId: 'invcat' } };
  const notes = (acts, transfers = []) => {
    const data = { ...base, transfers, investmentActivities: acts };
    const mv = acc.buildMovements({ accounts: [chk], categories: [invcat], incomeCategories: [], expenses: [], incomes: [], transfers, investmentActivities: acts }, 'USD');
    const st = sel.categoryStatusesFrom([invcat], mv, '2026-12', 'USD');
    return { usage: st[0].expenseThisMonth, note: inv.investmentBudgetNotes(data, st, '2026-12', 'USD', (c) => (c / 100).toFixed(2)).get('invcat') ?? null };
  };
  const managed = notes([act('a', { funding: 'tracked', accountId: 'chk', managed: true, txTable: 'transfers', txId: 't' })], [row({ id: 't', name: 't', date: M, amount: 2000, fromAccountId: 'chk', toAccountId: null, kind: 'transfer', categoryId: 'invcat' })]);
  eq('AUD-03 app-created investment counts in the budget, no note', [managed.usage, managed.note], [2000, null]);
  const linked = notes([act('invlink_transfers_t', { txTable: 'transfers', txId: 't' })], [row({ id: 't', name: 't', date: M, amount: 2000, fromAccountId: 'chk', toAccountId: null, categoryId: null })]);
  eq('AUD-03 linked transfer keeps its classification: budget 0', linked.usage, 0);
  eq('AUD-03 and the card explains the difference', /20\.00 was recorded in Investments this month\. 20\.00 of it isn’t counted/.test(linked.note ?? ''), true);
  const untracked = notes([act('a', { funding: 'untracked' }), act('b', { historical: true, funding: 'tracked', accountId: 'chk', date: M })]);
  eq('AUD-03 untracked and past entries are explained too', /40\.00 was recorded.*40\.00 of it/.test(untracked.note ?? ''), true);
  const other = notes([act('a', { funding: 'untracked', currency: 'INR' })]);
  eq('AUD-03 other currencies are ignored', other.note, null);
}

// AUD-06: letters inside a number were stripped, so "1e9" saved as $19.00.
{
  const money = load(resolve(here, '../src/lib/money.ts'));
  eq('AUD-06 "1e9" is refused', money.parseAmount('1e9'), null);
  eq('AUD-06 "12o0" is refused', money.parseAmount('12o0'), null);
  eq('AUD-06 symbols and separators still parse', ['$1,234.56', '₹ 1,00,000', 'USD 12', '0.005'].map(money.parseAmount), [123456, 10000000, 1200, 1]);
  eq('AUD-06 beyond safe precision is refused, not rounded', money.parseAmount('99999999999999.99'), null);
}

// AUD-07: CSV exports ran names and notes as spreadsheet formulas.
{
  const { csvCell } = load(resolve(here, '../src/lib/csv.ts'));
  eq('AUD-07 formula is neutralized', ['=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(A1)', '\t=1'].map(csvCell), ['"\'=HYPERLINK(""http://x"",""y"")"', "'+1+1", "'-2+3", "'@SUM(A1)", "'\t=1"]);
  eq('AUD-07 amounts stay numeric', ['-12.50', '+3', '0.00', 'Coffee, beans', 'Line\nbreak'].map(csvCell), ['-12.50', '+3', '0.00', '"Coffee, beans"', '"Line\nbreak"']);
  const exp = load(resolve(here, '../src/lib/exportCsv.ts'));
  const csv = exp.ledgerToCsv([{ date: '2026-01-02', type: 'Expense', name: '=cmd|"/c calc"!A1', detail: '', account: '', note: '@x', amount: -1250, currency: 'USD', classification: 'Spending' }]);
  eq('AUD-07 ledger CSV row', csv.split('\n')[1], `2026-01-02,Expense,"'=cmd|""/c calc""!A1",,,'@x,-12.50,USD,Spending`);
}

process.exit(done() ? 1 : 0);
