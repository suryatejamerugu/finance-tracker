import type { ReactNode } from 'react';
import type { Account, Category, Cents, Expense, Income, IncomeCategory, Loan, LoanEvent, RecurringEntry, Settings, Transfer } from '../../types';
import { formatMoney, HIDDEN_AMOUNT, parseAmount } from '../../lib/money';
import { currencySymbol } from '../../lib/currency';
import { iconFor } from '../../lib/icons';
import { LOAN_TYPE_META } from '../../lib/loans';

/** Everything the loans UI reads, loaded once by the dashboard. */
export interface LoanUIData {
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  recurringEntries: RecurringEntry[];
  loans: Loan[];
  loanEvents: LoanEvent[];
  settings: Settings;
}

export const FIELD = 'w-full rounded-lg border border-rule bg-paper px-3 py-2 text-[15px] outline-none focus:border-brand disabled:opacity-60';
export const FIELD_AUTO = FIELD.replace('w-full ', 'w-auto ');
export const LABEL = 'mb-1 block text-[12.5px] text-muted';
export const PRIMARY = 'press rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta shadow-card disabled:opacity-50';
export const SECONDARY = 'btn-glass press rounded-full px-4 py-2 text-[13px]';
export const SMALL = 'btn-glass press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]';

export function makeMoney(locale: string, hidden: boolean) {
  return (c: Cents, currency: string, opts: { signed?: boolean; always?: boolean } = {}) =>
    hidden && !opts.always ? HIDDEN_AMOUNT : formatMoney(c, { currency, locale, signed: opts.signed });
}

export function Field({ label, hint, children, className = '' }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className={LABEL}>{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11.5px] leading-snug text-faint">{hint}</span>}
    </label>
  );
}

/** A money input with the currency symbol inside; keeps the raw text so typing is never fought. */
export function MoneyInput({
  value,
  onChange,
  currency,
  placeholder = '0.00',
  ariaLabel,
  invalid,
  autoFocus,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  currency: string;
  placeholder?: string;
  ariaLabel?: string;
  invalid?: boolean;
  autoFocus?: boolean;
  id?: string;
}) {
  const bad = invalid ?? (value.trim() !== '' && parseAmount(value) == null);
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-faint">{currencySymbol(currency)}</span>
      <input
        id={id}
        inputMode="decimal"
        autoFocus={autoFocus}
        className={`${FIELD} num`}
        style={{ paddingLeft: `${Math.max(1.75, 0.75 + currencySymbol(currency).length * 0.55)}rem` }}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={bad}
      />
    </span>
  );
}

/** Parses an optional money field: '' → null, invalid → undefined. */
export function optionalCents(v: string): Cents | null | undefined {
  if (!v.trim()) return null;
  const c = parseAmount(v);
  return c == null || c < 0 ? undefined : c;
}

export const centsToInput = (c: Cents | null | undefined) => (c == null ? '' : (c / 100).toFixed(2));

/** The loan's icon on a tinted tile, in the loan's color. */
export function LoanIcon({ account, loan, size = 40 }: { account: Account; loan?: Loan; size?: number }) {
  const key = account.icon || (loan ? LOAN_TYPE_META[loan.loanType].icon : 'landmark');
  const Icon = iconFor(key);
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-2xl"
      style={{ width: size, height: size, background: `color-mix(in srgb, ${account.color} 16%, transparent)`, color: account.color }}
      aria-hidden="true"
    >
      <Icon size={Math.round(size * 0.46)} strokeWidth={2} />
    </span>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-[12.5px] text-over">
      {children}
    </p>
  );
}

/** A small label for figures that are estimates, so they're never mistaken for recorded ones. */
export function EstimateTag({ children = 'Estimate' }: { children?: ReactNode }) {
  return <span className="ml-1.5 inline-flex items-center rounded-full border border-rule px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-faint">{children}</span>;
}

export function dateLabel(d: string | null | undefined, locale: string, withYear = false) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

export function downloadText(filename: string, text: string, type = 'text/plain') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
