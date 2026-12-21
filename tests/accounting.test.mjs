// Transaction classification and financial calculations (lib/accounting.ts),
// through the same selectors the dashboard, reports and wallet use.
// All data here is invented test data.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const sel = load(resolve(here, '../src/lib/selectors.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, type, initial = 0, extra = {}) =>
  row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const cat = (id, name, budget = 0, extra = {}) => row({ id, name, budgets: budget ? { USD: budget } : {}, icon: 'tag', color: '#000', order: 0, ...extra });
const src = (id, name, extra = {}) => row({ id, name, icon: 'tag', color: '#000', order: 0, ...extra });
const exp = (id, date, amount, categoryId, accountId, extra = {}) => row({ id, name: id, date, amount, categoryId, accountId, text: '', ...extra });
const inc = (id, date, amount, accountId, sourceId, extra = {}) => row({ id, name: id, date, amount, accountId, sourceId, ...extra });
const trf = (id, date, amount, from, to, extra = {}) => row({ id, name: id, date, amount, fromAccountId: from, toAccountId: to, ...extra });

const checking = account('boa', 'checking', 100000);
const savings = account('sofi', 'savings', 0);
const chase = account('chase', 'credit_card', 0, { creditLimit: 500000 });
const loan = account('auto', 'loan', -1000000);
const inr = { ...account('hdfc', 'savings', 0), currency: 'INR' };
const accounts = [checking, savings, chase, loan, inr];

const groceries = cat('groc', 'Groceries', 30000);
const health = cat('health', 'Health & Self Care', 10000);
const loanBudget = cat('loanpay', 'Loan Repayment', 70000, { kind: 'debt' });
const emergency = cat('emerg', 'Emergency Fund', 20000, { kind: 'savings' });
const categories = [groceries, health, loanBudget, emergency];

const salary = src('salary', 'Salary');
const refunds = src('refunds', 'Return / Refund Credits');
const rewards = src('rewards', 'Credit Rewards');
const splitwise = src('split', 'Splitwise');
const moneyTransfer = src('mt', 'Money Transfer');
const limitUp = src('limit', 'Credit Limit Increased');
const incomeCategories = [salary, refunds, rewards, splitwise, moneyTransfer, limitUp];

function run({ expenses = [], incomes = [], transfers = [], accts = accounts, cats = categories, srcs = incomeCategories }) {
  const movements = acc.buildMovements({ accounts: accts, categories: cats, incomeCategories: srcs, expenses, incomes, transfers }, 'USD');
  const balances = acc.accountBalances(accts, movements);
  const month = (m, cur = 'USD') => acc.monthTotals(movements, m, cur);
  const usage = (m, cur = 'USD') => acc.categoryUsage(movements, m, cur);
  return { movements, bal: (id) => balances.get(id), month, usage };
}

// --- Salary deposit
{
  const r = run({ incomes: [inc('pay', '2026-12-01', 400000, 'boa', 'salary')] });
  eq('salary: counts as income', r.month('2026-12').income, 400000);
  eq('salary: cash in', r.month('2026-12').cashIn, 400000);
  eq('salary: bank balance up', r.bal('boa'), 500000);
  eq('salary: no spending', r.month('2026-12').spending, 0);
}

// --- Debit card purchase
{
  const r = run({ expenses: [exp('coffee', '2026-12-02', 650, 'groc', 'boa')] });
  eq('debit purchase: spending', r.month('2026-12').spending, 650);
  eq('debit purchase: cash out', r.month('2026-12').cashOut, 650);
  eq('debit purchase: bank down', r.bal('boa'), 99350);
  eq('debit purchase: label', r.movements[0].kind, 'expense');
}

// --- Credit card purchase ($100 groceries on Chase)
const purchase = exp('groc100', '2026-12-05', 10000, 'groc', 'chase');
{
  const r = run({ expenses: [purchase] });
  const t = r.month('2026-12');
  eq('card purchase: spending +100', t.spending, 10000);
  eq('card purchase: grocery budget +100', r.usage('2026-12').get('groc'), 10000);
  eq('card purchase: card owed 100 (balance -100)', r.bal('chase'), -10000);
  eq('card purchase: bank unchanged', r.bal('boa'), 100000);
  eq('card purchase: income unchanged', t.income, 0);
  eq('card purchase: NOT cash out', t.cashOut, 0);
  eq('card purchase: labelled card purchase', r.movements[0].kind, 'card_purchase');
  const status = sel.creditCardStatus(chase, r.bal('chase'), [purchase], [], [], '2026-12-06');
  eq('card purchase: available credit down by 100', status.availableCredit, 490000);
}

// --- Full credit card payment from BofA
const fullPay = trf('pay100', '2026-12-20', 10000, 'boa', 'chase');
{
  const r = run({ expenses: [purchase], transfers: [fullPay] });
  const t = r.month('2026-12');
  eq('card payment: derived kind', r.movements.find((m) => m.id === 'pay100').kind, 'card_payment');
  eq('card payment: bank -100', r.bal('boa'), 90000);
  eq('card payment: card owed 0', r.bal('chase'), 0);
  eq('card payment: spending still only the purchase', t.spending, 10000);
  eq('card payment: grocery usage unchanged', r.usage('2026-12').get('groc'), 10000);
  eq('card payment: income unchanged', t.income, 0);
  eq('card payment: cash out 100 (the payment, not the purchase)', t.cashOut, 10000);
  eq('card payment: counted as a debt payment', t.debtPayments, 10000);
  const status = sel.creditCardStatus(chase, r.bal('chase'), [purchase], [], [fullPay], '2026-12-21');
  eq('card payment: available credit restored', status.availableCredit, 500000);
}

// --- Partial payment and multiple payments
{
  const r = run({ expenses: [purchase], transfers: [trf('p1', '2026-12-10', 3000, 'boa', 'chase'), trf('p2', '2026-12-15', 2000, 'sofi', 'chase')] });
  eq('partial payments: still owe 50', r.bal('chase'), -5000);
  eq('partial payments: savings-to-card is also a card payment', r.movements.find((m) => m.id === 'p2').kind, 'card_payment');
  eq('partial payments: spending unchanged', r.month('2026-12').spending, 10000);
}

// --- Overpayment keeps its credit
{
  const r = run({ expenses: [purchase], transfers: [trf('over', '2026-12-20', 15000, 'boa', 'chase')] });
  eq('overpayment: balance goes positive (credit of 50)', r.bal('chase'), 5000);
  const status = sel.creditCardStatus(chase, r.bal('chase'), [purchase], [], [], '2026-12-21');
  eq('overpayment: owed 0', status.owed, 0);
  eq('overpayment: credit balance preserved, not clamped away', status.creditBalance, 5000);
}

// --- Cross-month: December purchase, January payment
{
  const decBuy = exp('tv', '2026-12-10', 50000, 'groc', 'chase');
  const janPay = trf('janpay', '2027-01-08', 50000, 'boa', 'chase');
  const r = run({ expenses: [decBuy], transfers: [janPay] });
  eq('cross-month: December spending 500', r.month('2026-12').spending, 50000);
  eq('cross-month: December bank cash out 0', r.month('2026-12').cashOut, 0);
  eq('cross-month: January spending 0', r.month('2027-01').spending, 0);
  eq('cross-month: January cash out 500', r.month('2027-01').cashOut, 50000);
  eq('cross-month: January debt reduced', r.month('2027-01').debtPayments, 50000);
  eq('cross-month: card settled', r.bal('chase'), 0);
}

// --- Checking-to-savings transfer
{
  const r = run({ transfers: [trf('save', '2026-12-03', 20000, 'boa', 'sofi')] });
  const t = r.month('2026-12');
  eq('internal transfer: kind', r.movements[0].kind, 'transfer');
  eq('internal transfer: no income/spending', [t.income, t.spending], [0, 0]);
  eq('internal transfer: no cash in/out between two cash accounts', [t.cashIn, t.cashOut], [0, 0]);
  eq('internal transfer: counts as a savings allocation', t.savings, 20000);
  eq('internal transfer: balances move', [r.bal('boa'), r.bal('sofi')], [80000, 20000]);
}

// --- Merchant refund (full and partial), on the card
{
  const amazon = exp('amz', '2026-12-01', 20000, 'groc', 'chase');
  const partial = inc('amzref', '2026-12-09', 5000, 'chase', 'refunds', { refundOf: 'amz' });
  const r = run({ expenses: [amazon], incomes: [partial] });
  const t = r.month('2026-12');
  eq('partial refund: net spending 150', t.spending, 15000);
  eq('partial refund: NOT income', t.income, 0);
  eq('partial refund: credited back to the original category', r.usage('2026-12').get('groc'), 15000);
  eq('partial refund: card owed 150', r.bal('chase'), -15000);
  eq('partial refund: labelled card refund', r.movements.find((m) => m.id === 'amzref').kind, 'card_refund');
  const full = run({ expenses: [amazon], incomes: [inc('full', '2026-12-09', 20000, 'chase', 'refunds', { refundOf: 'amz' })] });
  eq('full refund: spending 0', full.month('2026-12').spending, 0);
}

// --- Refund in a later month, into the bank, with no original
{
  const r = run({ expenses: [exp('shoes', '2026-11-20', 8000, 'groc', 'boa')], incomes: [inc('ref', '2026-12-02', 8000, 'boa', 'refunds')] });
  eq('cross-month refund: November keeps its spending', r.month('2026-11').spending, 8000);
  eq('cross-month refund: December spending reduced (policy: month received)', r.month('2026-12').spending, -8000);
  eq('cross-month refund: bank refund is cash in', r.month('2026-12').cashIn, 8000);
  eq('refund with no linked purchase is uncategorised', r.movements.find((m) => m.id === 'ref').categoryId, null);
}

// --- Splitwise reimbursement: your share only
{
  const dinner = exp('dinner', '2026-12-05', 12000, 'groc', 'chase');
  const back = inc('back', '2026-12-07', 8000, 'boa', 'split', { categoryId: 'groc' });
  const r = run({ expenses: [dinner], incomes: [back] });
  eq('reimbursement: spending is your share (40)', r.month('2026-12').spending, 4000);
  eq('reimbursement: not income', r.month('2026-12').income, 0);
  eq('reimbursement: category usage is your share', r.usage('2026-12').get('groc'), 4000);
}

// --- Credit card rewards
{
  const r = run({ incomes: [inc('cb', '2026-12-28', 1500, 'chase', 'rewards')] });
  eq('rewards: not income', r.month('2026-12').income, 0);
  eq('rewards: reduce spending (rebate)', r.month('2026-12').spending, -1500);
  eq('rewards: card balance improves', r.bal('chase'), 1500);
}

// --- Credit limit increase
{
  const raised = { ...chase, creditLimit: 700000 };
  const r = run({ accts: [checking, raised], expenses: [purchase] });
  const status = sel.creditCardStatus(raised, r.bal('chase'), [purchase], [], [], '2026-12-06');
  eq('limit increase via account: available credit +2000', status.availableCredit, 690000);
  eq('limit increase via account: owed unchanged', status.owed, 10000);
  eq('limit increase via account: income unchanged', r.month('2026-12').income, 0);
  // Legacy: logged as income under "Credit Limit Increased"
  const legacy = run({ incomes: [inc('lim', '2026-12-01', 200000, 'chase', 'limit')] });
  eq('legacy limit income: never income', legacy.month('2026-12').income, 0);
  eq('legacy limit income: unreviewed balance effect preserved (no silent change)', legacy.bal('chase'), 200000);
  const reviewed = run({ incomes: [inc('lim', '2026-12-01', 200000, 'chase', 'limit', { kind: 'credit_limit' })] });
  eq('reviewed limit change: moves no balance', reviewed.bal('chase'), 0);
}

// --- Loans
{
  const r = run({ transfers: [trf('disb', '2026-12-01', 500000, 'auto', 'boa')] });
  eq('loan disbursement: derived kind', r.movements[0].kind, 'loan_disbursement');
  eq('loan disbursement: not income', r.month('2026-12').income, 0);
  eq('loan disbursement: cash in', r.month('2026-12').cashIn, 500000);
  eq('loan disbursement: loan owed grows', r.bal('auto'), -1500000);

  const pay = trf('emi', '2026-12-15', 70000, 'boa', 'auto', { kind: 'loan_repayment', interest: 15000, categoryId: 'loanpay' });
  const p = run({ transfers: [pay] });
  const t = p.month('2026-12');
  eq('loan payment: bank -700', p.bal('boa'), 30000);
  eq('loan payment: loan liability -550', p.bal('auto'), -1000000 + 55000);
  eq('loan payment: interest 150 is spending', t.spending, 15000);
  eq('loan payment: principal 550 is a debt payment', t.debtPayments, 55000);
  eq('loan payment: loan budget reflects the full 700', p.usage('2026-12').get('loanpay'), 70000);

  const unspecified = run({ transfers: [trf('emi2', '2026-12-15', 70000, 'boa', 'auto')] });
  eq('loan payment without breakdown: full amount reduces the loan, nothing invented', unspecified.bal('auto'), -1000000 + 70000);
  eq('loan payment without breakdown: no interest spending invented', unspecified.month('2026-12').spending, 0);
}

// --- Debt and savings categories
{
  const r = run({ expenses: [exp('sw', '2026-12-04', 5000, 'loanpay', 'boa'), exp('ef', '2026-12-04', 20000, 'emerg', 'boa')] });
  const t = r.month('2026-12');
  eq('debt category: not consumption spending', t.spending, 0);
  eq('debt category: debt payment', t.debtPayments, 5000);
  eq('savings category: savings allocation', t.savings, 20000);
  eq('debt/savings categories keep their budget usage', [r.usage('2026-12').get('loanpay'), r.usage('2026-12').get('emerg')], [5000, 20000]);
}

// --- Money Transfer source is not income; earned-income override per row
{
  const r = run({ incomes: [inc('mom', '2026-12-02', 30000, 'boa', 'mt'), inc('gig', '2026-12-03', 10000, 'boa', 'mt', { kind: 'income' })] });
  eq('Money Transfer default: not income, but cash in', [r.month('2026-12').income, r.month('2026-12').cashIn], [10000, 40000]);
}

// --- Transfer edit and deletion recompute from the ledger exactly once
{
  const before = run({ transfers: [trf('t1', '2026-12-03', 20000, 'boa', 'sofi')] });
  const edited = run({ transfers: [trf('t1', '2026-12-03', 5000, 'boa', 'chase')] });
  eq('edit transfer: old effect gone, new applied once', [edited.bal('boa'), edited.bal('sofi'), edited.bal('chase')], [95000, 0, 5000]);
  const deleted = run({ transfers: [{ ...trf('t1', '2026-12-03', 20000, 'boa', 'sofi'), deleted: true }] });
  eq('delete transfer: balances back to start', [deleted.bal('boa'), deleted.bal('sofi')], [100000, 0]);
  eq('before edit sanity', before.bal('sofi'), 20000);
}

// --- Payment reversal
{
  const r = run({ expenses: [purchase], transfers: [{ ...fullPay, reversed: true }] });
  eq('reversed payment: card still owes', r.bal('chase'), -10000);
  eq('reversed payment: bank untouched', r.bal('boa'), 100000);
  eq('reversed payment: no cash out, no debt payment', [r.month('2026-12').cashOut, r.month('2026-12').debtPayments], [0, 0]);
}

// --- Cash advance and suggestions
{
  eq('suggest: checking→savings is a transfer', acc.suggestTransferKind(checking, savings).kind, 'transfer');
  eq('suggest: checking→checking is a transfer', acc.suggestTransferKind(checking, { ...checking, id: 'x' }).kind, 'transfer');
  eq('suggest: checking→card is a card payment', acc.suggestTransferKind(checking, chase).kind, 'card_payment');
  eq('suggest: savings→card is a card payment', acc.suggestTransferKind(savings, chase).kind, 'card_payment');
  eq('suggest: card→checking must be confirmed', acc.suggestTransferKind(chase, checking).ambiguous, true);
  eq('suggest: loan→bank is a disbursement', acc.suggestTransferKind(loan, checking).kind, 'loan_disbursement');
  eq('suggest: bank→loan is a repayment', acc.suggestTransferKind(checking, loan).kind, 'loan_repayment');
}

// --- USD and INR isolation
{
  const r = run({ expenses: [exp('chai', '2026-12-02', 5000, 'groc', 'hdfc'), exp('usd', '2026-12-02', 1000, 'groc', 'boa')] });
  eq('INR spending stays in INR', r.month('2026-12', 'INR').spending, 5000);
  eq('USD spending excludes INR', r.month('2026-12', 'USD').spending, 1000);
  eq('INR usage stays in INR', r.usage('2026-12', 'INR').get('groc'), 5000);
}

// --- Monthly summary reconciles with the category cards and the budget rule
{
  const expenses = [exp('a', '2026-12-01', 9085, 'health', 'boa'), exp('b', '2026-12-02', 4000, 'nobudget', 'boa'), exp('c', '2026-12-03', 25000, 'groc', 'chase')];
  const cats = [...categories, cat('nobudget', 'Gifts', 0)];
  const statuses = sel.buildCategoryStatuses(cats, expenses, accounts, '2026-12', 'USD', 'USD');
  const s = sel.monthSummary(statuses, expenses, [], accounts, '2026-12', 'USD', 'USD', { categories: cats });
  eq('summary: spending is the sum of all spending', s.spent, 9085 + 4000 + 25000);
  eq('summary: budgeted counts only budgeted categories', s.budgeted, 30000 + 10000 + 70000 + 20000);
  eq('budget remaining ignores unbudgeted spending', s.left, 130000 - (9085 + 25000));
  const cardSum = statuses.reduce((t, x) => t + x.expenseThisMonth, 0);
  eq('category cards reconcile with spending', cardSum, s.spent);
  eq('money stays in integer cents', Number.isInteger(s.left) && Number.isInteger(s.spent), true);
}

process.exit(done() ? 1 : 0);
