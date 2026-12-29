import { useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, CreditCard, PencilLine, RotateCcw, SkipForward } from 'lucide-react';
import type { Account, Cents, Expense, Income, InvestmentActivity, RecurringEntry, Settings, Transfer } from '../types';
import { projectCashFlow, type FlowEvent } from '../lib/cashflow';
import { creditCardStatus } from '../lib/selectors';
import { formatMoney, HIDDEN_AMOUNT, parseAmount, shortDate, todayISO } from '../lib/money';
import { logRecurringEntry, setOccurrenceSkipped } from '../lib/store';
import { iconFor } from '../lib/icons';
import { dispatchCommand } from '../lib/commands';

const FIELD = 'w-full rounded-lg border border-rule bg-paper px-2.5 py-1.5 text-[13px] outline-none focus:border-brand';

/**
 * The next 7, 15 or 30 days from the recurring entries the user set up.
 * Each occurrence can be logged as planned, logged with a different amount
 * or date, or skipped (and un-skipped). Projected balances are shown next
 * to current ones and labeled as projections.
 */
export function CashFlowView({
  days,
  entries,
  accounts,
  balances,
  expenses,
  incomes,
  transfers,
  settings,
  hideBalances,
  onChanged,
  loanIdForEntry,
  investmentForEntry,
  investmentActivities,
}: {
  days: number;
  entries: RecurringEntry[];
  accounts: Account[];
  balances: Map<string, Cents>;
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  settings: Settings;
  hideBalances?: boolean;
  onChanged: () => void;
  loanIdForEntry?: Map<string, string>;
  investmentForEntry?: Map<string, string>;
  investmentActivities?: InvestmentActivity[];
}) {
  const today = todayISO();
  const { locale } = settings;
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const cardsDue = new Map<string, { statementBalance: Cents | null; nextDueDate: string | null }>();
  for (const a of accounts) {
    if (a.deleted || a.type !== 'credit_card') continue;
    const s = creditCardStatus(a, balances.get(a.id) ?? a.initialAmount, expenses, incomes, transfers, today);
    cardsDue.set(a.id, { statementBalance: s.statementBalance, nextDueDate: s.nextDueDate });
  }
  const flow = projectCashFlow({ entries, expenses, incomes, transfers, accounts, balances, cardsDue, homeCurrency: settings.currency, investmentActivities }, today, days);
  const routed = (id: string) => !!loanIdForEntry?.has(id) || !!investmentForEntry?.has(id);
  const money = (c: Cents, cur: string, signed = false) => (hideBalances ? HIDDEN_AMOUNT : formatMoney(c, { currency: cur, locale, signed }));
  const accountName = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? null;

  async function act(e: FlowEvent, fn: () => Promise<unknown>) {
    setBusy(e.key);
    try {
      await fn();
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  if (flow.events.length === 0) {
    return (
      <p className="mt-4 rounded-2xl border border-rule bg-raised/30 px-4 py-5 text-center text-[13px] text-faint">
        Nothing scheduled in the next {days} days. Add recurring bills, paychecks or transfers to see your cash flow here.
      </p>
    );
  }

  return (
    <div className="mt-4 space-y-4">
      {flow.byCurrency.size > 0 && (
        <div className="grid gap-2">
          {[...flow.byCurrency].map(([cur, f]) => (
            <dl key={cur} className="grid grid-cols-3 gap-2 rounded-2xl border border-rule bg-raised/30 px-3 py-2.5 text-[11.5px]">
              <div>
                <dt className="text-faint">Expected in{flow.byCurrency.size > 1 ? ` · ${cur}` : ''}</dt>
                <dd className="num mt-0.5 text-[14px] text-under">{money(f.expectedIn, cur)}</dd>
              </div>
              <div>
                <dt className="text-faint">Expected out</dt>
                <dd className="num mt-0.5 text-[14px] text-ink">{money(f.expectedOut, cur)}</dd>
              </div>
              <div>
                <dt className="text-faint">Net cash</dt>
                <dd className={`num mt-0.5 text-[14px] ${f.net < 0 ? 'text-over' : 'text-ink'}`}>{money(f.net, cur, true)}</dd>
              </div>
            </dl>
          ))}
          <p className="text-[11px] text-faint">Bank and cash accounts only, from entries not yet logged. Moves between your own bank accounts are left out.{flow.unassigned > 0 ? ` ${flow.unassigned} without an account ${flow.unassigned === 1 ? 'is' : 'are'} left out.` : ''}</p>
        </div>
      )}

      {flow.accounts.length > 0 && (
        <div>
          <h3 className="eyebrow mb-1.5">Balances</h3>
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] text-faint">
                <th className="pb-1 font-medium">Account</th>
                <th className="pb-1 text-right font-medium">Now</th>
                <th className="pb-1 text-right font-medium">Projected {shortDate(flow.to, locale)}</th>
              </tr>
            </thead>
            <tbody>
              {flow.accounts.map((p) => {
                const owed = p.account.type === 'credit_card' || p.account.type === 'loan';
                const low = !owed && p.lowest < 0;
                return (
                  <tr key={p.account.id} className="border-t border-rule">
                    <td className="break-words py-1.5 pr-2 text-muted">
                      {p.account.name}
                      {low && <span className="block text-[10.5px] text-over">Goes below zero around {shortDate(p.lowestDate, locale)}</span>}
                    </td>
                    <td className="num whitespace-nowrap py-1.5 pl-2 text-right align-top text-ink">
                      {money(owed ? Math.max(0, -p.current) : p.current, p.account.currency)}
                      {owed && <span className="block text-[10.5px] text-faint">owed</span>}
                    </td>
                    <td className={`num whitespace-nowrap py-1.5 pl-2 text-right align-top italic ${p.projected < 0 && !owed ? 'text-over' : 'text-muted'}`}>
                      {money(owed ? Math.max(0, -p.projected) : p.projected, p.account.currency)}
                      {owed && <span className="block text-[10.5px] not-italic text-faint">owed</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ol className="max-h-[440px] space-y-1.5 overflow-y-auto pr-1" aria-label={`Next ${days} days`}>
        {flow.events.map((e) => {
          const Icon = e.entry ? iconFor(e.entry.icon) : CreditCard;
          const Dir = e.direction === 'in' ? ArrowDownLeft : e.direction === 'out' ? ArrowUpRight : ArrowLeftRight;
          const route =
            e.source === 'card-statement'
              ? 'Statement balance due'
              : e.entry?.type === 'transfer'
                ? `${accountName(e.accountId) ?? 'No account'} to ${accountName(e.toAccountId) ?? 'no account'}`
                : (accountName(e.accountId) ?? 'No account set');
          const muted = e.state !== 'open';
          return (
            <li key={e.key} className={`rounded-2xl border border-rule px-3 py-2 ${muted ? 'bg-transparent opacity-75' : 'bg-raised/30'}`}>
              <div className="flex items-center gap-2.5">
                <Icon size={15} style={{ color: e.entry?.color ?? 'var(--color-brand)' }} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className={`truncate text-[13px] ${muted ? 'text-muted line-through decoration-faint/60' : 'text-ink'}`} title={e.name}>
                      {e.name}
                    </span>
                    {e.state === 'logged' && <Badge tone="under">{e.modified ? 'Logged with changes' : 'Logged'}</Badge>}
                    {e.state === 'skipped' && <Badge tone="faint">Skipped</Badge>}
                    {e.state === 'open' && e.status === 'overdue' && <Badge tone="over">Overdue</Badge>}
                    {e.state === 'open' && e.status === 'due today' && <Badge tone="amber">Today</Badge>}
                  </span>
                  <span className="block truncate text-[11px] text-faint">
                    {shortDate(e.dueDate, locale)} · {route}
                  </span>
                </span>
                <span className={`num inline-flex shrink-0 items-center gap-0.5 text-[13px] ${e.direction === 'in' ? 'text-under' : 'text-ink'}`}>
                  <Dir size={12} aria-hidden="true" />
                  {e.state === 'logged' && e.loggedAmount != null ? money(e.loggedAmount, e.currency) : money(e.amount, e.currency)}
                  <span className="sr-only">{e.direction === 'in' ? 'in' : e.direction === 'out' ? 'out' : 'moved'}</span>
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
                {e.source === 'card-statement' && (
                  <button type="button" onClick={() => dispatchCommand({ type: 'add', kind: 'transfer', toAccountId: e.toAccountId ?? undefined })} className="btn-glass press rounded-full px-2.5 py-1 text-[11.5px]">
                    Pay card
                  </button>
                )}
                {e.entry && e.state === 'open' && routed(e.entry.id) && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        investmentForEntry?.has(e.entry!.id)
                          ? dispatchCommand({ type: 'investment', action: 'log', entryId: e.entry!.id, dueDate: e.dueDate })
                          : dispatchCommand({ type: 'loan', action: 'pay', loanId: loanIdForEntry!.get(e.entry!.id), dueDate: e.dueDate })
                      }
                      className="btn-glass press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px]"
                    >
                      <Check size={12} aria-hidden="true" /> {investmentForEntry?.has(e.entry.id) ? 'Log investment' : 'Log payment'}
                    </button>
                    <button type="button" disabled={busy === e.key} onClick={() => void act(e, () => setOccurrenceSkipped(e.entry!.id, e.dueDate, true))} className="btn-glass press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px]">
                      <SkipForward size={12} aria-hidden="true" /> Skip
                    </button>
                  </>
                )}
                {e.entry && e.state === 'open' && !routed(e.entry.id) && (
                  <>
                    <button
                      type="button"
                      disabled={busy === e.key}
                      onClick={() => void act(e, () => logRecurringEntry(e.entry!, e.dueDate))}
                      className="btn-glass press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px]"
                    >
                      <Check size={12} aria-hidden="true" /> Log
                    </button>
                    <button type="button" onClick={() => setEditingKey(editingKey === e.key ? null : e.key)} aria-expanded={editingKey === e.key} className="btn-glass press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px]">
                      <PencilLine size={12} aria-hidden="true" /> Log with changes
                    </button>
                    <button type="button" disabled={busy === e.key} onClick={() => void act(e, () => setOccurrenceSkipped(e.entry!.id, e.dueDate, true))} className="btn-glass press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px]">
                      <SkipForward size={12} aria-hidden="true" /> Skip
                    </button>
                  </>
                )}
                {e.entry && e.state === 'skipped' && (
                  <button type="button" disabled={busy === e.key} onClick={() => void act(e, () => setOccurrenceSkipped(e.entry!.id, e.dueDate, false))} className="btn-glass press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px]">
                    <RotateCcw size={12} aria-hidden="true" /> Undo skip
                  </button>
                )}
              </div>
              {editingKey === e.key && e.entry && (
                <LogWithChanges
                  event={e}
                  onCancel={() => setEditingKey(null)}
                  onLog={(amount, date) =>
                    void act(e, async () => {
                      await logRecurringEntry(e.entry!, e.dueDate, { amount, date });
                      setEditingKey(null);
                    })
                  }
                />
              )}
            </li>
          );
        })}
      </ol>
      <p className="text-[11px] text-faint">Projected figures assume every open entry is logged as planned. Nothing is logged until you choose to.</p>
    </div>
  );
}

function Badge({ tone, children }: { tone: 'under' | 'over' | 'amber' | 'faint'; children: string }) {
  const cls = tone === 'under' ? 'bg-under-soft text-under' : tone === 'over' ? 'bg-over-soft text-over' : tone === 'amber' ? 'bg-amber-soft text-amber' : 'bg-raised/70 text-faint';
  return <span className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium ${cls}`}>{children}</span>;
}

function LogWithChanges({ event, onLog, onCancel }: { event: FlowEvent; onLog: (amount: Cents, date: string) => void; onCancel: () => void }) {
  const [amount, setAmount] = useState((event.amount / 100).toFixed(2));
  const [date, setDate] = useState(event.dueDate);
  const cents = parseAmount(amount);
  const valid = cents != null && cents > 0 && !!date;
  return (
    <form
      className="mt-2 grid grid-cols-[1fr_1fr_auto_auto] items-end gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (valid) onLog(cents!, date);
      }}
    >
      <label className="block text-[11px] text-faint">
        Amount
        <input className={`${FIELD} num mt-0.5`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!valid} />
      </label>
      <label className="block text-[11px] text-faint">
        Date
        <input className={`${FIELD} mt-0.5`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <button type="submit" disabled={!valid} className="press rounded-full bg-brand-gradient px-3 py-1.5 text-[12px] font-medium text-on-cta disabled:opacity-50">
        Log
      </button>
      <button type="button" onClick={onCancel} className="btn-glass press rounded-full px-3 py-1.5 text-[12px]">
        Cancel
      </button>
    </form>
  );
}
