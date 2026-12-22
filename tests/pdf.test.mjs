// PDF report tests. The model figures are worked out by hand from the rows
// below (all invented). The rendered PDF is checked for real, selectable
// text with pdftotext when it is installed; those checks are skipped, and
// say so, when it is not.
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rep = load(resolve(here, '../src/lib/pdfReport.ts'));
const pdf = load(resolve(here, '../src/lib/exportPdf.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, name, type, extra = {}) =>
  row({ id, name, type, initialAmount: 0, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const cat = (id, name, budget = 0, extra = {}) => row({ id, name, budgets: budget ? { USD: budget } : {}, icon: 'tag', color: '#3366cc', order: 0, ...extra });
const src = (id, name, extra = {}) => row({ id, name, icon: 'tag', color: '#000', order: 0, ...extra });
const exp = (id, name, date, amount, categoryId, accountId, extra = {}) => row({ id, name, date, amount, categoryId, accountId, text: '', ...extra });
const inc = (id, name, date, amount, accountId, sourceId, extra = {}) => row({ id, name, date, amount, accountId, sourceId, ...extra });
const trf = (id, name, date, amount, from, to, extra = {}) => row({ id, name, date, amount, fromAccountId: from, toAccountId: to, ...extra });

const input = {
  accounts: [
    account('chk', 'Checking', 'checking'),
    account('visa', 'Visa', 'credit_card'),
    // A card that was added as "Other", so payments to it look like plain transfers.
    account('amex', 'AMEX Gold', 'other'),
    account('sav', 'Savings', 'savings'),
    account('inr', 'Mumbai Savings', 'savings', { currency: 'INR' }),
  ],
  categories: [cat('groc', 'Groceries', 40000, { order: 1 }), cat('rent', 'Rent', 150000, { order: 0 })],
  incomeCategories: [src('salary', 'Salary'), src('amazon', 'Amazon'), src('refunds', 'Refunds')],
  expenses: [
    exp('e1', 'Rent', '2027-01-01', 150000, 'rent', 'chk'), // cash, $1,500.00
    exp('e2', 'Groceries', '2027-01-04', 12000, 'groc', 'visa'), // card purchase $120.00
    exp('e3', 'Groceries', '2027-01-18', 8000, 'groc', 'amex'), // $80.00 on the AMEX ("other")
    exp('e4', 'AMEX payment', '2027-01-25', 5000, null, 'chk'), // recorded as spending: flagged, still counted
    exp('e5', 'Old', '2027-01-09', 99999, 'groc', 'chk', { deleted: true }), // deleted: ignored
  ],
  incomes: [
    inc('i1', 'Paycheck', '2027-01-15', 400000, 'chk', 'salary'), // $4,000 earned
    inc('i2', 'Amazon refund', '2027-01-20', 2500, 'visa', 'amazon'), // source treated as income: counted, flagged
    inc('i3', 'Grocery return', '2027-01-21', 1000, 'visa', 'refunds', { kind: 'refund', refundOf: 'e2' }), // marked as a refund: reduces spending
    inc('i4', 'Salary INR', '2027-01-15', 100000, 'inr', 'salary'), // other currency
  ],
  transfers: [
    trf('t1', 'To savings', '2027-01-16', 50000, 'chk', 'sav'), // $500 savings
    trf('t2', 'Visa payment', '2027-01-28', 11000, 'chk', 'visa'), // $110 card payment
    trf('t3', 'AMEX payment', '2027-01-29', 8000, 'chk', 'amex'), // plain transfer, flagged
    trf('t4', 'Mistake', '2027-01-30', 7000, 'chk', 'sav', { reversed: true }), // reversed: no effect
    trf('t5', 'Next month', '2027-02-02', 9000, 'chk', 'sav'), // outside January
  ],
};

const jan = { from: '2027-01-01', to: '2027-01-31' };
const m = rep.buildReport(input, { period: jan, currency: 'USD', homeCurrency: 'USD', today: '2027-03-01' });

// Totals come from the accounting engine.
// income: 4,000 + 25 (Amazon "refund" on an income source) = 4,025.00
eq('income counts earned income (and the unconfirmed Amazon refund)', m.totals.income, 402500);
// spending: 1,500 + 120 + 80 + 50 − 10 (refund) = 1,740.00
eq('spending is net of the real refund', m.totals.spending, 174000);
eq('savings is the transfer to savings only', m.totals.savings, 50000);
eq('not in progress for a past month', [m.incomplete, m.notStarted], [false, false]);
eq('other currency activity is reported', m.otherCurrencies, ['INR']);
eq('one month of budgets', [m.budgetMonths, m.partialMonths], [1, false]);

// Statement labels and signs.
const s = Object.fromEntries(m.statement.map((r) => [r.key, r]));
eq('deleted rows are not listed', 'expenses:e5' in s, false);
eq('February row is not listed', 'transfers:t5' in s, false);
eq('rent is an expense, signed −', [s['expenses:e1'].type, s['expenses:e1'].sign], ['Expense', '-']);
eq('card purchase label', [s['expenses:e2'].type, s['expenses:e2'].sign, s['expenses:e2'].account], ['Card purchase', '-', 'Visa']);
eq('paycheck is income, signed +', [s['incomes:i1'].type, s['incomes:i1'].sign, s['incomes:i1'].category], ['Income', '+', 'Salary']);
eq('a real refund is labeled as one, signed +', [s['incomes:i3'].type, s['incomes:i3'].sign], ['Card refund', '+']);
eq('refund is shown under the category it credits', s['incomes:i3'].category, 'Groceries');
eq('card payment has no sign and shows both accounts', [s['transfers:t2'].type, s['transfers:t2'].sign, s['transfers:t2'].account], ['Card payment', '', 'Checking → Visa']);
eq('savings transfer has no sign', [s['transfers:t1'].type, s['transfers:t1'].sign], ['Transfer', '']);
eq('reversed transfer is listed as reversed', s['transfers:t4'].reversed, true);
eq('uncategorized spending is labeled', s['expenses:e4'].category, 'Uncategorized');
eq('statement is in date order', m.statement.map((r) => r.date).join() === [...m.statement.map((r) => r.date)].sort().join(), true);

// Items to review: flagged, never changed.
const reasons = Object.fromEntries(m.review.map((r) => [`${r.table}:${r.id}`, r.reason]));
eq('Amazon refund counted as income is flagged', reasons['incomes:i2'], 'Counted as income, but the name suggests a refund');
eq('AMEX payment as a plain transfer is flagged', reasons['transfers:t3'], 'Looks like a card payment, but AMEX Gold is not set up as a credit card');
eq('card payment recorded as spending is flagged', /card payment/.test(reasons['expenses:e4'] ?? ''), true);
eq('a proper card payment is not flagged', 'transfers:t2' in reasons, false);
eq('the real refund is not flagged', 'incomes:i3' in reasons, false);
// A custom source named "Refunds" (plural) is earned income until the user
// says otherwise, so a deposit under it must be flagged.
const plural = rep.buildReport(
  { ...input, incomes: [inc('p1', 'Store credit', '2027-01-05', 700, 'chk', 'refunds')] },
  { period: jan, currency: 'USD', homeCurrency: 'USD', today: '2027-03-01' },
);
eq('plural refund source name is flagged', plural.review.map((r) => r.id).includes('p1'), true);
eq('review does not alter the input', input.incomes.find((i) => i.id === 'i2').sourceId, 'amazon');

// Budgets in category order, with usage net of refunds.
eq(
  'budget rows',
  m.budgets.map((b) => [b.name, b.spent, b.budget, b.state]),
  [
    ['Rent', 150000, 150000, 'near'],
    ['Groceries', 19000, 40000, 'under'], // 120 + 80 − 10
  ],
);

// Charts.
eq('one month of chart data', m.months, [{ month: '2027-01', income: 402500, spending: 174000 }]);
eq('categories by spending', m.categories.map((c) => [c.name, c.spending]), [
  ['Rent', 150000],
  ['Groceries', 19000],
  ['Uncategorized', 5000],
]);

// Periods.
const q = rep.buildReport(input, { period: { from: '2026-12-15', to: '2027-02-10' }, currency: 'USD', homeCurrency: 'USD', today: '2027-02-05' });
eq('in-progress period is flagged', [q.incomplete, q.notStarted], [true, false]);
eq('partial months and three budget months', [q.partialMonths, q.budgetMonths], [true, 3]);
eq('budgets scale by months', q.budgets.find((b) => b.id === 'rent').budget, 450000);
const future = rep.buildReport(input, { period: { from: '2027-04-01', to: '2027-04-30' }, currency: 'USD', homeCurrency: 'USD', today: '2027-03-01' });
eq('future period is not started', [future.notStarted, future.statement.length], [true, 0]);

const only = rep.buildReport(input, { period: jan, currency: 'USD', homeCurrency: 'USD', today: '2027-03-01', onlyKeys: new Set(['expenses:e1', 'transfers:t2']) });
eq('filtered statement lists only the chosen rows', only.statement.map((r) => r.key), ['expenses:e1', 'transfers:t2']);
eq('filtered statement keeps whole-period totals', only.totals.spending, 174000);
eq('filtered flag is set', only.filtered, true);

const inr = rep.buildReport(input, { period: jan, currency: 'INR', homeCurrency: 'USD', today: '2027-03-01' });
eq('INR report has only INR rows', [inr.statement.length, inr.totals.income, inr.otherCurrencies], [1, 100000, ['USD']]);

eq('label: one month', rep.periodLabel(jan), 'January 2027');
eq('label: whole months in a year', rep.periodLabel({ from: '2026-07-01', to: '2026-12-31' }), 'July to December 2026');
eq('label: across years', rep.periodLabel({ from: '2025-11-01', to: '2026-01-31' }), 'Nov 2025 to Jan 2026');
eq('label: dates', rep.periodLabel({ from: '2026-03-03', to: '2026-03-18' }), 'Mar 3, 2026 to Mar 18, 2026');
eq('preset: last 3 months', rep.presetPeriod('last3', '2026-01', '2026-12-22'), { from: '2026-10-01', to: '2026-12-31' });
eq('preset: last 12 months crosses a year', rep.presetPeriod('last12', '2026-01', '2026-02-10'), { from: '2025-03-01', to: '2026-02-28' });
eq('preset: year to date', rep.presetPeriod('ytd', '2026-01', '2026-05-04'), { from: '2026-01-01', to: '2026-05-31' });
eq('preset: month', rep.presetPeriod('month', '2024-02', '2026-05-04'), { from: '2024-02-01', to: '2024-02-29' });
eq('credit limit changes carry no sign', rep.statementSign({ table: 'incomes', kind: 'credit_limit' }), '');

eq('file name for a month', pdf.reportFileName(m), 'finance-tracker-2027-01-USD.pdf');
eq('file name for a range', pdf.reportFileName(q), 'finance-tracker-2026-12-15-to-2027-02-10-USD.pdf');

// Rendering.
const fontDir = resolve(here, '../src/assets/fonts');
const fonts = {
  regular: readFileSync(join(fontDir, 'Inter-Regular-pdf.ttf')).toString('base64'),
  semibold: readFileSync(join(fontDir, 'Inter-SemiBold-pdf.ttf')).toString('base64'),
};
const ALL = ['summary', 'charts', 'budgets', 'statement', 'review'];
const base = { theme: 'midnight', paper: 'a4', sections: ALL, locale: 'en-US', periodLabel: 'January 2027', redact: false, generatedAt: new Date('2027-03-01T12:00:00Z') };
const dir = mkdtempSync(join(tmpdir(), 'ft-pdf-'));
const write = (name, doc) => {
  const p = join(dir, name);
  writeFileSync(p, Buffer.from(doc.output('arraybuffer')));
  return p;
};
let hasPoppler = true;
try {
  execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
} catch {
  hasPoppler = false;
}
const textOf = (p) => execFileSync('pdftotext', ['-layout', p, '-'], { encoding: 'utf8' });
const info = (p) => execFileSync('pdfinfo', [p], { encoding: 'utf8' });

// Category colors can come from imports in any form.
eq('hex: long form', pdf.hex('#3366cc'), [51, 102, 204]);
eq('hex: short form', pdf.hex('#888'), [136, 136, 136]);
eq('hex: invalid falls back to gray', [pdf.hex('blue'), pdf.hex(undefined), pdf.hex('#12345')], [[154, 157, 163], [154, 157, 163], [154, 157, 163]]);
const oddColors = rep.buildReport(
  { ...input, categories: input.categories.map((c, i) => ({ ...c, color: ['#888', 'not-a-color'][i] })) },
  { period: jan, currency: 'USD', homeCurrency: 'USD', today: '2027-03-01' },
);
eq('renders with short or invalid category colors', pdf.renderReportPdf(oddColors, base, fonts).getNumberOfPages() >= 1, true);

for (const theme of ['midnight', 'pearl', 'emerald', 'print']) {
  for (const paper of ['a4', 'letter']) {
    const doc = pdf.renderReportPdf(m, { ...base, theme, paper }, fonts);
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    eq(`renders ${theme} on ${paper}`, String.fromCharCode(...bytes.slice(0, 5)), '%PDF-');
  }
}

if (!hasPoppler) {
  console.log('SKIP  text checks: pdftotext is not installed');
} else {
  const plain = write('plain.pdf', pdf.renderReportPdf(inr, { ...base, identity: null }, fonts));
  const tx = textOf(plain);
  eq('rupee sign is real text', tx.includes('₹1,000.00'), true);
  eq('summary numbers match the model', tx.includes('Earned income') && tx.includes('Income − spending'), true);
  eq('no identity by default', /Prepared for/.test(tx), false);
  eq('no author by default', /^Author:/m.test(info(plain)), false);
  eq('page numbers', /Page 1 of \d/.test(tx), true);

  const usd = textOf(write('usd.pdf', pdf.renderReportPdf(m, base, fonts)));
  eq('transfer arrow is real text', usd.includes('Checking → Visa'), true);
  eq('card payment amount has no sign', /Card payment.*\s\$110\.00/.test(usd), true);
  eq('expense amount uses a minus sign', usd.includes('−$1,500.00'), true);
  eq('income amount uses a plus sign', usd.includes('+$4,000.00'), true);
  eq('review section lists the Amazon refund', usd.includes('Amazon refund'), true);
  eq('other currency note', usd.includes('There is also activity in INR'), true);

  const who = write('who.pdf', pdf.renderReportPdf(m, { ...base, identity: 'Pat Example (pat@example.com)' }, fonts));
  eq('identity shown only when chosen', textOf(who).includes('Prepared for Pat Example (pat@example.com)'), true);
  eq('author set only when chosen', /^Author:\s+Pat Example/m.test(info(who)), true);

  const red = textOf(write('red.pdf', pdf.renderReportPdf(m, { ...base, redact: true }, fonts)));
  eq('redacted report shows no amounts', /[$₹]\s?\d/.test(red), false);
  eq('redacted report says so', red.includes('Amounts are hidden in this report.'), true);

  const fb = textOf(write('fallback.pdf', pdf.renderReportPdf(inr, base, null)));
  eq('without the font, rupee is written as Rs', fb.includes('Rs 1,000.00') && !fb.includes('₹'), true);

  const ip = textOf(write('progress.pdf', pdf.renderReportPdf(q, { ...base, periodLabel: 'Dec 15, 2026 to Feb 10, 2027' }, fonts)));
  eq('in-progress banner', ip.includes('In progress.'), true);
  eq('partial month budget note', ip.includes('budgets count each month in full'), true);

  // Long statements paginate with the header repeated.
  const many = { ...m, statement: Array.from({ length: 140 }, (_, i) => ({ ...m.statement[i % m.statement.length], key: `k${i}` })) };
  const long = write('long.pdf', pdf.renderReportPdf(many, base, fonts));
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info(long))[1]);
  const lt = textOf(long);
  eq('long statement spans pages', pages >= 4, true);
  eq('every page has a page number', (lt.match(/Page \d+ of \d+/g) ?? []).length, pages);
  eq('statement header repeats on each page', (lt.match(/Category or source/g) ?? []).length >= pages - 2, true);
}
rmSync(dir, { recursive: true, force: true });

process.exit(done() ? 1 : 0);
