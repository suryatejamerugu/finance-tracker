// Historical loan payments and linked transactions (loanEvents 'payment' and 'link').
// All data is invented. Expected figures are worked out by hand beside each check.
// The rules under test: a past payment only ever moves the loan's own balance, and only
// when marked as not yet reflected; a linked transaction keeps every effect it had.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const L = load(resolve(here, '../src/lib/loans.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, type, initial = 0, extra = {}) =>
  row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const exp = (id, date, amount, categoryId, accountId, extra = {}) => row({ id, name: id, date, amount, categoryId, accountId, text: '', ...extra });
const trf = (id, date, amount, from, to, extra = {}) => row({ id, name: id, date, amount, fromAccountId: from, toAccountId: to, ...extra });
const loanRow = (id, accountId, extra = {}) =>
  row({
    id, accountId, loanType: 'education', lender: 'Northbay Education Finance', origin: 'existing', approvedAmount: null, borrowedBefore: 240000000, startDate: '2021-08-01',
    history: null, rateType: 'floating', fixedUntil: null, benchmark: '', spread: null, reviewDate: null, resetDate: null, convention: 'monthly', termMonths: null,
    maturityDate: null, recurringId: null, defaultAccountId: null, categoryId: null, status: 'active', tracking: 'estimate', accrued: null, notes: '', accountRef: '',
    reminderDays: 3, refinancedFrom: null, refinancedInto: null, dismissedMatches: [], order: 0, ...extra,
  });
const past = (id, loanId, date, amount, extra = {}) => row({ id, loanId, type: 'payment', date, amount, principal: null, interest: null, fees: null, note: '', ...extra });
const link = (loanId, table, txId, date, amount, extra = {}) => row({ id: acc.linkId(table, txId), loanId, type: 'link', date, amount, principal: null, interest: null, fees: null, txTable: table, txId, note: '', ...extra });

// A fictional INR education loan opened from a balance of ₹15,50,000.00 on 2026-11-30,
// ₹24,00,000.00 originally borrowed. A US checking account and an Indian savings account.
const OPEN = '2026-11-30';
const usBank = account('us', 'checking', 1000000); // $10,000.00
const nro = account('nro', 'savings', 50000000, { currency: 'INR' }); // ₹5,00,000.00
const studyLoan = account('stl', 'loan', -155000000, { currency: 'INR', openingDate: OPEN, name: 'Study loan' });
const loan = loanRow('L1', 'stl');
const accounts = [usBank, nro, studyLoan];
const cats = [row({ id: 'lr', name: 'Loan Repayment', budgets: { INR: 4000000 }, icon: 'tag', color: '#000', order: 0, kind: 'spending' })];

// What was recorded before the loan module existed: two EMIs from the Indian account, filed as
// expenses in a "Loan Repayment" category, and a wire from the US to an untracked destination.
const emi1 = exp('emi1', '2026-10-05', 3000000, 'lr', 'nro', { name: 'Study loan EMI October' }); // ₹30,000
const emi2 = exp('emi2', '2026-11-05', 3000000, 'lr', 'nro', { name: 'Study loan EMI November' });
const wire = trf('wire', '2026-09-20', 121000, 'us', null, { name: 'Wire to India', kind: 'transfer' }); // $1,210.00
const groceries = exp('g1', '2026-11-07', 4500, null, 'us', { name: 'Groceries' });
const base = { accounts, categories: cats, incomeCategories: [], expenses: [emi1, emi2, groceries], incomes: [], transfers: [wire] };

const run = (extra = {}) => {
  const input = { ...base, ...extra };
  const movements = acc.buildMovements(input, 'USD');
  return { movements, bal: acc.accountBalances(input.accounts, movements) };
};
const summary = (extra = {}, today = '2027-01-15') => {
  const d = { ...base, loans: [loan], loanEvents: [], recurringEntries: [], ...extra };
  return L.summarizeLoan(d.loans[0], d, today);
};
const metrics = (ms) => ms.map((m) => [m.id, m.currency, m.month, m.income, m.spending, m.budget, m.cashIn, m.cashOut, m.debtPayment, m.savings].join('|')).sort();

/* ------------------------------ Split parts ------------------------------- */
eq('parts: nothing known stays unknown, all unassigned', acc.paymentParts(3000000, null, null, null), { amount: 3000000, principal: null, interest: null, fees: null, unallocated: 3000000 });
eq('parts: interest and fees known → principal is the rest', acc.paymentParts(3000000, null, 1000000, 0), { amount: 3000000, principal: 2000000, interest: 1000000, fees: 0, unallocated: 0 });
eq('parts: principal only → interest and fees stay unknown, the rest unassigned', acc.paymentParts(3000000, 2000000, null, null), { amount: 3000000, principal: 2000000, interest: null, fees: null, unallocated: 1000000 });
eq('parts: principal and interest → fees are the rest', acc.paymentParts(3000000, 2000000, 900000, null), { amount: 3000000, principal: 2000000, interest: 900000, fees: 100000, unallocated: 0 });
eq('stable link id', acc.linkId('expenses', 'emi1'), 'link_expenses_emi1');

/* ----------------- Linking never changes the original effects ------------- */
{
  const before = run();
  const linkOpening = link('L1', 'expenses', 'emi1', '2026-10-05', 3000000, { interest: 1200000, fees: 0, reflected: 'opening' });
  const after = run({ loans: [loan], loanEvents: [linkOpening] });
  eq('link (in opening balance): every movement identical, no new movement', metrics(after.movements), metrics(before.movements));
  eq('link (in opening balance): every balance identical', [...after.bal], [...before.bal]);
  eq('link: loan still at the opening ₹15,50,000.00', after.bal.get('stl'), -155000000);
  eq('link: Indian account still down by both EMIs (₹5,00,000 − ₹60,000)', after.bal.get('nro'), 44000000);
  eq('link: the expense still counts toward its budget and spending', after.movements.find((m) => m.id === 'emi1').budget, 3000000);
}

/* ------------- A payment not yet reflected lowers the principal only ------- */
{
  // ₹30,000 EMI: ₹12,000 interest, ₹18,000 principal. The opening balance didn't include it.
  const ev = link('L1', 'expenses', 'emi2', '2026-11-05', 3000000, { interest: 1200000, fees: 0, reflected: 'balance' });
  const r = run({ loans: [loan], loanEvents: [ev] });
  eq('not reflected: loan principal down ₹18,000 (₹15,50,000 → ₹15,32,000), not ₹30,000', r.bal.get('stl'), -155000000 + 1800000);
  eq('not reflected: the paying account is not deducted again', r.bal.get('nro'), 44000000);
  const m = r.movements.find((x) => x.id === ev.id);
  eq('not reflected: the loan-only movement adds no income, spending, cash, budget or debt payment', [m.kind, m.currency, m.income, m.spending, m.budget, m.cashIn, m.cashOut, m.debtPayment], ['past_payment', 'INR', 0, 0, 0, 0, 0, 0]);
  const totalsBefore = acc.totalsOf(run().movements.filter((x) => x.currency === 'INR'));
  const totalsAfter = acc.totalsOf(r.movements.filter((x) => x.currency === 'INR'));
  eq('not reflected: INR totals unchanged (no duplicate expense or interest)', totalsAfter, totalsBefore);
  eq('not reflected: budget usage unchanged', [...acc.categoryUsage(r.movements, '2026-11', 'INR')], [...acc.categoryUsage(run().movements, '2026-11', 'INR')]);

  const s = summary({ loanEvents: [ev] });
  eq('summary outstanding equals the account balance', s.outstanding, 155000000 - 1800000);
  const lr = s.ledger.find((x) => x.id === ev.id);
  eq('ledger: before tracking, lowered the balance, no principal-after shown for its date', [lr.historical, lr.beforeOpening, lr.balanceAfter, L.ledgerStatus(lr)], [true, false, null, 'Lowered the balance']);
}

/* ------------- Unknown principal can't lower the balance ----------------- */
{
  const ev = past('p1', 'L1', '2024-03-05', 3000000, { reflected: 'balance' });
  const r = run({ loans: [loan], loanEvents: [ev] });
  eq('unknown split marked "not reflected": the balance does not move', r.bal.get('stl'), -155000000);
  const s = summary({ loanEvents: [ev] });
  eq('…and it is flagged as needing a principal', L.ledgerStatus(s.ledger.find((x) => x.id === 'p1')), 'Needs principal');
  eq('…and the whole payment is unassigned, not interest and not principal', [s.lifetime.all.principal, s.lifetime.all.interest, s.lifetime.all.unallocated], [0, 0, 3000000]);
}

/* ----------------------- Manual history before opening ------------------- */
{
  const evs = [
    past('h1', 'L1', '2023-01-05', 3000000, { principal: 1600000, interest: 1400000, fees: 0, reflected: 'opening', source: 'tracked', sourceAccountId: 'nro' }),
    past('h2', 'L1', '2023-02-05', 3000000, { reflected: 'opening' }),
    past('h3', 'L1', '2023-03-05', 3050000, { principal: 1650000, interest: 1350000, fees: 50000 }), // reflected unset: before opening → opening
  ];
  const r = run({ loans: [loan], loanEvents: evs });
  eq('history in the opening balance: loan unchanged', r.bal.get('stl'), -155000000);
  eq('history: the account named as source is not touched', r.bal.get('nro'), 44000000);
  eq('history: no movements at all', r.movements.length, run().movements.length);
  const s = summary({ loanEvents: evs });
  // before tracking: 3 payments, ₹90,500; principal ₹16,000 + ₹16,500; interest ₹14,000 + ₹13,500; fees ₹500; unassigned ₹30,000.
  eq('lifetime before tracking', s.lifetime.before, { payments: 3, paid: 9050000, principal: 3250000, interest: 2750000, fees: 50000, unallocated: 3000000, unallocatedCount: 1 });
  eq('lifetime since tracking: nothing yet', s.lifetime.since.payments, 0);
  eq('progress unchanged by history in the opening balance (borrowed − owed)/borrowed', Math.round(s.progress * 10000), Math.round(((240000000 - 155000000) / 240000000) * 10000));
  eq('by year: 2023 holds the history', L.paymentsByYear([s], 'INR'), [{ year: '2023', principal: 3250000, interest: 2750000, fees: 50000, unsplit: 3000000 }]);
  eq('possible duplicate: same day ±3, same amount', L.possibleDuplicates(s.ledger, '2023-01-07', 3000000).map((x) => x.id), ['h1']);
}

/* ------------------- Cross-currency, partial allocation ------------------ */
{
  // $1,210 wire; $1,200 of it went to the loan with a $10 fee; ₹99,000 credited: ₹30,000 interest, ₹69,000 principal.
  const ev = link('L1', 'transfers', 'wire', '2026-09-20', 9900000, { allocated: 120000, fxFee: 1000, fxRate: 83.19, sourceCurrency: 'USD', sourceAmount: 120000, interest: 3000000, fees: 0, reflected: 'balance' });
  const r = run({ loans: [loan], loanEvents: [ev] });
  eq('USD → INR: the INR loan goes down by ₹69,000 of principal', r.bal.get('stl'), -155000000 + 6900000);
  eq('USD → INR: the US account still shows only the original wire ($10,000 − $1,210)', r.bal.get('us'), 1000000 - 121000 - 4500);
  eq('USD → INR: USD totals unchanged', acc.totalsOf(r.movements.filter((m) => m.currency === 'USD')), acc.totalsOf(run().movements.filter((m) => m.currency === 'USD')));
  const s = summary({ loanEvents: [ev] });
  const lr = s.ledger.find((x) => x.id === ev.id);
  eq('ledger shows what was sent and what was credited', [lr.amount, lr.sourceAmount, lr.sourceCurrency, lr.principal, lr.interest], [9900000, 120000, 'USD', 6900000, 3000000]);
}

/* ------------- Deleted transactions and loans stop counting -------------- */
{
  const ev = link('L1', 'expenses', 'emi2', '2026-11-05', 3000000, { interest: 1200000, fees: 0, reflected: 'balance' });
  const gone = { ...base, expenses: [emi1, { ...emi2, deleted: true }, groceries] };
  const r = acc.accountBalances(accounts, acc.buildMovements({ ...gone, loans: [loan], loanEvents: [ev] }, 'USD'));
  eq('link to a deleted transaction: no effect', r.get('stl'), -155000000);
  const s = L.summarizeLoan(loan, { ...gone, loans: [loan], loanEvents: [ev], recurringEntries: [] }, '2027-01-15');
  eq('…flagged in the ledger, not counted in totals', [s.lifetime.missing, s.lifetime.all.payments, L.ledgerStatus(s.ledger.find((x) => x.id === ev.id))], [1, 0, 'Original transaction deleted']);
  const r2 = run({ loans: [{ ...loan, deleted: true }], loanEvents: [ev] });
  eq('loan details removed: its past payments stop moving the account', r2.bal.get('stl'), -155000000);
}

/* -------------------- Candidates and duplicate prevention ----------------- */
{
  const other = account('car', 'loan', -500000, { name: 'Car loan' });
  const carLoan = loanRow('L2', 'car', { lender: 'Autofin', origin: 'existing' });
  const pay = trf('carpay', '2026-12-01', 30000, 'us', 'car', { name: 'Car loan payment', kind: 'loan_repayment' });
  const legacy = exp('leg', '2026-06-05', 3000000, 'lr', 'nro', { name: 'Old EMI', loanAccountId: 'stl' });
  const data = { ...base, accounts: [...accounts, other], expenses: [...base.expenses, legacy], transfers: [wire, pay], loans: [loan, carLoan], loanEvents: [link('L2', 'expenses', 'emi1', '2026-10-05', 3000000)], recurringEntries: [] };
  const s = L.summarizeLoan(loan, data, '2027-01-15');
  const c = L.linkCandidates(s, data, 'USD');
  const by = (id) => c.find((x) => x.id === id);
  eq('a transfer into another loan account is not offered', by('carpay'), undefined);
  eq('linked to another loan: blocked with its name', by('emi1').blocked, 'Linked to Car loan');
  eq('linked by an earlier version: blocked', by('leg').blocked, 'Already counted as a payment on this loan');
  eq('an EMI in a "Loan Repayment" category is suggested', [by('emi2').suggested, by('emi2').reasons.includes('In the “Loan Repayment” category')], [true, true]);
  eq('the USD wire is listed for the INR loan, labeled with its currency', [by('wire').currency, by('wire').reasons.includes('In USD')], ['USD', true]);
  eq('groceries are listed but not suggested', by('g1').suggested, false);
  eq('suggestions leave out blocked and linked rows', L.suggestMatches(s, data, 'USD').map((x) => x.id), ['emi2']);
}

/* ----------------------------- Review preview ----------------------------- */
{
  const s = summary();
  const drafts = [
    { table: 'expenses', id: 'emi1', allocated: 3000000, amount: 3000000, principal: null, interest: 1200000, fees: 0, reflected: 'opening', fxRate: null, fxFee: null, note: '', txAmount: 3000000, currency: 'INR' },
    { table: 'expenses', id: 'emi2', allocated: 3000000, amount: 3000000, principal: null, interest: null, fees: null, reflected: 'opening', fxRate: null, fxFee: null, note: '', txAmount: 3000000, currency: 'INR' },
    { table: 'transfers', id: 'wire', allocated: 120000, amount: 9900000, principal: 6900000, interest: 3000000, fees: 0, reflected: 'balance', fxRate: 83.19, fxFee: 1000, note: '', txAmount: 121000, currency: 'USD' },
  ];
  const p = L.linkPreview(s.account, s.outstanding, drafts);
  eq('preview: totals per currency, never added together', p.byCurrency, [{ currency: 'INR', total: 6000000, used: 6000000, count: 2 }, { currency: 'USD', total: 121000, used: 120000, count: 1 }]);
  eq('preview: confirmed parts and unassigned', [p.credited, p.principal, p.interest, p.fees, p.unallocated], [15900000, 8700000, 4200000, 0, 3000000]);
  eq('preview: only the not-reflected one lowers the principal', [p.outstandingChange, p.outstandingAfter, p.inOpening, p.lowering], [-6900000, 155000000 - 6900000, 2, 1]);
  eq('preview: no problems', p.problems, []);
  const bad = L.draftProblem({ ...drafts[1], reflected: 'balance' }, 3000000, false);
  eq('draft: lowering the balance needs the principal', bad, 'To lower the balance, enter the principal part (or the interest and fees).');
  eq('draft: part used can’t exceed the transaction', L.draftProblem({ ...drafts[0], allocated: 3100000 }, 3000000, false), 'The part used can’t be more than the transaction.');
  eq('draft: other currency needs the credited amount', L.draftProblem({ ...drafts[2], amount: null }, 121000, true), 'Enter the amount credited to the loan, or the exchange rate.');
}

/* --------------------- Old data reads exactly as before ------------------- */
{
  // No loanEvents at all (a backup from before this feature): identical movements and balances.
  const a = run();
  const b = run({ loans: [loan], loanEvents: [] });
  eq('regression: no past payments → identical movements', metrics(b.movements), metrics(a.movements));
  eq('regression: no past payments → identical balances', [...b.bal], [...a.bal]);
  const rate = row({ id: 'r1', loanId: 'L1', type: 'rate', date: OPEN, rate: 10.5, note: '' });
  eq('regression: rate events never move money', [...run({ loans: [loan], loanEvents: [rate] }).bal], [...a.bal]);
}


/* -------------------------- PDF statement and CSV ------------------------- */
{
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const pdf = load(resolve(here, '../src/lib/exportPdf.ts'));
  const evs = [
    past('h1', 'L1', '2023-01-05', 3000000, { principal: 1600000, interest: 1400000, fees: 0, reflected: 'opening', reference: 'CR-0001' }),
    past('h2', 'L1', '2023-02-05', 3000000, { reflected: 'opening', reference: 'CR-0002' }),
    link('L1', 'expenses', 'emi2', '2026-11-05', 3000000, { interest: 1200000, fees: 0, reflected: 'balance' }),
  ];
  const s = summary({ loanEvents: evs });
  const csv = L.statementCsv(s, s.ledger);
  eq('CSV: every past payment is a row, with how it was recorded', ['Past payment entered by hand', 'Existing transaction linked'].every((w) => csv.includes(w)) && csv.includes('CR-0002'), true);
  eq('CSV: the unknown split is "not allocated", not zero interest', (() => { const c = csv.split('\n').find((l) => l.includes('CR-0002')).split(','); return [c[5], c[6], c[8], c[11]]; })(), ['', '', '30000.00', 'In opening balance · split not known']);
  let hasPoppler = true;
  try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch { hasPoppler = false; }
  if (hasPoppler) {
    const fontDir = resolve(here, '../src/assets/fonts');
    const fonts = { regular: readFileSync(resolve(fontDir, 'Inter-Regular-pdf.ttf')).toString('base64'), semibold: readFileSync(resolve(fontDir, 'Inter-SemiBold-pdf.ttf')).toString('base64') };
    const doc = pdf.renderLoanStatementPdf(s, { theme: 'print', paper: 'a4', locale: 'en-IN', redact: false, generatedAt: new Date('2027-01-15T12:00:00Z') }, fonts, () => 'NRO savings');
    const dir = mkdtempSync(resolve(tmpdir(), 'ft-loanhist-'));
    const file = resolve(dir, 's.pdf');
    writeFileSync(file, Buffer.from(doc.output('arraybuffer')));
    const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
    eq('PDF: the historical rows are in the statement', ['5 Jan 2023', '5 Feb 2023', '5 Nov 2026'].every((d) => text.includes(d)), true);
    eq('PDF: statuses say how each was counted', ['In opening balance', 'Lowered the balance'].every((w) => text.includes(w)), true);
    eq('PDF: unassigned amounts are labeled, not shown as principal', /not assigned/i.test(text), true);
  } else {
    console.log('SKIP  PDF text checks (pdftotext not installed)');
  }
}

process.exit(done() ? 1 : 0);
