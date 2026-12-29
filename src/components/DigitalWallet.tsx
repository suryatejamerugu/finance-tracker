import { db } from '../lib/db';
import { lazy, Suspense, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown, Layers, List, Pencil, Plus, Scale, Trash2, WalletCards } from 'lucide-react';
import type { Account, AccountStatus, Expense, Income, Settings, Transfer } from '../types';
import { formatMoney, HIDDEN_AMOUNT, shortDate, todayISO } from '../lib/money';
import { reorder, softDelete, updateAccount } from '../lib/store';
import { creditCardStatus, type CreditCardStatus } from '../lib/selectors';
import { ACCOUNT_TYPE_ICON_KEY, accountIcon, accountTypeMeta, IconBadge } from '../lib/icons';
import { dispatchCommand } from '../lib/commands';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';
import { SegmentedControl } from './ui/SegmentedControl';
import { DragHandle, SortableList, SortableRow } from './dnd';
import { EditNameColorModal } from './EditNameColorModal';

type View = 'wallet' | 'list';
const CARD_LIMIT = 8;
const VIEW_KEY = 'ft.walletView';
const CARD_H = 196;
const PEEK = 66;

interface Row {
  status: AccountStatus;
  cc: CreditCardStatus | null;
  allocated: number;
}

/** A small decorative motif per account type, drawn over the card's gradient. Purely visual. */
function Motif({ type }: { type: Account['type'] }) {
  const common = { className: 'pointer-events-none absolute inset-0 h-full w-full', 'aria-hidden': true as const, preserveAspectRatio: 'xMaxYMid slice' };
  switch (type) {
    case 'savings':
      return (
        <svg viewBox="0 0 320 196" {...common}>
          {[70, 54, 38, 22].map((r) => (
            <circle key={r} cx="262" cy="98" r={r} fill="none" stroke="white" strokeOpacity={0.09} strokeWidth="1.2" />
          ))}
          {Array.from({ length: 24 }, (_, i) => {
            const a = (i / 24) * Math.PI * 2;
            return <line key={i} x1={262 + Math.cos(a) * 62} y1={98 + Math.sin(a) * 62} x2={262 + Math.cos(a) * 70} y2={98 + Math.sin(a) * 70} stroke="white" strokeOpacity={0.12} />;
          })}
        </svg>
      );
    case 'investment':
      return (
        <svg viewBox="0 0 320 196" {...common}>
          <path d="M120 170 L170 140 L205 152 L245 100 L280 112 L320 60" fill="none" stroke="white" strokeOpacity={0.16} strokeWidth="2" />
          <path d="M120 170 L170 140 L205 152 L245 100 L280 112 L320 60 L320 196 L120 196 Z" fill="white" fillOpacity={0.05} />
        </svg>
      );
    case 'nro':
    case 'nre':
      return (
        <svg viewBox="0 0 320 196" {...common}>
          <circle cx="270" cy="120" r="78" fill="none" stroke="white" strokeOpacity={0.1} />
          <ellipse cx="270" cy="120" rx="32" ry="78" fill="none" stroke="white" strokeOpacity={0.1} />
          <ellipse cx="270" cy="120" rx="64" ry="78" fill="none" stroke="white" strokeOpacity={0.07} />
          <line x1="192" y1="120" x2="348" y2="120" stroke="white" strokeOpacity={0.1} />
        </svg>
      );
    case 'loan':
      return (
        <svg viewBox="0 0 320 196" {...common}>
          {Array.from({ length: 14 }, (_, i) => (
            <line key={i} x1={150 + i * 16} y1="196" x2={210 + i * 16} y2="0" stroke="white" strokeOpacity={0.05} strokeWidth="6" />
          ))}
        </svg>
      );
    case 'cash':
      return (
        <svg viewBox="0 0 320 196" {...common}>
          {Array.from({ length: 9 }, (_, i) => (
            <path key={i} d={`M150 ${30 + i * 18} C 200 ${10 + i * 18}, 250 ${50 + i * 18}, 330 ${26 + i * 18}`} fill="none" stroke="white" strokeOpacity={0.08} />
          ))}
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 320 196" {...common}>
          <circle cx="300" cy="10" r="120" fill="white" fillOpacity={0.05} />
          <circle cx="330" cy="40" r="90" fill="white" fillOpacity={0.04} />
        </svg>
      );
  }
}

function Chip() {
  return (
    <span aria-hidden="true" className="relative block h-[26px] w-[34px] overflow-hidden rounded-[6px]" style={{ background: 'linear-gradient(135deg,#f3e3a8,#c9a54f 45%,#f7e9b8 70%,#b8913c)' }}>
      <span className="absolute inset-x-0 top-1/2 h-px bg-black/25" />
      <span className="absolute inset-y-0 left-1/3 w-px bg-black/20" />
      <span className="absolute inset-y-0 right-1/3 w-px bg-black/20" />
      <span className="absolute left-1/3 right-1/3 top-[30%] bottom-[30%] rounded-[3px] border border-black/20" />
    </span>
  );
}

function cardBackground(account: Account): CSSProperties {
  if (account.type === 'credit_card') {
    return {
      background: `radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, ${account.color} 45%, transparent), transparent 60%),
        repeating-linear-gradient(115deg, rgb(255 255 255 / 0.025) 0 2px, transparent 2px 5px),
        linear-gradient(140deg, #2b2f3d, #14161f 55%, #262a37)`,
    };
  }
  return {
    background: `radial-gradient(130% 100% at 0% 0%, rgb(255 255 255 / 0.18), transparent 50%),
      linear-gradient(140deg, color-mix(in srgb, ${account.color} 88%, #0b0d16), color-mix(in srgb, ${account.color} 42%, #090b14) 62%, color-mix(in srgb, ${account.color} 30%, #05060b))`,
  };
}

/**
 * Accounts as a wallet: one physical-looking card per account, stacked so
 * each shows a strip with its name and balance. Tap a card and it slides
 * open, pushing the ones below it down, to show everything about it —
 * credit-card utilization, the current statement and due date, money
 * allocated to goals — plus Edit and Delete. Card visuals vary by account
 * type (metallic for credit cards, a vault dial for savings, …); no card
 * numbers or other identifiers are ever shown, because none are stored.
 *
 * "List" switches to the compact list, which is also where accounts are
 * drag-reordered (the wallet follows that order).
 */
const ReconcileModal = lazy(() => import('./ReconcileModal').then((m) => ({ default: m.ReconcileModal })));

export function DigitalWallet({
  statuses,
  expenses,
  incomes,
  transfers,
  settings,
  goalsByAccount,
  onChanged,
  hideBalances,
  reconcileRequest,
}: {
  statuses: AccountStatus[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  settings: Settings;
  /** Cents of this account's balance already claimed by its linked savings goals. */
  goalsByAccount?: Map<string, number>;
  onChanged: () => void;
  hideBalances?: boolean;
  /** From the command menu: open reconciliation, optionally for one account. */
  reconcileRequest?: { accountId: string | null; n: number } | null;
}) {
  const { locale } = settings;
  const today = todayISO();
  const [reconciling, setReconciling] = useState<{ accountId: string | null } | null>(null);
  useEffect(() => {
    if (reconcileRequest) setReconciling({ accountId: reconcileRequest.accountId });
  }, [reconcileRequest]);
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View | null) ?? 'wallet');
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Account | null>(null);
  const [showAll, setShowAll] = useState(false);

  const totalsByCurrency = new Map<string, number>();
  for (const s of statuses) totalsByCurrency.set(s.account.currency, (totalsByCurrency.get(s.account.currency) ?? 0) + s.balance);

  const rows: Row[] = statuses.map((s) => ({
    status: s,
    cc: s.account.type === 'credit_card' ? creditCardStatus(s.account, s.balance, expenses, incomes, transfers, today) : null,
    allocated: goalsByAccount?.get(s.account.id) ?? 0,
  }));
  // A long card stack is hard to scan: show the first few, the rest on request.
  // An open card always stays visible.
  const cardRows =
    showAll || rows.length <= CARD_LIMIT + 1
      ? rows
      : rows.filter((r, i) => i < CARD_LIMIT || r.status.account.id === open);

  const money = (c: number, cur: string) => (hideBalances ? HIDDEN_AMOUNT : formatMoney(c, { currency: cur, locale }));

  function changeView(v: View) {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
  }

  async function remove(name: string, id: string) {
    const hasLoan = (await db.loans.where('accountId').equals(id).toArray()).some((l) => !l.deleted);
    const extra = hasLoan ? ' Its loan details and rate history are kept but hidden; undo brings them back.' : '';
    if (!window.confirm(`Delete "${name}"? Its past transactions stay in your ledger but will no longer show an account name.${extra}`)) return;
    await softDelete('accounts', id);
    onChanged();
  }

  async function handleReorder(nextIds: string[]) {
    await reorder('accounts', nextIds);
    onChanged();
  }

  const actions = (account: Account, tabbable: boolean) => (
    <div className="flex gap-2">
      <button
        type="button"
        tabIndex={tabbable ? 0 : -1}
        onClick={(e) => {
          e.stopPropagation();
          setEditing(account);
        }}
        aria-label={`Edit ${account.name}`}
        className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px]"
      >
        <Pencil size={12} aria-hidden="true" /> Edit
      </button>
      <button
        type="button"
        tabIndex={tabbable ? 0 : -1}
        onClick={(e) => {
          e.stopPropagation();
          setReconciling({ accountId: account.id });
        }}
        aria-label={`Reconcile ${account.name}`}
        title="Compare with a statement"
        className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px]"
      >
        <Scale size={12} aria-hidden="true" /> Reconcile
      </button>
      <button
        type="button"
        tabIndex={tabbable ? 0 : -1}
        onClick={(e) => {
          e.stopPropagation();
          void remove(account.name, account.id);
        }}
        aria-label={`Delete ${account.name}`}
        className="press inline-flex items-center gap-1.5 rounded-full border border-over/30 bg-over-soft px-3.5 py-1.5 text-[12px] text-over hover:border-over/60"
      >
        <Trash2 size={12} aria-hidden="true" /> Delete
      </button>
    </div>
  );

  return (
    <>
      <SpatialCard aria-labelledby="wallet-title" className="flex h-full flex-col p-5 sm:p-6">
        <CardHeader
          id="wallet-title"
          eyebrow="Accounts"
          title="Wallet"
          action={
            <SegmentedControl
              ariaLabel="Wallet view"
              size="xs"
              value={view}
              onChange={changeView}
              options={[
                { value: 'wallet', label: <span className="inline-flex items-center gap-1"><Layers size={12} aria-hidden="true" />Cards</span>, title: 'Card view' },
                { value: 'list', label: <span className="inline-flex items-center gap-1"><List size={12} aria-hidden="true" />List</span>, title: 'List view (drag to reorder)' },
              ]}
            />
          }
        />

        {totalsByCurrency.size > 0 && (
          <div className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1">
            {[...totalsByCurrency.entries()].map(([cur, sum]) => (
              <span key={cur} className="flex items-baseline gap-2">
                <span className="text-[11px] uppercase tracking-[0.12em] text-faint">Net {cur}</span>
                <span className={`figure text-[22px] ${sum < 0 ? 'text-over' : 'text-ink'}`}>{money(sum, cur)}</span>
              </span>
            ))}
          </div>
        )}

        {rows.length === 0 ? (
          <EmptyState icon={<WalletCards size={18} />}>
            No accounts yet.{' '}
            <button type="button" onClick={() => dispatchCommand({ type: 'add', kind: 'account' })} className="font-medium text-brand hover:underline">
              Add your first account
            </button>
          </EmptyState>
        ) : view === 'wallet' ? (
          <>
          <ul className="mt-5 flex flex-col pb-1" aria-label="Accounts" id="wallet-cards">
            {cardRows.map((r, i) => {
              const { account } = r.status;
              const isOpen = open === account.id;
              const prevOpen = i > 0 && open === cardRows[i - 1].status.account.id;
              const last = i === cardRows.length - 1;
              const meta = accountTypeMeta(account.type);
              // A card that was overpaid shows its credit, not a bare $0 owed.
              const inCredit = !!r.cc && r.cc.owed === 0 && r.cc.creditBalance > 0;
              const shown = r.cc ? (inCredit ? r.cc.creditBalance : r.cc.owed) : r.status.balance;
              const negative = r.cc ? r.cc.owed > 0 : r.status.balance < 0;
              const ccLabel = inCredit ? 'credit' : 'owed';
              const utilization = r.cc && r.cc.creditLimit ? Math.min(1, r.cc.owed / r.cc.creditLimit) : null;
              return (
                <li
                  key={account.id}
                  className="stagger-in relative"
                  style={{
                    ['--i' as string]: i,
                    marginTop: i === 0 ? 0 : prevOpen ? 14 : -(CARD_H - PEEK),
                    zIndex: i + 1,
                    transition: 'margin-top 0.55s var(--ease-out-expo)',
                  }}
                >
                  <div
                    data-tilt={isOpen || last ? '3' : undefined}
                    role="button"
                    tabIndex={0}
                    aria-expanded={isOpen}
                    aria-label={`${account.name}, ${meta.label}, ${r.cc ? ccLabel : 'balance'} ${money(shown, account.currency)}`}
                    onClick={() => setOpen(isOpen ? null : account.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setOpen(isOpen ? null : account.id);
                      }
                    }}
                    className="wallet-card group relative cursor-pointer overflow-hidden rounded-[22px] text-white shadow-[0_18px_40px_-18px_rgb(0_0_0/0.7)] outline-offset-4"
                    style={{ height: CARD_H, ...cardBackground(account) }}
                  >
                    <Motif type={account.type} />
                    <span className="wallet-sheen pointer-events-none absolute inset-0" aria-hidden="true" />
                    <span className="pointer-events-none absolute inset-0 rounded-[22px] ring-1 ring-inset ring-white/15" aria-hidden="true" />

                    <div className="relative flex h-full flex-col p-4 sm:p-5">
                      <div className="flex items-start justify-between gap-3" style={{ minHeight: PEEK - 22 }}>
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/15 backdrop-blur-md">
                            <AccountGlyph account={account} />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate font-display text-[15px] font-semibold leading-tight" title={account.name}>{account.name}</span>
                            <span className="block text-[10.5px] uppercase tracking-[0.14em] text-white/65">{meta.label}</span>
                          </span>
                        </div>
                        <span className="shrink-0 text-right">
                          <span className={`figure block text-[19px] ${negative ? 'text-[#ffc2cc]' : ''}`}>{money(shown, account.currency)}</span>
                          <span className="block text-[10.5px] text-white/65">{r.cc ? ccLabel : account.currency}</span>
                        </span>
                      </div>

                      <div className="mt-auto">
                        {r.cc ? (
                          <div>
                            <div className="mb-3 flex items-center gap-3">
                              <Chip />
                              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="rotate-90 text-white/60" aria-hidden="true">
                                <path d="M8.5 14.5a5 5 0 0 1 7 0M6 12a8.5 8.5 0 0 1 12 0M3.5 9.5a12 12 0 0 1 17 0" />
                              </svg>
                            </div>
                            {utilization !== null ? (
                              <>
                                <div className="mb-1 flex justify-between text-[11px] text-white/75">
                                  <span>{Math.round(utilization * 100)}% of limit used</span>
                                  <span className="num">{money(r.cc.availableCredit ?? 0, account.currency)} available</span>
                                </div>
                                <div className="h-1.5 overflow-hidden rounded-full bg-white/15" aria-hidden="true">
                                  <div
                                    className="h-full rounded-full transition-[width] duration-1000 ease-[var(--ease-out-expo)]"
                                    style={{
                                      width: `${utilization * 100}%`,
                                      background: utilization > 0.8 ? 'linear-gradient(90deg,#fb7185,#f43f5e)' : utilization > 0.5 ? 'linear-gradient(90deg,#fde68a,#f59e0b)' : 'linear-gradient(90deg,#6ee7b7,#34d399)',
                                    }}
                                  />
                                </div>
                              </>
                            ) : (
                              <p className="text-[11px] text-white/70">Set a credit limit in Edit to see utilization.</p>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-end justify-between gap-3 text-[11px] text-white/75">
                            <span>{r.allocated > 0 ? <>Allocated to goals <span className="num font-medium text-white">{money(r.allocated, account.currency)}</span></> : 'Available balance'}</span>
                            <ChevronDown size={16} className={`text-white/70 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Details drawer under the card — grid-rows animates its height. */}
                  <div className={`grid transition-[grid-template-rows] duration-500 ease-[var(--ease-out-expo)] ${isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                    <div className="overflow-hidden">
                      <div className="mx-3 mt-[-14px] rounded-b-[18px] border border-t-0 border-rule bg-raised/70 px-4 pb-3.5 pt-6 text-[12.5px]">
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                          {r.cc ? (
                            <>
                              <Fact label="Owed now" value={money(r.cc.owed, account.currency)} />
                              <Fact label="Credit limit" value={r.cc.creditLimit != null ? money(r.cc.creditLimit, account.currency) : 'Not set'} />
                              {r.cc.lastStatementDate && (
                                <Fact
                                  label="This cycle"
                                  value={`${money(r.cc.statementBalance ?? 0, account.currency)}${
                                    r.cc.statementBalance === 0 ? ' · paid' : r.cc.nextDueDate ? (r.cc.nextDueDate < today ? ` · overdue since ${shortDate(r.cc.nextDueDate, locale)}` : ` · due ${shortDate(r.cc.nextDueDate, locale)}`) : ''
                                  }`}
                                  tone={r.cc.statementBalance && r.cc.statementBalance > 0 && r.cc.nextDueDate && r.cc.nextDueDate < today ? 'over' : undefined}
                                />
                              )}
                              {r.cc.newSinceStatement > 0 && <Fact label="New since statement" value={money(r.cc.newSinceStatement, account.currency)} />}
                              {r.cc.creditBalance > 0 && <Fact label="Card credit" value={money(r.cc.creditBalance, account.currency)} tone="under" />}
                            </>
                          ) : (
                            <>
                              <Fact label="Balance" value={money(r.status.balance, account.currency)} tone={r.status.balance < 0 ? 'over' : undefined} />
                              <Fact label="Money in (lifetime)" value={money(r.status.totalIncome + r.status.transferIn, account.currency)} />
                              <Fact label="Money out (lifetime)" value={money(r.status.totalExpenses + r.status.transferOut, account.currency)} />
                              {r.allocated > 0 && <Fact label="Allocated to goals" value={money(r.allocated, account.currency)} />}
                            </>
                          )}
                        </dl>
                        <div className="mt-3">{actions(account, isOpen)}</div>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.length > CARD_LIMIT + 1 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              aria-expanded={showAll}
              aria-controls="wallet-cards"
              className="btn-glass press mt-3 w-full rounded-full py-2 text-[12.5px] text-muted"
            >
              {showAll ? 'Show fewer accounts' : `Show all ${rows.length} accounts`}
            </button>
          )}
          </>
        ) : (
          <div className="-mx-2 mt-4 max-h-[460px] overflow-y-auto">
            <SortableList ids={rows.map((r) => r.status.account.id)} onReorder={handleReorder}>
              {rows.map((r, i) => (
                <SortableRow key={r.status.account.id} id={r.status.account.id}>
                  {(handle) => (
                    <div className="stagger-in group flex items-center gap-3 rounded-2xl px-2 py-2.5 hover:bg-raised/40" style={{ ['--i' as string]: i }}>
                      <DragHandle {...handle} />
                      <IconBadge icon={accountIcon(r.status.account)} color={r.status.account.color} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium text-ink" title={r.status.account.name}>{r.status.account.name}</span>
                        <span className="block text-[11.5px] text-faint">
                          {accountTypeMeta(r.status.account.type).label}
                          {r.cc?.availableCredit != null && <> · {money(r.cc.availableCredit, r.status.account.currency)} available</>}
                          {!r.cc && r.allocated > 0 && <> · {money(r.allocated, r.status.account.currency)} to goals</>}
                        </span>
                      </span>
                      <span className={`num text-[14px] font-semibold ${(r.cc ? r.cc.owed > 0 : r.status.balance < 0) ? 'text-over' : 'text-ink'}`}>
                        {r.cc && r.cc.owed === 0 && r.cc.creditBalance > 0
                          ? `${money(r.cc.creditBalance, r.status.account.currency)} credit`
                          : money(r.cc ? r.cc.owed : r.status.balance, r.status.account.currency)}
                      </span>
                      <button type="button" onClick={() => setReconciling({ accountId: r.status.account.id })} aria-label={`Reconcile ${r.status.account.name}`} title="Compare with a statement" className="reveal p-2 -m-1 text-faint hover:text-brand">
                        <Scale size={13} aria-hidden="true" />
                      </button>
                      <button type="button" onClick={() => setEditing(r.status.account)} aria-label={`Edit ${r.status.account.name}`} className="reveal p-2 -m-1 text-faint hover:text-brand">
                        <Pencil size={13} aria-hidden="true" />
                      </button>
                      <button type="button" onClick={() => void remove(r.status.account.name, r.status.account.id)} aria-label={`Delete ${r.status.account.name}`} className="reveal p-2 -m-1 text-faint hover:text-over">
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </SortableRow>
              ))}
            </SortableList>
          </div>
        )}

        {rows.length > 0 && (
          <button
            type="button"
            onClick={() => dispatchCommand({ type: 'add', kind: 'account' })}
            className="btn-glass press mt-4 inline-flex items-center justify-center gap-1.5 self-start rounded-full px-3.5 py-1.5 text-[12px]"
          >
            <Plus size={13} aria-hidden="true" /> New account
          </button>
        )}
      </SpatialCard>

      {reconciling && (
        <Suspense fallback={null}>
          <ReconcileModal accountId={reconciling.accountId} hideBalances={!!hideBalances} onClose={() => setReconciling(null)} onSaved={onChanged} />
        </Suspense>
      )}

      {editing &&
        (() => {
          const status = statuses.find((s) => s.account.id === editing.id);
          if (!status) return null;
          const hasHistory = status.totalIncome > 0 || status.totalExpenses > 0 || status.transferIn > 0 || status.transferOut > 0;
          return (
            <EditNameColorModal
              title="Edit account"
              initialName={editing.name}
              initialColor={editing.color}
              currencyField={{ value: editing.currency, locked: hasHistory }}
              typeField={{ value: editing.type }}
              iconField={{ value: editing.icon ?? '', defaultFor: (t) => ACCOUNT_TYPE_ICON_KEY[t] }}
              accountAmounts={{
                initialAmount: editing.initialAmount,
                creditLimit: editing.creditLimit,
                statementDay: editing.statementDay,
                paymentDueDay: editing.paymentDueDay,
                currentBalance: status.balance,
              }}
              onClose={() => setEditing(null)}
              onSave={async ({ name, color, currency, type, icon, initialAmount, creditLimit, statementDay, paymentDueDay }) => {
                // An icon equal to the type's own is stored as "no custom icon", so changing the type later still updates it.
                const customIcon = icon && icon !== ACCOUNT_TYPE_ICON_KEY[type] ? icon : null;
                await updateAccount(editing.id, { name, color, currency, type, icon: customIcon, initialAmount, creditLimit, statementDay, paymentDueDay });
                onChanged();
              }}
            />
          );
        })()}
    </>
  );
}

function Fact({ label, value, tone }: { label: string; value: ReactNode; tone?: 'over' | 'under' }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] uppercase tracking-[0.12em] text-faint">{label}</dt>
      <dd className={`num truncate font-medium ${tone === 'over' ? 'text-over' : tone === 'under' ? 'text-under' : 'text-ink'}`}>{value}</dd>
    </div>
  );
}

/** The account's own icon if one was picked, else its type's. */
function AccountGlyph({ account }: { account: Account }) {
  const Icon = accountIcon(account);
  return <Icon size={16} strokeWidth={1.9} aria-hidden="true" />;
}
