import type { Category, Expense } from '../types';

/**
 * Category suggestions for a new expense, from the user's own data only:
 * their merchant rules first, then what they chose before for the same
 * merchant. Runs locally; nothing is sent anywhere. A suggestion is only a
 * suggestion: the form fills it in while the user hasn't picked a category
 * and never changes one they picked. Past transactions are never changed.
 */

export interface CategoryRule {
  id: string;
  /** Matched against the start of words in the expense name, case-insensitively. */
  match: string;
  categoryId: string;
  createdAt: number;
}

export interface Suggestion {
  categoryId: string;
  source: 'rule' | 'history';
  /** Plain-language reason shown under the field. */
  reason: string;
  ruleId?: string;
}

const NOISE = new Set(['sq', 'tst', 'pos', 'ach', 'dd', 'debit', 'purchase', 'payment', 'card', 'visa', 'mc', 'the', 'inc', 'llc', 'ltd', 'co', 'com', 'www', 'store', 'online']);

/** "SQ *Blue Bottle #1234 Oakland" → "blue bottle oakland". */
export function merchantKey(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1 && !NOISE.has(w));
  return words.slice(0, 3).join(' ');
}

function wordsOf(s: string): string[] {
  return merchantKey(s).split(' ').filter(Boolean);
}

/** True when every word of the rule starts a word of the name, in order. */
export function ruleMatches(rule: Pick<CategoryRule, 'match'>, name: string): boolean {
  const want = rule.match
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (want.length === 0) return false;
  const have = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let i = 0;
  for (const w of have) {
    if (w.startsWith(want[i])) i += 1;
    if (i === want.length) return true;
  }
  return false;
}

/**
 * `aliases` maps merged or duplicate category ids to the live one
 * (accounting.canonicalAliases), so history recorded under an old
 * duplicate still points at the category the user sees today.
 */
export function suggestCategory(
  name: string,
  history: Expense[],
  categories: Category[],
  rules: CategoryRule[] = [],
  aliases: Map<string, string> = new Map(),
): Suggestion | null {
  if (name.trim().length < 2) return null;
  const live = new Map(categories.filter((c) => !c.deleted).map((c) => [c.id, c]));
  const canon = (id: string | null) => {
    if (!id) return null;
    const to = aliases.get(id) ?? id;
    return live.has(to) ? to : null;
  };

  for (const rule of rules) {
    const target = canon(rule.categoryId);
    if (target && ruleMatches(rule, name)) {
      return { categoryId: target, source: 'rule', reason: `Your rule: names starting with "${rule.match}" go to ${live.get(target)!.name}.`, ruleId: rule.id };
    }
  }

  const key = merchantKey(name);
  if (!key) return null;
  const first = key.split(' ')[0];
  type Tally = { count: number; latest: string };
  const exact = new Map<string, Tally>();
  const loose = new Map<string, Tally>();
  let exactTotal = 0;
  let looseTotal = 0;
  for (const e of history) {
    if (e.deleted || (e.kind && e.kind !== 'purchase')) continue;
    const cat = canon(e.categoryId);
    if (!cat) continue;
    const k = merchantKey(e.name);
    if (!k) continue;
    const bump = (m: Map<string, Tally>) => {
      const t = m.get(cat) ?? { count: 0, latest: '' };
      t.count += 1;
      if (e.date > t.latest) t.latest = e.date;
      m.set(cat, t);
    };
    if (k === key) {
      bump(exact);
      exactTotal += 1;
    } else if (first.length >= 4 && wordsOf(e.name)[0] === first) {
      bump(loose);
      looseTotal += 1;
    }
  }
  const pick = (m: Map<string, Tally>, total: number) => {
    const best = [...m].sort((a, b) => b[1].count - a[1].count || b[1].latest.localeCompare(a[1].latest))[0];
    if (!best) return null;
    // Most of the time, not just once out of many.
    if (best[1].count / total < 0.6) return null;
    return { id: best[0], count: best[1].count, total };
  };
  const hit = pick(exact, exactTotal) ?? (looseTotal >= 2 ? pick(loose, looseTotal) : null);
  if (!hit) return null;
  const catName = live.get(hit.id)!.name;
  const label = name.trim().length > 32 ? `${name.trim().slice(0, 30)}…` : name.trim();
  const reason =
    hit.total === 1
      ? `You used ${catName} last time for "${label}".`
      : hit.count === hit.total
        ? `You used ${catName} for all ${hit.total} past expenses like "${label}".`
        : `You used ${catName} for ${hit.count} of ${hit.total} past expenses like "${label}".`;
  return { categoryId: hit.id, source: 'history', reason };
}
