import { useEffect, useMemo, useRef, useState } from 'react';
import { LoanLinkSection } from './loans/LoanLinkSection';
import { InvestmentLinkSection } from './investments/InvestmentLinkSection';
import type { InvestUIData } from './investments/shared';
import type { LoanUIData } from './loans/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { canonicalAliases } from '../lib/accounting';
import { merchantKey, suggestCategory } from '../lib/categorize';
import { Sheet } from './Sheet';
import type {
  Account,
  AccountType,
  Category,
  Cents,
  Expense,
  ExpenseKind,
  Income,
  IncomeCategory,
  IncomeTreatment,
  Transfer,
  TransferKind,
} from '../types';
import { EXPENSE_KINDS, INCOME_TREATMENTS } from '../types';
import { formatMoney, parseAmount, todayISO } from '../lib/money';
import {
  EXPENSE_KIND_LABELS,
  INCOME_TREATMENT_HINTS,
  INCOME_TREATMENT_LABELS,
  previewTransfer,
  sourceTreatment,
  suggestTransferKind,
  TRANSFER_KIND_EFFECT,
  TRANSFER_KIND_LABELS,
} from '../lib/accounting';
import { addAccount, addExpense, addIncome, addTransfer, saveCategoryRule, updateExpense, updateIncome, updateTransfer } from '../lib/store';
import { PALETTE, suggestedColor } from '../lib/colors';
import { CURRENCIES, currencySymbol } from '../lib/currency';
import { guessAccountType } from '../lib/iconGuess';
import { AccountTypePicker } from './Pickers';

/**
 * "category" used to be a fifth kind here too, but create/edit/delete/reorder
 * for both budget categories and income sources now live together in
 * CategoriesModal — a single create-only form made little sense once that
 * existed, and duplicating its logic here would just be two places to keep
 * in sync.
 */
export type AddKind = 'expense' | 'income' | 'transfer' | 'account';

export const ADD_LABELS: Record<AddKind, string> = {
  expense: 'New expense',
  income: 'New income',
  transfer: 'New transfer',
  account: 'New account',
};

const EDIT_LABELS: Record<AddKind, string> = {
  expense: 'Edit expense',
  income: 'Edit income',
  transfer: 'Edit transfer',
  account: 'Edit account',
};

const field =
  'w-full rounded-lg border border-rule bg-paper px-3 py-2 text-[15px] outline-none focus:border-brand';

/** The row being edited, when this is an edit rather than a create. */
export type EditingRow = Expense | Income | Transfer;

export function AddModal({
  kind,
  categories,
  accounts,
  incomeCategories,
  currency,
  editing,
  balances,
  recentExpenses = [],
  presetToAccountId,
  loanData,
  investData,
  onClose,
  onSaved,
}: {
  kind: AddKind;
  categories: Category[];
  accounts: Account[];
  incomeCategories: IncomeCategory[];
  /** The dashboard's current currency lens — the default for a new account, and the budget slot a new category's initial number is saved into. */
  currency: string;
  editing?: EditingRow | null;
  /** Current balance per account id, for the transfer form's before → after preview. */
  balances?: Map<string, Cents>;
  /** Recent expenses a refund can be linked to (newest first). */
  recentExpenses?: Expense[];
  /** New transfers only: start with this destination (e.g. a card, for "Pay a card"). */
  presetToAccountId?: string;
  /** Everything the "Link to loan" section needs, when editing an expense or transfer. */
  loanData?: LoanUIData | null;
  /** Everything the "Link to investment" section needs, when editing a transaction. */
  investData?: InvestUIData | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [amount, setAmount] = useState(editing ? (editing.amount / 100).toFixed(2) : '');
  const [date, setDate] = useState(editing && 'date' in editing ? editing.date : todayISO());
  const [categoryId, setCategoryId] = useState(
    editing && kind === 'expense' ? ((editing as Expense).categoryId ?? '') : (categories[0]?.id ?? ''),
  );
  // An edited expense's category is the user's choice already; a new one's is only a default until they pick.
  const [categoryTouched, setCategoryTouched] = useState(!!editing);
  const [makeRule, setMakeRule] = useState(false);
  const suggestionData = useLiveQuery(
    async () => (kind === 'expense' && !editing ? { all: await db.categories.toArray(), settings: await db.settings.get('settings') } : null),
    [kind, editing],
  );
  const catSuggestion = useMemo(() => {
    if (!suggestionData || kind !== 'expense' || editing) return null;
    return suggestCategory(name, recentExpenses, categories, suggestionData.settings?.categoryRules ?? [], canonicalAliases(suggestionData.all));
  }, [suggestionData, name, recentExpenses, categories, kind, editing]);
  useEffect(() => {
    if (catSuggestion && !categoryTouched) setCategoryId(catSuggestion.categoryId);
  }, [catSuggestion, categoryTouched]);
  const ruleText = merchantKey(name).split(' ').slice(0, 2).join(' ');
  const preset = !editing && kind === 'transfer' ? accounts.find((a) => a.id === presetToAccountId) : undefined;
  const [accountId, setAccountId] = useState(() => {
    if (editing) {
      if (kind === 'transfer') return (editing as Transfer).fromAccountId ?? '';
      return (editing as Expense | Income).accountId ?? '';
    }
    if (preset) return accounts.find((a) => a.id !== preset.id && a.currency === preset.currency && a.type !== 'credit_card' && a.type !== 'loan')?.id ?? '';
    return accounts[0]?.id ?? '';
  });
  const [toAccountId, setToAccountId] = useState(() => {
    if (editing && kind === 'transfer') return (editing as Transfer).toAccountId ?? '';
    if (kind !== 'transfer') return '';
    if (preset) return preset.id;
    const from = accounts[0];
    return accounts.find((a) => a.id !== from?.id && a.currency === from?.currency)?.id ?? '';
  });
  const [sourceId, setSourceId] = useState(
    editing && kind === 'income' ? ((editing as Income).sourceId ?? '') : (incomeCategories[0]?.id ?? ''),
  );
  const [text, setText] = useState(editing && kind === 'expense' ? ((editing as Expense).text ?? '') : '');
  const [color, setColor] = useState(() => suggestedColor(accounts.length));
  const [accountCurrency, setAccountCurrency] = useState(currency);
  const [accountType, setAccountType] = useState<AccountType>('other');
  const [accountTypeTouched, setAccountTypeTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  // Classification. Unset/'' means "use the default rule" (source treatment / account types).
  const editingTransfer = kind === 'transfer' ? (editing as Transfer | null | undefined) : null;
  const editingIncome = kind === 'income' ? (editing as Income | null | undefined) : null;
  const [expenseKind, setExpenseKind] = useState<ExpenseKind>(
    (kind === 'expense' && (editing as Expense | null | undefined)?.kind) || 'purchase',
  );
  const [incomeKind, setIncomeKind] = useState<IncomeTreatment | ''>(editingIncome?.kind ?? '');
  const [creditCategoryId, setCreditCategoryId] = useState(editingIncome?.categoryId ?? '');
  const [refundOf, setRefundOf] = useState(editingIncome?.refundOf ?? '');
  const [transferKind, setTransferKind] = useState<TransferKind | ''>(editingTransfer?.kind ?? '');
  const [interest, setInterest] = useState(editingTransfer?.interest != null ? (editingTransfer.interest / 100).toFixed(2) : '');
  const [fees, setFees] = useState(editingTransfer?.fees != null ? (editingTransfer.fees / 100).toFixed(2) : '');
  const [transferCategoryId, setTransferCategoryId] = useState(editingTransfer?.categoryId ?? '');
  const [reversed, setReversed] = useState(!!editingTransfer?.reversed);

  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const fromCurrency = kind === 'transfer' ? (accountById.get(accountId)?.currency ?? null) : null;
  const toAccounts = kind === 'transfer' ? accounts.filter((a) => !fromCurrency || a.currency === fromCurrency) : accounts;
  const rowCurrency = accountId ? (accountById.get(accountId)?.currency ?? currency) : currency;

  useEffect(() => {
    first.current?.focus();
  }, []);

  const cents = parseAmount(amount);

  // Transfer classification, suggested from the two account types.
  const fromAccount = accountById.get(accountId) ?? null;
  const toAccount = accountById.get(toAccountId) ?? null;
  const suggestion = suggestTransferKind(fromAccount, toAccount);
  const effectiveTransferKind: TransferKind | null = transferKind || (suggestion.ambiguous ? null : suggestion.kind);
  const transferOptions = [...new Set<TransferKind>([...suggestion.options, ...(transferKind ? [transferKind] : [])])];
  const charges = (parseAmount(interest) ?? 0) + (parseAmount(fees) ?? 0);
  const preview =
    kind === 'transfer' && effectiveTransferKind && cents
      ? previewTransfer(fromAccount, toAccount, Math.abs(cents), effectiveTransferKind, effectiveTransferKind === 'loan_repayment' ? charges : 0)
      : [];
  // When editing, the row's own current effect is already inside `balances`;
  // take it out so "before" means "without this transfer".
  const ownEffect = (id: string): Cents => {
    if (!editingTransfer || editingTransfer.reversed) return 0;
    let d = 0;
    const ownCharges = editingTransfer.kind === 'loan_repayment' ? (editingTransfer.interest ?? 0) + (editingTransfer.fees ?? 0) : 0;
    if (editingTransfer.fromAccountId === id) d -= editingTransfer.amount;
    if (editingTransfer.toAccountId === id) d += editingTransfer.amount - ownCharges;
    return d;
  };
  const source = incomeCategories.find((c) => c.id === sourceId) ?? null;
  const sourceDefault = sourceTreatment(source);
  const effectiveIncomeKind: IncomeTreatment = incomeKind || sourceDefault;
  const isCredit = effectiveIncomeKind === 'refund' || effectiveIncomeKind === 'reimbursement' || effectiveIncomeKind === 'reward';
  const refundCandidates = recentExpenses.filter((e) => !e.deleted && (accountById.get(e.accountId ?? '')?.currency ?? currency) === rowCurrency).slice(0, 60);

  // One save at a time: a double click or Enter-then-click must never write the row twice.
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  async function save() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      await saveOnce();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function saveOnce() {
    if (!name.trim()) {
      setError('Give it a name first');
      first.current?.focus();
      return;
    }
    if (cents === null || (cents === 0 && kind !== 'account')) {
      setError('Enter an amount');
      return;
    }
    if (cents < 0 && kind !== 'account') {
      setError(kind === 'expense' ? 'Enter a positive amount. For money coming back, log income and choose Refund.' : 'Enter a positive amount.');
      return;
    }

    const value = cents ?? 0;
    try {
      if (kind === 'expense') {
        const input = { name, amount: value, date, categoryId: categoryId || null, accountId: accountId || null, text, kind: expenseKind };
        if (editing) await updateExpense(editing.id, input);
        else await addExpense(input);
        if (!editing && makeRule && ruleText && categoryId) await saveCategoryRule(ruleText, categoryId);
      } else if (kind === 'income') {
        const input = {
          name,
          amount: value,
          date,
          accountId: accountId || null,
          sourceId: sourceId || null,
          kind: incomeKind || null,
          categoryId: isCredit ? creditCategoryId || null : null,
          refundOf: isCredit ? refundOf || null : null,
        };
        if (editing) await updateIncome(editing.id, input);
        else await addIncome(input);
      } else if (kind === 'transfer') {
        if (accountId && accountId === toAccountId) {
          setError('From and To must be different accounts');
          return;
        }
        if (!effectiveTransferKind) {
          setError('Choose what this is. Money moving out of a credit card can be a cash advance or a refund of a credit balance.');
          return;
        }
        const loanParts = effectiveTransferKind === 'loan_repayment';
        const input = {
          name,
          amount: value,
          date,
          fromAccountId: accountId || null,
          toAccountId: toAccountId || null,
          // Stored only when it isn't simply what the account types imply,
          // so a plain transfer stays "derived" and follows the accounts.
          kind: transferKind && (transferKind !== suggestion.kind || suggestion.ambiguous) ? transferKind : suggestion.ambiguous ? effectiveTransferKind : null,
          interest: loanParts && interest.trim() ? (parseAmount(interest) ?? 0) : null,
          fees: loanParts && fees.trim() ? (parseAmount(fees) ?? 0) : null,
          categoryId: transferCategoryId || null,
          reversed,
        };
        if (editing) await updateTransfer(editing.id, input);
        else await addTransfer(input);
      } else {
        // Cards and loans store what's owed as a negative balance.
        const initialAmount = accountType === 'credit_card' || accountType === 'loan' ? -Math.abs(value) : value;
        await addAccount({ name, initialAmount, color, currency: accountCurrency, type: accountType });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that.');
      return;
    }

    onSaved();
    onClose();
  }

  const title = editing ? EDIT_LABELS[kind] : ADD_LABELS[kind];
  const amountLabel =
    kind === 'account'
      ? accountType === 'credit_card' || accountType === 'loan'
        ? 'Amount already owed at the start'
        : 'Initial amount'
      : 'Amount';
  const dated = kind === 'expense' || kind === 'income' || kind === 'transfer';
  const amountCurrency = kind === 'account' ? accountCurrency : rowCurrency;

  return (
    <Sheet
      variant="sheet"
      ariaLabel={title}
      onClose={onClose}
      surfaceClassName="w-full max-w-md p-5 safe-bottom sm:pb-5"
    >
      {(requestClose) => (
      <>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-medium">{title}</h2>
          <button type="button" onClick={requestClose} className="px-2 text-[15px] text-muted">
            Cancel
          </button>
        </div>

        <div className="space-y-3">
          <input
            ref={first}
            value={name}
            onChange={(e) => {
              const next = e.target.value;
              setName(next);
              setError(null);
              if (kind === 'account' && !accountTypeTouched) setAccountType(guessAccountType(next));
            }}
            placeholder={kind === 'transfer' ? 'What is this transfer for?' : 'Name'}
            aria-label="Name"
            className={field}
          />

          <div className="flex items-baseline gap-2 rounded-lg border border-rule bg-paper px-3 py-2">
            <span className="text-[15px] text-faint">{currencySymbol(amountCurrency)}</span>
            <input
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => e.key === 'Enter' && void save()}
              inputMode="decimal"
              placeholder="0.00"
              aria-label={amountLabel}
              className="num w-full bg-transparent text-[15px] outline-none placeholder:text-faint"
            />
            <span className="shrink-0 text-[12px] text-faint">{amountLabel}</span>
          </div>

          {dated && (
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-label="Date"
              className={field}
            />
          )}

          {kind === 'expense' && (
            <div>
              <select
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setCategoryTouched(true);
                }}
                aria-label="Category"
                aria-describedby={catSuggestion && !categoryTouched && categoryId === catSuggestion.categoryId ? 'category-suggestion' : undefined}
                className={field}
              >
                <option value="">No category</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              {catSuggestion && !categoryTouched && categoryId === catSuggestion.categoryId && (
                <p id="category-suggestion" className="mt-1 text-[11.5px] text-faint">
                  Suggested. {catSuggestion.reason}
                </p>
              )}
              {!editing && ruleText && categoryId && catSuggestion?.source !== 'rule' && (
                <label className="mt-1.5 flex items-start gap-2 text-[11.5px] text-muted">
                  <input type="checkbox" className="mt-0.5" checked={makeRule} onChange={(e) => setMakeRule(e.target.checked)} />
                  <span>
                    Suggest {categories.find((c) => c.id === categoryId)?.name ?? 'this category'} for new expenses starting with "{ruleText}"
                  </span>
                </label>
              )}
            </div>
          )}

          {kind === 'expense' && (
            <label className="block">
              <span className="mb-1 block text-[12px] text-faint">Type</span>
              <select value={expenseKind} onChange={(e) => setExpenseKind(e.target.value as ExpenseKind)} aria-label="Expense type" className={field}>
                {EXPENSE_KINDS.map((k) => (
                  <option key={k} value={k}>{EXPENSE_KIND_LABELS[k]}</option>
                ))}
              </select>
              {expenseKind === 'adjustment' && (
                <span className="mt-1 block text-[11.5px] text-faint">Corrects the account balance only. Not counted as spending or in any budget.</span>
              )}
            </label>
          )}

          {kind === 'income' && (
            <select
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              aria-label="Source"
              className={field}
            >
              <option value="">No source</option>
              {incomeCategories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}

          {kind === 'income' && (
            <div className="rounded-xl border border-rule bg-raised/30 p-3">
              <label className="block">
                <span className="mb-1 block text-[12px] text-faint">Counts as</span>
                <select value={incomeKind} onChange={(e) => setIncomeKind(e.target.value as IncomeTreatment | '')} aria-label="Counts as" className={field}>
                  <option value="">Same as the source: {INCOME_TREATMENT_LABELS[sourceDefault]}</option>
                  {INCOME_TREATMENTS.map((t) => (
                    <option key={t} value={t}>{INCOME_TREATMENT_LABELS[t]}</option>
                  ))}
                </select>
              </label>
              <p className="mt-1.5 text-[11.5px] text-faint">{INCOME_TREATMENT_HINTS[effectiveIncomeKind]}</p>
              {isCredit && (
                <div className="mt-2 grid gap-2">
                  <select value={refundOf} onChange={(e) => setRefundOf(e.target.value)} aria-label="Refund of which purchase" className={field}>
                    <option value="">Not linked to a purchase</option>
                    {refundCandidates.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.date} · {e.name} · {formatMoney(e.amount, { currency: rowCurrency })}
                      </option>
                    ))}
                  </select>
                  <select value={creditCategoryId} onChange={(e) => setCreditCategoryId(e.target.value)} aria-label="Credit back to category" className={field}>
                    <option value="">{refundOf ? 'Same category as the purchase' : 'No category'}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  <p className="text-[11.5px] text-faint">Reduces spending in the month it arrives, in this category.</p>
                </div>
              )}
            </div>
          )}

          {(kind === 'expense' || kind === 'income' || kind === 'transfer') && (
            <select
              value={accountId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAccountId(nextId);
                if (kind === 'transfer') {
                  const nextCurrency = accountById.get(nextId)?.currency;
                  const toCurrency = accountById.get(toAccountId)?.currency;
                  if (toAccountId && nextCurrency && toCurrency !== nextCurrency) setToAccountId('');
                }
              }}
              aria-label={kind === 'transfer' ? 'From account' : 'Account'}
              className={field}
            >
              <option value="">{kind === 'transfer' ? 'From account' : 'No account'}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {kind === 'transfer' ? `From: ${a.name} (${a.currency})` : a.name}
                </option>
              ))}
            </select>
          )}

          {kind === 'transfer' && (
            <select value={toAccountId} onChange={(e) => setToAccountId(e.target.value)} aria-label="To account" className={field}>
              <option value="">To account</option>
              {toAccounts
                .filter((a) => a.id !== accountId)
                .map((a) => (
                  <option key={a.id} value={a.id}>To: {a.name} ({a.currency})</option>
                ))}
            </select>
          )}
          {kind === 'transfer' && fromCurrency && toAccounts.length <= 1 && (
            <p className="text-[12px] text-faint">
              There is no other {fromCurrency} account to transfer to. Transfers can't change currency, so
              log an expense here and an income on the other account instead.
            </p>
          )}

          {kind === 'transfer' && (
            <div className="rounded-xl border border-rule bg-raised/30 p-3">
              <label className="block">
                <span className="mb-1 flex items-center justify-between text-[12px] text-faint">
                  <span>What is this?</span>
                  {!transferKind && !suggestion.ambiguous && fromAccount && toAccount && <span className="text-brand">Suggested from the account types</span>}
                </span>
                <select
                  value={transferKind || (suggestion.ambiguous ? '' : suggestion.kind)}
                  onChange={(e) => setTransferKind(e.target.value as TransferKind)}
                  aria-label="Transfer type"
                  aria-invalid={suggestion.ambiguous && !transferKind}
                  className={field}
                >
                  {suggestion.ambiguous && !transferKind && <option value="">Choose…</option>}
                  {transferOptions.map((k) => (
                    <option key={k} value={k}>{TRANSFER_KIND_LABELS[k]}</option>
                  ))}
                </select>
              </label>
              {effectiveTransferKind ? (
                <p className="mt-1.5 text-[11.5px] text-faint">{TRANSFER_KIND_EFFECT[effectiveTransferKind]}</p>
              ) : (
                <p className="mt-1.5 text-[11.5px] text-amber">Money leaving a credit card could be a cash advance or the issuer refunding a credit balance. Choose which.</p>
              )}

              {effectiveTransferKind === 'loan_repayment' && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input value={interest} onChange={(e) => setInterest(e.target.value)} inputMode="decimal" placeholder="Interest (optional)" aria-label="Interest portion" className={field} />
                  <input value={fees} onChange={(e) => setFees(e.target.value)} inputMode="decimal" placeholder="Fees (optional)" aria-label="Fees portion" className={field} />
                  <p className="col-span-2 text-[11.5px] text-faint">
                    {interest.trim() || fees.trim()
                      ? `Principal ${formatMoney(Math.max(0, Math.abs(cents ?? 0) - charges), { currency: rowCurrency })} reduces the loan; the rest is spending.`
                      : 'Leave blank if you don’t know the split. The full payment then reduces the loan.'}
                  </p>
                </div>
              )}

              <select value={transferCategoryId} onChange={(e) => setTransferCategoryId(e.target.value)} aria-label="Budget category for this transfer" className={`${field} mt-2`}>
                <option value="">Not part of a budget</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>Counts toward: {c.name}</option>
                ))}
              </select>

              {editing && (
                <label className="mt-2 flex items-center gap-2 text-[12.5px] text-muted">
                  <input type="checkbox" checked={reversed} onChange={(e) => setReversed(e.target.checked)} className="accent-[var(--color-accent)]" />
                  Reversed or bounced: keep it in history but remove its effect on balances
                </label>
              )}

              {preview.length > 0 && !reversed && (
                <div className="mt-3 border-t border-rule pt-2.5" aria-live="polite">
                  <div className="mb-1.5 text-[11.5px] font-medium text-muted">What changes when you save</div>
                  <ul className="space-y-1.5">
                    {preview.map((p) => {
                      const before = (balances?.get(p.account.id) ?? 0) - ownEffect(p.account.id);
                      const fmt = (c: Cents) => formatMoney(c, { currency: p.account.currency });
                      const liability = p.account.type === 'credit_card' || p.account.type === 'loan';
                      return (
                        <li key={p.account.id} className="flex items-baseline justify-between gap-2 text-[12px]">
                          <span className="min-w-0 truncate text-ink">
                            {p.account.name} <span className="text-faint">· {p.note}</span>
                          </span>
                          {balances && (
                            <span className="num shrink-0 text-muted">
                              {liability ? `owed ${fmt(Math.max(0, -before))} → ${fmt(Math.max(0, -(before + p.delta)))}` : `${fmt(before)} → ${fmt(before + p.delta)}`}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-1.5 text-[11px] text-faint">
                    {effectiveTransferKind === 'loan_repayment' && charges > 0
                      ? `Income doesn’t change; ${formatMoney(charges, { currency: rowCurrency })} of interest and fees counts as spending.`
                      : 'Income and spending don’t change.'}
                  </p>
                </div>
              )}
            </div>
          )}

          {kind === 'expense' && (
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Note (optional)"
              aria-label="Note"
              className={field}
            />
          )}

          {kind === 'account' && (
            <select
              value={accountCurrency}
              onChange={(e) => setAccountCurrency(e.target.value)}
              aria-label="Currency"
              className={field}
            >
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>{c.code} · {c.name}</option>
              ))}
            </select>
          )}

          {kind === 'account' && (
            <div>
              <span className="mb-1.5 block text-[12px] text-faint">Type</span>
              <AccountTypePicker
                value={accountType}
                onChange={(t) => {
                  setAccountType(t);
                  setAccountTypeTouched(true);
                }}
              />
              {accountType === 'credit_card' && (
                <p className="mt-1.5 text-[11.5px] text-faint">
                  Set a credit limit and billing-cycle dates after creating the card, from its edit
                  button.
                </p>
              )}
            </div>
          )}

          {kind === 'account' && (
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
          )}
        </div>

        {editing && loanData && (kind === 'expense' || kind === 'transfer') && (
          <div className="mt-3">
            <LoanLinkSection data={loanData} table={kind === 'expense' ? 'expenses' : 'transfers'} id={editing.id} />
          </div>
        )}
        {editing && investData && (kind === 'expense' || kind === 'transfer' || kind === 'income') && (
          <div className="mt-3">
            <InvestmentLinkSection data={investData} table={kind === 'expense' ? 'expenses' : kind === 'income' ? 'incomes' : 'transfers'} id={editing.id} />
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-[13px] text-over">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          aria-busy={saving}
          className="press mt-5 w-full disabled:opacity-60 rounded-full bg-brand-gradient py-3 text-[15px] font-medium text-on-cta shadow-card hover:shadow-card-hover"
        >
          {editing ? 'Save changes' : 'Save'}
        </button>
      </>
      )}
    </Sheet>
  );
}
