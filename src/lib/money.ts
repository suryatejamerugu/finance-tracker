import type { Cents, ISODate, ISOMonth } from '../types';

/** The one placeholder every "hide balances" display swaps in for a real figure, so a masked amount always looks the same regardless of which component rendered it. */
export const HIDDEN_AMOUNT = '••••';

/**
 * '12.34' or '12' or '$12.34' or '₹1,23,456.78' -> cents. Returns null if it
 * isn't a number. Parsed from the decimal STRING, never through a float
 * multiply, so '1.005' is exactly 101 cents (half rounds away from zero)
 * rather than the 100 that 1.005 * 100 = 100.49999… would give.
 */
export function parseAmount(input: string): Cents | null {
  // Letters between digits ("1e9", "12o0") are a typo, not a number to guess at.
  if (/\d\s*[a-z]+\s*\d/i.test(input)) return null;
  const cleaned = input.replace(/[^0-9.\-]/g, '').trim();
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(cleaned);
  if (!m || (!m[2] && !m[3])) return null;
  const [, sign, whole, frac = ''] = m;
  const digits = (frac + '000').slice(0, 3);
  let cents = Number(whole || '0') * 100 + Number(digits.slice(0, 2));
  if (Number(digits[2]) >= 5) cents += 1;
  if (!Number.isSafeInteger(cents)) return null;
  return sign && cents !== 0 ? -cents : cents;
}

/**
 * Always shows exact cents — this is money, and a user comparing a figure
 * here against their bank or card statement needs it to match to the cent,
 * never a rounded approximation.
 */
export function formatMoney(
  cents: Cents,
  opts: { currency?: string; locale?: string; signed?: boolean } = {},
): string {
  const { currency = 'USD', locale = 'en-US', signed = false } = opts;
  const formatted = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(cents) / 100);
  if (signed && cents > 0) return `+${formatted}`;
  if (cents < 0) return `-${formatted}`;
  return formatted;
}

/** Historically a compact, cents-dropped form for headline figures; now just formatMoney under another name, kept so call sites don't all need renaming. Money is never rounded for display. */
export function formatBig(cents: Cents, currency = 'USD', locale = 'en-US'): string {
  return formatMoney(cents, { currency, locale });
}

export function todayISO(): ISODate {
  const now = new Date();
  return toISODate(now);
}

export function toISODate(d: Date): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function monthOf(date: ISODate): ISOMonth {
  return date.slice(0, 7);
}

export function currentMonth(): ISOMonth {
  return todayISO().slice(0, 7);
}

export function shiftMonth(month: ISOMonth, delta: number): ISOMonth {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(month: ISOMonth, locale = 'en-US'): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

export function shortMonthLabel(month: ISOMonth, locale = 'en-US'): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'short' });
}

export function dayLabel(date: ISODate, locale = 'en-US'): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** Compact, no weekday/year — "Sep 25" — for inline UI like a credit card's next due date. */
export function shortDate(date: ISODate, locale = 'en-US'): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** Days elapsed and total, used to pace spending against the month. */
export function monthProgress(month: ISOMonth): { elapsed: number; total: number } {
  const [y, m] = month.split('-').map(Number);
  const total = new Date(y, m, 0).getDate();
  const now = new Date();
  const isCurrent = now.getFullYear() === y && now.getMonth() + 1 === m;
  const elapsed = isCurrent ? now.getDate() : total;
  return { elapsed, total };
}

export function uid(): string {
  return crypto.randomUUID();
}
