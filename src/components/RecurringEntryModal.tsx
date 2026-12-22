import { useState } from 'react';
import type { Account, Category, IncomeCategory, RecurrenceFrequency, RecurringEntry } from '../types';
import { PALETTE, suggestedColor } from '../lib/colors';
import { Sheet } from './Sheet';
import { SegmentedControl } from './ui/SegmentedControl';
import { currencySymbol } from '../lib/currency';
import { parseAmount, todayISO } from '../lib/money';
import { FREQUENCY_LABELS, describeSchedule } from '../lib/recurrence';
import { suggestTransferKind, TRANSFER_KIND_LABELS } from '../lib/accounting';
import { guessCategoryIcon, guessIncomeIcon } from '../lib/iconGuess';
import { addRecurringEntry, updateRecurringEntry } from '../lib/store';
import { IconPicker } from './Pickers';

/**
 * Create or edit a recurring entry: a bill, an income or a transfer (a card
 * or loan payment, a savings transfer), how often it repeats, the amount and
 * the accounts. Nothing is ever logged automatically; each due date shows up
 * in Upcoming and is logged or skipped by hand (lib/recurrence.ts).
 */
export function RecurringEntryModal({
  editing,
  existingCount,
  categories,
  accounts,
  incomeCategories,
  onChanged,
  onClose,
}: {
  editing: RecurringEntry | null;
  existingCount: number;
  categories: Category[];
  accounts: Account[];
  incomeCategories: IncomeCategory[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [type, setType] = useState<RecurringEntry['type']>(editing?.type ?? 'expense');
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(editing?.frequency ?? 'monthly');
  const [monthInput, setMonthInput] = useState(String(editing?.monthOfYear ?? new Date().getMonth() + 1));
  const [anchorDate, setAnchorDate] = useState(editing?.anchorDate ?? todayISO());
  const [toAccountId, setToAccountId] = useState(editing?.toAccountId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [amountInput, setAmountInput] = useState(editing ? (editing.amount / 100).toFixed(2) : '');
  const [accountId, setAccountId] = useState(editing?.accountId ?? accounts[0]?.id ?? '');
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? '');
  const [dayInput, setDayInput] = useState(editing ? String(editing.dayOfMonth) : '1');
  const [color, setColor] = useState(editing?.color ?? suggestedColor(existingCount));
  const [icon, setIcon] = useState(editing?.icon ?? 'repeat');
  const [iconTouched, setIconTouched] = useState(Boolean(editing));
  const [saving, setSaving] = useState(false);

  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency ?? '';

  const fromAccount = accounts.find((a) => a.id === accountId);
  const toAccount = accounts.find((a) => a.id === toAccountId);
  const transferKind = type === 'transfer' ? suggestTransferKind(fromAccount, toAccount).kind : undefined;
  const weekly = frequency === 'weekly' || frequency === 'biweekly';

  function validate(): string | null {
    const amount = parseAmount(amountInput);
    if (!name.trim()) return 'Give it a name.';
    if (amount === null || amount <= 0) return 'Enter an amount greater than zero.';
    if (amount > 100_000_000_000) return 'That amount is too large.';
    if (!weekly) {
      const day = Number(dayInput);
      if (!Number.isInteger(day) || day < 1 || day > 31) return 'Day of month must be between 1 and 31.';
    }
    if (weekly && !/^\d{4}-\d{2}-\d{2}$/.test(anchorDate)) return 'Pick a date it falls on.';
    if (type === 'transfer') {
      if (!accountId || !toAccountId) return 'Pick both accounts for a transfer.';
      if (accountId === toAccountId) return 'Pick two different accounts.';
      if (fromAccount && toAccount && fromAccount.currency !== toAccount.currency) return 'Both accounts need the same currency.';
    }
    return null;
  }

  async function save() {
    if (saving) return;
    const problem = validate();
    setError(problem);
    if (problem) return;
    setSaving(true);
    try {
      const input = {
        name,
        type,
        amount: parseAmount(amountInput) ?? 0,
        accountId: accountId || null,
        categoryId: type === 'transfer' ? null : categoryId || null,
        dayOfMonth: weekly ? Number(anchorDate.slice(8, 10)) : Number(dayInput),
        color,
        icon,
        frequency,
        monthOfYear: frequency === 'yearly' ? Math.min(12, Math.max(1, Number(monthInput) || 1)) : null,
        anchorDate: weekly ? anchorDate : (editing?.anchorDate ?? null),
        toAccountId: type === 'transfer' ? toAccountId || null : null,
        transferKind: type === 'transfer' ? transferKind : undefined,
      };
      if (editing) {
        await updateRecurringEntry(editing.id, input);
      } else {
        await addRecurringEntry(input);
      }
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      ariaLabel={editing ? 'Edit recurring entry' : 'New recurring entry'}
      onClose={onClose}
      surfaceClassName="max-h-[90vh] w-full max-w-md overflow-y-auto p-5"
    >
      {(requestClose) => (
      <>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-medium">{editing ? 'Edit recurring entry' : 'New recurring entry'}</h2>
          <button type="button" onClick={requestClose} className="px-2 text-[15px] text-muted">
            Cancel
          </button>
        </div>

        <div className="space-y-4">
          <SegmentedControl
            ariaLabel="Entry type"
            fullWidth
            value={type}
            onChange={(t) => {
              setType(t);
              setCategoryId('');
            }}
            options={[
              { value: 'expense', label: 'Bill' },
              { value: 'income', label: 'Income' },
              { value: 'transfer', label: 'Transfer' },
            ]}
          />

          <input
            value={name}
            onChange={(e) => {
              const next = e.target.value;
              setName(next);
              if (!iconTouched) setIcon(type === 'income' ? guessIncomeIcon(next) : type === 'transfer' ? 'arrow-left-right' : guessCategoryIcon(next));
            }}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
            placeholder={type === 'expense' ? 'Rent, phone bill, gym' : type === 'income' ? 'Paycheck, rent from tenant' : 'Card payment, savings transfer'}
            aria-label="Name"
            autoFocus
            className="w-full rounded-lg border border-rule bg-transparent px-3 py-2.5 text-[15px] outline-none focus:border-brand"
          />

          <div className="flex gap-3">
            <div className="flex-1">
              <span className="mb-1.5 block text-[12px] text-faint">Amount</span>
              <div className="flex items-baseline gap-2 rounded-lg border border-rule bg-paper px-3 py-2">
                <span className="text-[15px] text-faint">{currencySymbol(accountCurrency)}</span>
                <input
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label="Amount"
                  className="num w-full bg-transparent text-[15px] outline-none placeholder:text-faint"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-[12px] text-faint">Repeats</span>
              <select value={frequency} onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)} className={FIELD}>
                {(Object.keys(FREQUENCY_LABELS) as RecurrenceFrequency[]).map((f) => (
                  <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>
                ))}
              </select>
            </label>
            {weekly ? (
              <label className="block">
                <span className="mb-1.5 block text-[12px] text-faint">Next date</span>
                <input type="date" value={anchorDate} onChange={(e) => setAnchorDate(e.target.value)} className={FIELD} />
              </label>
            ) : (
              <div className="flex gap-2">
                {frequency === 'yearly' && (
                  <label className="block flex-1">
                    <span className="mb-1.5 block text-[12px] text-faint">Month</span>
                    <select value={monthInput} onChange={(e) => setMonthInput(e.target.value)} className={FIELD}>
                      {Array.from({ length: 12 }, (_, i) => (
                        <option key={i} value={i + 1}>{new Date(2001, i, 1).toLocaleDateString('en-US', { month: 'short' })}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block w-20 shrink-0 flex-1">
                  <span className="mb-1.5 block text-[12px] text-faint">Day</span>
                  <input value={dayInput} onChange={(e) => setDayInput(e.target.value)} inputMode="numeric" placeholder="1" className={FIELD} />
                </label>
              </div>
            )}
          </div>
          {!weekly && Number(dayInput) > 28 && (
            <p className="-mt-2 text-[12px] text-faint">In shorter months it falls on the last day of the month.</p>
          )}

          <div>
            <span className="mb-1.5 block text-[12px] text-faint">{type === 'transfer' ? 'From account' : 'Account'}</span>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              aria-label="Account"
              className="w-full rounded-lg border border-rule bg-transparent px-3 py-2.5 text-[15px] outline-none focus:border-brand"
            >
              <option value="">No account</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
              ))}
            </select>
          </div>

          {type === 'transfer' ? (
            <div>
              <span className="mb-1.5 block text-[12px] text-faint">To account</span>
              <select value={toAccountId} onChange={(e) => setToAccountId(e.target.value)} aria-label="To account" className={FIELD}>
                <option value="">Pick an account</option>
                {accounts.filter((a) => a.id !== accountId).map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
                ))}
              </select>
              {transferKind && toAccount && <p className="mt-1.5 text-[12px] text-faint">Logged as: {TRANSFER_KIND_LABELS[transferKind]}</p>}
            </div>
          ) : (
            <div>
            <span className="mb-1.5 block text-[12px] text-faint">{type === 'expense' ? 'Category' : 'Source'}</span>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              aria-label={type === 'expense' ? 'Category' : 'Source'}
              className="w-full rounded-lg border border-rule bg-transparent px-3 py-2.5 text-[15px] outline-none focus:border-brand"
            >
              <option value="">{type === 'expense' ? 'No category' : 'No source'}</option>
              {(type === 'expense' ? categories : incomeCategories).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          )}

          <div>
            <span className="mb-1.5 block text-[12px] text-faint">Color</span>
            <div className="flex flex-wrap gap-1.5">
              {PALETTE.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setColor(swatch)}
                  aria-label={`Use color ${swatch}`}
                  aria-pressed={color === swatch}
                  className="h-6 w-6 shrink-0 rounded-full transition-transform hover:scale-110"
                  style={{
                    background: swatch,
                    boxShadow:
                      color === swatch ? `0 0 0 2px var(--color-raised), 0 0 0 4px ${swatch}` : 'none',
                  }}
                />
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[12px] text-faint">Icon</span>
            <IconPicker
              value={icon}
              color={color}
              onChange={(k) => {
                setIcon(k);
                setIconTouched(true);
              }}
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-over-soft px-3 py-2 text-[12.5px] text-over">
            {error}
          </p>
        )}
        {!error && name.trim() && (
          <p className="mt-4 text-[12px] text-faint">
            {describeSchedule({ frequency, dayOfMonth: Number(dayInput) || 1, monthOfYear: Number(monthInput), anchorDate } as RecurringEntry)}. Nothing is logged until you log it.
          </p>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="press mt-5 w-full rounded-full bg-brand-gradient py-3 text-[15px] font-medium text-on-cta shadow-card hover:shadow-card-hover disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </>
      )}
    </Sheet>
  );
}

const FIELD = 'w-full rounded-lg border border-rule bg-paper px-3 py-2 text-[15px] outline-none focus:border-brand';
