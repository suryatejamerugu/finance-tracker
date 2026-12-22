import type { Cents } from '../types';

/**
 * How this month compares with the previous one, chosen so the number shown
 * is never misleading:
 *  - nothing either month              → 'none'
 *  - nothing last month                → 'new' (a percentage of zero is undefined)
 *  - either month negative             → 'amount' (a percentage across a sign
 *    change, or of a negative base, reads backwards)
 *  - a tiny base (under 1 currency unit) or a change above 999% → 'amount'
 *  - otherwise                         → 'percent', rounded; a real change
 *    that rounds to 0% is reported as below 1% rather than as no change.
 */
export type Comparison =
  | { mode: 'none' }
  | { mode: 'new'; diff: Cents; dir: 'up' | 'down' }
  | { mode: 'amount'; diff: Cents; dir: 'up' | 'down' | 'flat' }
  | { mode: 'percent'; pct: number; lessThanOne: boolean; diff: Cents; dir: 'up' | 'down' | 'flat' };

export const MAX_PERCENT = 999;

export function compareToPrevious(current: Cents, previous: Cents): Comparison {
  const diff = current - previous;
  const dir = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  if (current === 0 && previous === 0) return { mode: 'none' };
  if (previous === 0) return { mode: 'new', diff, dir: diff >= 0 ? 'up' : 'down' };
  if (previous < 0 || current < 0 || Math.abs(previous) < 100) return { mode: 'amount', diff, dir };
  const raw = (diff / previous) * 100;
  if (Math.abs(raw) > MAX_PERCENT) return { mode: 'amount', diff, dir };
  const pct = Math.round(Math.abs(raw));
  return { mode: 'percent', pct, lessThanOne: diff !== 0 && pct === 0, diff, dir };
}
