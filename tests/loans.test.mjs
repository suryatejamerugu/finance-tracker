// Loans: the accounting rules for repayments, disbursements and opening
// balances (lib/accounting.ts) and the loan engine (lib/loans.ts).
// All data is invented. Expected figures were worked out by hand or with an
// independent calculation (noted beside each), never by running the engine.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const sel = load(resolve(here, '../src/lib/selectors.ts'));
const L = load(resolve(here, '../src/lib/loans.ts'));
const rec = load(resolve(here, '../src/lib/recurrence.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, type, initial = 0, extra = {}) =>
  row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const cat = (id, name, budget = 0, extra = {}) => row({ id, name, budgets: budget ? { USD: budget } : {}, icon: 'tag', color: '#000', order: 0, ...extra });
const exp = (id, date, amount, categoryId, accountId, extra = {}) => row({ id, name: id, date, amount, categoryId, accountId, text: '', ...extra });
const trf = (id, date, amount, from, to, extra = {}) => row({ id, name: id, date, amount, fromAccountId: from, toAccountId: to, ...extra });
const loanRow = (id, accountId, extra = {}) =>
  row({
    id,
    accountId,
    loanType: 'student',
    lender: 'Test Lender',
    origin: 'existing',
    approvedAmount: null,
    borrowedBefore: null,
    startDate: null,
    history: null,
    rateType: 'fixed',
    fixedUntil: null,
    benchmark: '',
    spread: null,
    reviewDate: null,
    resetDate: null,
    convention: 'monthly',
    termMonths: null,
    maturityDate: null,
    recurringId: null,
    defaultAccountId: null,
    categoryId: null,
    status: 'active',
    tracking: 'estimate',
    accrued: null,
    notes: '',
    accountRef: '',
    reminderDays: 3,
    refinancedFrom: null,
    refinancedInto: null,
    dismissedMatches: [],
    order: 0,
    ...extra,
  });
const rateEv = (id, loanId, date, rate, updatedAt = 1) => row({ id, loanId, type: 'rate', date, rate, note: '', updatedAt });

const checking = account('bank', 'checking', 500000);
const card = account('card', 'credit_card', 0, { creditLimit: 500000 });
const student = account('stu', 'loan', -2000000); // $20,000 owed
const inrBank = account('sbi', 'savings', 10000000, { currency: 'INR' });
const eduInr = account('edu', 'loan', -100000000, { currency: 'INR' }); // ₹10,00,000 owed
const loanCat = cat('loanpay', 'Loan repayment', 70000, { kind: 'debt' });
const groceries = cat('groc', 'Groceries', 30000);
const categories = [loanCat, groceries];
const accounts = [checking, card, student, inrBank, eduInr];

const engine = (data) => {
  const movements = acc.buildMovements({ accounts, categories, incomeCategories: [], expenses: [], incomes: [], transfers: [], ...data }, 'USD');
  const bal = acc.accountBalances(data.accounts ?? accounts, movements);
  const sum = (cur) => {
    const ms = movements.filter((m) => m.currency === cur);
    return { ...acc.totalsOf(ms), budget: ms.reduce((t, m) => t + m.budget, 0) };
  };
  return { movements, bal, totals: sum('USD'), inr: sum('INR') };
};
const pick = (t) => ({ income: t.income, spending: t.spending, budget: t.budget, debtPayment: t.debtPayments, cashIn: t.cashIn, cashOut: t.cashOut });

/* ------------------------- The brief's worked example --------------------- */
{
  // $600 from a tracked bank: $450 principal, $150 interest.
  const pay = trf('p1', '2026-03-05', 60000, 'bank', 'stu', { kind: 'loan_repayment', interest: 15000, fees: 0, categoryId: 'loanpay' });
  const { bal, totals } = engine({ transfers: [pay] });
  eq('tracked: bank goes down by the whole $600', bal.get('bank'), 500000 - 60000);
  eq('tracked: loan principal goes down by $450 only', bal.get('stu'), -2000000 + 45000);
  eq('tracked: $150 interest is spending, $450 principal is a debt payment, $600 is budget use, no income', pick(totals), {
    income: 0, spending: 15000, budget: 60000, debtPayment: 45000, cashIn: 0, cashOut: 60000,
  });
}

/* ---------------------------- Payment sources ----------------------------- */
{
  // Paid by a parent: only the loan moves.
  const gift = trf('g1', '2026-03-06', 50000, null, 'stu', { kind: 'loan_repayment', funding: 'third_party', payer: 'Parent', payerTerms: 'gift', interest: 10000, fees: 0, categoryId: 'loanpay' });
  const { bal, totals, movements } = engine({ transfers: [gift] });
  eq('third party: tracked bank untouched', bal.get('bank'), 500000);
  eq('third party: loan principal down by $400', bal.get('stu'), -2000000 + 40000);
  eq('third party: not your income, spending, budget or cash', pick(totals), { income: 0, spending: 0, budget: 0, debtPayment: 0, cashIn: 0, cashOut: 0 });
  eq('third party: flagged as paid by others', movements[0].paidByOthers, true);
}
{
  // Your own account that isn't tracked here.
  const own = trf('u1', '2026-03-07', 30000, null, 'stu', { kind: 'loan_repayment', interest: 5000, categoryId: 'loanpay' });
  const { bal, totals } = engine({ transfers: [own] });
  eq('untracked: no tracked balance moves except the loan', [bal.get('bank'), bal.get('stu')], [500000, -2000000 + 25000]);
  eq('untracked: interest is spending and principal a debt payment; no cash out', pick(totals), { income: 0, spending: 5000, budget: 30000, debtPayment: 25000, cashIn: 0, cashOut: 0 });
}
{
  // Split unknown: the whole payment comes off the balance, and the loan summary flags it.
  const unknown = trf('k1', '2026-03-08', 60000, 'bank', 'stu', { kind: 'loan_repayment' });
  const { bal } = engine({ transfers: [unknown] });
  eq('unknown split: whole amount comes off the tracked balance', bal.get('stu'), -2000000 + 60000);
  const s = L.summarizeLoan(loanRow('L1', 'stu'), { accounts, expenses: [], incomes: [], transfers: [unknown], loans: [], loanEvents: [], recurringEntries: [] }, '2026-03-10');
  eq('unknown split: counted as unconfirmed', s.unconfirmed, { count: 1, amount: 60000 });
  eq('unknown split: no progress percentage shown', s.progress, null);
}
{
  // Paying with a credit card: card owed up, loan down, still not double spending.
  const viaCard = trf('c1', '2026-03-09', 20000, 'card', 'stu', { kind: 'loan_repayment', interest: 2000, fees: 500 });
  const { bal, totals } = engine({ transfers: [viaCard] });
  eq('from card: card owes the whole payment, loan down by principal', [bal.get('card'), bal.get('stu')], [-20000, -2000000 + 17500]);
  eq('from card: charges are spending once, principal is debt payment, no cash moved', pick(totals), { income: 0, spending: 2500, budget: 0, debtPayment: 17500, cashIn: 0, cashOut: 0 });
}

/* ------------------------------ Disbursements ----------------------------- */
{
  const toBank = trf('d1', '2026-01-10', 300000, 'stu', 'bank', { kind: 'loan_disbursement' });
  const toSchool = trf('d2', '2026-01-11', 800000, 'stu', null, { kind: 'loan_disbursement', recipient: 'State University' });
  const { bal, totals } = engine({ transfers: [toBank, toSchool] });
  eq('disbursement: debt rises by both', bal.get('stu'), -2000000 - 300000 - 800000);
  eq('disbursement: only the part that landed in the bank raises it', bal.get('bank'), 500000 + 300000);
  eq('disbursement: cash in only for the bank part, never income', pick(totals), { income: 0, spending: 0, budget: 0, debtPayment: 0, cashIn: 300000, cashOut: 0 });
}

/* ------------------------------ Opening balance --------------------------- */
{
  // Existing loan opened at $20,000 as of Mar 31. An older linked payment is history, not a new reduction.
  const opened = { ...student, openingDate: '2026-03-31' };
  const accts = [checking, opened];
  const old = exp('e-old', '2026-03-05', 40000, 'loanpay', 'bank', { loanAccountId: 'stu', interest: 10000, fees: 0 });
  const recent = exp('e-new', '2026-04-05', 40000, 'loanpay', 'bank', { loanAccountId: 'stu', interest: 9000, fees: 0 });
  const { bal, totals } = engine({ accounts: accts, expenses: [old, recent] });
  eq('opening date: older payment does not reduce the opening balance again', bal.get('stu'), -2000000 + 31000);
  eq('opening date: both still left the bank', bal.get('bank'), 500000 - 80000);
  eq('linked expense: counted as debt payment and interest, not as a $400 purchase', pick(totals), {
    income: 0, spending: 19000, budget: 80000, debtPayment: 30000 + 31000, cashIn: 0, cashOut: 80000,
  });
  const ledger = L.loanLedger(opened, { accounts: accts, expenses: [old, recent], incomes: [], transfers: [] });
  eq('ledger: older row marked as already in the opening balance', ledger.map((r) => [r.id, r.beforeOpening, r.balanceAfter]), [
    ['e-old', true, null],
    ['e-new', false, 2000000 - 31000],
  ]);
}

/* ----------------------------- Cross-currency ----------------------------- */
{
  // $1,210 sent from the US bank ($10 transfer fee) and ₹99,000 credited to the INR loan, ₹30,000 of it interest.
  const x = trf('x1', '2026-04-02', 121000, 'bank', 'edu', { kind: 'loan_repayment', toAmount: 9900000, fxFee: 1000, fxRate: 82.5, interest: 3000000, fees: 0, categoryId: 'loanpay' });
  const { bal, totals, inr, movements } = engine({ transfers: [x] });
  eq('cross-currency: USD bank down by what left it', bal.get('bank'), 500000 - 121000);
  eq('cross-currency: INR loan down by INR principal only', bal.get('edu'), -100000000 + 6900000);
  eq('cross-currency: USD side is cash out, the fee and budget use', pick(totals), { income: 0, spending: 1000, budget: 121000, debtPayment: 0, cashIn: 0, cashOut: 121000 });
  eq('cross-currency: INR side is interest and principal, no cash', pick(inr), { income: 0, spending: 3000000, budget: 0, debtPayment: 6900000, cashIn: 0, cashOut: 0 });
  eq('cross-currency: two movements, one per currency', movements.map((m) => [m.leg, m.currency]), [['source', 'USD'], ['destination', 'INR']]);
}

/* ------------------------- Ledger matches the wallet ---------------------- */
{
  const rows = [
    trf('a', '2026-01-10', 300000, 'stu', 'bank', { kind: 'loan_disbursement' }),
    trf('b', '2026-02-05', 60000, 'bank', 'stu', { kind: 'loan_repayment', interest: 15000 }),
    trf('c', '2026-03-05', 60000, 'bank', 'stu', { kind: 'loan_repayment', reversed: true }),
    trf('d', '2026-03-06', 50000, null, 'stu', { kind: 'loan_repayment', funding: 'third_party', interest: 0, fees: 0 }),
  ];
  const charge = exp('cap', '2026-03-31', 12000, null, 'stu', { kind: 'interest' });
  const { bal } = engine({ transfers: rows, expenses: [charge] });
  const ledger = L.loanLedger(student, { accounts, expenses: [charge], incomes: [], transfers: rows });
  eq('ledger final balance equals the wallet balance', -ledger[ledger.length - 1].balanceAfter, bal.get('stu'));
  eq('ledger order and running balance', ledger.map((r) => [r.id, r.kind, r.balanceAfter]), [
    ['a', 'disbursement', 2300000],
    ['b', 'payment', 2255000],
    ['c', 'payment', 2255000],
    ['d', 'payment', 2205000],
    ['cap', 'charge', 2217000],
  ]);
}

/* ---------------------------------- Rates --------------------------------- */
{
  const ev = [rateEv('r1', 'L', '2025-07-01', 12.4), rateEv('r2', 'L', '2026-01-16', 12, 2)];
  const hist = L.rateHistory(ev);
  eq('rate before the change', L.rateOn(hist, '2026-01-15'), 12.4);
  eq('rate from the change date', L.rateOn(hist, '2026-01-16'), 12);
  eq('rate before any recorded rate uses the earliest', L.rateOn(hist, '2024-01-01'), 12.4);
  // ₹1,00,000 for 15 days at 12.4% then 15 days at 12%, actual/365: 100000 × (0.124×15 + 0.12×15) / 365 = ₹1,002.74.
  eq('accrual splits at the rate change (actual/365)', L.accrueInterest(10000000, '2026-01-01', '2026-01-31', hist, 'actual_365'), 100274);
  // $10,000 for 31 days at 6%, actual/360 = 10000 × 0.06 × 31/360 = $51.67.
  eq('accrual actual/360', L.accrueInterest(1000000, '2026-01-01', '2026-02-01', [{ date: '2026-01-01', rate: 6 }], 'actual_360'), 5167);
  eq('30/360 counts Jan 31 to Feb 28 as 28 days', L.days30360('2026-01-31', '2026-02-28'), 28);
  eq('30/360 counts a whole month as 30 days', L.days30360('2026-01-15', '2026-02-15'), 30);
  // Changing the rate later never changes what an earlier period used.
  const later = L.rateHistory([...ev, rateEv('r3', 'L', '2026-06-01', 11)]);
  eq('later rate change leaves earlier accrual alone', L.accrueInterest(10000000, '2026-01-01', '2026-01-31', later, 'actual_365'), 100274);
}

/* ------------------------------ EMI and schedule -------------------------- */
{
  // Independent: P·r / (1 − (1+r)^−n) with P = 100,000, r = 1%, n = 12 → 8,884.88 (rounded up to the cent).
  eq('level payment, 12% over 12 months', L.levelPayment(10000000, 12, 12), 888488);
  eq('level payment, zero rate rounds up', L.levelPayment(1000000, 0, 7), 142858);
  const p = L.project({ balance: 10000000, from: '2026-01-01', firstDue: '2026-02-01', payment: 888488, frequency: 'monthly', rates: [{ date: '2026-01-01', rate: 12 }], convention: 'monthly' });
  // Independent loop (interest = balance × 1% rounded half up, payment = min(EMI, owed)): 12 payments, 6,618.53 interest.
  eq('schedule pays off in 12 payments', [p.periods, p.payoffDate, p.neverPaysOff], [12, '2027-01-01', false]);
  eq('schedule total interest', p.totalInterest, 661853);
  eq('schedule first row', [p.rows[0].interest, p.rows[0].principal, p.rows[0].balance], [100000, 788488, 9211512]);
  const never = L.project({ balance: 10000000, from: '2026-01-01', firstDue: '2026-02-01', payment: 50000, frequency: 'monthly', rates: [{ date: '2026-01-01', rate: 12 }], convention: 'monthly' });
  eq('a payment below the interest never pays off', [never.neverPaysOff, never.payoffDate], [true, null]);
  eq('month-end due dates stay at month end where possible', [L.addMonths('2026-01-31', 1, 31), L.addMonths('2026-02-28', 1, 31)], ['2026-02-28', '2026-03-31']);
}

/* --------------------------------- Simulator ------------------------------ */
{
  const acct = account('sim', 'loan', -10000000);
  const loan = loanRow('LS', 'sim', { recurringId: 'rs', startDate: '2026-01-01', origin: 'new', borrowedBefore: 10000000 });
  const sched = row({ id: 'rs', type: 'transfer', name: 'Loan payment', amount: 888488, accountId: 'bank', toAccountId: 'sim', categoryId: null, frequency: 'monthly', dayOfMonth: 1, monthOfYear: null, anchorDate: '2026-02-01', skipped: [], order: 0 });
  const data = { accounts: [checking, { ...acct, openingDate: '2026-01-01' }], expenses: [], incomes: [], transfers: [], loans: [loan], loanEvents: [rateEv('rr', 'LS', '2026-01-01', 12)], recurringEntries: [sched] };
  const s = L.summarizeLoan(loan, data, '2026-01-01');
  eq('summary: payoff estimate from the schedule', [s.payoff.periods, s.payoff.totalInterest], [12, 661853]);
  const sim = L.simulate(s, { ...L.EMPTY_SCENARIO, extraPerPayment: 100000 }, '2026-01-01');
  // Independent loop with $1,000 more each month (interest rounded half up each period): 11 payments, 5,963.75 interest.
  eq('simulator: extra $1,000 a month', [sim.scenario.periods, sim.scenario.totalInterest, sim.interestSaved, sim.periodsSaved], [11, 596375, 661853 - 596375, 1]);
  eq('simulator states its assumptions', sim.assumptions.length >= 4, true);
  eq('simulator wrote nothing', [data.transfers.length, data.loanEvents.length, s.outstanding], [0, 1, 10000000]);
  eq('progress from complete data (nothing repaid yet)', s.progress, 0);
}

/* ------------------------------- Progress rules --------------------------- */
{
  const acct = { ...account('ex', 'loan', -1500000), openingDate: '2026-01-31' };
  const noHistory = loanRow('LE', 'ex');
  const data = { accounts: [checking, acct], expenses: [], incomes: [], transfers: [], loans: [], loanEvents: [], recurringEntries: [] };
  eq('existing loan without the original amount: no percentage', L.summarizeLoan(noHistory, data, '2026-02-10').progress, null);
  const withOriginal = loanRow('LE', 'ex', { borrowedBefore: 2000000 });
  eq('existing loan with the original amount: 25% repaid', L.summarizeLoan(withOriginal, data, '2026-02-10').progress, 0.25);
}

/* ------------------------------ Due dates --------------------------------- */
{
  const base = { id: 'r', type: 'transfer', name: 'x', amount: 100, accountId: 'bank', toAccountId: 'stu', categoryId: null, dayOfMonth: 15, monthOfYear: null, skipped: [], order: 0, updatedAt: 1, deleted: false };
  eq('quarterly from the first due date', rec.occurrencesBetween({ ...base, frequency: 'quarterly', anchorDate: '2026-01-15' }, '2026-01-01', '2026-12-31'), ['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
  eq('every 2 months', rec.occurrencesBetween({ ...base, frequency: 'every_n_months', intervalMonths: 2, anchorDate: '2026-02-15' }, '2026-05-01', '2026-10-31'), ['2026-06-15', '2026-08-15', '2026-10-15']);
  eq('one time', rec.occurrencesBetween({ ...base, frequency: 'once', anchorDate: '2026-05-20' }, '2026-01-01', '2026-12-31'), ['2026-05-20']);
  eq('stops at the end date', rec.occurrencesBetween({ ...base, frequency: 'monthly', endDate: '2026-03-20' }, '2026-01-01', '2026-12-31'), ['2026-01-15', '2026-02-15', '2026-03-15']);
  const moved = { ...base, frequency: 'monthly', rescheduled: { '2026-03-15': '2026-03-20' } };
  const open = rec.openOccurrences([moved], [], '2026-03-17', '2026-03-31');
  eq('rescheduled occurrence keeps its scheduled date as identity and is due on the new date', open.map((o) => [o.dueDate, o.effectiveDate, o.status]), [['2026-03-15', '2026-03-20', 'upcoming']]);
  // Logging twice for the same due date (e.g. after a refresh) resolves to one occurrence id.
  const logged = [trf('rec_r_2026-03-15', '2026-03-16', 100, 'bank', 'stu', { recurringId: 'r', occurrence: '2026-03-15' })];
  eq('a logged occurrence is no longer open', rec.openOccurrences([moved], logged, '2026-03-17', '2026-03-31'), []);
}

/* -------------------------------- Loan summary ---------------------------- */
{
  const acct = { ...account('mx', 'loan', -1000000), openingDate: '2026-01-31' };
  const loan = loanRow('LM', 'mx', { recurringId: 'rm', reminderDays: 5 });
  const sched = row({ id: 'rm', type: 'transfer', name: 'Pay', amount: 50000, accountId: 'bank', toAccountId: 'mx', categoryId: null, frequency: 'monthly', dayOfMonth: 5, monthOfYear: null, anchorDate: null, skipped: [], order: 0 });
  const paidFeb = trf('rec_rm_2026-02-05', '2026-02-05', 50000, 'bank', 'mx', { kind: 'loan_repayment', recurringId: 'rm', occurrence: '2026-02-05', interest: 8000, fees: 0 });
  const partMar = trf('rec_rm_2026-03-05', '2026-03-06', 20000, 'bank', 'mx', { kind: 'loan_repayment', recurringId: 'rm', occurrence: '2026-03-05', interest: 8000, fees: 0 });
  const data = { accounts: [checking, acct], expenses: [], incomes: [], transfers: [paidFeb, partMar], loans: [loan], loanEvents: [], recurringEntries: [sched] };
  const s = L.summarizeLoan(loan, data, '2026-05-02');
  eq('outstanding = opening − principal paid', s.outstanding, 1000000 - 42000 - 12000);
  eq('paid totals', [s.tracked.paid, s.tracked.principal, s.tracked.interest], [70000, 54000, 16000]);
  eq('April is overdue, not marked paid because its date passed', s.overdue.map((o) => o.dueDate), ['2026-04-05']);
  eq('March was partly paid', s.partial, [{ dueDate: '2026-03-05', paid: 20000, scheduled: 50000 }]);
  eq('next payment is the overdue one', s.next.dueDate, '2026-04-05');
  eq('reminders: overdue first, then due soon', s.reminders.slice(0, 2).map((r) => r.key), ['overdue:2026-04-05', 'due:2026-05-05']);
  eq('nothing before the opening date is treated as due', s.overdue.some((o) => o.dueDate < '2026-02-01'), false);
}

/* --------------------------- Totals never mix currencies ------------------ */
{
  const usd = L.summarizeLoan(loanRow('U', 'stu'), { accounts, expenses: [], incomes: [], transfers: [], loans: [], loanEvents: [], recurringEntries: [] }, '2026-03-01');
  const inr = L.summarizeLoan(loanRow('I', 'edu', { order: 1 }), { accounts, expenses: [], incomes: [], transfers: [], loans: [], loanEvents: [], recurringEntries: [] }, '2026-03-01');
  eq('owed by currency stays separate', L.owedByCurrency([usd, inr]), [
    { currency: 'INR', amount: 100000000, loans: 1 },
    { currency: 'USD', amount: 2000000, loans: 1 },
  ]);
}

/* ----------------------------- Historical matches ------------------------- */
{
  const acct = { ...account('nav', 'loan', -2000000), name: 'Navient student loan' };
  const loan = loanRow('LN', 'nav', { lender: 'Navient', recurringId: 'rn', dismissedMatches: ['expenses:m4'] });
  const sched = row({ id: 'rn', type: 'transfer', name: 'Pay', amount: 31245, accountId: 'bank', toAccountId: 'nav', categoryId: null, frequency: 'monthly', dayOfMonth: 12, monthOfYear: null, anchorDate: null, skipped: [], order: 0 });
  const expenses = [
    exp('m1', '2026-01-12', 31245, null, 'bank', { name: 'NAVIENT PMT' }),
    exp('m2', '2026-02-11', 31245, 'groc', 'bank', { name: 'Online payment' }),
    exp('m3', '2026-02-20', 4512, 'groc', 'bank', { name: 'Trader Joe' }),
    exp('m4', '2026-03-12', 31245, null, 'bank', { name: 'Navient' }),
    exp('m5', '2026-03-12', 31245, null, 'sbi', { name: 'Navient' }),
  ];
  const s = L.summarizeLoan(loan, { accounts: [checking, inrBank, acct], expenses, incomes: [], transfers: [], loans: [loan], loanEvents: [], recurringEntries: [sched] }, '2026-04-01');
  const m = L.suggestMatches(s, { accounts: [checking, inrBank, acct], expenses, incomes: [], transfers: [], categories, recurringEntries: [sched] }, 'USD');
  // Other currencies are suggested on name evidence (a USD transfer can pay an INR loan), labeled with their currency.
  eq('matches: name and amount evidence, not groceries, not dismissed; other currency labeled', m.map((x) => x.id), ['m5', 'm2', 'm1']);
  eq('matches: other-currency row says so', m[0].reasons.includes('In INR'), true);
}

/* --------------------------------- Privacy -------------------------------- */
{
  eq('account reference keeps the last four only', L.maskAccountRef('1234-5678-9012-3456'), '••••3456');
  eq('empty account reference stays empty', L.maskAccountRef('  '), '');
}

/* ------------------------------ Calendar file ----------------------------- */
{
  const ics = L.loanCalendar([{ uid: 'a', date: '2026-05-05', title: 'Student loan, $500', description: 'Due; pay from Checking' }]);
  eq('calendar: all-day event on the due date', ics.includes('DTSTART;VALUE=DATE:20260505') && ics.includes('DTEND;VALUE=DATE:20260506'), true);
  eq('calendar: text escaped', ics.includes('SUMMARY:Student loan\\, $500') && ics.includes('Due\\; pay'), true);
}

process.exit(done() ? 1 : 0);
