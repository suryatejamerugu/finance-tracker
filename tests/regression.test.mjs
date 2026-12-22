// Deterministic financial regression fixtures. Every expected value below
// was worked out by hand from the rows in this file (see the comments next
// to each), NOT produced by running the code, so a change in the accounting
// engine that alters any figure fails here. All data is invented.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const sel = load(resolve(here, '../src/lib/selectors.ts'));
const money = load(resolve(here, '../src/lib/money.ts'));
const merge = load(resolve(here, '../src/lib/merge.ts'));
const cmp = load(resolve(here, '../src/lib/compare.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, type, initial = 0, extra = {}) =>
  row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const cat = (id, name, budget = 0, extra = {}) => row({ id, name, budgets: budget ? { USD: budget } : {}, icon: 'tag', color: '#111', order: 0, ...extra });
const src = (id, name, extra = {}) => row({ id, name, icon: 'tag', color: '#000', order: 0, ...extra });
const exp = (id, date, amount, categoryId, accountId, extra = {}) => row({ id, name: id, date, amount, categoryId, accountId, text: '', ...extra });
const inc = (id, date, amount, accountId, sourceId, extra = {}) => row({ id, name: id, date, amount, accountId, sourceId, ...extra });
const trf = (id, date, amount, from, to, extra = {}) => row({ id, name: id, date, amount, fromAccountId: from, toAccountId: to, ...extra });

const accounts = [
  account('checking', 'checking', 500000), // $5,000.00
  account('card', 'credit_card', 0, { creditLimit: 300000 }),
  account('savings', 'savings', 0),
  account('loan', 'loan', -1200000), // owes $12,000.00
  { ...account('hdfc', 'savings', 0), currency: 'INR' },
];
const categories = [
  cat('groc', 'Groceries', 40000),
  cat('dining', 'Dining', 20000),
  // An old "Groceries" that was deleted (not merged) before being recreated.
  cat('groc-old', 'groceries ', 0, { deleted: true }),
];
const incomeCategories = [src('salary', 'Salary'), src('refunds', 'Return / Refund Credits'), src('split', 'Splitwise'), src('limit', 'Credit Limit Increased')];

const expenses = [
  exp('e1', '2026-01-05', 12345, 'groc', 'checking'), // cash purchase $123.45
  exp('e2', '2026-01-10', 4567, 'dining', 'card'), // card purchase $45.67
  exp('e3', '2026-01-12', 1000, 'groc-old', 'card'), // card purchase on the deleted duplicate → Groceries
  exp('e4', '2026-02-28', 9999, 'groc', 'checking'), // last day of February
];
const incomes = [
  inc('i1', '2026-01-01', 300000, 'checking', 'salary'), // salary $3,000
  inc('i2', '2026-01-15', 2000, 'card', 'refunds', { refundOf: 'e2' }), // card refund of part of e2 → credits Dining
  inc('i3', '2026-01-25', 1500, 'checking', 'split', { categoryId: 'dining' }), // reimbursement → credits Dining
  inc('i4', '2026-01-02', 100000, 'card', 'limit', { kind: 'credit_limit' }), // limit change: never money
  inc('i5', '2026-01-01', 5000000, 'hdfc', 'salary'), // ₹50,000 salary, INR only
];
const transfers = [
  trf('t1', '2026-01-20', 50000, 'checking', 'savings'), // savings contribution $500
  trf('t2', '2026-01-31', 2000, 'checking', 'card'), // partial card payment $20
  trf('t3', '2026-02-03', 1567, 'checking', 'card'), // cross-month payment clears the card
  trf('t4', '2026-02-05', 30000, 'checking', 'loan', { kind: 'loan_repayment', interest: 5000 }), // $300 = $250 principal + $50 interest
];
const input = { accounts, categories, incomeCategories, expenses, incomes, transfers };
const mv = acc.buildMovements(input, 'USD');

/* ---------------------------- January, USD ---------------------------- */
const jan = acc.monthTotals(mv, '2026-01', 'USD');
eq('Jan income = salary only (refund, reimbursement, limit change excluded)', jan.income, 300000);
// 12345 + 4567 + 1000 − 2000 − 1500
eq('Jan net spending = purchases − refund − reimbursement', jan.spending, 14412);
eq('Jan income − spending', jan.net, 285588);
// salary 300000 + reimbursement 1500 (the card refund lands on the card, not cash)
eq('Jan cash in', jan.cashIn, 301500);
// cash purchase 12345 + card payment 2000 (savings transfer is cash → cash)
eq('Jan cash out', jan.cashOut, 14345);
eq('Jan net cash movement differs from income − spending', jan.netCash, 287155);
eq('Jan debt payments = partial card payment', jan.debtPayments, 2000);
eq('Jan savings contribution (not spending)', jan.savings, 50000);
eq('Jan credits = refund + reimbursement', jan.credits, 3500);

const bd = sel.spendingBreakdown(categories, mv, '2026-01', 'USD');
eq('Breakdown has one Groceries slice (deleted duplicate resolved)', bd.slices.map((s) => [s.id, s.value, s.credits]), [
  ['groc', 13345, 0],
  ['dining', 4567, 3500],
]);
eq('Breakdown gross, credits, net', [bd.gross, bd.credits, bd.net], [17912, 3500, 14412]);
eq('Breakdown net equals the Spending figure', bd.net, jan.spending);

const statuses = sel.categoryStatusesFrom(categories, mv, '2026-01', 'USD');
eq('Groceries budget usage includes the deleted duplicate', statuses.find((s) => s.category.id === 'groc').expenseThisMonth, 13345);
// dining: 4567 − 2000 − 1500
eq('Dining budget usage is net of its refund and reimbursement', statuses.find((s) => s.category.id === 'dining').expenseThisMonth, 1067);

/* ---------------------------- February, USD --------------------------- */
const feb = acc.monthTotals(mv, '2026-02', 'USD');
eq('Feb income', feb.income, 0);
// loan interest 5000 + groceries 9999; the card payment of January purchases is NOT spending
eq('Feb spending = loan interest + purchase, not the card payment', feb.spending, 14999);
eq('Feb debt payments = card payment + loan principal', feb.debtPayments, 1567 + 25000);
eq('Feb cash out', feb.cashOut, 1567 + 30000 + 9999);

/* ------------------------------ Balances ------------------------------ */
const bal = acc.accountBalances(accounts, mv);
// 500000 + 300000 − 12345 − 50000 − 2000 + 1500 − 1567 − 30000 − 9999
eq('Checking balance', bal.get('checking'), 695589);
// −4567 − 1000 + 2000 (refund) + 2000 + 1567 (payments); the limit change moves nothing
eq('Card balance is fully paid off', bal.get('card'), 0);
eq('Savings balance', bal.get('savings'), 50000);
eq('Loan balance falls by principal only', bal.get('loan'), -1175000);
eq('INR account holds the INR salary', bal.get('hdfc'), 5000000);

/* ------------------------------ Currency ------------------------------ */
eq('INR income is never mixed into USD', acc.monthTotals(mv, '2026-01', 'INR').income, 5000000);
eq('USD figures contain no INR amount', jan.income === 5300000, false);

/* ---------------------- Duplicate import / sync merge ------------------ */
const again = merge.mergeRows(expenses, expenses.map((e) => ({ ...e })));
eq('Importing the same rows twice keeps one copy each', again.length, expenses.length);
const edited = merge.mergeRows(expenses, [{ ...expenses[0], amount: 22345, updatedAt: 5 }]);
eq('A newer edit wins on merge', edited.find((e) => e.id === 'e1').amount, 22345);
const deleted = merge.mergeRows(expenses, [{ ...expenses[0], deleted: true, updatedAt: 6 }]);
const afterDelete = acc.monthTotals(acc.buildMovements({ ...input, expenses: deleted }, 'USD'), '2026-01', 'USD');
eq('A deleted transaction leaves the totals', afterDelete.spending, 14412 - 12345);

/* ------------------------------- Rounding ------------------------------ */
eq('Decimal input never drifts: 0.1 + 0.2', money.parseAmount('0.1') + money.parseAmount('0.2'), 30);
eq('Three-way split of $10.00 is stored to the cent', [333, 333, 334].reduce((a, b) => a + b), money.parseAmount('10'));
eq('Rounded half-cent input', money.parseAmount('1.005'), 101);

/* --------------------------- Month boundaries -------------------------- */
eq('Dec → Jan crosses the year', money.shiftMonth('2026-12', 1), '2027-01');
eq('Jan 31 belongs to January', acc.monthTotals(mv, '2026-01', 'USD').debtPayments, 2000);
eq('Feb 28 belongs to February', acc.monthTotals(mv, '2026-02', 'USD').spending, 14999);

/* --------------------- Month-over-month comparisons -------------------- */
eq('Normal change is a percentage', cmp.compareToPrevious(14999, 14412), { mode: 'percent', pct: 4, lessThanOne: false, diff: 587, dir: 'up' });
eq('Nothing last month → new, not a percentage', cmp.compareToPrevious(5000, 0).mode, 'new');
eq('Nothing either month → none', cmp.compareToPrevious(0, 0).mode, 'none');
eq('Negative previous (a deficit) → amount, not a backwards percentage', cmp.compareToPrevious(20000, -10000), { mode: 'amount', diff: 30000, dir: 'up' });
eq('Sign change → amount', cmp.compareToPrevious(-5000, 8000).mode, 'amount');
eq('Tiny base (under one unit) → amount', cmp.compareToPrevious(50000, 50).mode, 'amount');
eq('Change over 999% → amount', cmp.compareToPrevious(150000, 1000).mode, 'amount');
eq('A real change that rounds to 0% says <1%', cmp.compareToPrevious(100100, 100000), { mode: 'percent', pct: 0, lessThanOne: true, diff: 100, dir: 'up' });
eq('Drop to zero is −100%', cmp.compareToPrevious(0, 300000), { mode: 'percent', pct: 100, lessThanOne: false, diff: -300000, dir: 'down' });

/* --------------------------- Canonical aliases ------------------------- */
const aliases = acc.canonicalAliases([
  cat('a', 'Travel'),
  cat('b', 'travel', 0, { deleted: true }),
  cat('c', 'Fun', 0, { deleted: true }),
  cat('d', 'Gifts', 0, { deleted: true, mergedInto: 'a' }),
  cat('x', 'Home'),
  cat('y', 'home'),
  cat('z', 'HOME', 0, { deleted: true }),
]);
eq('Deleted same-name category resolves to the live one', aliases.get('b'), 'a');
eq('Deleted category with no live twin stays itself', aliases.has('c'), false);
eq('mergedInto always wins', aliases.get('d'), 'a');
eq('Ambiguous (two live twins) is never guessed', aliases.has('z'), false);


/* --------------------------- Amount parsing --------------------------- */
const pa = money.parseAmount;
eq('parse: Indian grouping and rupee sign', pa('₹1,23,456.78'), 12345678);
eq('parse: leading dot', pa('.5'), 50);
eq('parse: trailing dot', pa('12.'), 1200);
eq('parse: two dots is not a number', pa('1.2.3'), null);
eq('parse: lone minus', pa('-'), null);
eq('parse: negative', pa('-12.345'), -1235);
eq('parse: many decimals', pa('2.999'), 300);
eq('parse: huge but safe', pa('12345678901.23'), 1234567890123);
eq('parse: empty', pa(''), null);
/* ----------------------------- Monthly review ---------------------------- */
const review = load(resolve(here, '../src/lib/review.ts'));
const rin = { categories, incomeCategories, expenses, incomes, transfers, recurringEntries: [] };
const rj = review.buildMonthlyReview(rin, mv, '2026-01', 'USD', '2026-03-01');
eq('review: January is complete', [rj.complete, rj.daysElapsed, rj.daysInMonth], [true, 31, 31]);
eq('review: totals are the engine totals', [rj.totals.income, rj.totals.spending, rj.totals.netCash], [300000, 14412, 287155]);
eq('review: largest expense first', rj.largest.map((e) => e.id), ['e1', 'e2', 'e3']);
const obs = rj.observations.map((o) => review.renderObservation(o, (c) => (c / 100).toFixed(2)));
eq('review: credits observation', obs.includes('Refunds and credits reduced spending by 35.00.'), true);
eq('review: savings observation', obs.includes('You moved 500.00 to savings and investments.'), true);
eq('review: spending share', obs.includes('Spending was 5% of income.'), true);
eq('review: no invented category comparisons (nothing last month)', obs.some((o) => o.includes('than last month')), false);
const rf = review.buildMonthlyReview(rin, mv, '2026-02', 'USD', '2026-02-10');
eq('review: February in progress is not complete', [rf.complete, rf.daysElapsed], [false, 10]);
const fobs = rf.observations.map((o) => review.renderObservation(o, (c) => (c / 100).toFixed(2)));
eq('review: unfinished month never says "less than last month"', fobs.some((o) => o.includes('less')), false);
eq('review: unfinished month with no income says nothing about income', fobs.some((o) => o.includes('No income')), false);
const rfull = review.buildMonthlyReview(rin, mv, '2026-02', 'USD', '2026-03-05');
const ffull = rfull.observations.map((o) => review.renderObservation(o, (c) => (c / 100).toFixed(2)));
eq('review: complete February notes missing income', ffull.includes('No income was recorded this month.'), true);
// Groceries: Jan 13345, Feb 9999 → 33.46 less
eq('review: category change once the month is complete', ffull.includes('You spent 33.46 less on Groceries than last month.'), true);
const withUncat = review.buildMonthlyReview({ ...rin, expenses: [...expenses, exp('u1', '2026-01-09', 500, null, 'checking'), exp('u2', '2026-01-10', 700, null, 'checking')] },
  acc.buildMovements({ ...input, expenses: [...expenses, exp('u1', '2026-01-09', 500, null, 'checking'), exp('u2', '2026-01-10', 700, null, 'checking')] }, 'USD'), '2026-01', 'USD', '2026-03-01');
eq('review: uncategorized listed and counted in words', [withUncat.uncategorized.map((u) => u.id), withUncat.observations.some((o) => o.template === 'Two expenses have no category.')], [['u1', 'u2'], true]);
const refundAsIncome = review.buildMonthlyReview({ ...rin, incomes: [...incomes, inc('amz', '2026-01-18', 2599, 'checking', 'salary', { name: 'Amazon refund' })] },
  acc.buildMovements({ ...input, incomes: [...incomes, inc('amz', '2026-01-18', 2599, 'checking', 'salary', { name: 'Amazon refund' })] }, 'USD'), '2026-01', 'USD', '2026-03-01');
eq('review: an "Amazon refund" counted as income is flagged, not changed', refundAsIncome.needsReview.map((r) => r.id), ['amz']);
eq('review: INR month is separate', review.buildMonthlyReview(rin, mv, '2026-01', 'INR', '2026-03-01').totals.income, 5000000);

/* ----------------------------- Reconciliation ---------------------------- */
const rec = load(resolve(here, '../src/lib/reconcile.ts'));
const card = accounts.find((a) => a.id === 'card');
const checking = accounts.find((a) => a.id === 'checking');
// Card on Jan 31: −45.67 −10.00 +20.00 refund +20.00 payment = −15.67 (owed 15.67).
eq('reconcile: card matches its statement', (({ recorded, actual, difference }) => [recorded, actual, difference])(rec.reconcile(card, mv, '2026-01-31', 1567)), [-1567, -1567, 0]);
// Card statement shows 0 owed: the Feb 3 payment of 15.67 is the reason.
const cardGap = rec.reconcile(card, mv, '2026-01-31', 0);
eq('reconcile: payment dated after the statement is flagged as the likely cause', cardGap.rows[0] && [cardGap.rows[0].id, cardGap.rows[0].hint], ['t3', 'matches-difference']);
// Checking on Jan 31: 5000 + 3000 − 123.45 + 15.00 − 500 − 20 = 7371.55
eq('reconcile: checking recorded balance on a date', rec.balanceAt(checking, mv, '2026-01-31'), 737155);
eq('reconcile: later rows are not in the balance', rec.balanceAt(checking, mv, '2026-01-04'), 800000);
const low = rec.reconcile(checking, mv, '2026-01-31', 736155);
eq('reconcile: statement lower → adjustment is money out', rec.adjustmentFor(low), { table: 'expenses', amount: 1000 });
const high = rec.reconcile(checking, mv, '2026-01-31', 738655);
eq('reconcile: statement higher → adjustment is money in', rec.adjustmentFor(high), { table: 'incomes', amount: 1500 });
eq('reconcile: a row equal to the gap is listed first', high.rows[0].id, 'i3');
eq('reconcile: no adjustment when balanced', rec.adjustmentFor(rec.reconcile(checking, mv, '2026-01-31', 737155)), null);
eq('reconcile: loans are entered as owed', rec.reconcile(accounts.find((a) => a.id === 'loan'), mv, '2026-01-31', 1200000).difference, 0);
eq('reconcile: last reconciliation bounds the review window', rec.reconcile({ ...checking, lastReconciled: { date: '2026-01-19', actual: 0, recorded: 0, at: 0 } }, mv, '2026-01-31', 0).from, '2026-01-20');
// A confirmed adjustment fixes the balance without touching income, spending or cash flow.
const adjInput = { ...input, incomes: [...incomes, inc('adj', '2026-01-31', 1500, 'checking', null, { kind: 'adjustment' })], expenses: [...expenses, exp('adj2', '2026-01-31', 700, null, 'card', { kind: 'adjustment' })] };
const adjMv = acc.buildMovements(adjInput, 'USD');
const adjJan = acc.monthTotals(adjMv, '2026-01', 'USD');
eq('adjustment: income, spending and cash flow unchanged', [adjJan.income, adjJan.spending, adjJan.cashIn, adjJan.cashOut, adjJan.netCash], [300000, 14412, 301500, 14345, 287155]);
const adjBal = acc.accountBalances(accounts, adjMv);
eq('adjustment: balances move by exactly the adjustment', [adjBal.get('checking'), adjBal.get('card')], [695589 + 1500, -700]);
const adjReview = review.buildMonthlyReview({ ...rin, ...adjInput }, adjMv, '2026-01', 'USD', '2026-03-01');
eq('adjustment: not listed as uncategorized or as a largest expense', [adjReview.uncategorized.length, adjReview.largest.some((e) => e.id === 'adj2')], [0, false]);

/* --------------------------------- Search -------------------------------- */
const search = load(resolve(here, '../src/lib/search.ts'));
const sdata = { accounts, categories, incomeCategories, expenses: [...expenses, exp('note', '2026-01-09', 2500, 'dining', 'card', { name: 'Dinner', text: 'birthday for Sam' })], incomes, transfers, recurringEntries: [], savingsGoals: [], homeCurrency: 'USD' };
const open = search.searchAll(sdata, 'dinner', false);
eq('search: finds a transaction with its amount', open.transaction.map((h) => [h.id, h.amount]), [['note', 2500]]);
eq('search: notes are searchable when balances are visible', search.searchAll(sdata, 'birthday', false).transaction.map((h) => h.id), ['note']);
const hid = search.searchAll(sdata, 'dinner', true);
eq('search (privacy): no amounts', hid.transaction.map((h) => h.amount), [null]);
eq('search (privacy): notes are not searched', search.searchAll(sdata, 'birthday', true).transaction.length, 0);
eq('search (privacy): one character lists no transactions', search.searchAll(sdata, 'd', true).transaction.length, 0);
eq('search: deleted categories never appear', search.searchAll(sdata, 'groceries', false).category.map((h) => h.id), ['groc']);
eq('search: transfers match by account name', search.searchAll(sdata, 'checking savings', false).transaction.map((h) => h.id), ['t1']);
eq('search: matches word starts, not the middle of words', [search.searchAll({ ...sdata, expenses: [exp('par', '2026-01-03', 100, null, 'checking', { name: 'Gift for parents' }), exp('rnt', '2026-01-04', 100, null, 'checking', { name: 'Rental car' })] }, 'rent', false).transaction.map((h) => h.id)], [['rnt']]);
eq('search: newest first', search.searchAll(sdata, 'checking', false, 3).transaction.map((h) => h.date), ['2026-02-28', '2026-02-05', '2026-02-03']);
// Performance change: only the newest N matches are kept while scanning. Rows
// arrive in any order, so the result must still be the N newest overall.
{
  const many = ['2026-03-09', '2026-01-02', '2026-05-30', '2026-02-14', '2026-05-01', '2025-12-31', '2026-04-18'].map((d, i) =>
    exp(`m${i}`, d, 100, null, 'checking', { name: `Market ${i}` }),
  );
  const r = search.searchAll({ ...sdata, expenses: many, incomes: [], transfers: [] }, 'market', false, 3).transaction.map((h) => h.date);
  eq('search: keeps the N newest matches regardless of row order', r, ['2026-05-30', '2026-05-01', '2026-04-18']);
  eq('search: limit 0 lists no transactions', search.searchAll({ ...sdata, expenses: many }, 'market', false, 0).transaction.length, 0);
  // Renaming a category is picked up even though the row object is unchanged.
  const row = exp('rc', '2026-01-03', 100, 'groc', 'checking', { name: 'Weekly shop' });
  const before = search.searchAll({ ...sdata, expenses: [row] }, 'produce', false).transaction.length;
  const renamed = sdata.categories.map((c) => (c.id === 'groc' ? { ...c, name: 'Produce' } : c));
  const after = search.searchAll({ ...sdata, categories: renamed, expenses: [row] }, 'produce', false).transaction.length;
  eq('search: a renamed category is searchable right away', [before, after], [0, 1]);
}

process.exitCode = done();
