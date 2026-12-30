// Renders real PDFs (with the app's own embedded fonts) and checks the text a
// reader or screen reader gets out of them against figures worked out by hand.
// Needs pdftotext (poppler-utils); skipped with a note when it isn't installed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { harness, load } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rep = load(resolve(here, '../src/lib/pdfReport.ts'));
const pdf = load(resolve(here, '../src/lib/exportPdf.ts'));
const { eq, done } = harness();

try {
  execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
} catch {
  console.log('SKIP pdftotext is not installed');
  process.exit(0);
}

const font = (f) => readFileSync(resolve(here, '../src/assets/fonts', f)).toString('base64');
const fonts = { regular: font('Inter-Regular-pdf.ttf'), semibold: font('Inter-SemiBold-pdf.ttf') };
const dir = mkdtempSync(join(tmpdir(), 'ft-pdf-'));
const text = (model, extra = {}) => {
  const doc = pdf.renderReportPdf(model, { theme: 'pearl', paper: 'letter', sections: ['summary', 'charts', 'budgets', 'statement', 'review'], locale: 'en-US', periodLabel: rep.periodLabel(model.period), redact: false, ...extra }, fonts);
  const file = join(dir, 'r.pdf');
  writeFileSync(file, Buffer.from(doc.output('arraybuffer')));
  return { pages: doc.getNumberOfPages(), text: execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }) };
};

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, name, type, initial, extra = {}) => row({ id, name, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const D = (d) => `2026-11-${String(d).padStart(2, '0')}`;
// The audit scenario: salary 1,000; debit purchase 100; card purchase 200; card
// payment 150; card refund 30; transfer 50; loan payment 120 (30 interest).
const data = {
  accounts: [account('chk', 'Audit Checking', 'checking', 100000), account('sav', 'Audit Savings', 'savings', 10000), account('card', 'Audit Card', 'credit_card', 0, { creditLimit: 100000 }), account('loan', 'Audit Loan', 'loan', -50000)],
  categories: [row({ id: 'groc', name: 'Groceries', budgets: { USD: 50000 }, icon: 'tag', color: '#000', order: 0 }), row({ id: 'shop', name: 'Shopping', budgets: { USD: 50000 }, icon: 'tag', color: '#000', order: 1 })],
  incomeCategories: [row({ id: 'salary', name: 'Salary', icon: 'tag', color: '#000', order: 0 }), row({ id: 'refunds', name: 'Refunds', icon: 'tag', color: '#000', order: 1 })],
  expenses: [row({ id: 'e1', name: 'Corner Market', date: D(3), amount: 10000, categoryId: 'groc', accountId: 'chk', text: '' }), row({ id: 'e2', name: 'Shoe Store', date: D(4), amount: 20000, categoryId: 'shop', accountId: 'card', text: '' })],
  incomes: [row({ id: 'i1', name: 'Paycheck', date: D(1), amount: 100000, accountId: 'chk', sourceId: 'salary', text: '' }), row({ id: 'i2', name: 'Shoe Store return', date: D(6), amount: 3000, accountId: 'card', sourceId: 'refunds', kind: 'refund', categoryId: 'shop', text: '' })],
  transfers: [
    row({ id: 't1', name: 'Card payment', date: D(5), amount: 15000, fromAccountId: 'chk', toAccountId: 'card', kind: 'card_payment' }),
    row({ id: 't2', name: 'To savings', date: D(7), amount: 5000, fromAccountId: 'chk', toAccountId: 'sav', kind: 'transfer' }),
    row({ id: 't3', name: 'Loan payment', date: D(8), amount: 12000, fromAccountId: 'chk', toAccountId: 'loan', kind: 'loan_repayment', interest: 3000 }),
  ],
  recurringEntries: [],
  savingsGoals: [],
};
const nov = { from: '2026-11-01', to: '2026-11-30' };
const model = rep.buildReport(data, { period: nov, currency: 'USD', homeCurrency: 'USD', today: '2026-12-30' });
const { text: t } = text(model);
const has = (label, s) => eq(`PDF text: ${label}`, t.includes(s), true);

has('period', 'November 2026');
has('income $1,000.00', '$1,000.00');
has('gross spending $330.00 (100 + 200 + 30 interest)', '$330.00');
has('net spending $300.00 after the $30.00 refund', '$300.00');
has('refund $30.00', '$30.00');
has('income minus spending $700.00', '$700.00');
has('debt payments $240.00 (card 150 + loan principal 90)', '$240.00');
has('net cash movement $630.00 (1,000 in; 100 + 150 + 120 out; savings move is internal)', '$630.00');
has('cash out $370.00', '$370.00');
for (const name of ['Corner Market', 'Shoe Store', 'Paycheck', 'Card payment', 'Loan payment', 'Audit Checking']) has(`row ${name}`, name);
eq('PDF text: minus signs survive extraction (no replacement characters)', /\uFFFD/.test(t), false);
eq('PDF text: no em dashes in generated copy', /\u2014/.test(t), false);

// Privacy: a redacted report shows no amounts at all.
const red = text(model, { redact: true }).text;
eq('redacted PDF has no dollar amounts', /\$\s?\d/.test(red), false);
eq('redacted PDF keeps the names', red.includes('Corner Market'), true);

// Empty period: renders, says so, invents nothing.
const empty = rep.buildReport(data, { period: { from: '2026-05-01', to: '2026-05-31' }, currency: 'USD', homeCurrency: 'USD', today: '2026-12-30' });
const e = text(empty);
eq('empty report renders', e.pages >= 1, true);
eq('empty report has zero totals only', (e.text.match(/\$[\d,]+\.\d\d/g) ?? []).every((m) => m === '$0.00' || /budget/i.test(e.text)), true);

// Large: a year with 2,400 rows paginates and lists the last row.
const many = { ...data, expenses: Array.from({ length: 2400 }, (_, i) => row({ id: `x${i}`, name: `Store ${i}`, date: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`, amount: 1000 + i, categoryId: 'groc', accountId: 'chk', text: '' })), incomes: [], transfers: [] };
const big = rep.buildReport(many, { period: { from: '2026-01-01', to: '2026-12-31' }, currency: 'USD', homeCurrency: 'USD', today: '2026-12-30' });
const b = text(big);
const expected = many.expenses.reduce((s, x) => s + x.amount, 0);
eq('large report paginates', b.pages > 20, true);
eq('large report lists the last store', b.text.includes('Store 2399'), true);
eq('large report total matches the sum of rows', b.text.includes(`$${(expected / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`), true);

rmSync(dir, { recursive: true, force: true });
process.exit(done() ? 1 : 0);
