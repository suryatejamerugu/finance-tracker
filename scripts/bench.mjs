// Performance check with a large, fictional history (no real data).
// Run: node scripts/bench.mjs [years] [perMonth]
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from '../tests/_load.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const L = (p) => load(join(root, 'src/lib', p));
const acc = L('accounting.ts');
const sel = L('selectors.ts');
const review = L('review.ts');
const rep = L('pdfReport.ts');
const pdf = L('exportPdf.ts');
const search = L('search.ts');
const cashflow = L('cashflow.ts');
const cat = L('categorize.ts');

export function bigHistory(years = 10, perMonth = 200, endMonth = '2026-12') {
  const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const accounts = [
    ['chk', 'checking'], ['sav', 'savings'], ['visa', 'credit_card'], ['amex', 'credit_card'], ['cash', 'cash'], ['brok', 'investment'], ['loan', 'loan'],
  ].map(([id, type], i) => row({ id, name: `Account ${id}`, type, initialAmount: type === 'loan' ? -2000000 : 100000, currency: 'USD', color: '#3366cc', order: i, creditLimit: type === 'credit_card' ? 1000000 : null, statementDay: type === 'credit_card' ? 20 : null, paymentDueDay: type === 'credit_card' ? 15 : null }));
  accounts.push(row({ id: 'inr', name: 'INR savings', type: 'nre', initialAmount: 0, currency: 'INR', color: '#c06', order: 9, creditLimit: null, statementDay: null, paymentDueDay: null }));
  const categories = Array.from({ length: 24 }, (_, i) => row({ id: `c${i}`, name: `Category ${i}`, budgets: { USD: 20000 + i * 1000 }, icon: 'tag', color: '#888', order: i }));
  const incomeCategories = [row({ id: 'salary', name: 'Salary', icon: 'tag', color: '#000', order: 0 })];
  const merchants = Array.from({ length: 300 }, (_, i) => `Merchant ${String.fromCharCode(65 + (i % 26))}${i}`);
  const expenses = [], incomes = [], transfers = [];
  const [ey, em] = endMonth.split('-').map(Number);
  let n = 0;
  for (let k = years * 12 - 1; k >= 0; k--) {
    const t = ey * 12 + (em - 1) - k;
    const y = Math.floor(t / 12), m = (t % 12) + 1;
    const mm = `${y}-${String(m).padStart(2, '0')}`;
    incomes.push(row({ id: `i${n++}`, name: 'Paycheck', date: `${mm}-01`, amount: 500000, accountId: 'chk', sourceId: 'salary' }));
    incomes.push(row({ id: `i${n++}`, name: 'Paycheck', date: `${mm}-15`, amount: 500000, accountId: 'chk', sourceId: 'salary' }));
    transfers.push(row({ id: `t${n++}`, name: 'Card payment', date: `${mm}-16`, amount: 250000, fromAccountId: 'chk', toAccountId: 'visa' }));
    transfers.push(row({ id: `t${n++}`, name: 'Savings', date: `${mm}-17`, amount: 50000, fromAccountId: 'chk', toAccountId: 'sav' }));
    for (let j = 0; j < perMonth; j++) {
      const d = 1 + Math.floor(rnd() * 28);
      const merchant = merchants[Math.floor(rnd() * merchants.length)];
      expenses.push(row({ id: `e${n++}`, name: merchant, date: `${mm}-${String(d).padStart(2, '0')}`, amount: 100 + Math.floor(rnd() * 20000), categoryId: `c${Math.floor(rnd() * 24)}`, accountId: rnd() < 0.6 ? 'visa' : 'chk', text: '' }));
    }
  }
  return { accounts, categories, incomeCategories, expenses, incomes, transfers, recurringEntries: [], savingsGoals: [] };
}

const time = (label, f, runs = 3) => {
  let best = Infinity, out;
  for (let i = 0; i < runs; i++) { const t0 = performance.now(); out = f(); best = Math.min(best, performance.now() - t0); }
  console.log(`${label.padEnd(44)} ${best.toFixed(1).padStart(8)} ms`);
  return out;
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const years = Number(process.argv[2] ?? 10), perMonth = Number(process.argv[3] ?? 200);
  const d = bigHistory(years, perMonth);
  const total = d.expenses.length + d.incomes.length + d.transfers.length;
  console.log(`Fictional history: ${years} years, ${total} transactions\n`);
  const mv = time('buildMovements (whole history)', () => acc.buildMovements(d, 'USD'));
  time('monthTotals (one month)', () => acc.monthTotals(mv, '2026-12', 'USD'));
  time('accountStatusesFrom', () => sel.accountStatusesFrom(d.accounts, mv));
  time('categoryStatusesFrom (one month)', () => sel.categoryStatusesFrom(d.categories, mv, '2026-12', 'USD'));
  time('buildMonthlyReview', () => review.buildMonthlyReview(d, mv, '2026-12', 'USD', '2026-12-22'));
  time('searchAll, first query ("merchant a")', () => search.searchAll(d, 'merchant a', false), 1);
  time('searchAll, next keystroke ("merchant a1")', () => search.searchAll(d, 'merchant a1', false));
  const entries = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, name: `Bill ${i}`, type: 'expense', amount: 5000, frequency: 'monthly', dayOfMonth: 1 + i * 2, accountId: 'chk', categoryId: 'c1', color: '#888', order: i, updatedAt: 1, deleted: false, startDate: '2020-01-01' }));
  const balances = acc.accountBalances(d.accounts, mv);
  time('projectCashFlow (30 days, 12 recurring)', () => cashflow.projectCashFlow({ ...d, entries, balances, homeCurrency: 'USD' }, '2026-12-22', 30));
  time('suggestCategory', () => cat.suggestCategory('Merchant B1', d.expenses, d.categories, [], new Map()));
  const model = time('buildReport (12 months)', () => rep.buildReport(d, { period: { from: '2026-01-01', to: '2026-12-31' }, currency: 'USD', homeCurrency: 'USD', today: '2026-12-22' }), 1);
  time(`renderReportPdf (12 months, ${model.statement.length} rows)`, () => pdf.renderReportPdf(model, { theme: 'midnight', paper: 'a4', sections: ['summary', 'charts', 'budgets', 'statement', 'review'], locale: 'en-US', periodLabel: '2026', redact: false }, null).getNumberOfPages(), 1);
}
