// Independent end-to-end financial scenario (audit spec section 33) through the
// same engine the dashboard, wallet, budgets, loans, investments and reports use.
// Expected values were worked out by hand from the accounting definitions, not
// read back from the engine. All data here is invented.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const sel = load(resolve(here, '../src/lib/selectors.ts'));
const inv = load(resolve(here, '../src/lib/investments.ts'));
const loans = load(resolve(here, '../src/lib/loans.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, type, initial, extra = {}) =>
  row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const cat = (id, name, budget, extra = {}) => row({ id, name, budgets: budget ? { USD: budget } : {}, icon: 'tag', color: '#000', order: 0, ...extra });
const src = (id, name, extra = {}) => row({ id, name, icon: 'tag', color: '#000', order: 0, ...extra });
const exp = (id, date, amount, categoryId, accountId, extra = {}) => row({ id, name: id, date, amount, categoryId, accountId, text: '', ...extra });
const inc = (id, date, amount, accountId, sourceId, extra = {}) => row({ id, name: id, date, amount, accountId, sourceId, text: '', ...extra });
const trf = (id, date, amount, from, to, extra = {}) => row({ id, name: id, date, amount, fromAccountId: from, toAccountId: to, ...extra });

const M = '2026-12';
const D = (d) => `${M}-${String(d).padStart(2, '0')}`;

// Starting balances: checking $1,000, savings $100, card $0 owed, loan $500 principal.
const accounts = [
  account('checking', 'checking', 100000),
  account('savings', 'savings', 10000),
  account('card', 'credit_card', 0, { creditLimit: 100000 }),
  account('loanacct', 'loan', -50000),
];
const categories = [
  cat('groceries', 'Groceries', 50000),
  cat('shopping', 'Shopping', 50000),
  cat('loanpay', 'Loan Repayment', 15000, { kind: 'debt' }),
  cat('investing', 'Investment', 10000, { kind: 'savings' }),
  cat('goal', 'Emergency Fund', 5000, { kind: 'savings' }),
];
const incomeCategories = [src('salary', 'Salary'), src('refunds', 'Return / Refund Credits')];

const base = {
  expenses: [
    exp('debit', D(3), 10000, 'groceries', 'checking'), // 2. debit card purchase $100
    exp('cardbuy', D(4), 20000, 'shopping', 'card'), // 3. credit card purchase $200
  ],
  incomes: [
    inc('pay', D(1), 100000, 'checking', 'salary'), // 1. salary $1,000
    inc('refund', D(6), 3000, 'card', 'refunds', { kind: 'refund', categoryId: 'shopping' }), // 5. merchant refund $30 to the card
  ],
  transfers: [
    trf('cardpay', D(5), 15000, 'checking', 'card', { kind: 'card_payment' }), // 4. card payment $150
    trf('move', D(7), 5000, 'checking', 'savings', { kind: 'transfer' }), // 6. internal transfer $50
    trf('loanpay', D(8), 12000, 'checking', 'loanacct', { kind: 'loan_repayment', interest: 3000, categoryId: 'loanpay' }), // 7. $120 = $90 + $30
    trf('invest', D(9), 8000, 'checking', null, { kind: 'transfer', categoryId: 'investing' }), // 8. investment $80 (platform has no tracked account)
    trf('goal', D(10), 4000, 'checking', 'savings', { kind: 'transfer', categoryId: 'goal' }), // 9. savings goal $40
  ],
  investmentActivities: [
    row({ id: 'act-invest', platformId: 'broker', kind: 'invest', date: D(9), amount: 8000, currency: 'USD', funding: 'tracked', accountId: 'checking', managed: true, txTable: 'transfers', txId: 'invest', typeId: 'stocks', fees: 0, note: '' }),
  ],
};

function run(d = base, accts = accounts) {
  const input = { accounts: accts, categories, incomeCategories, ...d };
  const movements = acc.buildMovements(input, 'USD');
  const statuses = sel.accountStatusesFrom(accts, movements);
  const bal = (id) => statuses.find((s) => s.account.id === id)?.balance;
  const catStatuses = sel.categoryStatusesFrom(categories, movements, M, 'USD');
  const summary = sel.monthSummaryFrom(catStatuses, movements, M, 'USD');
  const sheet = sel.balanceSheet(statuses, 'USD');
  const usage = (id) => catStatuses.find((s) => s.category.id === id)?.expenseThisMonth;
  const card = sel.creditCardStatus(accts.find((a) => a.id === 'card'), bal('card'), d.expenses, d.incomes, d.transfers, D(28));
  return { movements, statuses, bal, summary, sheet, usage, card };
}

{
  const r = run();
  const s = r.summary;
  eq('checking balance $1,460', r.bal('checking'), 146000);
  eq('savings balance $190', r.bal('savings'), 19000);
  eq('total tracked cash $1,650', r.bal('checking') + r.bal('savings'), 165000);
  eq('net tracked cash movement +$550', s.netCash, 55000);
  eq('cash in is the salary only ($1,000)', s.cashIn, 100000);
  eq('cash out $450: debit purchase, card payment, loan payment, investment', s.cashOut, 45000);
  eq('credit card debt $20', r.card.owed, 2000);
  eq('available credit $980', r.card.availableCredit, 98000);
  eq('card balance is a liability, not an asset', r.sheet.cards, 2000);
  eq('outstanding loan principal $410', -r.bal('loanacct'), 41000);
  eq('recognized income $1,000', s.income, 100000);
  eq('net ordinary spending $300', s.spent, 30000);
  eq('refunds and credits $30', s.credits, 3000);
  eq('gross ordinary spending $330 (net + refunds)', s.spent + s.credits, 33000);
  eq('income minus spending $700', s.net, 70000);
  eq('debt paid: card $150 + loan principal $90', s.debtPayments, 24000);
  eq('savings allocations: $50 transfer + $80 investment + $40 goal', s.savings, 17000);
  eq('loan budget shows the full $120 payment', r.usage('loanpay'), 12000);
  eq('investment budget $80', r.usage('investing'), 8000);
  eq('savings goal budget $40', r.usage('goal'), 4000);
  eq('shopping budget: $200 purchase less $30 refund', r.usage('shopping'), 17000);
  eq('groceries budget $100', r.usage('groceries'), 10000);
  eq('card payment is not counted as a purchase', r.movements.filter((m) => m.id === 'cardpay').reduce((n, m) => n + m.spending, 0), 0);
  eq('loan payment: only the $30 interest is spending', r.movements.find((m) => m.id === 'loanpay').spending, 3000);
  eq('no budget is counted twice: budgets sum to the categorised movements', [...acc.categoryUsage(r.movements, M, 'USD').values()].reduce((a, b) => a + b, 0), 10000 + 17000 + 12000 + 8000 + 4000);

  // Investment module: the $80 is one contribution, not a deposit plus a purchase.
  const ov = inv.investmentOverview({ ...base, accounts, categories, incomeCategories, investmentPlatforms: [row({ id: 'broker', name: 'Broker', accountName: '', currency: 'USD', accountId: null, status: 'active', order: 0 })], investmentTypes: [], investmentAssets: [], recurringEntries: [] }, D(28));
  const f = ov.all.get('USD');
  eq('investment overview: $80 put in, $80 invested', f ? [f.putIn, f.invested] : 'missing', [8000, 8000]);
}

// Loan module agrees with the wallet.
{
  const loan = row({ id: 'loan1', accountId: 'loanacct', loanType: 'personal', lender: 'Bank', origin: 'existing', approvedAmount: null, borrowedBefore: null, startDate: null, history: null, rateType: 'fixed', fixedUntil: null, benchmark: '', spread: null, reviewDate: null, resetDate: null, convention: 'actual_365', termMonths: null, maturityDate: null, recurringId: null, defaultAccountId: 'checking', categoryId: 'loanpay', status: 'active', tracking: 'manual', accrued: null, notes: '', accountRef: '', reminderDays: 3, refinancedFrom: null, refinancedTo: null });
  const data = { accounts, categories, incomeCategories, ...base, loans: [loan], loanEvents: [], recurringEntries: [] };
  const s = loans.summarizeLoan(loan, data, D(28));
  eq('loan module: outstanding $410', s.outstanding, 41000);
  eq('loan module: paid $120 = $90 principal + $30 interest', [s.tracked.paid, s.tracked.principal, s.tracked.interest], [12000, 9000, 3000]);
}

// Savings goal: designated $40, derived from the account, never double-counted.
{
  const r = run();
  const goals = [row({ id: 'g1', name: 'Emergency', targetAmount: 100000, savedAmount: 0, accountId: 'savings', order: 0 }), row({ id: 'g2', name: 'Trip', targetAmount: 15000, savedAmount: 0, accountId: 'savings', order: 1 })];
  const alloc = sel.goalAllocations(goals, r.statuses);
  eq('two goals on one account share its $190, never more', [alloc.get('g1'), alloc.get('g2')], [19000, 0]);
  eq('creating a goal creates no movement', acc.buildMovements({ accounts, categories, incomeCategories, ...base }, 'USD').length, run().movements.length);
}

// Edits and deletes reverse their effects exactly.
{
  const edited = { ...base, expenses: base.expenses.map((e) => (e.id === 'cardbuy' ? { ...e, amount: 25000 } : e)) };
  const r = run(edited);
  eq('edit card purchase to $250: card owes $70', r.card.owed, 7000);
  eq('edit: spending $350, checking unchanged', [r.summary.spent, r.bal('checking')], [35000, 146000]);

  const del = { ...base, transfers: base.transfers.map((t) => (t.id === 'cardpay' ? { ...t, deleted: true } : t)) };
  const d = run(del);
  eq('delete card payment: checking back up $150, card owes $170', [d.bal('checking'), d.card.owed], [161000, 17000]);
  eq('delete card payment: spending unchanged', d.summary.spent, 30000);

  const delLoan = { ...base, transfers: base.transfers.map((t) => (t.id === 'loanpay' ? { ...t, deleted: true } : t)) };
  const l = run(delLoan);
  eq('delete loan payment: loan back to $500, interest leaves spending', [-l.bal('loanacct'), l.summary.spent], [50000, 27000]);

  const reversed = { ...base, transfers: base.transfers.map((t) => (t.id === 'cardpay' ? { ...t, reversed: true } : t)) };
  const v = run(reversed);
  eq('reversed card payment moves nothing', [v.bal('checking'), v.card.owed], [161000, 17000]);

  const reclass = { ...base, transfers: base.transfers.map((t) => (t.id === 'move' ? { ...t, kind: 'card_payment', toAccountId: 'card' } : t)) };
  const c = run(reclass);
  eq('reclassify the $50 transfer as a card payment: card credit $30, savings $140', [c.bal('card'), c.bal('savings'), c.card.creditBalance], [3000, 14000, 3000]);
  eq('overpaid card shows a credit balance, not clamped away', c.card.owed, 0);
  eq('available credit never exceeds the limit', c.card.availableCredit, 100000);
}

// Cross-month: a purchase in November paid in December.
{
  const d = { ...base, expenses: [...base.expenses, exp('nov', '2026-11-20', 6000, 'shopping', 'card')], transfers: [...base.transfers, trf('paynov', D(12), 6000, 'checking', 'card', { kind: 'card_payment' })] };
  const r = run(d, accounts.map((a) => ({ ...a })));
  eq('November purchase not in December spending', r.summary.spent, 30000);
  eq('December payment for it is cash out, not spending', r.summary.cashOut, 51000);
  eq('card owes $20 again', r.card.owed, 2000);
}

// Third-party loan payment moves only the loan.
{
  const d = { ...base, transfers: [...base.transfers, trf('parent', D(15), 10000, null, 'loanacct', { kind: 'loan_repayment', funding: 'third_party' })] };
  const r = run(d);
  eq('someone else paid $100: loan $310, checking unchanged, no cash out', [-r.bal('loanacct'), r.bal('checking'), r.summary.cashOut], [31000, 146000, 45000]);
}

// Credit limit increase: no income, spending or cash.
{
  const d = { ...base, incomes: [...base.incomes, inc('limit', D(16), 50000, 'card', null, { kind: 'credit_limit' })] };
  const r = run(d);
  eq('credit limit change: income, spending, cash unchanged', [r.summary.income, r.summary.spent, r.summary.netCash, r.bal('card')], [100000, 30000, 55000, -2000]);
}

// Currency isolation: INR never adds into USD.
{
  const inrAcct = { ...account('nre', 'nre', 0), currency: 'INR' };
  const d = { ...base, incomes: [...base.incomes, inc('inrpay', D(2), 5000000, 'nre', 'salary')], transfers: [...base.transfers, trf('remit', D(20), 20000, 'checking', 'nre', { kind: 'transfer', toAmount: 1660000 })] };
  const r = run(d, [...accounts, inrAcct]);
  const movements = acc.buildMovements({ accounts: [...accounts, inrAcct], categories, incomeCategories, ...d }, 'USD');
  const inrTotals = acc.monthTotals(movements, M, 'INR');
  eq('USD income unchanged by INR salary', r.summary.income, 100000);
  eq('INR income counted in INR only', inrTotals.income, 5000000);
  eq('cross-currency transfer: $200 left checking, ₹16,600 arrived', [r.bal('checking'), r.bal('nre')], [126000, 6660000]);
}

// Credit card cases beyond the core scenario.
{
  const cc = (extra) => run({ ...base, ...extra(base) });
  const interest = cc((b) => ({ expenses: [...b.expenses, exp('int', D(20), 1500, 'shopping', 'card', { kind: 'interest' })] }));
  eq('card interest $15: owed +$15, spending +$15, no cash', [interest.card.owed, interest.summary.spent, interest.summary.netCash], [3500, 31500, 55000]);
  const fees = cc((b) => ({ expenses: [...b.expenses, exp('annual', D(20), 9500, null, 'card', { kind: 'fee' }), exp('late', D(21), 2900, null, 'card', { kind: 'fee' })] }));
  eq('annual $95 + late $29 fees: owed $144, spending +$124', [fees.card.owed, fees.summary.spent], [14400, 42400]);
  const reward = cc((b) => ({ incomes: [...b.incomes, inc('cashback', D(22), 500, 'card', null, { kind: 'reward', categoryId: 'shopping' })] }));
  eq('cashback $5 on the card: owed $15, not income, spending −$5', [reward.card.owed, reward.summary.income, reward.summary.spent], [1500, 100000, 29500]);
  const credit = cc((b) => ({ incomes: [...b.incomes, inc('stmt', D(22), 2000, 'card', null, { kind: 'refund', categoryId: 'shopping' })] }));
  eq('statement credit $20: owed $0, not income', [credit.card.owed, credit.summary.income], [0, 100000]);
  const advance = cc((b) => ({ transfers: [...b.transfers, trf('adv', D(23), 10000, 'card', 'checking', { kind: 'cash_advance' })] }));
  eq('cash advance $100: owed $120, checking +$100, not income, not spending', [advance.card.owed, advance.bal('checking'), advance.summary.income, advance.summary.spent], [12000, 156000, 100000, 30000]);
  const over = cc((b) => ({ transfers: [...b.transfers, trf('over', D(23), 5000, 'checking', 'card', { kind: 'card_payment' })] }));
  eq('overpay by $30: card credit $30, owed $0', [over.card.owed, over.card.creditBalance, over.bal('card')], [0, 3000, 3000]);
  const back = cc((b) => ({ transfers: [...b.transfers, trf('over', D(23), 5000, 'checking', 'card', { kind: 'card_payment' }), trf('ret', D(24), 3000, 'card', 'checking', { kind: 'credit_refund' })] }));
  eq('issuer returns the $30 credit: card $0, checking back, not income', [back.bal('card'), back.bal('checking'), back.summary.income], [0, 144000, 100000]);
  const multi = cc((b) => ({ transfers: b.transfers.map((t) => (t.id === 'cardpay' ? { ...t, amount: 5000 } : t)).concat([trf('p2', D(11), 5000, 'checking', 'card', { kind: 'card_payment' }), trf('p3', D(12), 5000, 'checking', 'card', { kind: 'card_payment' })]) }));
  eq('three partial payments of $50 equal one of $150', [multi.card.owed, multi.bal('checking'), multi.summary.spent], [2000, 146000, 30000]);
}

// Randomized invariants over transaction sequences.
{
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  let ok = { transfers: true, cardpay: true, del: true, integer: true };
  for (let n = 0; n < 300; n++) {
    const expenses = [];
    const transfers = [];
    for (let i = 0; i < 12; i++) {
      const amt = 1 + Math.floor(rand() * 100000);
      const day = D(1 + Math.floor(rand() * 27));
      if (rand() < 0.5) expenses.push(exp(`e${i}`, day, amt, pick(['groceries', 'shopping']), pick(['checking', 'card', 'savings'])));
      else transfers.push(trf(`t${i}`, day, amt, pick(['checking', 'savings']), pick(['savings', 'checking', 'card']), {}));
    }
    const d = { expenses, incomes: [], transfers: transfers.filter((t) => t.fromAccountId !== t.toAccountId), investmentActivities: [] };
    const r = run(d);
    const internal = d.transfers.filter((t) => t.toAccountId !== 'card');
    const noInternal = run({ ...d, transfers: d.transfers.filter((t) => t.toAccountId === 'card') });
    // Internal transfers preserve combined cash.
    if (r.bal('checking') + r.bal('savings') !== noInternal.bal('checking') + noInternal.bal('savings')) ok.transfers = false;
    // Card payments never change spending.
    const noPay = run({ ...d, transfers: internal });
    if (noPay.summary.spent !== r.summary.spent) ok.cardpay = false;
    // Deleting everything returns opening balances.
    const gone = run({ expenses: expenses.map((e) => ({ ...e, deleted: true })), incomes: [], transfers: d.transfers.map((t) => ({ ...t, deleted: true })), investmentActivities: [] });
    if (gone.bal('checking') !== 100000 || gone.bal('savings') !== 10000 || gone.bal('card') !== 0) ok.del = false;
    if (![r.bal('checking'), r.bal('savings'), r.summary.spent, r.summary.netCash].every(Number.isInteger)) ok.integer = false;
  }
  eq('300 random sequences: internal transfers preserve combined cash', ok.transfers, true);
  eq('300 random sequences: card payments never add spending', ok.cardpay, true);
  eq('300 random sequences: deleting everything restores opening balances', ok.del, true);
  eq('300 random sequences: all amounts stay whole cents', ok.integer, true);
}

process.exit(done() ? 1 : 0);
