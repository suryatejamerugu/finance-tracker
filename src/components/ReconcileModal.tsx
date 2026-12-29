import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { db, DEFAULT_SETTINGS } from '../lib/db';
import { buildMovements, MOVEMENT_LABELS } from '../lib/accounting';
import { adjustmentFor, isOwedAccount, reconcile } from '../lib/reconcile';
import { formatMoney, HIDDEN_AMOUNT, parseAmount, shortDate, todayISO } from '../lib/money';
import { recordReconciliation } from '../lib/store';
import { currencySymbol } from '../lib/currency';
import { Sheet } from './Sheet';

const FIELD = 'w-full rounded-lg border border-rule bg-paper px-3 py-2 text-[15px] outline-none focus:border-brand';

/**
 * Check an account against a bank or card statement. Shows the recorded
 * balance on the statement date next to the statement's figure and lists
 * the transactions most likely to explain a gap. Nothing is changed unless
 * the user chooses to add a balance adjustment, writes why, and confirms.
 */
export function ReconcileModal({
  accountId: initialAccountId,
  hideBalances,
  onClose,
  onSaved,
}: {
  accountId: string | null;
  hideBalances: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const data = useLiveQuery(async () => {
    const [accounts, categories, incomeCategories, expenses, incomes, transfers, loans, loanEvents, investmentPlatforms, investmentTypes, investmentActivities, settings] = await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
      db.incomeCategories.toArray(),
      db.expenses.toArray(),
      db.incomes.toArray(),
      db.transfers.toArray(),
      db.loans.toArray(),
      db.loanEvents.toArray(),
      db.investmentPlatforms.toArray(),
      db.investmentTypes.toArray(),
      db.investmentActivities.toArray(),
      db.settings.get('settings'),
    ]);
    return { accounts, categories, incomeCategories, expenses, incomes, transfers, loans, loanEvents, investmentPlatforms, investmentTypes, investmentActivities, settings: settings ?? DEFAULT_SETTINGS };
  }, []);

  const [accountId, setAccountId] = useState(initialAccountId ?? '');
  const [date, setDate] = useState(todayISO());
  const [statement, setStatement] = useState('');
  const [mode, setMode] = useState<'review' | 'adjust'>('review');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accounts = (data?.accounts ?? []).filter((a) => !a.deleted).sort((a, b) => a.order - b.order);
  const account = accounts.find((a) => a.id === accountId) ?? (initialAccountId ? undefined : accounts[0]);
  const locale = data?.settings.locale ?? 'en-US';
  const owed = account ? isOwedAccount(account) : false;
  const statementCents = statement.trim() ? parseAmount(statement) : null;

  const movements = data && account ? buildMovements(data, data.settings.currency) : [];
  const result = account && statementCents != null && date ? reconcile(account, movements, date, statementCents) : null;
  const adjustment = result ? adjustmentFor(result) : null;

  const money = (c: number) => (hideBalances ? HIDDEN_AMOUNT : formatMoney(c, { currency: account?.currency ?? 'USD', locale }));
  // Cards and loans read as "owed", the way a statement shows them.
  const shown = (ledger: number) => (owed ? -ledger : ledger);

  const rowName = (table: string, id: string) => {
    const list = table === 'expenses' ? data?.expenses : table === 'incomes' ? data?.incomes : data?.transfers;
    return list?.find((r) => r.id === id)?.name ?? 'Transaction';
  };

  async function save(close: () => void) {
    if (!account || !result) return;
    setError(null);
    if (mode === 'adjust') {
      if (!note.trim()) return setError('Add a short note explaining the adjustment.');
      if (!confirmed) return setError('Confirm that you want to add the adjustment.');
    }
    setBusy(true);
    try {
      await recordReconciliation({
        accountId: account.id,
        date: result.date,
        actual: result.actual,
        recorded: result.recorded,
        adjustment: mode === 'adjust' && adjustment ? { ...adjustment, note } : null,
      });
      onSaved();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={onClose} ariaLabel="Reconcile an account" variant="sheet" surfaceClassName="flex w-full max-w-lg flex-col max-h-[92dvh]">
      {(close) => (
        <>
          <div className="px-6 pb-2 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">Reconcile an account</h2>
            <p className="mt-1 text-[13px] text-faint">Compare your records with a statement. Nothing changes unless you add an adjustment.</p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            {!data ? (
              <div className="skeleton h-40" />
            ) : accounts.length === 0 ? (
              <p className="text-[13px] text-faint">Add an account first.</p>
            ) : (
              <>
                <label className="block">
                  <span className="mb-1 block text-[12.5px] text-muted">Account</span>
                  <select
                    className={FIELD}
                    value={account?.id ?? ''}
                    onChange={(e) => {
                      setAccountId(e.target.value);
                      setMode('review');
                    }}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.currency})
                      </option>
                    ))}
                  </select>
                  {account?.lastReconciled && (
                    <span className="mt-1 block text-[11.5px] text-faint">
                      Last reconciled for {shortDate(account.lastReconciled.date, locale)}
                      {account.lastReconciled.actual === account.lastReconciled.recorded ? ', matched' : `, ${money(Math.abs(account.lastReconciled.actual - account.lastReconciled.recorded))} apart`}
                    </span>
                  )}
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-[12.5px] text-muted">Statement date</span>
                    <input type="date" className={FIELD} value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} required />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[12.5px] text-muted">{owed ? 'Amount owed' : 'Statement balance'}</span>
                    <span className="relative block">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">{currencySymbol(account?.currency ?? 'USD')}</span>
                      <input
                        inputMode="decimal"
                        className={`${FIELD} num pl-7`}
                        value={statement}
                        onChange={(e) => {
                          setStatement(e.target.value);
                          setMode('review');
                          setConfirmed(false);
                        }}
                        placeholder="0.00"
                        aria-invalid={statement.trim() !== '' && statementCents == null}
                      />
                    </span>
                  </label>
                </div>
                {owed && <p className="-mt-2 text-[11.5px] text-faint">Enter what the statement says you owe. Use a minus sign for a credit balance.</p>}
                {statement.trim() !== '' && statementCents == null && <p className="text-[12.5px] text-over">Enter an amount like 1250.40.</p>}

                {result && (
                  <div className="rounded-2xl border border-rule bg-raised/40 p-4">
                    <dl className="grid grid-cols-3 gap-3 text-[12px]">
                      <div>
                        <dt className="text-faint">Recorded</dt>
                        <dd className="num mt-0.5 text-[15px] text-ink">{money(shown(result.recorded))}</dd>
                      </div>
                      <div>
                        <dt className="text-faint">Statement</dt>
                        <dd className="num mt-0.5 text-[15px] text-ink">{money(shown(result.actual))}</dd>
                      </div>
                      <div>
                        <dt className="text-faint">Difference</dt>
                        <dd className={`num mt-0.5 text-[15px] ${result.difference === 0 ? 'text-under' : 'text-over'}`}>{money(Math.abs(result.difference))}</dd>
                      </div>
                    </dl>
                    <p className="mt-3 flex items-start gap-2 text-[12.5px] text-muted">
                      {result.difference === 0 ? (
                        <>
                          <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-under" aria-hidden="true" /> Your records match the statement on {shortDate(result.date, locale)}.
                        </>
                      ) : (
                        <>
                          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
                          {owed
                            ? result.difference > 0
                              ? 'Your records show more owed than the statement.'
                              : 'Your records show less owed than the statement.'
                            : result.difference > 0
                              ? 'Your records show less money than the statement.'
                              : 'Your records show more money than the statement.'}{' '}
                          Check the transactions below first.
                        </>
                      )}
                    </p>
                  </div>
                )}

                {result && result.rows.length > 0 && result.difference !== 0 && (
                  <div>
                    <h3 className="mb-1.5 text-[13px] font-medium text-ink">Transactions to review</h3>
                    <ul className="max-h-56 space-y-1 overflow-y-auto text-[12.5px]">
                      {result.rows.map((r) => (
                        <li key={`${r.table}:${r.id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-raised/50">
                          <span className="num w-14 shrink-0 text-faint">{shortDate(r.date, locale)}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ink" title={rowName(r.table, r.id)}>{rowName(r.table, r.id)}</span>
                            <span className="block text-[11px] text-faint">
                              {MOVEMENT_LABELS[r.kind]}
                              {r.hint === 'matches-difference' && ' · same amount as the difference'}
                              {r.hint === 'just-after' && ' · dated after the statement'}
                            </span>
                          </span>
                          <span className="num shrink-0 text-muted">{money(shown(r.delta))}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {result && result.difference !== 0 && mode === 'adjust' && adjustment && (
                  <div className="space-y-3 rounded-2xl border border-amber/40 bg-amber-soft p-4">
                    <p className="text-[12.5px] text-ink">
                      This adds one balance adjustment of {money(adjustment.amount)} to {account?.name} on {shortDate(result.date, locale)}. It changes the balance only. It does not count as income or spending, and your other
                      transactions stay as they are.
                    </p>
                    <label className="block">
                      <span className="mb-1 block text-[12.5px] text-muted">Why is it needed?</span>
                      <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} maxLength={90} placeholder="For example: interest not tracked before March" />
                    </label>
                    <label className="flex items-start gap-2 text-[12.5px] text-muted">
                      <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                      I checked the transactions above and want to add this adjustment.
                    </label>
                  </div>
                )}
                {error && (
                  <p role="alert" className="text-[12.5px] text-over">
                    {error}
                  </p>
                )}
              </>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className="btn-glass press rounded-full px-4 py-2 text-[13px]">
              Cancel
            </button>
            {result && result.difference !== 0 && mode === 'review' && (
              <>
                <button type="button" onClick={() => void save(close)} disabled={busy} className="btn-glass press rounded-full px-4 py-2 text-[13px]">
                  Save without adjusting
                </button>
                <button type="button" onClick={() => setMode('adjust')} className="btn-glass press rounded-full border-amber/40 px-4 py-2 text-[13px] text-amber">
                  Add an adjustment…
                </button>
              </>
            )}
            {result && result.difference !== 0 && mode === 'adjust' && (
              <button type="button" onClick={() => void save(close)} disabled={busy || !confirmed || !note.trim()} className="press rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta shadow-card disabled:opacity-50">
                Add adjustment
              </button>
            )}
            {result && result.difference === 0 && (
              <button type="button" onClick={() => void save(close)} disabled={busy} className="press rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta shadow-card">
                Mark as reconciled
              </button>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}
