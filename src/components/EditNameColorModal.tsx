import { useState } from 'react';
import type { AccountType, Cents } from '../types';
import { Sheet } from './Sheet';
import { PALETTE } from '../lib/colors';
import { CURRENCIES, currencySymbol } from '../lib/currency';
import { parseAmount } from '../lib/money';
import { AccountTypePicker, IconPicker } from './Pickers';

export interface EditNameColorResult {
  name: string;
  color: string;
  currency: string;
  type: AccountType;
  icon: string;
  initialAmount?: Cents;
  creditLimit?: Cents | null;
  statementDay?: number | null;
  paymentDueDay?: number | null;
}

/** Clamps a typed day-of-month to a sane 1-31 range; out-of-range days are clamped to the real last day of whichever month they land in when actually used. */
function parseDay(input: string): number | null {
  const n = parseInt(input, 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(n, 31);
}

/**
 * Shared by categories, income categories, and accounts — name and color are
 * always editable; `currencyField`/`typeField` (accounts) and `iconField`
 * (categories/income categories) are each optional sections, shown only when
 * the caller passes them, so one modal covers all three edit flows instead of
 * three near-duplicates. `onSave` gets a single result object rather than a
 * growing list of positional args, since this modal has picked up a new
 * optional field with each round of features.
 */
export function EditNameColorModal({
  title,
  initialName,
  initialColor,
  currencyField,
  typeField,
  iconField,
  accountAmounts,
  onSave,
  onClose,
}: {
  title: string;
  initialName: string;
  initialColor: string;
  /** Accounts only. Locked once the account has any transaction — changing currency then would relabel real history. */
  currencyField?: { value: string; locked: boolean } | null;
  /** Accounts only. */
  typeField?: { value: AccountType } | null;
  /** Categories, income sources and accounts. For accounts, `defaultFor` gives the type's icon, used while no custom icon is set. */
  iconField?: { value: string; defaultFor?: (type: AccountType) => string } | null;
  /**
   * Accounts only. The starting-balance field (always shown, unlocked — safe
   * to change anytime since it doesn't misrepresent any individual
   * transaction, unlike currency). When the account's type is credit_card
   * (reactive to the picker above, not just the value this was opened with),
   * it's relabeled "amount already owed" and sign-flipped, and a credit
   * limit / statement day / payment due day section appears alongside it, plus
   * a way to correct it by today's real balance instead (see currentBalance).
   */
  accountAmounts?: {
    initialAmount: Cents;
    creditLimit: Cents | null;
    statementDay: number | null;
    paymentDueDay: number | null;
    /**
     * This account's live balance today, lifetime-formula result (same one
     * the dashboard shows) — not editable itself, just the other half of the
     * "what do you actually owe right now" correction below: knowing it plus
     * the account's real-world current balance lets us back-solve the
     * initialAmount that makes them match, without touching any individual
     * past transaction. Exists because a credit card's initialAmount is easy
     * to get wrong once (e.g. an account created before this field had
     * credit-card-aware sign handling) and, being a single lifetime baseline,
     * silently throws off every owed/available/cycle figure forever after —
     * not something a user can "notice and fix" by eyeballing a list of
     * transactions.
     */
    currentBalance: Cents;
  } | null;
  onSave: (result: EditNameColorResult) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const [currency, setCurrency] = useState(currencyField?.value ?? '');
  const [type, setType] = useState<AccountType>(typeField?.value ?? 'other');
  const [customIcon, setIcon] = useState(iconField?.value ?? '');
  const icon = customIcon || iconField?.defaultFor?.(typeField?.value ?? 'other') || '';
  const [amountInput, setAmountInput] = useState(() =>
    accountAmounts ? (Math.abs(accountAmounts.initialAmount) / 100).toFixed(2) : '',
  );
  const [creditLimitInput, setCreditLimitInput] = useState(() =>
    accountAmounts?.creditLimit != null ? (accountAmounts.creditLimit / 100).toFixed(2) : '',
  );
  const [statementDayInput, setStatementDayInput] = useState(
    accountAmounts?.statementDay != null ? String(accountAmounts.statementDay) : '',
  );
  const [paymentDueDayInput, setPaymentDueDayInput] = useState(
    accountAmounts?.paymentDueDay != null ? String(accountAmounts.paymentDueDay) : '',
  );
  const [fixingBalance, setFixingBalance] = useState(false);
  const [currentOwedInput, setCurrentOwedInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const isCreditCard = Boolean(accountAmounts) && type === 'credit_card';
  // A loan already stored in the "owed is negative" convention keeps it. One
  // stored the older way (positive) is left exactly as it was, so renaming a
  // loan can never flip its balance; the data check flags it for review.
  const owedConvention = isCreditCard || (Boolean(accountAmounts) && type === 'loan' && (accountAmounts?.initialAmount ?? 0) <= 0);

  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const result: EditNameColorResult = { name: name.trim(), color, currency, type, icon };
      if (accountAmounts) {
        if (isCreditCard && fixingBalance && currentOwedInput.trim()) {
          // Back-solve initialAmount so today's balance equals what the user says
          // they actually owe right now, instead of asking them to reconstruct
          // what the "starting" amount should have been.
          const targetOwed = Math.abs(parseAmount(currentOwedInput) ?? 0);
          const targetBalance = -targetOwed;
          const netSinceStart = accountAmounts.currentBalance - accountAmounts.initialAmount;
          result.initialAmount = targetBalance - netSinceStart;
        } else {
          const amt = Math.abs(parseAmount(amountInput) ?? 0);
          result.initialAmount = owedConvention ? -amt : amt;
        }
        result.creditLimit = creditLimitInput.trim() ? (parseAmount(creditLimitInput) ?? null) : null;
        result.statementDay = parseDay(statementDayInput);
        result.paymentDueDay = parseDay(paymentDueDayInput);
      }
      await onSave(result);
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save that.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet ariaLabel={title} onClose={onClose} surfaceClassName="max-h-[90vh] w-full max-w-md overflow-y-auto p-5">
      {(requestClose) => (
      <>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-medium">{title}</h2>
          <button type="button" onClick={requestClose} className="px-2 text-[15px] text-muted">
            Cancel
          </button>
        </div>

        <div className="space-y-4">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
            placeholder="Name"
            aria-label="Name"
            autoFocus
            className="w-full rounded-lg border border-rule bg-transparent px-3 py-2.5 text-[15px] outline-none focus:border-brand"
          />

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

          {typeField && (
            <div>
              <span className="mb-1.5 block text-[12px] text-faint">Type</span>
              <AccountTypePicker value={type} onChange={setType} />
            </div>
          )}

          {accountAmounts && (
            <div>
              <span className="mb-1.5 block text-[12px] text-faint">
                {owedConvention ? 'Amount already owed at the start' : 'Starting balance'}
              </span>
              <div
                className={`flex items-baseline gap-2 rounded-lg border border-rule bg-paper px-3 py-2 ${
                  fixingBalance ? 'pointer-events-none opacity-40' : ''
                }`}
              >
                <span className="text-[15px] text-faint">{currencySymbol(currency)}</span>
                <input
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label={owedConvention ? 'Amount already owed at the start' : 'Starting balance'}
                  disabled={fixingBalance}
                  className="num w-full bg-transparent text-[15px] outline-none placeholder:text-faint"
                />
              </div>

              {isCreditCard && (
                <button
                  type="button"
                  onClick={() => setFixingBalance((v) => !v)}
                  className="mt-1.5 text-[11.5px] text-brand hover:underline"
                >
                  {fixingBalance
                    ? 'Use the starting amount instead'
                    : "Owed/available not matching your card? Set what you owe right now"}
                </button>
              )}

              {isCreditCard && fixingBalance && (
                <div className="mt-2">
                  <div className="flex items-baseline gap-2 rounded-lg border border-brand bg-paper px-3 py-2">
                    <span className="text-[15px] text-faint">{currencySymbol(currency)}</span>
                    <input
                      value={currentOwedInput}
                      onChange={(e) => setCurrentOwedInput(e.target.value)}
                      inputMode="decimal"
                      placeholder="0.00"
                      autoFocus
                      aria-label="What you currently owe on this card, right now"
                      className="num w-full bg-transparent text-[15px] outline-none placeholder:text-faint"
                    />
                    <span className="shrink-0 text-[12px] text-faint">owed right now</span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-faint">
                    Check your card's real balance (your bank's app or statement) and enter it
                    here — the app corrects its starting point to match. Nothing about your past
                    expenses, income, or transfers changes.
                  </p>
                </div>
              )}
            </div>
          )}

          {isCreditCard && (
            <div className="space-y-2 rounded-lg border border-rule p-3">
              <span className="block text-[12px] text-faint">Credit card billing</span>
              <div className="flex items-baseline gap-2 rounded-lg border border-rule bg-paper px-3 py-2">
                <span className="text-[15px] text-faint">{currencySymbol(currency)}</span>
                <input
                  value={creditLimitInput}
                  onChange={(e) => setCreditLimitInput(e.target.value)}
                  inputMode="decimal"
                  placeholder="No limit set"
                  aria-label="Credit limit"
                  className="num w-full bg-transparent text-[15px] outline-none placeholder:text-faint"
                />
                <span className="shrink-0 text-[12px] text-faint">limit</span>
              </div>
              <div className="flex gap-2">
                <input
                  value={statementDayInput}
                  onChange={(e) => setStatementDayInput(e.target.value)}
                  inputMode="numeric"
                  placeholder="Day"
                  aria-label="Statement day of month"
                  className="w-full min-w-0 rounded-lg border border-rule bg-paper px-3 py-2 text-[15px] outline-none focus:border-brand"
                />
                <input
                  value={paymentDueDayInput}
                  onChange={(e) => setPaymentDueDayInput(e.target.value)}
                  inputMode="numeric"
                  placeholder="Day"
                  aria-label="Payment due day of month"
                  className="w-full min-w-0 rounded-lg border border-rule bg-paper px-3 py-2 text-[15px] outline-none focus:border-brand"
                />
              </div>
              <p className="text-[11.5px] text-faint">
                Statement day (left) and payment due day (right) — day of month, 1–31. Used to
                work out what's actually due for the current billing cycle versus new spending
                that isn't billed yet.
              </p>
            </div>
          )}

          {iconField && (
            <div>
              <span className="mb-1.5 block text-[12px] text-faint">Icon</span>
              <IconPicker value={customIcon || iconField.defaultFor?.(type) || icon} onChange={setIcon} color={color} />
            </div>
          )}

          {currencyField && (
            <div>
              <span className="mb-1.5 block text-[12px] text-faint">Currency</span>
              {currencyField.locked ? (
                <p className="text-[13px] text-muted">
                  {currencyField.value} — locked because this account already has transactions.
                  Historical amounts stay correct only if the currency they were logged in never
                  changes.
                </p>
              ) : (
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  aria-label="Currency"
                  className="w-full rounded-lg border border-rule bg-transparent px-3 py-2.5 text-[15px] outline-none focus:border-brand"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {saveError && (
          <p role="alert" className="mt-3 text-[13px] text-over">
            {saveError}
          </p>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={!name.trim() || saving}
          className="press mt-5 w-full rounded-full bg-brand-gradient py-3 text-[15px] font-medium text-on-cta shadow-card hover:shadow-card-hover disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </>
      )}
    </Sheet>
  );
}
