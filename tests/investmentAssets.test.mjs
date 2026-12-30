// Investment assets, splits and platform reassignment. All data is invented.
// The rules under test: an asset is a label on a record, never a price; giving an existing
// record an asset changes nothing in the ledger; a split divides one amount between assets
// and the parts always add up to it, so nothing is counted twice; the same asset on two
// platforms is one asset with a per-platform breakdown; currencies are never added together;
// a free-text asset name from before the asset list is grouped only with an exact match.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const acc = load(resolve(here, '../src/lib/accounting.ts'));
const I = load(resolve(here, '../src/lib/investments.ts'));
const A = load(resolve(here, '../src/lib/investmentAssets.ts'));
const merge = load(resolve(here, '../src/lib/merge.ts'));
const { eq, done } = harness();

const row = (o) => ({ updatedAt: 1, deleted: false, ...o });
const account = (id, type, initial = 0, extra = {}) =>
  row({ id, name: id, type, initialAmount: initial, currency: 'USD', color: '#000', order: 0, creditLimit: null, statementDay: null, paymentDueDay: null, ...extra });
const platform = (id, name, currency, accountId = null, extra = {}) =>
  row({ id, name, accountName: '', currency, platformType: 'brokerage', icon: 'trending-up', color: '#123456', notes: '', status: 'active', accountId, categoryId: null, order: 0, ...extra });
const activity = (id, kind, platformId, date, amount, currency, extra = {}) =>
  row({ id, kind, platformId, typeId: null, date, amount, currency, asset: '', note: '', ...extra });
const asset = (id, name, ticker, typeId, extra = {}) => row({ id, name, ticker, typeId, notes: '', status: 'active', ...extra });

// A checking account with $5,000.00 and an Indian savings account with ₹1,00,000.00.
const bank = account('bank', 'checking', 500000);
const inr = account('inr', 'savings', 10000000, { currency: 'INR' });
const accounts = [bank, inr];
const cats = [row({ id: 'inv', name: 'Investment', budgets: { USD: 100000 }, icon: 'trending-up', color: '#000', order: 0 })];

// Platforms: a payments app (USD, no wallet account), a brokerage (USD), a second
// brokerage (USD) used for merging, and an Indian fund house (INR).
const PA = platform('pa', 'Pocket App', 'USD');
const PB = platform('pb', 'Birch Brokerage', 'USD');
const PC = platform('pc', 'Cedar Invest', 'USD');
const PI = platform('pi', 'Godavari Funds', 'INR');
const platforms = [PA, PB, PC, PI];

const AAPL = asset('asset_aapl', 'Apple', 'AAPL', 'inv-stocks');
const NVDA = asset('asset_nvda', 'NVIDIA', 'NVDA', 'inv-stocks');
const BTC = asset('asset_btc', 'Bitcoin', 'BTC', 'inv-crypto');
const FUND = asset('asset_fund', 'Godavari Balanced Fund', '', 'inv-mutual-funds');
const assets = [AAPL, NVDA, BTC, FUND];

/** Applies a ledger plan the way the store does. */
function apply(a, p) {
  const plan = I.planLedger(a, p, accounts, 'inv', null);
  const out = { expenses: [], incomes: [], transfers: [] };
  let main = null;
  if (plan.transfer) {
    out.transfers.push(row({ id: `${a.id}-t`, ...plan.transfer }));
    main = { table: 'transfers', id: `${a.id}-t` };
  }
  if (plan.fee) out.expenses.push(row({ id: `${a.id}-f`, ...plan.fee }));
  out.activity = { ...a, txTable: main?.table ?? null, txId: main?.id ?? null, managed: !!main, feeTxId: plan.fee ? `${a.id}-f` : null };
  return out;
}
function ledger({ expenses = [], incomes = [], transfers = [], investmentActivities = [] }) {
  const movements = acc.buildMovements({ accounts, categories: cats, incomeCategories: [], expenses, incomes, transfers, investmentActivities }, 'USD');
  const balances = acc.accountBalances(accounts, movements);
  return { movements, b: (id) => balances.get(id), usage: (month, cur) => acc.categoryUsage(movements, month, cur) };
}

/* ------------------------- Duplicates and search ------------------------- */
{
  eq('same name ignoring case and spaces is a duplicate', A.duplicateAsset(assets, '  apple ', '', null)?.asset.id, 'asset_aapl');
  eq('inner spacing is ignored too', A.duplicateAsset(assets, 'Godavari   Balanced fund', '', null)?.asset.id, 'asset_fund');
  eq('same ticker is a duplicate', A.duplicateAsset(assets, 'Apple Inc', 'aapl', 'inv-stocks')?.by, 'ticker');
  eq('a ticker typed as the name finds the asset', A.duplicateAsset(assets, 'nvda', '', null)?.asset.id, 'asset_nvda');
  eq('same ticker but a different type is allowed (a coin and a stock)', A.duplicateAsset(assets, 'Bitcoin Trust', 'BTC', 'inv-etfs'), null);
  eq('a similar but different name is not merged', A.duplicateAsset(assets, 'Apple Hospitality REIT', 'APLE', 'inv-stocks'), null);
  eq('renaming an asset to its own name is fine', A.duplicateAsset(assets, 'Apple', 'AAPL', 'inv-stocks', 'asset_aapl'), null);
  eq('an archived asset still counts, so it is reused', A.duplicateAsset([asset('asset_old', 'Old Fund', '', null, { status: 'archived' })], 'old fund', '', null)?.asset.id, 'asset_old');
  eq('a deleted asset does not', A.duplicateAsset([asset('asset_gone', 'Gone', '', null, { deleted: true })], 'Gone', '', null), null);
  eq('tickers are cleaned: spaces out, upper case', A.cleanTicker(' brk b '), 'BRKB');
  eq('label with and without ticker', [A.assetLabel(AAPL), A.assetLabel(FUND)], ['Apple (AAPL)', 'Godavari Balanced Fund']);
  eq('search by ticker ranks the exact ticker first', A.searchAssets(assets, 'btc')[0].id, 'asset_btc');
  eq('search by part of a name', A.searchAssets(assets, 'balanced').map((a) => a.id), ['asset_fund']);
  eq('search hides archived unless asked', [A.searchAssets([asset('x', 'Xeno', '', null, { status: 'archived' })], 'xen').length, A.searchAssets([asset('x', 'Xeno', '', null, { status: 'archived' })], 'xen', true).length], [0, 1]);
  eq('empty search lists everything live', A.searchAssets(assets, '').length, 4);
}

/* ------------------------------- Splits ------------------------------- */
{
  const idx = A.assetIndex(assets);
  // $500.00 = $200.00 Apple + $200.00 NVIDIA + $100.00 Bitcoin.
  const split = activity('s1', 'invest', 'pa', '2026-11-05', 50000, 'USD', {
    funding: 'tracked',
    accountId: 'bank',
    typeId: 'inv-stocks',
    allocations: [
      { assetId: 'asset_aapl', amount: 20000 },
      { assetId: 'asset_nvda', amount: 20000 },
      { assetId: 'asset_btc', amount: 10000 },
    ],
  });
  const parts = A.activityParts(split, idx);
  eq('split has three parts', parts.map((p) => [p.key, p.amount]), [['asset_aapl', 20000], ['asset_nvda', 20000], ['asset_btc', 10000]]);
  eq('parts add up to the amount', parts.reduce((n, p) => n + p.amount, 0), 50000);
  eq('each part takes its asset’s type (Bitcoin counts as crypto)', parts.map((p) => p.typeId), ['inv-stocks', 'inv-stocks', 'inv-crypto']);
  eq('split check: parts equal the amount', A.splitProblem(50000, [{ key: 'a', amount: 20000 }, { key: 'b', amount: 20000 }, { key: 'c', amount: 10000 }]), null);
  eq('split check: under the amount', A.splitProblem(50000, [{ key: 'a', amount: 20000 }, { key: 'b', amount: 20000 }]), 'The parts add up to less than the amount.');
  eq('split check: over the amount', A.splitProblem(50000, [{ key: 'a', amount: 40000 }, { key: 'b', amount: 20000 }]), 'The parts add up to more than the amount.');
  eq('split check: one asset twice', A.splitProblem(50000, [{ key: 'a', amount: 25000 }, { key: 'a', amount: 25000 }]), 'Each asset can appear only once in a split.');
  eq('split check: needs two assets', A.splitProblem(50000, [{ key: 'a', amount: 50000 }]), 'A split needs at least two assets.');
  eq('split check: a part without an asset', A.splitProblem(50000, [{ key: 'a', amount: 25000 }, { key: '', amount: 25000 }]), 'Choose an asset for each part.');
  eq('split check: a zero part', A.splitProblem(50000, [{ key: 'a', amount: 50000 }, { key: 'b', amount: 0 }]), 'Each part needs an amount above zero.');
  const short = A.activityParts({ ...split, allocations: [{ assetId: 'asset_aapl', amount: 20000 }, { assetId: 'asset_nvda', amount: 20000 }] }, idx);
  eq('a split short of the amount keeps the rest as not specified', short.at(-1), { key: '', amount: 10000, typeId: 'inv-stocks' });

  // The bank goes down once, by $500.00, and the budget counts $500.00 once.
  const s = apply(split, PA);
  const L = ledger({ transfers: s.transfers, investmentActivities: [s.activity] });
  eq('one ledger row for the split', s.transfers.length, 1);
  eq('bank down $500.00 once', L.b('bank'), 450000);
  eq('investment budget used $500.00 once', L.usage('2026-11', 'USD').get('inv'), 50000);

  // By type: stocks $400.00, crypto $100.00, total $500.00.
  const types = I.investmentTypeList([]);
  const slices = I.byType([split], types, 'USD', assets);
  eq('by type splits the amount by each asset’s type', slices.map((x) => [x.key, x.amount]), [['inv-stocks', 40000], ['inv-crypto', 10000]]);
  eq('by type adds up to the amount', slices.reduce((n, x) => n + x.amount, 0), 50000);
  const sums = A.assetSummaries([split], assets);
  eq('each asset shows its part', sums.map((x) => [x.key, x.invested, x.count]), [['asset_aapl', 20000, 1], ['asset_nvda', 20000, 1], ['asset_btc', 10000, 1]]);
  eq('assets add up to the amount', sums.reduce((n, x) => n + x.invested, 0), 50000);
  eq('partFor gives the asset’s share', [A.partFor(split, 'asset_btc', idx), A.partFor(split, 'asset_fund', idx)], [10000, null]);
}

/* -------------------- Assigning assets to past records -------------------- */
{
  // Two purchases on Pocket App: $50.00 on Nov 5 and $10.00 on Oct 27, from checking, no asset yet.
  const a1 = apply(activity('h1', 'invest', 'pa', '2026-11-05', 5000, 'USD', { funding: 'tracked', accountId: 'bank', typeId: 'inv-stocks' }), PA);
  const a2 = apply(activity('h2', 'invest', 'pa', '2026-10-27', 1000, 'USD', { funding: 'tracked', accountId: 'bank', typeId: 'inv-stocks' }), PA);
  const before = ledger({ transfers: [...a1.transfers, ...a2.transfers], investmentActivities: [a1.activity, a2.activity] });
  eq('before: bank down $60.00', before.b('bank'), 494000);
  eq('before: both show as not specified', A.assetSummaries([a1.activity, a2.activity], assets).map((x) => [x.key, x.name, x.invested]), [['', 'Asset not specified', 6000]]);

  // Assign Apple to the first and NVIDIA to the second: only the activity rows change.
  const e1 = { ...a1.activity, assetId: 'asset_aapl', asset: '' };
  const e2 = { ...a2.activity, assetId: 'asset_nvda', asset: '' };
  eq('an asset-only edit keeps the ledger signature (no ledger rewrite)', [I.ledgerSignature(e1) === I.ledgerSignature(a1.activity), I.ledgerSignature(e2) === I.ledgerSignature(a2.activity)], [true, true]);
  eq('a split-only edit keeps the signature too', I.ledgerSignature({ ...a1.activity, allocations: [{ assetId: 'asset_aapl', amount: 3000 }, { assetId: 'asset_nvda', amount: 2000 }] }) === I.ledgerSignature(a1.activity), true);
  eq('changing the amount does not', I.ledgerSignature({ ...a1.activity, amount: 5001 }) === I.ledgerSignature(a1.activity), false);
  eq('changing the date does not', I.ledgerSignature({ ...a1.activity, date: '2026-11-06' }) === I.ledgerSignature(a1.activity), false);
  const after = ledger({ transfers: [...a1.transfers, ...a2.transfers], investmentActivities: [e1, e2] });
  eq('after: bank unchanged', after.b('bank'), before.b('bank'));
  eq('after: same number of movements', after.movements.length, before.movements.length);
  eq('after: November budget unchanged', after.usage('2026-11', 'USD').get('inv'), before.usage('2026-11', 'USD').get('inv'));
  eq('after: October budget unchanged', after.usage('2026-10', 'USD').get('inv'), before.usage('2026-10', 'USD').get('inv'));
  const sums = A.assetSummaries([e1, e2], assets);
  eq('after: each asset shows its purchase, dates kept', sums.map((x) => [x.name, x.invested, x.first]), [['Apple', 5000, '2026-11-05'], ['NVIDIA', 1000, '2026-10-27']]);
  eq('distinct asset count', A.distinctAssetCount([e1, e2], assets), 2);
  eq('no assets counted when none set', A.distinctAssetCount([a1.activity], assets), 0);
}

/* ---------------- Same asset, several platforms and currencies ---------------- */
{
  const acts = [
    activity('m1', 'invest', 'pa', '2026-03-01', 10000, 'USD', { assetId: 'asset_btc' }),
    activity('m2', 'invest', 'pb', '2026-05-01', 25000, 'USD', { assetId: 'asset_btc' }),
    activity('m3', 'buy', 'pb', '2026-06-01', 5000, 'USD', { assetId: 'asset_btc' }),
    activity('m4', 'withdrawal', 'pb', '2026-07-01', 4000, 'USD', { assetId: 'asset_btc' }),
    activity('m5', 'invest', 'pi', '2026-04-01', 300000, 'INR', { assetId: 'asset_btc' }),
    activity('m6', 'deposit', 'pb', '2026-02-01', 90000, 'USD'),
  ];
  const sums = A.assetSummaries(acts, assets);
  const usd = sums.find((x) => x.key === 'asset_btc' && x.currency === 'USD');
  const inrRow = sums.find((x) => x.key === 'asset_btc' && x.currency === 'INR');
  eq('USD total across two platforms: 100 + 250 + 50', usd.invested, 40000);
  eq('USD purchase count', usd.count, 3);
  eq('per-platform breakdown', usd.platforms.map((p) => [p.platformId, p.amount, p.count]), [['pb', 30000, 2], ['pa', 10000, 1]]);
  eq('first and most recent', [usd.first, usd.last], ['2026-03-01', '2026-06-01']);
  eq('withdrawal recorded separately, not subtracted', [usd.withdrawn, usd.invested], [4000, 40000]);
  eq('INR kept apart, never added to USD', inrRow.invested, 300000);
  eq('a plain deposit is not a purchase of any asset', sums.some((x) => x.key === '' && x.invested > 0), false);
  const months = ['2026-03', '2026-04', '2026-05', '2026-06'];
  eq('monthly contributions per asset', A.assetMonthly(acts, 'asset_btc', 'USD', months, assets).map((m) => [m.amount, m.cumulative]), [[10000, 10000], [0, 10000], [25000, 35000], [5000, 40000]]);
}

/* ---------------------- Records from before assets ---------------------- */
{
  const acts = [
    activity('t1', 'invest', 'pb', '2026-01-10', 1000, 'USD', { asset: 'aapl' }),
    activity('t2', 'invest', 'pb', '2026-01-11', 2000, 'USD', { asset: ' Apple ' }),
    activity('t3', 'invest', 'pb', '2026-01-12', 3000, 'USD', { asset: 'Apple Hospitality' }),
    activity('t4', 'invest', 'pb', '2026-01-13', 4000, 'USD'),
  ];
  const sums = A.assetSummaries(acts, assets);
  eq('text equal to a ticker joins the asset', sums.find((x) => x.key === 'asset_aapl')?.invested, 3000);
  eq('a different name stays its own group', sums.find((x) => x.name === 'Apple Hospitality')?.key.startsWith('text:'), true);
  eq('no asset shows as not specified, listed last', [sums.at(-1).name, sums.at(-1).invested], ['Asset not specified', 4000]);
  eq('everything still adds up', sums.reduce((n, x) => n + x.invested, 0), 10000);
  eq('activity rows label the asset', I.activityRows({ investmentPlatforms: platforms, investmentActivities: acts, investmentAssets: assets, investmentTypes: [], accounts: [], categories: [], incomeCategories: [], expenses: [], incomes: [], transfers: [], recurringEntries: [] }).map((r) => r.asset).sort(), ['', 'Apple (AAPL)', 'Apple (AAPL)', 'Apple Hospitality'].sort());
}

/* --------------- Renamed or deleted assets keep their history --------------- */
{
  const acts = [activity('r1', 'invest', 'pb', '2026-02-01', 7000, 'USD', { assetId: 'asset_aapl' })];
  const renamed = [{ ...AAPL, name: 'Apple Inc.' }, NVDA];
  eq('a rename shows everywhere through the id', A.assetSummaries(acts, renamed)[0].name, 'Apple Inc.');
  eq('one row, no duplicate after a rename', A.assetSummaries(acts, renamed).length, 1);
  eq('an archived asset keeps its history', A.assetSummaries(acts, [{ ...AAPL, status: 'archived' }])[0].archived, true);
  eq('a deleted asset still labels old records', A.assetSummaries(acts, [{ ...AAPL, deleted: true }])[0].name, 'Apple (removed)');
}

/* ------------------------ Moving records between platforms ------------------------ */
{
  const acts = [
    activity('x1', 'invest', 'pa', '2026-01-01', 1000, 'USD', { managed: true, txId: 'x1-t', txTable: 'transfers' }),
    activity('x2', 'invest', 'pa', '2026-01-02', 2000, 'USD'),
  ];
  const rec = [row({ id: 'rec1', investment: { platformId: 'pa' } })];
  const data = { investmentActivities: acts, investmentPlatforms: platforms, recurringEntries: rec };
  const plan = I.reassignPlan(data, 'pa', 'pb');
  eq('reassign counts records, schedules and ledger rows', [plan.activities, plan.recurring, plan.ledgerRows, plan.problem], [2, 1, 1, null]);
  eq('another currency is refused', I.reassignPlan(data, 'pa', 'pi').problem?.includes('can only move to a USD platform'), true);
  eq('the same platform is refused', I.reassignPlan(data, 'pa', 'pa').problem, 'Choose a different platform.');
  const withMove = { ...data, investmentActivities: [...acts, activity('x3', 'move', 'pa', '2026-01-03', 500, 'USD', { toPlatformId: 'pc' })] };
  eq('moves between the two platforms block a merge', I.reassignPlan(withMove, 'pa', 'pc').problem?.startsWith('There are moves'), true);
  eq('archive-only plan (no target) has no problem', I.reassignPlan(data, 'pa', null).problem, null);
  eq('a platform with no records shows zero', I.reassignPlan(data, 'pc', null).activities, 0);
  // Moving the rows changes platformId only. Balances come from the ledger, so they don't move.
  const before = ledger({ investmentActivities: acts });
  const moved = acts.map((a) => ({ ...a, platformId: 'pb' }));
  const after = ledger({ investmentActivities: moved });
  eq('balances unchanged by a reassign', after.b('bank'), before.b('bank'));
  const o1 = I.investmentOverview({ investmentPlatforms: platforms, investmentActivities: moved, investmentTypes: [], accounts, recurringEntries: [] }, '2026-12-30');
  eq('totals unchanged, now on the target', [o1.all.get('USD').putIn, o1.platforms.find((p) => p.platform.id === 'pb').all.putIn], [3000, 3000]);
}

/* ------------------------------ Statement ------------------------------ */
{
  const acts = [
    activity('st1', 'invest', 'pb', '2026-03-01', 20000, 'USD', { allocations: [{ assetId: 'asset_aapl', amount: 15000 }, { assetId: 'asset_nvda', amount: 5000 }] }),
    activity('st2', 'invest', 'pa', '2026-03-02', 9000, 'USD', { assetId: 'asset_aapl' }),
  ];
  const data = { investmentPlatforms: platforms, investmentActivities: acts, investmentAssets: assets, investmentTypes: [], accounts: [], categories: [], incomeCategories: [], expenses: [], incomes: [], transfers: [], recurringEntries: [] };
  const all = I.statementModel(data, { platformId: null, from: '', to: '' });
  eq('statement by asset, all platforms', all.assets.map((a) => [a.name, a.invested, a.platformNames]), [['Apple', 24000, ['Birch Brokerage', 'Pocket App']], ['NVIDIA', 5000, ['Birch Brokerage']]]);
  eq('statement rows carry the split label', all.rows.find((r) => r.activity.id === 'st1').asset.includes('Apple'), true);
  const one = I.statementModel(data, { platformId: 'pa', from: '', to: '' });
  eq('a platform statement lists only its own assets', one.assets.map((a) => [a.name, a.invested]), [['Apple', 9000]]);
  eq('statement totals still the recorded amounts', all.totals[0].figures.putIn, 29000);
}

/* ------------------------ Backup and sync merge ------------------------ */
{
  // Sync merges each table row by row, newest edit wins, so assets edited on two devices both survive.
  const local = [AAPL, { ...NVDA, updatedAt: 5, name: 'NVIDIA Corp' }];
  const remote = [{ ...AAPL, updatedAt: 9, name: 'Apple Inc.' }, NVDA, BTC];
  const byId = new Map(merge.mergeRows(local, remote).map((a) => [a.id, a]));
  eq('merge keeps every asset', byId.size, 3);
  eq('merge keeps the newer edit on each side', [byId.get('asset_aapl').name, byId.get('asset_nvda').name], ['Apple Inc.', 'NVIDIA Corp']);
}

done();
