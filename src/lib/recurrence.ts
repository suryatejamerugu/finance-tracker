import type { Expense, Income, ISODate, RecurringEntry, Transfer } from '../types';

/**
 * When recurring entries fall due, and which occurrences are still open.
 *
 * An occurrence is identified by (entry id, due date). It is LOGGED when a
 * live transaction carries that recurringId and occurrence date (rows logged
 * before occurrence dates existed count for their month, for monthly
 * entries), and SKIPPED when the date is in the entry's `skipped` list.
 * Nothing here writes anything; store.logRecurringEntry uses occurrenceRowId
 * so logging the same occurrence twice writes the same row, not a second one.
 */

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDate = (y: number, m: number, d: number): ISODate => `${y}-${pad(m)}-${pad(d)}`;
export const lastDayOf = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

function parse(date: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d };
}

/** Days since 1970-01-01 for an ISO date, in UTC so DST never shifts a day. */
export function dayNumber(date: ISODate): number {
  const { y, m, d } = parse(date);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function fromDayNumber(n: number): ISODate {
  const dt = new Date(n * 86_400_000);
  return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromDayNumber(dayNumber(date) + days);
}

/** Every due date of `entry` from `from` to `to`, inclusive, oldest first. */
export function occurrencesBetween(entry: RecurringEntry, from: ISODate, to: ISODate): ISODate[] {
  if (to < from) return [];
  const start = entry.anchorDate && entry.anchorDate > from ? entry.anchorDate : from;
  const out: ISODate[] = [];
  const freq = entry.frequency ?? 'monthly';

  if ((freq === 'weekly' || freq === 'biweekly') && entry.anchorDate) {
    const step = freq === 'weekly' ? 7 : 14;
    const anchor = dayNumber(entry.anchorDate);
    const lo = dayNumber(start);
    const hi = dayNumber(to);
    let n = anchor + Math.ceil(Math.max(0, lo - anchor) / step) * step;
    for (; n <= hi; n += step) out.push(fromDayNumber(n));
    return out;
  }

  const day = Math.min(31, Math.max(1, entry.dayOfMonth || 1));
  const a = parse(start);
  const b = parse(to);
  for (let y = a.y; y <= b.y; y++) {
    const months = freq === 'yearly' ? [Math.min(12, Math.max(1, entry.monthOfYear ?? 1))] : Array.from({ length: 12 }, (_, i) => i + 1);
    for (const m of months) {
      const date = isoDate(y, m, Math.min(day, lastDayOf(y, m)));
      if (date >= start && date <= to) out.push(date);
    }
  }
  return out;
}

/** The id a logged occurrence's transaction gets: the same occurrence always maps to the same row. */
export function occurrenceRowId(entryId: string, dueDate: ISODate): string {
  return `rec_${entryId}_${dueDate}`;
}

export interface LoggedIndex {
  /** `${entryId}|${dueDate}` for rows that carry an occurrence date. */
  exact: Set<string>;
  /** `${entryId}|${YYYY-MM}` for older rows logged before occurrence dates existed. */
  legacyMonth: Set<string>;
}

export function indexLogged(rows: Array<Pick<Expense | Income | Transfer, 'deleted' | 'date' | 'recurringId' | 'occurrence'>>): LoggedIndex {
  const exact = new Set<string>();
  const legacyMonth = new Set<string>();
  for (const r of rows) {
    if (r.deleted || !r.recurringId) continue;
    if (r.occurrence) exact.add(`${r.recurringId}|${r.occurrence}`);
    else legacyMonth.add(`${r.recurringId}|${r.date.slice(0, 7)}`);
  }
  return { exact, legacyMonth };
}

export type OccurrenceState = 'logged' | 'skipped' | 'open';

export function occurrenceState(entry: RecurringEntry, dueDate: ISODate, logged: LoggedIndex): OccurrenceState {
  if (logged.exact.has(`${entry.id}|${dueDate}`)) return 'logged';
  if ((entry.frequency ?? 'monthly') === 'monthly' && logged.legacyMonth.has(`${entry.id}|${dueDate.slice(0, 7)}`)) return 'logged';
  if (entry.skipped?.includes(dueDate)) return 'skipped';
  return 'open';
}

export interface Occurrence {
  entry: RecurringEntry;
  dueDate: ISODate;
  status: 'overdue' | 'due today' | 'upcoming';
}

/**
 * Open occurrences from the start of this month (anything earlier that was
 * never logged quietly rolls off rather than piling up as a backlog) through
 * `until`. Soonest first; ties by entry order.
 */
export function openOccurrences(
  entries: RecurringEntry[],
  rows: Array<Pick<Expense | Income | Transfer, 'deleted' | 'date' | 'recurringId' | 'occurrence'>>,
  today: ISODate,
  until: ISODate,
): Occurrence[] {
  const logged = indexLogged(rows);
  const monthStart = `${today.slice(0, 7)}-01`;
  const out: Occurrence[] = [];
  for (const entry of entries) {
    if (entry.deleted) continue;
    for (const dueDate of occurrencesBetween(entry, monthStart, until)) {
      if (occurrenceState(entry, dueDate, logged) !== 'open') continue;
      out.push({ entry, dueDate, status: dueDate < today ? 'overdue' : dueDate === today ? 'due today' : 'upcoming' });
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.entry.order - b.entry.order);
}

export const FREQUENCY_LABELS: Record<NonNullable<RecurringEntry['frequency']>, string> = {
  monthly: 'Monthly',
  yearly: 'Yearly',
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
};

/** "Monthly on the 15th", "Yearly on Mar 3", "Every 2 weeks". */
export function describeSchedule(entry: RecurringEntry, locale = 'en-US'): string {
  const freq = entry.frequency ?? 'monthly';
  if (freq === 'weekly' || freq === 'biweekly') {
    if (!entry.anchorDate) return FREQUENCY_LABELS[freq];
    const weekday = new Date(`${entry.anchorDate}T00:00:00`).toLocaleDateString(locale, { weekday: 'long' });
    return `${FREQUENCY_LABELS[freq]} on ${weekday}`;
  }
  if (freq === 'yearly') {
    const month = new Date(2001, Math.min(12, Math.max(1, entry.monthOfYear ?? 1)) - 1, 1).toLocaleDateString(locale, { month: 'short' });
    return `Yearly on ${month} ${entry.dayOfMonth}`;
  }
  return `Monthly on the ${ordinal(entry.dayOfMonth)}`;
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
