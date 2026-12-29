// Demo mode dataset (lib/demoSeed.ts): fictional, deterministic, consistent.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const demo = load(resolve(here, '../src/lib/demoSeed.ts'));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const rec = load(resolve(here, '../src/lib/recurrence.ts'));
const mode = load(resolve(here, '../src/lib/mode.ts'));
const { eq, done } = harness();

const today = '2026-12-22';
const snap = demo.buildDemoSnapshot(today);
const all = [...snap.accounts, ...snap.categories, ...snap.incomeCategories, ...snap.expenses, ...snap.incomes, ...snap.transfers, ...snap.savingsGoals, ...snap.recurringEntries, ...snap.loans, ...snap.loanEvents];
// Links take their stable id from the transaction they link (link_<table>_<id>), which is itself a demo row.
eq('every demo row id starts with demo- (links: their transaction does)', all.every((r) => r.id.startsWith('demo-') || (r.type === 'link' && r.id === `link_${r.txTable}_${r.txId}` && r.txId.startsWith('demo-'))), true);
eq('ids are unique', new Set(all.map((r) => r.id)).size, all.length);
eq('deterministic for a date', JSON.stringify(demo.buildDemoSnapshot(today)) === JSON.stringify(snap), true);
eq('nothing dated after today', [...snap.expenses, ...snap.incomes, ...snap.transfers].every((r) => r.date <= today), true);
const months = new Set([...snap.expenses, ...snap.incomes].map((r) => r.date.slice(0, 7)));
eq('six months of history', [...months].sort(), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
eq('both currencies present', [...new Set(snap.accounts.map((a) => a.currency))].sort(), ['INR', 'USD']);
eq('has uncategorized expenses for the review', snap.expenses.some((e) => e.categoryId === null), true);
eq('has refunds, reimbursements, card payments and a loan payment', [
  snap.incomes.some((i) => i.sourceId === 'demo-src-refunds'),
  snap.incomes.some((i) => i.sourceId === 'demo-src-split'),
  snap.transfers.some((t) => t.kind === 'card_payment'),
  snap.transfers.some((t) => t.kind === 'loan_repayment'),
], [true, true, true, true]);

const mv = acc.buildMovements(snap, 'USD');
const bal = acc.accountBalances(snap.accounts, mv);
eq('Atlas travel card paid off exactly', bal.get('demo-acct-travelcard'), 0);
eq('Aurora card owes only this month\'s charges (never in credit)', bal.get('demo-acct-card') < 0, true);
eq('checking stays positive', bal.get('demo-acct-checking') > 0, true);
const dec = acc.monthTotals(mv, '2026-11', 'USD');
eq('a full month: income is the two paychecks plus extras', dec.income >= 620000, true);
eq('INR kept apart', acc.monthTotals(mv, '2026-11', 'INR').income > 0 && acc.monthTotals(mv, '2026-11', 'INR').income < 300000, true);

const open = rec.openOccurrences(snap.recurringEntries, [...snap.expenses, ...snap.incomes, ...snap.transfers], today, '2027-01-21');
eq('already-logged demo occurrences are not offered again', open.some((o) => o.entry.id === 'demo-rec-rent' && o.dueDate === '2026-12-01'), false);
eq('upcoming rent next month is offered', open.some((o) => o.entry.id === 'demo-rec-rent' && o.dueDate === '2027-01-01'), true);
eq('yearly insurance is scheduled next month', open.some((o) => o.entry.id === 'demo-rec-insurance' && o.dueDate === '2027-01-09'), true);

// Loans: fixed USD student loan, floating INR education loan, a mortgage.
const L = load(resolve(here, '../src/lib/loans.ts'));
const sums = L.summarizeLoans(snap, today);
eq('three demo loans', sums.map((x) => [x.loan.loanType, x.currency, x.loan.rateType]), [['student', 'USD', 'fixed'], ['education', 'INR', 'floating'], ['mortgage', 'USD', 'fixed']]);
eq('loan ledgers end at the wallet balances', sums.every((x) => -bal.get(x.account.id) === x.outstanding), true);
eq('has a third-party payment and a cross-currency payment', [snap.transfers.some((t) => t.funding === 'third_party' && !t.fromAccountId), snap.transfers.some((t) => t.toAmount && t.toAccountId === 'demo-acct-edu')], [true, true]);
eq('education loan rate history 12.4% then 12%', sums[1].rates.map((r) => r.rate), [12.4, 12]);
eq('every loan has an upcoming payment and nothing overdue', sums.every((x) => x.next && x.overdue.length === 0), true);
eq('demo loan splits are all recorded', sums.every((x) => x.unconfirmed.count === 0), true);
eq('an older payment is offered as a match inside the opening balance', L.suggestMatches(sums[0], snap, 'USD').map((m) => [m.name, m.beforeOpening]), [['Brightpath student loan payment', true]]);
eq('loan payments never count as income', acc.totalsOf(mv.filter((m) => m.kind === 'loan_repayment')).income, 0);

// Investments: fictional platforms, recorded cash only.
const I = load(resolve(here, '../src/lib/investments.ts'));
const inv = [...snap.investmentPlatforms, ...snap.investmentActivities];
eq('investment rows are demo rows (links and logged occurrences take their id from one)', inv.every((r) => r.id.startsWith('demo-') || r.id.startsWith('invlink_transfers_demo-') || r.id.startsWith('invlink_incomes_demo-') || r.id.startsWith('invocc_demo-rec-')), true);
eq('investment ids are unique', new Set(inv.map((r) => r.id)).size, inv.length);
eq('four platforms: brokerage, crypto, INR mutual fund, 401(k)', snap.investmentPlatforms.map((p) => [p.platformType, p.currency]), [['brokerage', 'USD'], ['crypto', 'USD'], ['mutual_fund', 'INR'], ['retirement', 'USD']]);
eq('nothing dated after today', snap.investmentActivities.every((a) => a.date <= today), true);
const kinds = new Set(snap.investmentActivities.map((a) => a.kind));
eq('covers invest, deposit, buy, contribution, withdrawal and dividend', ['invest', 'deposit', 'buy', 'contribution', 'withdrawal', 'dividend'].every((k) => kinds.has(k)), true);
eq('has linked, historical, recurring and employer rows', [
  snap.investmentActivities.some((a) => a.txTable && !a.managed),
  snap.investmentActivities.some((a) => a.historical),
  snap.investmentActivities.some((a) => a.recurringId),
  snap.investmentActivities.some((a) => a.contributor === 'employer'),
], [true, true, true, true]);
const managedTx = new Set(snap.investmentActivities.filter((a) => a.managed).map((a) => a.txId));
eq('every managed activity has its transaction', [...managedTx].every((t) => snap.transfers.some((x) => x.id === t)), true);
eq('every linked activity points at a real transaction', snap.investmentActivities.filter((a) => a.txTable && !a.managed).every((a) => snap[a.txTable].some((x) => x.id === a.txId)), true);
const ov = I.investmentOverview(snap, today, '2026-12');
const usd = ov.all.get('USD');
const inr = ov.all.get('INR');
eq('USD and INR figures are kept apart', [ov.all.has('USD'), ov.all.has('INR'), ov.currencies.length], [true, true, 2]);
eq('SIP: six months of 10,000 rupees', inr.putIn, 6 * 1000000);
const idx = ov.platforms.find((p) => p.platform.id === 'demo-iplat-index');
const linkedIn = snap.investmentActivities.filter((a) => a.platformId === 'demo-iplat-index' && a.kind === 'invest' && !a.historical).reduce((s, a) => s + a.amount, 0);
const divs = snap.investmentActivities.filter((a) => a.platformId === 'demo-iplat-index' && a.kind === 'dividend').reduce((s, a) => s + a.amount, 0);
eq('deposit then buy: $500 put in once (plus links and the pre-tracking record); platform cash holds only the dividends', [idx.all.putIn, idx.cash], [linkedIn + 50000 + 850000, divs]);
eq('net = put in minus withdrawn', usd.net, usd.putIn - usd.withdrawn);
eq('employer money is from others, not yours', usd.fromOthers, snap.investmentActivities.filter((a) => a.kind === 'contribution').reduce((s, a) => s + a.amount, 0));
eq('investment withdrawals and employer matches are never income', acc.totalsOf(mv.filter((m) => m.invested || (m.kind === 'transfer' && !m.income))).income, 0);
eq('brokerage balance = opening + linked transfers + deposit', bal.get('demo-acct-brokerage'), 850000 + snap.transfers.filter((t) => t.toAccountId === 'demo-acct-brokerage').reduce((s, t) => s + t.amount, 0) + snap.incomes.filter((i) => i.accountId === 'demo-acct-brokerage').reduce((s, i) => s + i.amount, 0));
eq('401(k) balance = opening + payroll + match (historical rollover adds nothing)', bal.get('demo-acct-k401'), 1800000 + snap.investmentActivities.filter((a) => a.platformId === 'demo-iplat-k401' && !a.historical).reduce((s, a) => s + a.amount, 0));
const openInv = rec.openOccurrences(snap.recurringEntries, [...snap.expenses, ...snap.incomes, ...snap.transfers, ...snap.investmentActivities], today, '2027-01-21');
eq('logged SIP months are not offered again', open.concat(openInv).some((o) => o.entry.id === 'demo-rec-sip' && o.dueDate === '2026-12-10'), false);
eq('next SIP is offered', openInv.some((o) => o.entry.id === 'demo-rec-sip' && o.dueDate === '2027-01-10'), true);
eq('in the Investment category only fees are spending', mv.filter((m) => m.categoryId === 'demo-cat-invest' && m.spending > 0).every((m) => m.kind === 'fee'), true);
eq('the Investment budget counts the investing', mv.filter((m) => m.categoryId === 'demo-cat-invest' && m.budget > 0 && m.kind !== 'fee').length > 0, true);

eq('demo and real databases have different names', mode.DEMO_DB_NAME !== mode.REAL_DB_NAME, true);
eq('outside a browser demo mode is off', mode.IS_DEMO, false);

process.exitCode = done();
