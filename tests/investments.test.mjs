// Investments: platforms, types, activity, ledger rows, linking, recurring, figures.
// All data is invented. Expected figures are worked out by hand beside each check.
// The rules under test: every tracked balance an investment touches moves exactly once,
// investing is a savings allocation (never spending, never income), withdrawals are not
// income, fees are spending, a linked transaction keeps its effect unless the user chose
// to count it as investing, and amounts in different currencies are never added together.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const I = load(resolve(here, '../src/lib/investments.ts'));
const R = load(resolve(here, '../src/lib/recurrence.ts'));
const merge = load(resolve(here, '../src/lib/merge.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, type, initial = 0, extra = {}) =>
  row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const platform = (id, name, currency, accountId = null, extra = {}) =>
  row({ id, name, accountName: '', currency, platformType: 'brokerage', icon: 'trending-up', color: '#123456', notes: '', status: 'active', accountId, categoryId: null, order: 0, ...extra });
const activity = (id, kind, platformId, date, amount, currency, extra = {}) =>
  row({ id, kind, platformId, typeId: null, date, amount, currency, asset: '', note: '', ...extra });

// Accounts: a US checking account with $10,000.00, a US savings account, a brokerage account
// and a retirement account (both type 'investment', starting at zero), and an Indian savings
// account with ₹2,00,000.00.
const bank = account('bank', 'checking', 1000000);
const sav = account('sav', 'savings', 500000);
const brk = account('brk', 'investment', 0);
const ret = account('ret', 'investment', 0);
const inr = account('inr', 'savings', 20000000, { currency: 'INR' });
const accounts = [bank, sav, brk, ret, inr];
const cats = [
  row({ id: 'inv', name: 'Investment', budgets: { USD: 200000, INR: 5000000 }, icon: 'trending-up', color: '#000', order: 0 }),
  row({ id: 'groc', name: 'Groceries', budgets: { USD: 50000 }, icon: 'cart', color: '#000', order: 1 }),
];
const settings = { id: 'settings', currency: 'USD', locale: 'en-US', updatedAt: 1 };

// Platforms: Harbor Brokerage (USD, tracked by 'brk'), Lumen Crypto (USD, no tracked account),
// Sahyadri Funds (INR, no tracked account), Northwind 401(k) (USD, tracked by 'ret').
const P1 = platform('p1', 'Harbor Brokerage', 'USD', 'brk');
const P2 = platform('p2', 'Lumen Crypto', 'USD');
const P3 = platform('p3', 'Sahyadri Funds', 'INR');
const P4 = platform('p4', 'Northwind 401(k)', 'USD', 'ret', { platformType: 'retirement' });
const platforms = [P1, P2, P3, P4];

/** Applies a ledger plan the way the store does, returning the rows it writes and the activity as saved. */
function apply(a, p, toP = null, categoryId = 'inv') {
  const plan = I.planLedger(a, p, accounts, categoryId, toP);
  const out = { expenses: [], incomes: [], transfers: [], plan };
  let main = null;
  let fee = null;
  if (plan.transfer) {
    out.transfers.push(row({ id: `${a.id}-t`, ...plan.transfer }));
    main = { table: 'transfers', id: `${a.id}-t` };
  } else if (plan.income) {
    out.incomes.push(row({ id: `${a.id}-i`, ...plan.income }));
    main = { table: 'incomes', id: `${a.id}-i` };
  }
  if (plan.fee) {
    out.expenses.push(row({ id: `${a.id}-f`, ...plan.fee }));
    if (main) fee = `${a.id}-f`;
    else main = { table: 'expenses', id: `${a.id}-f` };
  }
  out.activity = { ...a, txTable: main?.table ?? null, txId: main?.id ?? null, managed: !!main, feeTxId: fee };
  return out;
}

function ledger({ expenses = [], incomes = [], transfers = [], investmentActivities = [] }) {
  const movements = acc.buildMovements({ accounts, categories: cats, incomeCategories: [], expenses, incomes, transfers, investmentActivities }, 'USD');
  const balances = acc.accountBalances(accounts, movements);
  const totals = (cur) => acc.totalsOf(movements.filter((m) => m.currency === cur));
  const usage = (month, cur) => acc.categoryUsage(movements, month, cur);
  return { movements, balances, totals, usage, b: (id) => balances.get(id) };
}

/* -------------------------------- Types -------------------------------- */
{
  const list = I.investmentTypeList([]);
  eq('19 built-in types, none stored', list.length, 19);
  eq('built-in names include the requested ones', ['Stocks', 'Crypto', 'ETFs', 'Mutual funds', 'Index funds', 'Bonds', 'Retirement accounts', '401(k)', 'IRA', 'Roth IRA', 'Fixed deposits', 'Recurring deposits', 'Gold', 'Silver', 'Real estate', 'REITs', 'Private investments', 'Other'].every((n) => list.some((t) => t.name === n)), true);
  eq('Indian provident fund type present', list.some((t) => /EPF/.test(t.name)), true);
  eq('suggested icons: stocks candlestick, crypto bitcoin, ETF pie', [list.find((t) => t.id === 'inv-stocks').icon, list.find((t) => t.id === 'inv-crypto').icon, list.find((t) => t.id === 'inv-etfs').icon], ['chart-candlestick', 'bitcoin', 'chart-pie']);
  eq('"stock" duplicates the built-in "Stocks"', I.duplicateType(list, ' stock ')?.id, 'inv-stocks');
  eq('"ETF" duplicates "ETFs"', I.duplicateType(list, 'etf')?.id, 'inv-etfs');
  eq('a new name is not a duplicate', I.duplicateType(list, 'Art'), null);
  const stored = [row({ id: 'inv-stocks', name: 'US stocks', icon: 'chart-line', color: '#111111', order: 0, categoryId: 'inv' }), row({ id: 'invtype_x', name: 'Art', icon: 'gem', color: '#222222', order: 30, categoryId: null })];
  const list2 = I.investmentTypeList(stored);
  eq('a built-in edited keeps its id (no second copy)', list2.filter((t) => t.id === 'inv-stocks').length, 1);
  eq('the edit is applied', list2.find((t) => t.id === 'inv-stocks').name, 'US stocks');
  eq('custom type listed after built-ins', list2.at(-1).name, 'Art');
  eq('custom type duplicate is caught', I.duplicateType(list2, 'ART')?.id, 'invtype_x');
  eq('renaming a type to its own name is fine', I.duplicateType(list2, 'Art', 'invtype_x'), null);
  eq('a stored row for a built-in, synced twice, still yields one', I.investmentTypeList([...stored, ...stored]).filter((t) => t.id === 'inv-stocks').length, 1);
  const hidden = I.investmentTypeList([row({ id: 'inv-gold', name: 'Gold', icon: 'gem', color: '#ca8a04', order: 13, categoryId: null, hidden: true })]);
  eq('a hidden built-in stays in the list, flagged', hidden.find((t) => t.id === 'inv-gold').hidden, true);
}

/* ------------------------------ Platforms ------------------------------ */
{
  eq('same platform name (any case) is a duplicate', I.duplicatePlatform(platforms, 'harbor  brokerage', '')?.id, 'p1');
  eq('same name, different account name is allowed', I.duplicatePlatform(platforms, 'Harbor Brokerage', 'Roth IRA'), null);
  const archived = [...platforms, platform('p9', 'Old Exchange', 'USD', null, { status: 'archived' })];
  eq('an archived platform still counts as a duplicate', I.duplicatePlatform(archived, 'old exchange', '')?.id, 'p9');
  eq('a deleted platform does not', I.duplicatePlatform([platform('p8', 'Gone', 'USD', null, { deleted: true })], 'Gone', ''), null);
}

/* ------------------- Direct investment, tracked account ------------------ */
{
  // $500.00 from checking into Harbor Brokerage (tracked by 'brk').
  const a = activity('a1', 'invest', 'p1', '2026-12-10', 50000, 'USD', { funding: 'tracked', accountId: 'bank', typeId: 'inv-stocks' });
  const w = apply(a, P1);
  eq('direct investment: one transfer, bank → brokerage', [w.transfers.length, w.transfers[0].fromAccountId, w.transfers[0].toAccountId, w.transfers[0].amount], [1, 'bank', 'brk', 50000]);
  eq('it counts toward the investment budget category', w.transfers[0].categoryId, 'inv');
  const L = ledger({ transfers: w.transfers, investmentActivities: [w.activity] });
  eq('bank 10,000.00 − 500.00 = 9,500.00', L.b('bank'), 950000);
  eq('brokerage account 0 + 500.00', L.b('brk'), 50000);
  const t = L.totals('USD');
  eq('not spending, not income', [t.spending, t.income], [0, 0]);
  eq('savings allocation 500.00, cash out 500.00', [t.savings, t.cashOut], [50000, 50000]);
  eq('investment budget used 500.00 in December', L.usage('2026-12', 'USD').get('inv'), 50000);
  eq('groceries budget untouched', L.usage('2026-12', 'USD').get('groc') ?? 0, 0);
  const f = I.figuresByCurrency([w.activity]).get('USD');
  eq('figures: invested 500, put in 500 (yours), net 500', [f.invested, f.putIn, f.yours, f.fromOthers, f.net], [50000, 50000, 50000, 0, 50000]);
  // Logging the same thing twice through the store reuses ids; here: the activity marks the transfer once.
  const twice = ledger({ transfers: w.transfers, investmentActivities: [w.activity, w.activity] });
  eq('the same activity listed twice still moves the bank once', twice.b('bank'), 950000);
}

/* ---------------------- Deposit then purchase: no double count ---------------------- */
{
  const dep = activity('d1', 'deposit', 'p1', '2026-12-01', 50000, 'USD', { funding: 'tracked', accountId: 'bank' });
  const buy = activity('b1', 'buy', 'p1', '2026-12-02', 50000, 'USD', { typeId: 'inv-etfs' });
  const w = apply(dep, P1);
  const wb = apply(buy, P1);
  eq('a purchase from platform cash creates no ledger row', [wb.transfers.length, wb.expenses.length, wb.activity.managed], [0, 0, false]);
  const f = I.figuresByCurrency([w.activity, wb.activity]).get('USD');
  eq('deposit 500 + buy 500: put in 500, invested 500 (not 1,000)', [f.putIn, f.invested, f.net], [50000, 50000, 50000]);
  eq('platform cash after deposit and purchase: 0', I.platformCash([w.activity, wb.activity], 'p1'), 0);
  eq('platform cash after the deposit alone: 500', I.platformCash([w.activity], 'p1'), 50000);
  eq('platform cash unknown without deposits or sales', I.platformCash([wb.activity], 'p1'), null);
  const div = (acct) => activity('dv', 'dividend', 'p1', '2026-12-04', 1000, 'USD', { accountId: acct });
  eq('a dividend paid into the platform\'s own account stays as platform cash', I.platformCash([w.activity, div('brk')], 'p1', 'brk'), 51000);
  eq('a dividend paid out to the bank does not', I.platformCash([w.activity, div('bank')], 'p1', 'brk'), 50000);
  eq('platform cash that would go negative is shown as not known', I.platformCash([w.activity, activity('b2', 'buy', 'p1', '2026-12-03', 90000, 'USD')], 'p1'), null);
  const L = ledger({ transfers: [...w.transfers, ...wb.transfers], investmentActivities: [w.activity, wb.activity] });
  eq('bank moved once by the deposit only', L.b('bank'), 950000);
  eq('savings 500 once', L.totals('USD').savings, 50000);
}

/* ----------------------- Untracked platform and funding ----------------------- */
{
  // $200.00 from checking into Lumen Crypto, which has no tracked account.
  const a = activity('c1', 'invest', 'p2', '2026-12-05', 20000, 'USD', { funding: 'tracked', accountId: 'bank', typeId: 'inv-crypto' });
  const w = apply(a, P2);
  eq('platform without an account: transfer out of the bank to nowhere tracked', [w.transfers[0].fromAccountId, w.transfers[0].toAccountId], ['bank', null]);
  const L = ledger({ transfers: w.transfers, investmentActivities: [w.activity] });
  eq('bank − 200.00 once', L.b('bank'), 980000);
  eq('counted as investing (savings), not spending', [L.totals('USD').savings, L.totals('USD').spending], [20000, 0]);
  const bare = ledger({ transfers: w.transfers });
  eq('without the activity, the same transfer would not count as savings', bare.totals('USD').savings, 0);

  // $300.00 into Lumen Crypto from an account not tracked here: a record only.
  const u = apply(activity('c2', 'invest', 'p2', '2026-12-06', 30000, 'USD', { funding: 'untracked' }), P2);
  eq('untracked funding, untracked platform: no ledger rows', [u.transfers.length, u.expenses.length, u.activity.managed], [0, 0, false]);
  eq('...and it says so', u.plan.recordOnly.length > 0, true);
  eq('still counted in the figures as yours', I.figuresByCurrency([u.activity]).get('USD').yours, 30000);

  // $300.00 into Harbor (tracked) from an untracked account: only the brokerage account rises.
  const v = apply(activity('c3', 'invest', 'p1', '2026-12-06', 30000, 'USD', { funding: 'untracked' }), P1);
  const Lv = ledger({ transfers: v.transfers, investmentActivities: [v.activity] });
  eq('untracked funding into a tracked platform: bank unchanged, brokerage + 300', [Lv.b('bank'), Lv.b('brk')], [1000000, 30000]);
  eq('no tracked cash moved', [Lv.totals('USD').cashIn, Lv.totals('USD').cashOut], [0, 0]);
  eq('it is your saving', Lv.totals('USD').savings, 30000);
}

/* ------------------------- Third-party contributions ------------------------- */
{
  // Employer puts $300.00 into Northwind 401(k) (tracked by 'ret').
  const a = activity('e1', 'contribution', 'p4', '2026-12-15', 30000, 'USD', { funding: 'third_party', contributor: 'employer', payer: 'Acme Corp', typeId: 'inv-401k' });
  const w = apply(a, P4);
  eq('employer contribution: arrives in the retirement account from no account of yours', [w.transfers[0].fromAccountId, w.transfers[0].toAccountId, w.transfers[0].funding], [null, 'ret', 'third_party']);
  const L = ledger({ transfers: w.transfers, investmentActivities: [w.activity] });
  eq('retirement account + 300, your bank unchanged', [L.b('ret'), L.b('bank')], [30000, 1000000]);
  const t = L.totals('USD');
  eq('not income, not your savings, not cash in, not spending', [t.income, t.savings, t.cashIn, t.spending], [0, 0, 0, 0]);
  const f = I.figuresByCurrency([w.activity]).get('USD');
  eq('figures: from others 300, yours 0, invested 300', [f.fromOthers, f.yours, f.invested], [30000, 0, 30000]);
  // Family money deposited to an untracked platform: record only.
  const fam = apply(activity('e2', 'deposit', 'p2', '2026-12-16', 10000, 'USD', { funding: 'third_party', contributor: 'family' }), P2);
  eq('third-party money to an untracked platform changes no account', fam.transfers.length, 0);
  // Third-party deposit to a tracked platform is not your saving either.
  const fam2 = apply(activity('e3', 'deposit', 'p1', '2026-12-16', 10000, 'USD', { funding: 'third_party', contributor: 'family' }), P1);
  const L2 = ledger({ transfers: fam2.transfers, investmentActivities: [fam2.activity] });
  eq('family deposit into a tracked platform: account + 100, not your savings', [L2.b('brk'), L2.totals('USD').savings, L2.totals('USD').income], [10000, 0, 0]);
}

/* ------------------------------------ Fees ------------------------------------ */
{
  // $1,000.00 invested from checking with a $5.00 fee.
  const a = activity('f1', 'invest', 'p1', '2026-12-11', 100000, 'USD', { funding: 'tracked', accountId: 'bank', fees: 500 });
  const w = apply(a, P1);
  eq('fee is a separate expense of kind fee from the funding account', [w.expenses.length, w.expenses[0].kind, w.expenses[0].accountId, w.expenses[0].amount], [1, 'fee', 'bank', 500]);
  const L = ledger({ transfers: w.transfers, expenses: w.expenses, investmentActivities: [w.activity] });
  eq('bank 10,000 − 1,000 − 5 = 8,995', L.b('bank'), 899500);
  eq('the fee is spending, the investment is savings', [L.totals('USD').spending, L.totals('USD').savings], [500, 100000]);
  eq('investment budget used: 1,005.00', L.usage('2026-12', 'USD').get('inv'), 100500);
  eq('figures: invested 1,000, fees 5', [I.figuresByCurrency([w.activity]).get('USD').invested, I.figuresByCurrency([w.activity]).get('USD').fees], [100000, 500]);
  // A platform fee on a platform without an account: record only.
  const pf = apply(activity('f2', 'fee', 'p2', '2026-12-12', 300, 'USD'), P2);
  eq('platform fee, untracked platform: no expense', pf.expenses.length, 0);
  const pf2 = apply(activity('f3', 'fee', 'p1', '2026-12-12', 300, 'USD'), P1);
  eq('platform fee, tracked platform: expense from the platform account', [pf2.expenses[0].accountId, pf2.activity.txTable], ['brk', 'expenses']);
}

/* ------------------------------- Cross-currency ------------------------------- */
{
  // ₹51,000.00 leaves the Indian account (incl. ₹300.00 conversion fee); $600.00 arrives at Harbor.
  const a = activity('x1', 'invest', 'p1', '2026-12-20', 60000, 'USD', { funding: 'tracked', accountId: 'inr', sourceAmount: 5100000, sourceCurrency: 'INR', fxRate: 0.01182, fxFee: 30000 });
  const w = apply(a, P1);
  const t = w.transfers[0];
  eq('cross-currency transfer: ₹51,000 out, $600 in, fee and rate kept', [t.amount, t.toAmount, t.fxFee, t.fxRate], [5100000, 60000, 30000, 0.01182]);
  const L = ledger({ transfers: w.transfers, investmentActivities: [w.activity] });
  eq('Indian account ₹2,00,000 − ₹51,000 = ₹1,49,000', L.b('inr'), 14900000);
  eq('brokerage + $600', L.b('brk'), 60000);
  eq('USD and INR totals stay apart: savings $600, INR conversion fee is spending', [L.totals('USD').savings, L.totals('INR').spending], [60000, 30000]);
  eq('INR investment budget used ₹51,000', L.usage('2026-12', 'INR').get('inv'), 5100000);
  const fig = I.figuresByCurrency([w.activity]);
  eq('figures only in USD (the platform currency)', [...fig.keys()], ['USD']);
  const fund = I.byFundingAccount([w.activity], accounts);
  eq('funding breakdown in the account currency: ₹51,000 from inr', [fund[0].label, fund[0].currency, fund[0].amount], ['inr', 'INR', 5100000]);

  // Same from INR to Lumen Crypto (no tracked account): the conversion fee is still spending.
  const b = apply(activity('x2', 'invest', 'p2', '2026-12-21', 30000, 'USD', { funding: 'tracked', accountId: 'inr', sourceAmount: 2560000, sourceCurrency: 'INR', fxFee: 20000 }), P2);
  const Lb = ledger({ transfers: b.transfers, investmentActivities: [b.activity] });
  eq('INR → untracked USD platform: ₹25,600 out of inr', Lb.b('inr'), 20000000 - 2560000);
  eq('₹25,400 savings, ₹200 fee spending', [Lb.totals('INR').savings, Lb.totals('INR').spending], [2540000, 20000]);

  // An INR platform with INR funding has no conversion.
  const c = apply(activity('x3', 'invest', 'p3', '2026-12-05', 500000, 'INR', { funding: 'tracked', accountId: 'inr', typeId: 'inv-mutual-funds' }), P3);
  const Lc = ledger({ transfers: c.transfers, investmentActivities: [c.activity] });
  eq('INR SIP ₹5,000 from inr: savings ₹5,000, no fee', [Lc.b('inr'), Lc.totals('INR').savings, Lc.totals('INR').spending], [19500000, 500000, 0]);
  const both = I.figuresByCurrency([w.activity, c.activity]);
  eq('USD and INR figures are never added', [both.get('USD').putIn, both.get('INR').putIn], [60000, 500000]);
}

/* --------------------------------- Withdrawals -------------------------------- */
{
  // $250.00 taken out of Harbor (tracked) into checking, $5.00 fee.
  const a = activity('w1', 'withdrawal', 'p1', '2026-12-22', 25000, 'USD', { accountId: 'bank', fees: 500 });
  const w = apply(a, P1);
  eq('withdrawal: transfer brokerage → bank of the net 245.00', [w.transfers[0].fromAccountId, w.transfers[0].toAccountId, w.transfers[0].amount], ['brk', 'bank', 24500]);
  eq('fee 5.00 from the brokerage account', [w.expenses[0].accountId, w.expenses[0].amount], ['brk', 500]);
  const L = ledger({ transfers: w.transfers, expenses: w.expenses, investmentActivities: [w.activity] });
  eq('bank + 245, brokerage − 250', [L.b('bank'), L.b('brk')], [1024500, -25000]);
  const t = L.totals('USD');
  eq('a withdrawal is not income, not savings', [t.income, t.savings], [0, 0]);
  eq('cash in 245, fee spending 5', [t.cashIn, t.spending], [24500, 500]);
  // From an untracked platform into the savings account: never counted as a new saving.
  const s = apply(activity('w2', 'withdrawal', 'p2', '2026-12-22', 10000, 'USD', { accountId: 'sav' }), P2);
  const Ls = ledger({ transfers: s.transfers, investmentActivities: [s.activity] });
  eq('withdrawal into savings: + 100, savings total 0, income 0', [Ls.b('sav'), Ls.totals('USD').savings, Ls.totals('USD').income], [510000, 0, 0]);
  const bare = ledger({ transfers: s.transfers });
  eq('(without the activity the same transfer would have read as a saving)', bare.totals('USD').savings, 10000);
  // Net contributions = put in − withdrawn.
  const dep = activity('w0', 'invest', 'p1', '2026-12-01', 100000, 'USD', { funding: 'tracked', accountId: 'bank' });
  const f = I.figuresByCurrency([dep, a]).get('USD');
  eq('net contributions 1,000 − 250 = 750', [f.putIn, f.withdrawn, f.net], [100000, 25000, 75000]);
  // Cross-currency withdrawal into the Indian account: what arrived is entered in INR.
  const x = apply(activity('w3', 'withdrawal', 'p2', '2026-12-23', 10000, 'USD', { accountId: 'inr', received: 840000 }), P2);
  eq('USD withdrawal arriving in INR: ₹8,400 into inr', [x.transfers[0].amount, x.transfers[0].toAccountId], [840000, 'inr']);
}

/* ------------------------- Moves, dividends, historical ------------------------- */
{
  const m = activity('m1', 'move', 'p1', '2026-12-24', 10000, 'USD', { toPlatformId: 'p4' });
  const w = apply(m, P1, P4);
  const L = ledger({ transfers: w.transfers, investmentActivities: [w.activity] });
  eq('move between tracked platforms: brk − 100, ret + 100', [L.b('brk'), L.b('ret')], [-10000, 10000]);
  eq('a move is not a saving, not spending, not income', [L.totals('USD').savings, L.totals('USD').spending, L.totals('USD').income], [0, 0, 0]);
  const overall = I.figuresByCurrency([w.activity]).get('USD');
  eq('a move changes neither total put in nor withdrawn', [overall.putIn, overall.withdrawn, overall.net], [0, 0, 0]);
  const per = I.summarizePlatforms({ ...base(), investmentActivities: [w.activity] }, '2026-12-29');
  eq('per platform: Harbor net − 100, Northwind net + 100', [per.find((p) => p.platform.id === 'p1').all.net, per.find((p) => p.platform.id === 'p4').all.net], [-10000, 10000]);

  const d = apply(activity('dv1', 'dividend', 'p1', '2026-12-24', 1200, 'USD', { accountId: 'bank', sourceId: 'div' }), P1);
  eq('dividend with an income source: income row into the bank', [d.incomes.length, d.incomes[0].accountId, d.incomes[0].sourceId], [1, 'bank', 'div']);
  const d2 = apply(activity('dv2', 'dividend', 'p1', '2026-12-24', 1200, 'USD', {}), P1);
  eq('dividend without a source: record only, never income', [d2.incomes.length, d2.activity.managed], [0, false]);

  const h = apply(activity('h1', 'invest', 'p1', '2025-03-10', 70000, 'USD', { funding: 'tracked', accountId: 'bank', historical: true }), P1);
  eq('historical investment: no ledger rows at all', [h.transfers.length, h.expenses.length, h.incomes.length], [0, 0, 0]);
  const Lh = ledger({ investmentActivities: [h.activity] });
  eq('historical: balances unchanged', [Lh.b('bank'), Lh.b('brk')], [1000000, 0]);
  eq('historical: counted in all-time figures', I.figuresByCurrency([h.activity]).get('USD').putIn, 70000);
}

function base() {
  return { accounts, categories: cats, incomeCategories: [row({ id: 'div', name: 'Dividend', color: '#000', icon: 'tag', order: 0 })], expenses: [], incomes: [], transfers: [], recurringEntries: [], investmentPlatforms: platforms, investmentTypes: [], investmentActivities: [], settings };
}

/* ------------------------------ Linking existing ------------------------------ */
{
  // An older $400.00 expense filed under Investment, from checking.
  const old = row({ id: 'old1', name: 'Harbor buy', date: '2026-11-04', amount: 40000, categoryId: 'inv', accountId: 'bank', text: '' });
  const plain = ledger({ expenses: [old] });
  eq('before linking: spending 400, bank 9,600', [plain.totals('USD').spending, plain.b('bank')], [40000, 960000]);
  const link = row({ id: acc.investmentLinkId('expenses', 'old1'), kind: 'invest', platformId: 'p1', date: old.date, amount: 40000, currency: 'USD', asset: '', note: '', txTable: 'expenses', txId: 'old1', managed: false, reclassify: false });
  const kept = ledger({ expenses: [old], investmentActivities: [link] });
  eq('linked, not reclassified: spending still 400, bank unchanged', [kept.totals('USD').spending, kept.totals('USD').savings, kept.b('bank')], [40000, 0, 960000]);
  const moved = ledger({ expenses: [old], investmentActivities: [{ ...link, reclassify: true }] });
  eq('linked and counted as investing: spending 0, savings 400', [moved.totals('USD').spending, moved.totals('USD').savings], [0, 40000]);
  eq('...bank still 9,600 (no second deduction)', moved.b('bank'), 960000);
  eq('...budget usage unchanged at 400', moved.usage('2026-11', 'USD').get('inv'), 40000);
  const part = ledger({ expenses: [old], investmentActivities: [{ ...link, reclassify: true, allocated: 30000 }] });
  eq('only $300 of it invested: spending 100, savings 300', [part.totals('USD').spending, part.totals('USD').savings], [10000, 30000]);
  const unlinked = ledger({ expenses: [old], investmentActivities: [{ ...link, reclassify: true, deleted: true }] });
  eq('unlinking puts it back exactly: spending 400, savings 0, bank 9,600', [unlinked.totals('USD').spending, unlinked.totals('USD').savings, unlinked.b('bank')], [40000, 0, 960000]);

  // An older transfer checking → brokerage (already a saving).
  const tr = row({ id: 'old2', name: 'To Harbor', date: '2026-10-02', amount: 25000, fromAccountId: 'bank', toAccountId: 'brk' });
  const lk = row({ id: acc.investmentLinkId('transfers', 'old2'), kind: 'deposit', platformId: 'p1', date: tr.date, amount: 25000, currency: 'USD', asset: '', note: '', txTable: 'transfers', txId: 'old2', managed: false, reclassify: true });
  const L = ledger({ transfers: [tr], investmentActivities: [lk] });
  eq('linked transfer into the brokerage: saved once (250), not twice', L.totals('USD').savings, 25000);
  eq('balances as before linking', [L.b('bank'), L.b('brk')], [975000, 25000]);
  eq('one link id per transaction, the same on every device', acc.investmentLinkId('transfers', 'old2'), 'invlink_transfers_old2');

  // Candidates: already linked, created by investments, loan-linked and reversed rows are left out.
  const data = {
    ...base(),
    expenses: [old, row({ id: 'g1', name: 'Fresh Market', date: '2026-11-05', amount: 6000, categoryId: 'groc', accountId: 'bank', text: '' }), row({ id: 'lo', name: 'Loan EMI', date: '2026-11-05', amount: 9000, categoryId: null, accountId: 'bank', text: '' })],
    transfers: [tr, row({ id: 'mg', name: 'Investment · Harbor', date: '2026-12-10', amount: 50000, fromAccountId: 'bank', toAccountId: 'brk' }), row({ id: 'rv', name: 'Bounced', date: '2026-12-01', amount: 100, fromAccountId: 'bank', toAccountId: 'brk', reversed: true })],
    investmentActivities: [lk, row({ id: 'act', kind: 'invest', platformId: 'p1', date: '2026-12-10', amount: 50000, currency: 'USD', asset: '', note: '', txTable: 'transfers', txId: 'mg', managed: true })],
    loanEvents: [row({ id: acc.linkId('expenses', 'lo') })],
  };
  const cands = I.linkCandidates(data);
  const ids = cands.map((c) => c.id).sort();
  eq('candidates leave out linked, created, loan-linked and reversed rows', ids, ['g1', 'old1']);
  eq('the Investment-category expense is suggested first', [cands[0].id, cands[0].reason], ['old1', 'In Investment']);
  eq('filter by amount range', I.filterCandidates(cands, { min: 10000 }).map((c) => c.id), ['old1']);
  eq('filter by text', I.filterCandidates(cands, { query: 'fresh' }).map((c) => c.id), ['g1']);
  eq('filter by date range', I.filterCandidates(cands, { from: '2026-11-05', to: '2026-11-30' }).map((c) => c.id), ['g1']);
  eq('filter by category', I.filterCandidates(cands, { categoryId: 'inv' }).map((c) => c.id), ['old1']);
  eq('suggested only', I.filterCandidates(cands, { suggestedOnly: true }).map((c) => c.id), ['old1']);
  eq('filter by currency', I.filterCandidates(cands, { currency: 'INR' }).length, 0);

  const drafts = [
    { table: 'expenses', id: 'old1', kind: 'invest', amount: 40000, allocated: null, typeId: null, asset: '', reclassify: true },
    { table: 'expenses', id: 'g1', kind: 'invest', amount: 6000, allocated: null, typeId: null, asset: '', reclassify: false },
  ];
  const handEntered = row({ id: 'hand', kind: 'invest', platformId: 'p1', date: '2026-11-04', amount: 40000, currency: 'USD', asset: '', note: '', historical: true });
  const pv = I.linkPreview(drafts, cands, 'p1', [handEntered]);
  eq('preview: 2 linked, put in 460', [pv.count, pv.putIn], [2, 46000]);
  eq('preview: spending down 400 USD only for the one counted as investing', [...pv.spendingDown.entries()], [['USD', 40000]]);
  eq('preview: one stays spending', pv.staysSpending, 1);
  eq('preview: flags a hand-entered record with the same date and amount', pv.maybeDuplicates.map((d) => d.activity.id), ['hand']);
  eq('a draft with more allocated than the transaction is refused', I.linkDraftProblem({ ...drafts[0], allocated: 50000 }, 40000) !== null, true);
  eq('a valid draft passes', I.linkDraftProblem(drafts[0], 40000), null);
}

/* ---------------------------------- Recurring ---------------------------------- */
{
  const entry = row({ id: 'rec1', name: 'Invest · Harbor', type: 'transfer', amount: 25000, accountId: 'bank', toAccountId: 'brk', categoryId: null, frequency: 'monthly', anchorDate: '2026-10-15', dayOfMonth: 15, icon: 'x', color: '#000', order: 0, investment: { platformId: 'p1', typeId: 'inv-index-funds', funding: 'tracked' } });
  const open = R.openOccurrences([entry], [], '2026-12-20', '2026-12-31');
  eq('recurring investment: December occurrence is open until logged', open.map((o) => o.dueDate), ['2026-12-15']);
  const id = I.occurrenceActivityId('rec1', '2026-12-15');
  eq('occurrence activity id is stable', id, 'invocc_rec1_2026-12-15');
  const logged = activity(id, 'invest', 'p1', '2026-12-15', 25000, 'USD', { recurringId: 'rec1', occurrence: '2026-12-15', funding: 'untracked' });
  eq('a logged occurrence (even with no transaction) is no longer open', R.openOccurrences([entry], [logged], '2026-12-20', '2026-12-31').length, 0);
  const w = apply({ ...logged, funding: 'tracked', accountId: 'bank' }, P1);
  eq('the logged transfer carries the occurrence', [w.transfers[0].recurringId, w.transfers[0].occurrence], ['rec1', '2026-12-15']);
  eq('entry map points recurring entries at their platform', [...I.investmentEntryMap([entry], platforms).entries()], [['rec1', 'p1']]);
  eq('an entry whose platform was deleted is not an investment entry', I.investmentEntryMap([entry], [{ ...P1, deleted: true }]).size, 0);
}

/* ---------------------------------- Overview ---------------------------------- */
{
  const acts = [
    activity('o1', 'invest', 'p1', '2026-12-03', 50000, 'USD', { funding: 'tracked', accountId: 'bank', typeId: 'inv-stocks' }),
    activity('o2', 'invest', 'p2', '2026-11-03', 20000, 'USD', { funding: 'tracked', accountId: 'bank', typeId: 'inv-crypto' }),
    activity('o3', 'contribution', 'p4', '2026-12-15', 30000, 'USD', { funding: 'third_party', typeId: 'inv-401k' }),
    activity('o4', 'invest', 'p3', '2026-12-05', 500000, 'INR', { funding: 'tracked', accountId: 'inr', typeId: 'inv-mutual-funds' }),
    activity('o5', 'withdrawal', 'p2', '2026-12-22', 5000, 'USD', { accountId: 'bank' }),
    activity('o6', 'invest', 'p1', '2025-06-03', 10000, 'USD', { funding: 'tracked', historical: true, typeId: 'inv-stocks' }),
    activity('o7', 'invest', 'p1', '2026-12-04', 99999, 'USD', { deleted: true }),
  ];
  const data = { ...base(), investmentActivities: acts };
  const ov = I.investmentOverview(data, '2026-12-29');
  eq('all-time USD: put in 500 + 200 + 300 + 100 = 1,100; withdrawn 50; net 1,050', [ov.all.get('USD').putIn, ov.all.get('USD').withdrawn, ov.all.get('USD').net], [110000, 5000, 105000]);
  eq('deleted activity is ignored', ov.all.get('USD').count, 5);
  eq('this month USD put in: 500 + 300 = 800', ov.month.get('USD').putIn, 80000);
  eq('this year USD put in: 1,000 (2025 left out)', ov.year.get('USD').putIn, 100000);
  eq('INR kept apart: ₹5,000', ov.all.get('INR').putIn, 500000);
  eq('active platforms: 4', ov.activePlatforms, 4);
  const types = I.investmentTypeList([]);
  eq('by type in USD: stocks 600, 401(k) 300, crypto 200', I.byType(acts.filter((a) => !a.deleted), types, 'USD').map((s) => [s.label, s.amount]), [['Stocks', 60000], ['401(k)', 30000], ['Crypto', 20000]]);
  eq('by platform in USD (net)', I.byPlatform(ov.platforms, 'USD').map((s) => [s.label, s.amount]), [['Harbor Brokerage', 60000], ['Northwind 401(k)', 30000], ['Lumen Crypto', 15000]]);
  const series = I.monthlySeries(acts.filter((a) => !a.deleted), 'USD', ['2026-11', '2026-12']);
  eq('monthly series: Nov put in 200, Dec 800, Dec withdrawn 50', [series[0].putIn, series[1].putIn, series[1].withdrawn], [20000, 80000, 5000]);
  eq('cumulative net includes earlier history: Nov 300 (100 + 200), Dec 1,050', [series[0].cumulative, series[1].cumulative], [30000, 105000]);
  eq('personal vs from others in December: 500 vs 300', [series[1].yours, series[1].fromOthers], [50000, 30000]);
  const rows = I.activityRows(data);
  eq('activity rows newest first, deleted left out', rows.map((r) => r.activity.id), ['o5', 'o3', 'o4', 'o1', 'o2', 'o6']);
  eq('historical row labelled as a record', rows.find((r) => r.activity.id === 'o6').record, 'historical');
  const csv = I.statementCsv(rows, 'Investments');
  eq('statement says it is not market value', /Not market value/.test(csv), true);
  eq('statement has one line per activity plus 3 header lines', csv.split('\n').length, rows.length + 3);
  eq('a created row whose transaction was deleted is flagged', I.activityRows({ ...data, investmentActivities: [{ ...acts[0], txTable: 'transfers', txId: 'gone', managed: true }] })[0].warning !== null, true);
}

/* ------------------------------ Budget category ------------------------------ */
{
  eq('default category: the one named Investment', I.defaultInvestmentCategory(cats, settings)?.id, 'inv');
  eq('settings choice wins', I.defaultInvestmentCategory(cats, { investmentCategoryId: 'groc' })?.id, 'groc');
  eq('a deleted choice falls back', I.defaultInvestmentCategory([{ ...cats[0] }, { ...cats[1], deleted: true }], { investmentCategoryId: 'groc' })?.id, 'inv');
  const types = I.investmentTypeList([row({ id: 'inv-crypto', name: 'Crypto', icon: 'bitcoin', color: '#f59e0b', order: 1, categoryId: 'cryptocat' })]);
  eq('type category wins over platform and default', I.categoryFor('inv-crypto', { ...P2, categoryId: 'platcat' }, types, cats[0]), 'cryptocat');
  eq('platform category next', I.categoryFor('inv-stocks', { ...P2, categoryId: 'platcat' }, types, cats[0]), 'platcat');
  eq('then the default', I.categoryFor(null, P2, types, cats[0]), 'inv');
}

/* -------------------------- Sync, backup and old data -------------------------- */
{
  const local = [activity('s1', 'invest', 'p1', '2026-12-01', 100, 'USD', { updatedAt: 5 })];
  const remote = [activity('s1', 'invest', 'p1', '2026-12-01', 200, 'USD', { updatedAt: 9 }), activity('s2', 'invest', 'p1', '2026-12-02', 300, 'USD', { updatedAt: 3 })];
  const merged = merge.mergeRows(local, remote);
  eq('sync merge: newest edit wins, no duplicates', merged.map((a) => [a.id, a.amount]).sort(), [['s1', 200], ['s2', 300]]);
  const again = merge.mergeRows(merged, remote);
  eq('merging the same backup twice adds nothing', again.length, 2);
  // Existing data with no investments: every figure is empty and balances are exactly as before.
  const before = ledger({ expenses: [row({ id: 'g', name: 'g', date: '2026-12-01', amount: 1000, categoryId: 'groc', accountId: 'bank', text: '' })] });
  const after = acc.buildMovements({ accounts, categories: cats, incomeCategories: [], expenses: [row({ id: 'g', name: 'g', date: '2026-12-01', amount: 1000, categoryId: 'groc', accountId: 'bank', text: '' })], incomes: [], transfers: [] }, 'USD');
  eq('no investment data: movements identical to before', JSON.stringify(after), JSON.stringify(before.movements));
  eq('no investment data: overview empty', I.investmentOverview(base(), '2026-12-29').all.size, 0);
}

/* ------------------------------ Statements and the PDF report ------------------------------ */
{
  const rep = load(resolve(here, '../src/lib/pdfReport.ts'));
  const acts = [
    activity('r1', 'invest', 'p1', '2026-10-05', 50000, 'USD', { funding: 'untracked', historical: true }),
    activity('r2', 'invest', 'p1', '2026-11-05', 20000, 'USD', { funding: 'untracked', historical: true }),
    activity('r3', 'withdrawal', 'p1', '2026-11-20', 5000, 'USD', { historical: true }),
    activity('r4', 'contribution', 'p4', '2026-11-15', 7000, 'USD', { contributor: 'employer', historical: true }),
    activity('r5', 'invest', 'p3', '2026-11-10', 1000000, 'INR', { funding: 'untracked', historical: true }),
    activity('r6', 'invest', 'p1', '2026-12-05', 9000, 'USD', { funding: 'untracked', historical: true }),
  ];
  const data = { ...base(), investmentActivities: acts };
  const st = I.statementModel(data, { platformId: 'p1', from: '2026-11-01', to: '2026-11-30' });
  eq('statement: only that platform and range, oldest first', st.rows.map((r) => r.activity.id), ['r2', 'r3']);
  eq('statement totals: put in, withdrawn, net', [st.totals[0].currency, st.totals[0].figures.putIn, st.totals[0].figures.withdrawn, st.totals[0].figures.net], ['USD', 20000, 5000, 15000]);
  const all = I.statementModel(data, { platformId: null, from: '', to: '' });
  eq('all-platform statement keeps currencies apart', all.totals.map((t) => t.currency).sort(), ['INR', 'USD']);
  eq('csv says recorded, not market value', I.statementCsv(all.rows, 'Test').toLowerCase().includes('not market value'), true);

  const input = { accounts, categories: cats, incomeCategories: [], expenses: [], incomes: [], transfers: [], investmentPlatforms: platforms, investmentActivities: acts };
  const model = rep.buildReport(input, { period: { from: '2026-11-01', to: '2026-11-30' }, currency: 'USD', homeCurrency: 'USD', today: '2026-12-29' });
  eq('report: USD platforms with activity up to the period end', model.investments.map((r) => r.name), ['Harbor Brokerage', 'Northwind 401(k)']);
  eq('report: period figures and net to date', model.investments.map((r) => [r.period.putIn, r.period.withdrawn, r.period.fromOthers, r.netToDate]), [[20000, 5000, 0, 65000], [7000, 0, 7000, 7000]]);
  eq('report: later activity is left out of net to date', model.investments[0].netToDate, 50000 + 20000 - 5000);
  eq('report: INR platform only in an INR report', rep.buildReport(input, { period: { from: '2026-11-01', to: '2026-11-30' }, currency: 'INR', homeCurrency: 'USD', today: '2026-12-29' }).investments.map((r) => [r.name, r.period.putIn]), [['Sahyadri Funds', 1000000]]);
  eq('report: historical records change no totals', [model.totals.income, model.totals.spending], [0, 0]);
  eq('report without investments: empty section', rep.buildReport({ ...input, investmentPlatforms: [], investmentActivities: [] }, { period: { from: '2026-11-01', to: '2026-11-30' }, currency: 'USD', homeCurrency: 'USD', today: '2026-12-29' }).investments, []);
}

process.exit(done() ? 1 : 0);
