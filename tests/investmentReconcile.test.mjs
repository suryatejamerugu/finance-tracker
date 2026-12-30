// Investment reconciliation, scope filters and consistency between views.
// All records are invented. The figures in the first block repeat the totals reported in
// a real comparison (stocks $1,818.19, crypto $95.80, platform says $1,828.19 for stocks)
// using made-up individual purchases that add up to them.
// The rules under test: every view adds records up with the same rule; a type filter counts
// split parts by their own type; nothing outside the chosen platform, type, currency or dates
// is counted, and anything left out says why; a record that disagrees with its transaction is
// reported, never silently fixed; the tool never invents a record to close a gap.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const I = load(resolve(here, '../src/lib/investments.ts'));
const A = load(resolve(here, '../src/lib/investmentAssets.ts'));
const R = load(resolve(here, '../src/lib/investmentReconcile.ts'));
const demo = load(resolve(here, '../src/lib/demoSeed.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const platform = (id, name, currency = 'USD', extra = {}) =>
  row({ id, name, accountName: '', currency, platformType: 'brokerage', icon: 'trending-up', color: '#123456', notes: '', status: 'active', accountId: null, categoryId: null, order: 0, ...extra });
let n = 0;
const act = (kind, platformId, date, amount, extra = {}) => row({ id: `a${++n}`, kind, platformId, typeId: null, date, amount, currency: 'USD', asset: '', note: '', funding: 'untracked', ...extra });
const asset = (id, name, ticker, typeId, extra = {}) => row({ id, name, ticker, typeId, notes: '', status: 'active', ...extra });
const STOCK = 'inv-stocks';
const CRYPTO = 'inv-crypto';

const CA = platform('ca', 'Cash App');
const OTHER = platform('br', 'Birch Brokerage');
const assets = [asset('aapl', 'Apple', 'AAPL', STOCK), asset('nvda', 'NVIDIA', 'NVDA', STOCK), asset('btc', 'Bitcoin', 'BTC', CRYPTO)];
const base = (acts, extra = {}) => ({
  accounts: [row({ id: 'bank', name: 'Checking', type: 'checking', initialAmount: 500000, currency: 'USD', color: '#000', order: 0 })],
  categories: [],
  incomeCategories: [],
  expenses: [],
  incomes: [],
  transfers: [],
  recurringEntries: [],
  investmentPlatforms: [CA, OTHER],
  investmentTypes: [],
  investmentActivities: acts,
  investmentAssets: assets,
  settings: { id: 'settings', currency: 'USD', locale: 'en-US', updatedAt: 1 },
  ...extra,
});
const types = I.investmentTypeList([]);
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const scope = (o) => ({ platformId: null, typeId: null, currency: 'USD', from: '', to: '', ...o });

/* ----------------- The observed example: stocks, crypto, combined ----------------- */
// Stocks $500 + $400 + $300 + $250 + $200 + $118.19 + $50 = $1,818.19; crypto $50 + $25.80 + $20 = $95.80.
const stocks = [50000, 40000, 30000, 25000, 20000, 11819, 5000].map((c, i) => act('invest', 'ca', `2026-0${(i % 9) + 1}-10`, c, { typeId: STOCK }));
const crypto = [5000, 2580, 2000].map((c, i) => act('invest', 'ca', `2026-0${i + 2}-15`, c, { typeId: CRYPTO, assetId: 'btc' }));
const observed = base([...stocks, ...crypto]);
{
  const acts = I.liveActivities(observed);
  const slices = I.byType(acts, types, 'USD', assets);
  eq('stocks recorded: $1,818.19', slices.find((s) => s.key === STOCK).amount, 181819);
  eq('crypto recorded: $95.80', slices.find((s) => s.key === CRYPTO).amount, 9580);
  const o = I.investmentOverview(observed, '2026-12-30');
  eq('combined purchases, money put in and net: $1,913.99', [o.all.get('USD').invested, o.all.get('USD').putIn, o.all.get('USD').net], [191399, 191399, 191399]);
  eq('no withdrawals', o.all.get('USD').withdrawn, 0);
  eq('types add up to the combined total', sum(slices.map((s) => s.amount)), 191399);

  const r = R.reconcile(observed, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 182819);
  eq('Cash App stocks: recorded $1,818.19', r.recorded, 181819);
  eq('platform reports $1,828.19, difference $10.00', [r.reported, r.difference], [182819, 1000]);
  eq('7 stock purchases counted', r.included, 7);
  eq('crypto purchases listed, not counted, with the reason', r.rows.filter((x) => x.activity.typeId === CRYPTO).map((x) => [x.included, x.reason]), [[false, 'Another investment type'], [false, 'Another investment type'], [false, 'Another investment type']]);
  eq('no sales or withdrawals: likely the same measure', r.comparability, 'likely');
  eq('no record of $10.00 anywhere, so none is suggested', r.checks.some((c) => c.id === 'equal' || c.id === 'equal-elsewhere'), false);
  eq('the gap is not closed by inventing a record', r.rows.length, 10);
  const all = R.reconcile(observed, scope({ platformId: 'ca' }), 'invested', null);
  eq('all types on the platform: $1,913.99, no figure entered', [all.recorded, all.comparability], [191399, 'needs-figure']);
  const c = R.reconcile(observed, scope({ platformId: 'ca', typeId: CRYPTO }), 'invested', 9580);
  eq('crypto alone reconciles to $95.80', c.difference, 0);
}

/* ------------- If the $10 were a stock recorded as crypto (a hypothesis) ------------- */
{
  n = 100;
  // Same totals, but one $10 Apple purchase carries the Crypto type: crypto is then $85.80 + $10.
  const s2 = [50000, 40000, 30000, 25000, 20000, 11819, 5000].map((c, i) => act('invest', 'ca', `2026-0${(i % 9) + 1}-10`, c, { typeId: STOCK }));
  const c2 = [5000, 1580, 2000].map((c, i) => act('invest', 'ca', `2026-0${i + 2}-15`, c, { typeId: CRYPTO, assetId: 'btc' }));
  const wrong = act('invest', 'ca', '2026-10-27', 1000, { typeId: CRYPTO, assetId: 'aapl' });
  const d = base([...s2, ...c2, wrong]);
  const r = R.reconcile(d, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 182819);
  eq('stocks still recorded $1,818.19, difference $10.00', [r.recorded, r.difference], [181819, 1000]);
  const eqCheck = r.checks.find((c) => c.id === 'equal');
  eq('the $10.00 record is pointed out', eqCheck?.rowIds, [wrong.id]);
  eq('and its type is shown to differ from Apple’s', r.checks.find((c) => c.id === 'type-mismatch')?.rowIds, [wrong.id]);
  const cr = R.reconcile(d, scope({ platformId: 'ca', typeId: CRYPTO }), 'invested', 8580);
  eq('compared with a crypto figure of $85.80 it is $10.00 over', cr.difference, -1000);
  // Correcting its type (the user's decision) closes both gaps; nothing else changes.
  const fixed = base([...s2, ...c2, { ...wrong, typeId: STOCK }]);
  eq('after the correction stocks reconcile', R.reconcile(fixed, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 182819).difference, 0);
  eq('and the combined total is unchanged', I.investmentOverview(fixed, '2026-12-30').all.get('USD').invested, 191399);
}

/* ------------- If the $10 is on another platform, or a twin of Cash App ------------- */
{
  const strayed = act('invest', 'br', '2026-10-27', 1000, { typeId: STOCK });
  const d = base([...stocks, ...crypto, strayed]);
  const r = R.reconcile(d, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 182819);
  eq('a $10.00 purchase on another platform is pointed out', r.checks.find((c) => c.id === 'equal-elsewhere')?.detail.startsWith('2026-10-27 on Birch Brokerage'), true);
  const twin = platform('ca2', 'CashApp Investing');
  const d2 = base([...stocks, ...crypto, act('invest', 'ca2', '2026-10-27', 1000, { typeId: STOCK })], { investmentPlatforms: [CA, OTHER, twin] });
  eq('a similarly named platform is pointed out', R.reconcile(d2, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 182819).checks.some((c) => c.id === 'twin-ca2'), true);
}

/* ---------------- A linked transaction edited after linking (drift) ---------------- */
{
  const linked = act('invest', 'ca', '2026-11-05', 4000, { typeId: STOCK, txTable: 'transfers', txId: 't1', managed: false, funding: 'tracked', accountId: 'bank' });
  const d = base([linked], { transfers: [row({ id: 't1', name: 'Cash App', date: '2026-11-05', amount: 5000, fromAccountId: 'bank', toAccountId: null, kind: 'transfer' })] });
  const drift = I.ledgerDrift(linked, d);
  eq('drift found: transaction $50.00, record $40.00', [drift.txAmount, drift.expectedAmount, drift.amountDiffers, drift.fixable], [5000, 4000, true, true]);
  eq('the activity list warns about it', I.activityRows(d)[0].warning.includes('now says 50.00'), true);
  const r = R.reconcile(d, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 5000);
  eq('totals use the record ($40.00), so a $10.00 gap shows', [r.recorded, r.difference], [4000, 1000]);
  eq('the drift is listed as an issue', r.checks[0].id, 'drift');
  eq('in sync: no drift', I.ledgerDrift({ ...linked, amount: 5000 }, d), null);
  eq('a date change alone is reported too', I.ledgerDrift({ ...linked, amount: 5000, date: '2026-11-04' }, d).dateDiffers, true);
  eq('a partial link is not compared by amount', I.ledgerDrift({ ...linked, allocated: 4000 }, d), null);
  eq('with fees it is reported but not auto-fixable', I.ledgerDrift({ ...linked, fees: 100 }, d), null);
  const gone = base([linked], { transfers: [row({ id: 't1', name: 'Cash App', date: '2026-11-05', amount: 5000, fromAccountId: 'bank', toAccountId: null, kind: 'transfer', deleted: true })] });
  eq('a deleted linked transaction is an issue', R.reconcile(gone, scope({ platformId: 'ca' }), 'invested', null).checks.some((c) => c.id === 'tx-deleted'), true);
}

/* --------------------------- Filters: currency and dates --------------------------- */
{
  const IN = platform('in', 'Godavari Funds', 'INR');
  const acts = [act('invest', 'ca', '2026-01-05', 10000, { typeId: STOCK }), act('invest', 'ca', '2026-06-05', 20000, { typeId: STOCK }), act('invest', 'ca', '2026-12-05', 30000, { typeId: STOCK }), act('invest', 'in', '2026-06-05', 500000, { currency: 'INR' })];
  const d = base(acts, { investmentPlatforms: [CA, OTHER, IN] });
  eq('currency: USD only', sum(R.scopedActivities(d, scope({})).map((a) => a.amount)), 60000);
  eq('currency: INR only', sum(R.scopedActivities(d, scope({ currency: 'INR' })).map((a) => a.amount)), 500000);
  eq('every currency, kept apart', [...I.figuresByCurrency(R.scopedActivities(d, R.ALL_SCOPE)).keys()].sort(), ['INR', 'USD']);
  eq('reporting date leaves out later records', R.reconcile(d, scope({ to: '2026-06-30' }), 'invested', null).recorded, 30000);
  eq('start date leaves out earlier records', R.reconcile(d, scope({ from: '2026-06-01' }), 'invested', null).recorded, 50000);
  const r = R.reconcile(d, scope({ to: '2026-06-30' }), 'invested', null);
  eq('the reasons say why', [r.rows.find((x) => x.date === '2026-12-05').reason, r.rows.find((x) => x.currency === 'INR').reason], ['After the reporting date', 'In INR']);
  eq('records after the reporting date are mentioned', r.checks.some((c) => c.id === 'later'), true);
}

/* ------------------------ Splits, archived, untyped, platform ------------------------ */
{
  const split = act('invest', 'ca', '2026-03-01', 50000, { typeId: STOCK, allocations: [{ assetId: 'aapl', amount: 40000 }, { assetId: 'btc', amount: 10000 }] });
  const archivedAsset = asset('old', 'Old Fund', '', STOCK, { status: 'archived' });
  const onArchivedAsset = act('invest', 'ca', '2026-03-02', 7000, { typeId: STOCK, assetId: 'old' });
  const ARCH = platform('arch', 'Retired Broker', 'USD', { status: 'archived' });
  const onArchived = act('invest', 'arch', '2026-03-03', 3000, { typeId: STOCK });
  const untyped = act('invest', 'ca', '2026-03-04', 1500);
  const d = base([split, onArchivedAsset, onArchived, untyped], { investmentPlatforms: [CA, OTHER, ARCH], investmentAssets: [...assets, archivedAsset] });
  const st = R.reconcile(d, scope({ typeId: STOCK }), 'invested', null);
  eq('stocks: $400 split part + $70 archived asset + $30 archived platform', st.recorded, 50000);
  eq('crypto: the $100 split part', R.reconcile(d, scope({ typeId: CRYPTO }), 'invested', null).recorded, 10000);
  eq('not set: the untyped $15', R.reconcile(d, scope({ typeId: R.NO_TYPE }), 'invested', null).recorded, 1500);
  eq('type totals add up to everything', 50000 + 10000 + 1500, R.reconcile(d, scope({}), 'invested', null).recorded);
  eq('the split row says only part counts', st.rows.find((x) => x.id === split.id).flags[0], 'Only 400.00 of this split is Stocks');
  eq('a scoped split keeps only its matching part', R.scopedActivities(d, scope({ typeId: CRYPTO })).find((a) => a.id === split.id).allocations, [{ assetId: 'btc', amount: 10000 }]);
  eq('the untyped purchase is pointed out under Stocks', st.checks.find((c) => c.id === 'untyped')?.rowIds, [untyped.id]);
  eq('platform filter: Cash App only', R.reconcile(d, scope({ platformId: 'ca' }), 'invested', null).recorded, 58500);
  eq('archived platform on its own', R.reconcile(d, scope({ platformId: 'arch' }), 'invested', null).recorded, 3000);
  eq('archived asset still in asset totals', A.assetSummaries(I.liveActivities(d), d.investmentAssets).find((s) => s.key === 'old').invested, 7000);
}

/* ------------------- Withdrawals, sales, dividends, duplicates, deleted ------------------- */
{
  const acts = [
    act('invest', 'ca', '2026-02-01', 30000, { typeId: STOCK }),
    act('deposit', 'ca', '2026-02-02', 20000),
    act('buy', 'ca', '2026-02-03', 15000, { typeId: STOCK }),
    act('sale', 'ca', '2026-04-01', 8000, { typeId: STOCK }),
    act('withdrawal', 'ca', '2026-04-02', 5000),
    act('dividend', 'ca', '2026-05-01', 300, { typeId: STOCK }),
    act('invest', 'ca', '2026-06-01', 2500, { typeId: STOCK }),
    act('invest', 'ca', '2026-06-01', 2500, { typeId: STOCK }),
    act('invest', 'ca', '2026-07-01', 1000, { typeId: STOCK, deleted: true }),
  ];
  const d = base(acts);
  const p = R.reconcile(d, scope({ platformId: 'ca' }), 'invested', 40000);
  eq('purchases: 300 + 150 + 25 + 25, sales not subtracted', p.recorded, 50000);
  eq('with a sale recorded, not the same measure', p.comparability, 'not-equivalent');
  eq('money put in: 300 + 200 + 25 + 25', R.reconcile(d, scope({ platformId: 'ca' }), 'putIn', null).recorded, 55000);
  eq('net: put in − withdrawn', R.reconcile(d, scope({ platformId: 'ca' }), 'net', null).recorded, 50000);
  eq('net: the withdrawal counts negative', R.reconcile(d, scope({ platformId: 'ca' }), 'net', null).rows.find((x) => x.activity.kind === 'withdrawal').counted, -5000);
  eq('a deposit is not a purchase', p.rows.find((x) => x.activity.kind === 'deposit').reason.startsWith('Cash put on the platform'), true);
  eq('possible duplicates pointed out', p.checks.find((c) => c.id === 'duplicates')?.rowIds.length, 2);
  eq('deleted record listed, not counted', [p.rows.find((x) => x.activity.deleted).included, p.checks.some((c) => c.id === 'deleted')], [false, true]);
  eq('dividends mentioned for comparison', p.checks.some((c) => c.id === 'dividends'), true);
  eq('net contributions compared to an “invested” figure: not the same measure', R.reconcile(d, scope({ platformId: 'ca' }), 'net', 1).comparability, 'not-equivalent');
}

/* ------------------- Transactions that look like the platform's ------------------- */
{
  const d = base(stocks.slice(0, 2), { transfers: [row({ id: 'tx9', name: 'Cash App Investing', date: '2026-10-27', amount: 1000, fromAccountId: 'bank', toAccountId: null, kind: 'transfer' })] });
  const r = R.reconcile(d, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 91000);
  eq('an unrecorded Cash App transaction is listed', r.unlinked.map((c) => [c.id, c.amount]), [['tx9', 1000]]);
  eq('and mentioned as a check', r.checks.some((c) => c.id === 'unlinked'), true);
}

/* --------------------------------- CSV export --------------------------------- */
{
  const r = R.reconcile(observed, scope({ platformId: 'ca', typeId: STOCK }), 'invested', 182819);
  const csv = R.reconcileCsv(r, { platform: 'Cash App', type: 'Stocks' });
  const lines = csv.split('\n');
  eq('header says what was compared', lines[2].includes('Recorded 1818.19; platform reports 1828.19; difference 10.00; 7 records counted'), true);
  eq('one line per record', lines.length, 5 + r.rows.length);
  eq('not-market-value note', csv.includes('Not market value'), true);
  const bad = base([act('invest', 'ca', '2026-01-01', 100, { typeId: STOCK, asset: '=HYPERLINK("x")' })]);
  eq('formula-like text is neutralised', R.reconcileCsv(R.reconcile(bad, scope({ platformId: 'ca' }), 'invested', null), { platform: 'Cash App', type: 'All' }).includes(',=HYPERLINK'), false);
}

/* ------------------ Every view adds up the same (demo data audit) ------------------ */
{
  const snap = demo.buildDemoSnapshot('2026-12-22');
  const data = { ...snap, investmentTypes: snap.investmentTypes ?? [] };
  const acts = I.liveActivities(data);
  const o = I.investmentOverview(data, '2026-12-22');
  const st = I.statementModel(data, { platformId: null, from: '', to: '' });
  const allMonths = [...new Set(acts.map((a) => a.date.slice(0, 7)))].sort();
  for (const cur of o.currencies) {
    const f = o.all.get(cur);
    const label = `${cur}:`;
    eq(`${label} by type = purchases`, sum(I.byType(acts, types, cur, data.investmentAssets).map((s) => s.amount)), f.invested);
    eq(`${label} by asset = purchases`, sum(A.assetSummaries(acts, data.investmentAssets).filter((s) => s.currency === cur).map((s) => s.invested)), f.invested);
    eq(`${label} by platform (purchases) = purchases`, sum(o.platforms.filter((p) => p.currency === cur).map((p) => p.all.invested)), f.invested);
    eq(`${label} by platform (net) = net`, sum(o.platforms.filter((p) => p.currency === cur).map((p) => p.all.net)), f.net);
    eq(`${label} statement = overview`, st.totals.find((t) => t.currency === cur).figures.putIn, f.putIn);
    eq(`${label} statement by asset = purchases`, sum(st.assets.filter((s) => s.currency === cur).map((s) => s.invested)), f.invested);
    const months = I.monthlySeries(acts, cur, allMonths);
    eq(`${label} monthly put in adds up to lifetime`, sum(months.map((m) => m.putIn)), f.putIn);
    eq(`${label} cumulative at the end = net`, months.at(-1).cumulative, f.net);
    const years = [...new Set(allMonths.map((m) => m.slice(0, 4)))];
    eq(`${label} yearly put in adds up to lifetime`, sum(years.map((y) => I.figuresByCurrency(acts, (a) => a.date.startsWith(y)).get(cur)?.putIn ?? 0)), f.putIn);
    eq(`${label} reconcile (all) = overview purchases`, R.reconcile(data, scope({ currency: cur }), 'invested', null).recorded, f.invested);
    for (const p of o.platforms.filter((x) => x.currency === cur)) {
      eq(`${label} ${p.platform.name}: reconcile net = Platforms tab`, R.reconcile(data, scope({ currency: cur, platformId: p.platform.id }), 'net', null).recorded, p.all.net);
      eq(`${label} ${p.platform.name}: filtered overview = Platforms tab`, I.investmentOverview({ ...data, investmentActivities: R.scopedActivities(data, scope({ currency: null, platformId: p.platform.id })) }, '2026-12-22', undefined, p.platform.id).all.get(cur)?.net ?? 0, p.all.net);
    }
    const typeIds = [...new Set(I.byType(acts, types, cur, data.investmentAssets).map((s) => s.key))];
    eq(`${label} type filters partition purchases`, sum(typeIds.map((t) => R.reconcile(data, scope({ currency: cur, typeId: t || R.NO_TYPE }), 'invested', null).recorded)), f.invested);
  }
  // The demo split ($200 Apple, $200 NVIDIA, $100 Bitcoin on a record typed Stocks) puts $100 under Crypto.
  const usdCrypto = I.byType(acts, types, 'USD', data.investmentAssets).find((s) => s.key === 'inv-crypto').amount;
  const withoutAssets = I.byType(acts, types, 'USD', undefined).find((s) => s.key === 'inv-crypto').amount;
  eq('regression: without the asset list the split’s Bitcoin part was counted as Stocks', usdCrypto - withoutAssets, 10000);
  eq('no demo record disagrees with its transaction', acts.filter((a) => I.ledgerDrift(a, data)).map((a) => a.id), []);
}

done();
