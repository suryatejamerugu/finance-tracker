// Category suggestions (lib/categorize.ts). Invented data.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const c = load(resolve(here, '../src/lib/categorize.ts'));
const { eq, done } = harness();
const base = { updatedAt: 1, deleted: false };
const cat = (id, name, extra = {}) => ({ ...base, id, name, budgets: {}, icon: 'tag', color: '#000', order: 0, ...extra });
let n = 0;
const exp = (name, categoryId, date = '2026-05-01', extra = {}) => ({ ...base, id: `e${++n}`, name, amount: 100, date, categoryId, accountId: null, text: '', ...extra });
const cats = [cat('groc', 'Groceries'), cat('dine', 'Dining'), cat('old', 'Groceries', { deleted: true, mergedInto: 'groc' }), cat('gone', 'Pets', { deleted: true })];

eq('merchant key strips processor prefixes and store numbers', c.merchantKey('SQ *Blue Bottle #1234 Oakland'), 'blue bottle oakland');
eq('merchant key folds accents and apostrophes', c.merchantKey("Trader Joe's #552"), 'trader joes');
const hist = [exp("Trader Joe's #552", 'groc'), exp("TRADER JOE'S 123", 'groc'), exp("Trader Joe's", 'dine', '2026-04-01')];
const s1 = c.suggestCategory("trader joe's", hist, cats);
eq('history: most-used category wins when it is most of the time', [s1.categoryId, s1.source], ['groc', 'history']);
eq('history: reason says how often', s1.reason, `You used Groceries for 2 of 3 past expenses like "trader joe's".`);
eq('history: no suggestion when split evenly', c.suggestCategory('Corner shop', [exp('Corner shop', 'groc'), exp('Corner shop', 'dine')], cats), null);
eq('history: single past use is suggested with that reason', c.suggestCategory('Blue Bottle', [exp('SQ *Blue Bottle 44', 'dine')], cats).reason, 'You used Dining last time for "Blue Bottle".');
eq('history: merged category points to the live one', c.suggestCategory('Safeway', [exp('Safeway', 'old'), exp('Safeway 1', 'old')], cats, [], new Map([['old', 'groc']])).categoryId, 'groc');
eq('history: deleted unmerged category is never suggested', c.suggestCategory('Petco', [exp('Petco', 'gone')], cats), null);
eq('history: uncategorized and adjustments are ignored', c.suggestCategory('Fee', [exp('Fee', null), exp('Fee', 'dine', '2026-05-01', { kind: 'adjustment' })], cats), null);
eq('history: deleted expenses are ignored', c.suggestCategory('Uber', [exp('Uber', 'dine', '2026-05-01', { deleted: true })], cats), null);
eq('history: same first word (4+ letters) needs two past uses', [
  c.suggestCategory('Costco gas', [exp('Costco wholesale', 'groc')], cats),
  c.suggestCategory('Costco gas', [exp('Costco wholesale', 'groc'), exp('Costco 22', 'groc')], cats)?.categoryId,
], [null, 'groc']);
eq('too short to suggest', c.suggestCategory('a', hist, cats), null);
const rules = [{ id: 'r1', match: 'trader', categoryId: 'dine', createdAt: 1 }];
const s2 = c.suggestCategory("Trader Joe's", hist, cats, rules);
eq('rule beats history', [s2.categoryId, s2.source, s2.ruleId], ['dine', 'rule', 'r1']);
eq('rule matches word starts in order', [c.ruleMatches({ match: 'blue bot' }, 'SQ *Blue Bottle'), c.ruleMatches({ match: 'bottle blue' }, 'Blue Bottle'), c.ruleMatches({ match: 'rent' }, 'Parents dinner')], [true, false, false]);
eq('rule pointing at a deleted category is ignored', c.suggestCategory('Petco 5', [], cats, [{ id: 'r2', match: 'petco', categoryId: 'gone', createdAt: 1 }]), null);
eq('history is never modified', hist.map((e) => e.categoryId), ['groc', 'groc', 'dine']);
process.exitCode = done();
