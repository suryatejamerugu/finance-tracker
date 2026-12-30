// Upcoming cash flow (lib/cashflow.ts). Invented data; expected values worked out by hand.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cf = load(resolve(here, '../src/lib/cashflow.ts'));
const { eq, done } = harness();

const base = { updatedAt: 1, deleted: false };
const acct = (id, type, extra = {}) => ({ ...base, id, name: id, type, currency: 'USD', initialAmount: 0, color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const entry = (id, type, amount, dayOfMonth, accountId, extra = {}) => ({ ...base, id, name: id, type, amount, dayOfMonth, accountId, categoryId: null, icon: 'tag', color: '#000', order: 0, ...extra });
const accounts = [acct('chk', 'checking'), acct('sav', 'savings'), acct('card', 'credit_card'), acct('inr', 'savings', { currency: 'INR' })];
const balances = new Map([['chk', 200000], ['sav', 50000], ['card', -30000], ['inr', 1000000]]);
const today = '2027-03-10';
const entries = [
  entry('rent', 'expense', 150000, 1, 'chk'), // overdue (Mar 1), still open
  entry('pay', 'income', 300000, 15, 'chk'), // Mar 15
  entry('net', 'expense', 6000, 12, 'chk'), // Mar 12, will be logged at a different amount
  entry('gym', 'expense', 4000, 11, 'chk', { skipped: ['2027-03-11'] }),
  entry('save', 'transfer', 50000, 20, 'chk', { toAccountId: 'sav' }), // Mar 20 (outside 7 days)
  entry('coffee', 'expense', 500, 1, null, { frequency: 'weekly', anchorDate: '2027-03-05' }), // no account: Mar 5 (overdue), 12, 19
  entry('fam', 'expense', 200000, 14, 'inr'), // INR
];
const expenses = [{ ...base, id: 'rec_net_2027-03-12', name: 'net', amount: 6500, date: '2027-03-12', categoryId: null, accountId: 'chk', text: '', recurringId: 'net', occurrence: '2027-03-12' }];
const input = { entries, expenses, incomes: [], transfers: [], accounts, balances, homeCurrency: 'USD', cardsDue: new Map([['card', { statementBalance: 30000, nextDueDate: '2027-03-16' }]]) };

const week = cf.projectCashFlow(input, today, 7); // through Mar 17
const keyState = week.events.map((e) => `${e.key}:${e.state}`);
eq('window ends 7 days out', week.to, '2027-03-17');
eq('events in order with states', keyState, [
  'rent|2027-03-01:open',
  'coffee|2027-03-05:open',
  'gym|2027-03-11:skipped',
  'net|2027-03-12:logged',
  'coffee|2027-03-12:open',
  'fam|2027-03-14:open',
  'pay|2027-03-15:open',
  'card:card|2027-03-16:open',
]);
eq('overdue marked', week.events[0].status, 'overdue');
const net = week.events.find((e) => e.key === 'net|2027-03-12');
eq('logged at a different amount is marked modified', [net.loggedAmount, net.modified], [6500, true]);
// USD at cash accounts: in 3000.00 (pay); out 1500.00 (rent). Logged, skipped, unassigned and the card statement are not counted.
eq('USD expected in/out/net', week.byCurrency.get('USD'), { expectedIn: 300000, expectedOut: 150000, net: 150000 });
eq('INR kept separate', week.byCurrency.get('INR'), { expectedIn: 0, expectedOut: 200000, net: -200000 });
eq('occurrences without an account are counted as unassigned', week.unassigned, 2);
const chk = week.accounts.find((a) => a.account.id === 'chk');
// 2000 − 1500 (rent, overdue → today) = 500 lowest on Mar 10; +3000 on Mar 15 = 3500.
eq('checking projection', [chk.current, chk.lowest, chk.lowestDate, chk.projected], [200000, 50000, '2027-03-10', 350000]);
eq('accounts without open events are not projected', week.accounts.map((a) => a.account.id).sort(), ['chk', 'inr']);
eq('card statement is informational (no balance effect)', week.events.find((e) => e.source === 'card-statement').effects, []);

const month = cf.projectCashFlow(input, today, 30); // through Apr 9
eq('30 days includes next month', month.events.filter((e) => e.entry?.id === 'rent').map((e) => e.dueDate), ['2027-03-01', '2027-04-01']);
eq('a recurring card or savings payment suppresses nothing else', month.events.some((e) => e.key === 'save|2027-03-20'), true);
// Transfer checking → savings moves the projected balances but is not money in or out.
const sav = month.accounts.find((a) => a.account.id === 'sav');
eq('transfer moves money between projected accounts', sav.projected, 100000);
const usd = month.byCurrency.get('USD');
// in: pay 3000; out: rent×2 3000. The savings move and the unassigned coffee are not counted.
eq('30-day USD totals', usd, { expectedIn: 300000, expectedOut: 300000, net: 0 });
const inv = cf.projectCashFlow({ ...input, accounts: [...accounts, acct('brk', 'investment')], entries: [entry('inv', 'transfer', 25000, 12, 'chk', { toAccountId: 'brk' })] }, today, 7);
eq('a move to an investment account is money out of cash', inv.byCurrency.get('USD'), { expectedIn: 0, expectedOut: 25000, net: -25000 });

// Logging the same occurrence twice cannot double count: the row id is deterministic, and logged rows leave the projection.
const twice = cf.projectCashFlow({ ...input, incomes: [{ ...base, id: 'rec_pay_2027-03-15', name: 'pay', amount: 300000, date: '2027-03-15', accountId: 'chk', sourceId: null, recurringId: 'pay', occurrence: '2027-03-15' }] }, today, 7);
eq('logged paycheck leaves expected income', twice.byCurrency.get('USD').expectedIn, 0);
eq('card statement hidden when a recurring card payment is in the window', cf.projectCashFlow({ ...input, entries: [...entries, entry('cardpay', 'transfer', 30000, 16, 'chk', { toAccountId: 'card' })] }, today, 7).events.some((e) => e.source === 'card-statement'), false);
eq('nothing configured, nothing projected', cf.projectCashFlow({ ...input, entries: [], cardsDue: new Map() }, today, 30).events, []);
// Range edges: the 15-day window runs through Mar 25 (today + 15), so a bill on
// the 25th is in it and one on the 26th is not.
{
  const edge = { ...input, entries: [entry('in15', 'expense', 1000, 25, 'chk'), entry('out16', 'expense', 1000, 26, 'chk')], cardsDue: new Map() };
  const f = cf.projectCashFlow(edge, today, 15);
  eq('15 days ends today + 15', f.to, '2027-03-25');
  eq('day 15 included, day 16 not', f.events.map((e) => e.entry?.id), ['in15']);
}

process.exitCode = done();
