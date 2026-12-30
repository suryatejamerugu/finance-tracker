// Dashboard layout rules: presentation only, so these tests cover ordering,
// packing, presets, migration of stored values and the wallet preview.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const L = load(resolve(here, '../src/lib/dashboardLayout.ts'));
const { eq, done } = harness();
const rows = (layout) => L.packRows(layout).map((r) => (r.kind === 'full' ? r.key : `${r.main ?? '-'}|${r.side.join('+')}`));

// Default: the requested hierarchy.
eq('default order', L.DEFAULT_LAYOUT.order, ['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'wallet', 'investments', 'loans', 'goals']);
eq('default rows', rows(L.DEFAULT_LAYOUT), ['overview', 'activity|bills', 'orbit|breakdown', 'budget', 'wallet|investments+loans+goals']);

// Hiding a neighbor leaves no gap: the other one takes the row.
eq('hidden side: main takes the row', rows({ ...L.DEFAULT_LAYOUT, hidden: ['bills'] })[1], 'activity|');
eq('hidden main: sides spread across', rows({ ...L.DEFAULT_LAYOUT, hidden: ['wallet'] }).at(-1), '-|investments+loans+goals');
eq('overview can never be hidden', rows({ ...L.DEFAULT_LAYOUT, hidden: ['overview'] })[0], 'overview');

// Reordering.
const swapped = L.moveSection(L.DEFAULT_LAYOUT.order, 'bills', -1);
eq('move up', swapped.slice(0, 3), ['overview', 'bills', 'activity']);
const r = L.packRows({ order: swapped, hidden: [] })[1];
eq('side before main: same row, side first on narrow screens', [r.main, r.side, r.sideFirst], ['activity', ['bills'], true]);
eq('side, main, side: the later side starts a new row so reading order holds', rows({ order: ['overview', 'bills', 'activity', 'breakdown', 'budget'], hidden: [] }), ['overview', 'activity|bills', '-|breakdown', 'budget']);
const flat = (o) => L.packRows({ order: o, hidden: [] }).flatMap((r) => (r.kind === 'full' ? [r.key] : r.sideFirst ? [...r.side, r.main] : [r.main, ...r.side]).filter(Boolean));
for (const k of L.PRESET_KEYS) eq(`${k}: reading order equals the order`, flat(L.presetLayout(k).order), L.presetLayout(k).order);
const shuffled = ['goals', 'overview', 'loans', 'orbit', 'bills', 'breakdown', 'wallet', 'activity', 'budget', 'investments'];
eq('any order: reading order equals the order', flat(shuffled), shuffled);
eq('move past the ends is ignored', L.moveSection(L.DEFAULT_LAYOUT.order, 'overview', -1), L.DEFAULT_LAYOUT.order);
eq('two mains in a row each get a row', rows({ order: ['overview', 'activity', 'orbit', 'budget'], hidden: [] }), ['overview', 'activity|', 'orbit|', 'budget']);

// Presets only arrange sections.
for (const k of L.PRESET_KEYS) {
  const p = L.presetLayout(k);
  eq(`${k}: every section present once`, [...p.order].sort(), [...L.SECTION_KEYS].sort());
  eq(`${k}: overview first`, p.order[0], 'overview');
  eq(`${k}: not modified`, L.isModified(p), false);
}
eq('minimal hides the decorative sections', L.presetLayout('minimal').hidden, ['orbit', 'breakdown']);
eq('debt focus puts payments, loans and cards first', rows(L.presetLayout('debt')).slice(0, 2), ['overview', 'wallet|bills+loans']);
eq('a change marks it modified', L.isModified({ ...L.DEFAULT_LAYOUT, hidden: ['orbit'] }), true);
eq('collapsing is not a change of arrangement', L.isModified({ ...L.DEFAULT_LAYOUT, collapsed: ['orbit'] }), false);

// Stored values from older versions or damaged data.
eq('nothing stored: default', L.normalizeLayout(undefined), L.DEFAULT_LAYOUT);
eq('garbage: default', L.normalizeLayout('x'), L.DEFAULT_LAYOUT);
const old = L.normalizeLayout({ order: ['wallet', 'overview', 'nonsense', 'wallet'], hidden: ['overview', 'orbit', 7], collapsed: ['budget', 'budget'], preset: 'unknown' });
eq('unknown and duplicate ids dropped, missing ones restored', [...old.order].sort(), [...L.SECTION_KEYS].sort());
eq('stored order kept: wallet before overview', old.order.indexOf('wallet') < old.order.indexOf('overview'), true);
eq('restored sections follow their preset neighbor', old.order.indexOf('investments'), old.order.indexOf('wallet') + 1);
eq('required section cannot be hidden', old.hidden, ['orbit']);
eq('collapsed deduplicated', old.collapsed, ['budget']);
eq('unknown preset falls back', old.preset, 'balanced');
const later = L.normalizeLayout({ preset: 'balanced', order: ['overview', 'activity', 'orbit', 'budget', 'wallet'] });
eq('a section new in this version goes where the preset puts it', later.order, ['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'wallet', 'investments', 'loans', 'goals']);

// Wallet preview.
const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
eq('preview: first five in order', L.walletPreview(ids, { pinned: [], hidden: [] }, 5), ['a', 'b', 'c', 'd', 'e']);
eq('preview: pinned first, hidden left out', L.walletPreview(ids, { pinned: ['g', 'c'], hidden: ['a'] }, 5), ['c', 'g', 'b', 'd', 'e']);
eq('preview: pin wins over hide', L.walletPreview(ids, { pinned: ['a'], hidden: ['a'] }, 2), ['a', 'b']);
eq('preview: deleted accounts ignored', L.walletPreview(['a'], { pinned: ['zz'], hidden: [] }, 5), ['a']);
eq('preview: more pins than the limit still all show', L.walletPreview(ids, { pinned: ids, hidden: [] }, 4).length, 7);
eq('wallet prefs: legacy view kept', L.normalizeWalletPrefs(undefined, 'list'), { view: 'list', pinned: [], hidden: [], grouped: false });
eq('wallet prefs: bad values cleaned', L.normalizeWalletPrefs({ view: 'x', pinned: ['a', 'a', 3], hidden: 'b', grouped: 'yes' }), { view: 'wallet', pinned: ['a'], hidden: [], grouped: false });
eq('groups: NRE is savings, unknown is other', [L.accountGroup('nre').key, L.accountGroup('weird').key, L.accountGroup('credit_card').label], ['savings', 'other', 'Credit cards']);

process.exit(done() ? 1 : 0);
