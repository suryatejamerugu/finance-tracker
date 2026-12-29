import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
function load(path) {
  const src = readFileSync(path, 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  const req = (p) => p.startsWith('./') ? load(path.replace(/[^/]+$/, '') + p.slice(2) + '.ts') : createRequire(import.meta.url)(p);
  new Function('exports','require','module', out)(mod.exports, req, mod);
  return mod.exports;
}
const money = load(resolve(here, '../src/lib/money.ts'));
const sel = load(resolve(here, '../src/lib/selectors.ts'));

let pass = 0, fail = 0;
const eq = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok?'PASS':'FAIL'}  ${n}${ok?'':`\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
};

// --- money
eq('parseAmount "$1,234.56"', money.parseAmount('$1,234.56'), 123456);
eq('no float drift', money.parseAmount('0.1') + money.parseAmount('0.2'), 30);
eq('parseAmount garbage', money.parseAmount('abc'), null);
eq('formatBig', money.formatBig(124700), '$1,247.00');
eq('money is never rounded away, even for a "big" headline figure', money.formatBig(1298), '$12.98');
eq('formatMoney never drops cents', money.formatMoney(1298), '$12.98');
eq('shiftMonth across year', money.shiftMonth('2026-01', -1), '2025-12');

const row = (o) => ({ updatedAt: 0, deleted: false, ...o });
const cat = (id, name, budget, order) => row({ id, name, budgets: budget > 0 ? { USD: budget } : {}, color:'#000', order });
const acct = (id, name, initial, order) => row({ id, name, initialAmount: initial, currency: 'USD', color:'#000', order });
const exp = (id, date, amount, categoryId, accountId) => row({ id, date, amount, categoryId, accountId, name:'e', text:'' });
const inc = (id, date, amount, accountId, source) => row({ id, date, amount, accountId, source, name:'i' });
const trf = (id, date, amount, from, to) => row({ id, date, amount, fromAccountId: from, toAccountId: to, name:'t' });

const categories = [cat('c1','Health & Self Care',10000,0), cat('c2','Dining Out/Coffee',0,1), cat('c3','Groceries',30000,2)];
const accounts = [acct('a1','BofA Checking',50000,0), acct('a2','SoFi Savings',0,1)];
const expenses = [
  exp('e1','2026-09-02',10044,'c1','a1'),
  exp('e2','2026-09-03',8800,'c2','a1'),
  exp('e3','2026-09-01',25000,'c3','a1'),
  exp('e4','2026-08-14',9000,'c1','a1'),   // LAST month
  exp('e5','2026-09-07',5000,'c3','a1'),   // deleted below
];
expenses[4].deleted = true;
const incomes = [inc('i1','2026-09-01',203000,'a1','Salary'), inc('i2','2026-08-15',203000,'a1','Salary')];
const transfers = [trf('t1','2026-09-02',25000,'a1','a2')];

// --- Notion: Expense This Month / Last Month / Usage
const st = sel.buildCategoryStatuses(categories, expenses, accounts, '2026-09', 'USD', 'USD');
const by = Object.fromEntries(st.map(s => [s.category.name, s]));
eq('Expense This Month (Health)', by['Health & Self Care'].expenseThisMonth, 10044);
eq('Expense Last Month (Health)', by['Health & Self Care'].expenseLastMonth, 9000);
eq('Usage 100.44/100 > 1', by['Health & Self Care'].usage > 1, true);
eq('Usage rounds to 100%', Math.round(by['Health & Self Care'].usage*100), 100);
eq('Health flagged over', by['Health & Self Care'].state, 'over');
eq('Dining no budget = unbudgeted', by['Dining Out/Coffee'].state, 'unbudgeted');
eq('Usage is 0 when no budget', by['Dining Out/Coffee'].usage, 0);
eq('deleted expense excluded', by['Groceries'].expenseThisMonth, 25000);

// --- Notion Balance formula: Initial + Income - Expenses + In - Out
const acs = sel.buildAccountStatuses(accounts, expenses, incomes, transfers);
const byA = Object.fromEntries(acs.map(a => [a.account.name, a]));
eq('BofA total income (all time)', byA['BofA Checking'].totalIncome, 406000);
eq('BofA total expenses (all time)', byA['BofA Checking'].totalExpenses, 10044+8800+25000+9000);
eq('BofA transferOut', byA['BofA Checking'].transferOut, 25000);
eq('BofA transferIn', byA['BofA Checking'].transferIn, 0);
eq('BofA Balance formula', byA['BofA Checking'].balance, 50000 + 406000 - 52844 - 25000);
eq('SoFi receives the transfer', byA['SoFi Savings'].balance, 25000);
eq('Balance ignores selected month', byA['BofA Checking'].totalIncome, 406000);

// --- month summary
const sum = sel.monthSummary(st, expenses, incomes, accounts, '2026-09', 'USD', 'USD');
eq('income this month only', sum.income, 203000);
eq('spent this month only', sum.spent, 10044+8800+25000);
eq('budgeted', sum.budgeted, 40000);
eq('net = income - spent', sum.net, 203000 - 43844);
eq('overspent count', sum.overspent, 1);
eq('unbudgeted count', sum.unbudgeted, 1);
eq('spentPrev is last month only', sum.spentPrev, 9000);
eq('incomePrev is last month only', sum.incomePrev, 203000);

// --- stacked chart
const { data, series } = sel.stackedByMonth(expenses, '2026-09', 3, e => e.categoryId);
eq('3 month buckets', data.length, 3);
eq('last bucket is target month', data[2].month, '2026-09');
eq('every series present in every bucket', data.every(d => series.every(s => typeof d[s] === 'number')), true);
eq('Aug bucket has only c1', data[1]['c1'], 90);
eq('deleted row not charted', data[2]['c3'], 250);

// --- savings goals
eq('goalProgress halfway', sel.goalProgress(5000, 10000), 50);
eq('goalProgress clamps at 100 when overshot', sel.goalProgress(15000, 10000), 100);
eq('goalProgress is 0 for a target of 0 (no divide-by-zero)', sel.goalProgress(500, 0), 0);
eq('goalProgress is 0 when nothing saved yet', sel.goalProgress(0, 10000), 0);

// --- account-linked savings goals (goalAllocations)
const goal = (id, accountId, targetAmount, order) => row({ id, accountId, targetAmount, savedAmount: 0, currency: 'USD', icon: 'tag', color: '#000', order });
const acctStatus = (id, balance) => ({ account: { id, name: id, currency: 'USD', color: '#000', order: 0 }, balance, totalIncome: 0, totalExpenses: 0, transferIn: 0, transferOut: 0 });

const oneGoalStatuses = [acctStatus('sav1', 30000)];
eq('unlinked goal gets no allocation', sel.goalAllocations([goal('g0', null, 10000, 0)], oneGoalStatuses).has('g0'), false);
eq('linked goal under balance gets its full target', sel.goalAllocations([goal('g1', 'sav1', 10000, 0)], oneGoalStatuses).get('g1'), 10000);
eq('linked goal above balance is capped at the balance', sel.goalAllocations([goal('g1', 'sav1', 50000, 0)], oneGoalStatuses).get('g1'), 30000);

// Two goals sharing one account split it in list order, never both claiming the same money.
const twoGoals = [goal('first', 'sav1', 20000, 0), goal('second', 'sav1', 20000, 1)];
const twoAlloc = sel.goalAllocations(twoGoals, oneGoalStatuses);
eq('first-listed goal is funded first', twoAlloc.get('first'), 20000);
eq('second goal only gets what is left over', twoAlloc.get('second'), 10000);
eq('allocations across one account never exceed its balance', twoAlloc.get('first') + twoAlloc.get('second'), 30000);

eq('negative balance allocates nothing (not a negative amount)', sel.goalAllocations([goal('g2', 'sav2', 10000, 0)], [acctStatus('sav2', -5000)]).get('g2'), 0);

// --- allocatedByAccount (what an Accounts card shows as "claimed" by goals)
const rolledUp = sel.allocatedByAccount(twoGoals, twoAlloc);
eq('allocatedByAccount sums both goals onto their shared account', rolledUp.get('sav1'), 30000);
eq('an account with no linked goals is absent, not zero', sel.allocatedByAccount([goal('g3', null, 5000, 0)], new Map()).has('sav1'), false);

// --- Reports range bucketing (trendBuckets)
const dayRows = [
  row({ id: 'd1', date: '2026-09-10', amount: 500, categoryId: 'c1' }),
  row({ id: 'd2', date: '2026-09-15', amount: 700, categoryId: 'c1' }),
  row({ id: 'd3', date: '2026-08-01', amount: 999, categoryId: 'c1' }), // outside a 'week' window ending 09-15
];
const week = sel.trendBuckets(dayRows, 'week', '2026-09-15', (r) => r.categoryId);
eq('week range buckets by day, 7 buckets', week.data.length, 7);
eq('week granularity is day', week.granularity, 'day');
eq('week range excludes a row from outside its 7-day window', week.data.reduce((s, d) => s + (d.c1 || 0), 0), 12);

const yearRange = sel.trendBuckets(dayRows, 'year', '2026-09-15', (r) => r.categoryId);
eq('year range buckets by month, Jan..current month', yearRange.data.length, 9);
eq('year granularity is month', yearRange.granularity, 'month');

// --- recurring entries / upcoming bills
const rec = (id, name, type, amount, day, order) =>
  row({ id, name, type, amount, accountId: 'a1', categoryId: type === 'expense' ? 'c1' : null, dayOfMonth: day, icon: 'tag', color: '#000', order });
const recurring = [
  rec('r1', 'Rent', 'expense', 120000, 2, 0), // due the 2nd, not logged this month -> overdue on the 15th
  rec('r2', 'Gym', 'expense', 4500, 20, 1), // due the 20th -> upcoming on the 15th
  rec('r3', 'Paycheck', 'income', 320000, 15, 2), // due today (the 15th)
  rec('r4', 'Logged already', 'expense', 1000, 5, 3), // already logged this month -> excluded
];
const recExpenses = [
  exp('re1', '2026-09-05', 1000, 'c1', 'a1'),
];
recExpenses[0].recurringId = 'r4';
const bills = sel.upcomingBills(recurring, recExpenses, [], '2026-09-15');
eq('logged-this-month entry excluded', bills.some((b) => b.entry.id === 'r4'), false);
eq('3 pending bills', bills.length, 3);
eq('sorted soonest first', bills.map((b) => b.entry.id), ['r1', 'r3', 'r2']);
eq('past-due entry is overdue', bills.find((b) => b.entry.id === 'r1').status, 'overdue');
eq('same-day entry is due today', bills.find((b) => b.entry.id === 'r3').status, 'due today');
eq('future entry is upcoming', bills.find((b) => b.entry.id === 'r2').status, 'upcoming');
eq('due date clamps a short day-of-month correctly', bills.find((b) => b.entry.id === 'r1').dueDate, '2026-09-02');

// --- donut
const donut = sel.donutByCategory(categories, expenses, accounts, '2026-09', 'USD', 'USD');
eq('donut sorted desc', donut.map(d=>d.name), ['Groceries','Health & Self Care','Dining Out/Coffee']);
eq('donut total matches spent', Math.round(donut.reduce((s,d)=>s+d.value,0)*100), 43844);

// --- grouping
const g = sel.groupByPeriod(expenses.filter(e=>!e.deleted), 'month');
eq('newest month group first', g[0][0], '2026-09');
eq('day grouping key width', sel.groupByPeriod(expenses.filter(e=>!e.deleted),'day')[0][0].length, 10);

// --- multi-currency
const inrAccount = acct('a3', 'HDFC Savings', 0, 2);
inrAccount.currency = 'INR';
const mixedAccounts = [...accounts, inrAccount];
const inrExpense = exp('e6', '2026-09-05', 200000, 'c1', 'a3');
const mixedExpenses = [...expenses, inrExpense];

eq('availableCurrencies includes home + account currencies', sel.availableCurrencies(mixedAccounts, 'USD'), ['USD', 'INR']);
eq('filterByCurrency keeps only matching rows', sel.filterByCurrency(mixedExpenses.filter(e=>!e.deleted), mixedAccounts, 'INR', 'USD').map(e=>e.id), ['e6']);
eq('resolveCurrency falls back to home currency when unlinked', sel.resolveCurrency({ accountId: null }, new Map(), 'USD'), 'USD');

const usdStatuses = sel.buildCategoryStatuses(categories, mixedExpenses, mixedAccounts, '2026-09', 'USD', 'USD');
const usdHealth = usdStatuses.find(s => s.category.name === 'Health & Self Care');
eq('USD lens excludes INR expenses from the same category', usdHealth.expenseThisMonth, 10044);

const inrStatuses = sel.buildCategoryStatuses(categories, mixedExpenses, mixedAccounts, '2026-09', 'INR', 'USD');
const inrHealth = inrStatuses.find(s => s.category.name === 'Health & Self Care');
eq('INR lens sees only the INR expense', inrHealth.expenseThisMonth, 200000);
eq('INR budget is 0 when only a USD budget was set', inrHealth.category.budgets['INR'] ?? 0, 0);

// --- credit cards
const cc = (id, name, initial, creditLimit, statementDay, paymentDueDay, order) => row({
  id, name, initialAmount: initial, currency: 'USD', color: '#000', order,
  type: 'credit_card', creditLimit, statementDay, paymentDueDay,
});

const card = cc('cc1', 'Visa', 0, 100000, 31, 15, 3);
const cardExpenses = [
  exp('ce1', '2026-08-20', 30000, null, 'cc1'), // billed on the last statement
  exp('ce2', '2026-09-05', 10000, null, 'cc1'), // new since that statement
];
const cardPayment = trf('ct1', '2026-09-08', 15000, 'a1', 'cc1'); // partial payment after the statement cut

const preBalance = sel.buildAccountStatuses([card], cardExpenses, [], [cardPayment]).find(a => a.account.id === 'cc1').balance;
eq('credit card balance reflects spend minus payment', preBalance, 0 - 40000 + 15000);

const status = sel.creditCardStatus(card, preBalance, cardExpenses, [], [cardPayment], '2026-09-10');
eq('owed = -balance when balance negative', status.owed, 25000);
eq('availableCredit = limit - owed', status.availableCredit, 75000);
eq('no credit on a card that currently owes money', status.creditBalance, 0);
eq('lastStatementDate clamps day 31 into the adjacent shorter month', status.lastStatementDate, '2026-08-31');
eq('statementBalance is billed amount minus the payment that landed after it', status.statementBalance, 15000);
eq('nextDueDate rolls the due day into the following month', status.nextDueDate, '2026-09-15');
eq('newSinceStatement reflects new charges, not touched by a payment toward the old statement', status.newSinceStatement, 10000);

// credit limit increase/decrease should move availableCredit only, never owed
const raised = { ...card, creditLimit: 150000 };
const lowered = { ...card, creditLimit: 75000 };
eq('raising the limit increases available credit', sel.creditCardStatus(raised, preBalance, cardExpenses, [], [cardPayment], '2026-09-10').availableCredit, 125000);
eq('lowering the limit decreases available credit', sel.creditCardStatus(lowered, preBalance, cardExpenses, [], [cardPayment], '2026-09-10').availableCredit, 50000);
eq('owed is unaffected by a limit change', sel.creditCardStatus(lowered, preBalance, cardExpenses, [], [cardPayment], '2026-09-10').owed, 25000);

// no limit configured -> availableCredit is null, not a huge number or an error
const noLimitCard = { ...card, creditLimit: null };
eq('no credit limit means availableCredit is null', sel.creditCardStatus(noLimitCard, preBalance, cardExpenses, [], [cardPayment], '2026-09-10').availableCredit, null);

// overpayment (balance goes positive) -> owed clamps to 0, never negative, and
// the surplus shows as its own creditBalance rather than inflating availableCredit
// past the actual limit (a bug caught from a real user's screenshot: "available
// $3,587 of $2,600" — more purchasing power than the card's own limit).
const overpaid = sel.creditCardStatus(card, 5000, [], [], [], '2026-09-10');
eq('overpayment clamps owed to 0', overpaid.owed, 0);
eq('overpayment never inflates available credit past the limit', overpaid.availableCredit, 100000);
eq('overpayment surfaces as its own credit balance', overpaid.creditBalance, 5000);

// no statement day configured -> no cycle figures at all
const noCycleCard = { ...card, statementDay: null };
const noCycleStatus = sel.creditCardStatus(noCycleCard, preBalance, cardExpenses, [], [cardPayment], '2026-09-10');
eq('no statement day means no statement balance', noCycleStatus.statementBalance, null);
eq('no statement day means no due date', noCycleStatus.nextDueDate, null);

// statement day set but no payment due day -> statement balance still computed, but no due date
const noDueDayCard = { ...card, paymentDueDay: null };
const noDueStatus = sel.creditCardStatus(noDueDayCard, preBalance, cardExpenses, [], [cardPayment], '2026-09-10');
eq('statement balance still computed without a due day', noDueStatus.statementBalance, 15000);
eq('no due day configured means no next due date', noDueStatus.nextDueDate, null);

// --- the exact bug reported: "this cycle" must reflect a payment made after
// the statement date (the normal way to pay a credit card bill), not sit
// frozen at the pre-payment amount until some later recompute.
const amex = cc('amex1', 'AMEX', 0, 650000, 5, 27, 4);
const amexExpenses = [exp('ae1', '2026-08-15', 24700, null, 'amex1')]; // billed on the Sep 5 statement

const amexFullPayment = trf('at1', '2026-09-20', 24700, 'a1', 'amex1'); // paid in full, before the Sep 27 due date
const amexFullBalance = sel.buildAccountStatuses([amex], amexExpenses, [], [amexFullPayment]).find(a => a.account.id === 'amex1').balance;
const amexFullStatus = sel.creditCardStatus(amex, amexFullBalance, amexExpenses, [], [amexFullPayment], '2026-10-01');
eq('a full payment made after the statement date zeroes out what is due', amexFullStatus.statementBalance, 0);
eq('nextDueDate still reports the statement cycle it belongs to', amexFullStatus.nextDueDate, '2026-09-27');
eq('fully paying the last statement leaves nothing owed overall', amexFullStatus.owed, 0);

const amexPartialPayment = trf('at2', '2026-09-20', 10000, 'a1', 'amex1'); // only part of the $247 bill
const amexPartialBalance = sel.buildAccountStatuses([amex], amexExpenses, [], [amexPartialPayment]).find(a => a.account.id === 'amex1').balance;
const amexPartialStatus = sel.creditCardStatus(amex, amexPartialBalance, amexExpenses, [], [amexPartialPayment], '2026-10-01');
eq('a partial payment only partly pays down what is due', amexPartialStatus.statementBalance, 14700);

// --- Dashboard history (sparklines) and balance sheet (orbit / wallet header)
eq('monthlyTotals: real per-month expense history, oldest first, deleted rows excluded',
  sel.monthlyTotals(expenses, accounts, '2026-09', 3, 'USD', 'USD'), [0, 9000, 43844]);
eq('monthlyTotals: income history',
  sel.monthlyTotals(incomes, accounts, '2026-09', 2, 'USD', 'USD'), [203000, 203000]);
eq('monthlyTotals: a currency with no accounts has an all-zero history, not borrowed figures',
  sel.monthlyTotals(expenses, accounts, '2026-09', 2, 'INR', 'USD'), [0, 0]);
{
  const statuses = sel.buildAccountStatuses(accounts, expenses, incomes, transfers);
  eq('balanceSheet: positive balances are assets', sel.balanceSheet(statuses, 'USD'), { assets: 403156, debt: 0, loans: 0, cards: 0 });
  const card = { ...acct('cc','Card',0,2), type: 'credit_card', creditLimit: 100000, statementDay: null, paymentDueDay: null };
  const withCard = sel.buildAccountStatuses([...accounts, card], [...expenses, exp('e9','2026-09-05',12000,'c2','cc')], incomes, transfers);
  eq('balanceSheet: a card that is owed counts as debt, never subtracted from assets', sel.balanceSheet(withCard, 'USD'), { assets: 403156, debt: 12000, loans: 0, cards: 12000 });
  eq('balanceSheet: other currencies are excluded', sel.balanceSheet(withCard, 'INR'), { assets: 0, debt: 0, loans: 0, cards: 0 });
  const loan = { ...acct('ln','Loan',-500000,3), type: 'loan' };
  const withLoan = sel.buildAccountStatuses([...accounts, card, loan], [...expenses, exp('e9','2026-09-05',12000,'c2','cc')], incomes, transfers);
  eq('balanceSheet: a loan is debt once, kept apart from card debt', sel.balanceSheet(withLoan, 'USD'), { assets: 403156, debt: 512000, loans: 500000, cards: 12000 });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
