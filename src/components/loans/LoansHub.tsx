import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import type { Loan, LoanStatus } from '../../types';
import { isOpenStatus, LOAN_STATUS_LABELS, owedByCurrency, summarizeLoans, type LoanSummary } from '../../lib/loans';
import { todayISO } from '../../lib/money';
import { Sheet } from '../Sheet';
import { LoansPanel, byUrgency } from './LoansPanel';
import { LoanFormSheet } from './LoanFormSheet';
import { LogPaymentSheet } from './LogPaymentSheet';
import { dateLabel, FIELD, LoanIcon, makeMoney, type LoanUIData } from './shared';
import type { DetailTab } from './LoanDetailSheet';

const LoanDetailSheet = lazy(() => import('./LoanDetailSheet'));

export type LoanRequest =
  | { type: 'new' }
  | { type: 'pay'; loanId?: string; dueDate?: string }
  | { type: 'open'; loanId: string; tab?: DetailTab }
  | { type: 'all' };

type Mode =
  | { kind: 'none' }
  | { kind: 'new'; attachAccountId?: string }
  | { kind: 'edit'; loan: Loan }
  | { kind: 'pay'; loanId: string | null; dueDate?: string; editingId?: string }
  | { kind: 'all' };

/**
 * The Loans card plus every loan sheet. Detail stays open underneath the
 * payment and edit sheets, so finishing one returns you to the loan.
 */
export function LoansHub({
  data,
  hideBalances,
  defaultCurrency,
  onChanged,
  request,
  onToast,
}: {
  data: LoanUIData;
  hideBalances: boolean;
  defaultCurrency: string;
  onChanged: () => void;
  request: { req: LoanRequest; n: number } | null;
  onToast?: (text: string) => void;
}) {
  const locale = data.settings.locale;
  const money = useMemo(() => makeMoney(locale, hideBalances), [locale, hideBalances]);
  const today = todayISO();
  const summaries = useMemo(() => summarizeLoans(data, today, money), [data, today, money]);
  const [mode, setMode] = useState<Mode>({ kind: 'none' });
  const [detail, setDetail] = useState<{ loanId: string; tab: DetailTab; n: number } | null>(null);

  const linked = new Set(data.loans.filter((l) => !l.deleted).map((l) => l.accountId));
  const unlinked = data.accounts.filter((a) => !a.deleted && a.type === 'loan' && !linked.has(a.id));

  useEffect(() => {
    if (!request) return;
    const r = request.req;
    if (r.type === 'new') setMode({ kind: 'new' });
    else if (r.type === 'pay') setMode({ kind: 'pay', loanId: r.loanId ?? [...summaries].filter((s) => isOpenStatus(s.loan.status)).sort(byUrgency)[0]?.loan.id ?? null, dueDate: r.dueDate });
    else if (r.type === 'open') setDetail({ loanId: r.loanId, tab: r.tab ?? 'overview', n: Date.now() });
    else setMode({ kind: 'all' });
    // Only react to a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.n]);

  const open = (loanId: string, tab: DetailTab = 'overview') => setDetail({ loanId, tab, n: Date.now() });
  const detailSummary = detail ? summaries.find((s) => s.loan.id === detail.loanId) : null;

  async function exportPdf(loanId: string) {
    const s = summaries.find((x) => x.loan.id === loanId);
    if (!s) return;
    const { exportLoanStatement } = await import('../../lib/loanPdf');
    await exportLoanStatement(s, data, { locale, hidden: hideBalances });
  }

  return (
    <>
      <LoansPanel
        summaries={summaries}
        unlinked={unlinked}
        locale={locale}
        money={money}
        onNew={() => setMode({ kind: 'new' })}
        onOpen={(id) => open(id)}
        onPay={(id, due) => setMode({ kind: 'pay', loanId: id, dueDate: due })}
        onViewAll={() => setMode({ kind: 'all' })}
        onAttach={(accountId) => setMode({ kind: 'new', attachAccountId: accountId })}
      />

      {detailSummary && (
        <Suspense fallback={null}>
          <LoanDetailSheet
            key={detail!.n}
            summary={detailSummary}
            summaries={summaries}
            data={data}
            locale={locale}
            hidden={hideBalances}
            money={money}
            initialTab={detail!.tab}
            onClose={() => setDetail(null)}
            onPay={(id, due) => setMode({ kind: 'pay', loanId: id, dueDate: due })}
            onEditPayment={(id, transferId) => setMode({ kind: 'pay', loanId: id, editingId: transferId })}
            onEdit={(loan) => setMode({ kind: 'edit', loan })}
            onExportPdf={(id) => void exportPdf(id)}
            onChanged={onChanged}
          />
        </Suspense>
      )}

      {mode.kind === 'all' && (
        <AllLoansSheet
          summaries={summaries}
          locale={locale}
          money={money}
          hidden={hideBalances}
          onClose={() => setMode({ kind: 'none' })}
          onOpen={(id) => open(id)}
          onNew={() => setMode({ kind: 'new' })}
        />
      )}
      {(mode.kind === 'new' || mode.kind === 'edit') && (
        <LoanFormSheet
          data={data}
          editing={mode.kind === 'edit' ? mode.loan : null}
          attachAccountId={mode.kind === 'new' ? mode.attachAccountId : null}
          defaultCurrency={defaultCurrency}
          onClose={() => setMode({ kind: 'none' })}
          onSaved={(id) => {
            onChanged();
            if (mode.kind === 'new') {
              onToast?.('Loan added.');
              open(id);
            }
          }}
        />
      )}
      {mode.kind === 'pay' && (
        <LogPaymentSheet
          data={data}
          summaries={summaries}
          loanId={mode.loanId}
          dueDate={mode.dueDate}
          editingId={mode.editingId}
          money={(c, cur) => makeMoney(locale, false)(c, cur)}
          locale={locale}
          onClose={() => setMode({ kind: 'none' })}
          onSaved={(r) => {
            onChanged();
            onToast?.(r === 'already-logged' ? 'That payment was already logged, so nothing was added.' : r === 'updated' ? 'Payment updated.' : 'Payment logged.');
          }}
        />
      )}
    </>
  );
}

const GROUPS: Array<{ title: string; match: (s: LoanStatus) => boolean }> = [
  { title: 'Active', match: (s) => isOpenStatus(s) },
  { title: 'Paid off', match: (s) => s === 'paid_off' },
  { title: 'Refinanced', match: (s) => s === 'refinanced' },
  { title: 'Archived', match: (s) => s === 'archived' },
];

/** Every loan, grouped by status, with per-currency totals and an optional converted estimate. */
function AllLoansSheet({
  summaries,
  locale,
  money,
  hidden,
  onClose,
  onOpen,
  onNew,
}: {
  summaries: LoanSummary[];
  locale: string;
  money: (c: number, currency: string) => string;
  hidden: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const [query, setQuery] = useState('');
  const totals = owedByCurrency(summaries.filter((s) => isOpenStatus(s.loan.status)));
  const [target, setTarget] = useState(totals[0]?.currency ?? 'USD');
  const [rate, setRate] = useState('');
  const [rateDate, setRateDate] = useState(todayISO());
  const q = query.trim().toLowerCase();
  const list = summaries.filter((s) => !q || [s.account.name, s.loan.lender, s.currency].some((v) => v.toLowerCase().includes(q)));
  const others = totals.filter((t) => t.currency !== target);
  const r = Number(rate);
  const converted = others.length === 1 && rate.trim() && Number.isFinite(r) && r > 0 ? (totals.find((t) => t.currency === target)?.amount ?? 0) + Math.round(others[0].amount * r) : null;

  return (
    <Sheet onClose={onClose} ariaLabel="All loans" variant="sheet" surfaceClassName="flex w-full max-w-2xl flex-col max-h-[92dvh]">
      {(close) => (
        <>
          <div className="flex items-start justify-between gap-3 px-6 pb-2 pt-5">
            <div>
              <h2 className="text-[17px] font-semibold text-ink">All loans</h2>
              <p className="mt-1 flex flex-wrap gap-x-3 text-[12.5px] text-muted">
                {totals.length ? totals.map((t) => <span key={t.currency}>{money(t.amount, t.currency)} owed in {t.currency}</span>) : 'Nothing owed on active loans.'}
              </p>
            </div>
            <button type="button" onClick={close} className="rounded-full p-2 text-faint hover:text-ink" aria-label="Close">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-5">
            <input className={`${FIELD} text-[13.5px]`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search loans" aria-label="Search loans" />
            {GROUPS.map((g) => {
              const rows = list.filter((s) => g.match(s.loan.status));
              if (!rows.length) return null;
              return (
                <div key={g.title}>
                  <h3 className="eyebrow mb-1.5">{g.title}</h3>
                  <ul className="space-y-1">
                    {rows.map((s) => (
                      <li key={s.loan.id}>
                        <button
                          type="button"
                          onClick={() => {
                            onOpen(s.loan.id);
                            close();
                          }}
                          className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-raised/40"
                        >
                          <LoanIcon account={s.account} loan={s.loan} size={36} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13.5px] font-medium text-ink">{s.account.name}</span>
                            <span className="block truncate text-[11.5px] text-faint">
                              {[s.loan.lender, s.rate != null ? `${s.rate}%` : null, LOAN_STATUS_LABELS[s.loan.status], s.next ? `next ${dateLabel(s.next.effectiveDate, locale)}` : null].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          <span className="num shrink-0 text-[13px] text-ink">{money(Math.max(0, s.outstanding), s.currency)}</span>
                          <ChevronRight size={15} className="shrink-0 text-faint" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {list.length === 0 && <p className="py-6 text-center text-[13px] text-faint">{summaries.length ? 'No loans match.' : 'No loans yet.'}</p>}

            {totals.length === 2 && (
              <div className="rounded-2xl border border-rule p-4">
                <h3 className="text-[13px] font-medium text-ink">Combined estimate</h3>
                <p className="mt-0.5 text-[11.5px] text-faint">Totals in different currencies are never added automatically. Enter a rate to see a rough combined figure; it isn’t saved.</p>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select className={`${FIELD} text-[13.5px]`} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Show in">
                    {totals.map((t) => (
                      <option key={t.currency} value={t.currency}>
                        In {t.currency}
                      </option>
                    ))}
                  </select>
                  <input className={`${FIELD} num text-[13.5px]`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={`${target} per 1 ${others[0]?.currency ?? ''}`} aria-label="Exchange rate" />
                  <input type="date" className={`${FIELD} text-[13.5px]`} value={rateDate} onChange={(e) => setRateDate(e.target.value)} aria-label="Rate date" />
                </div>
                {converted != null && (
                  <p className="mt-2 text-[12.5px] text-muted">
                    About <span className="num font-medium text-ink">{hidden ? '••••' : money(converted, target)}</span> at {r} {target} per {others[0].currency}, as of {dateLabel(rateDate, locale, true)}. Estimate only.
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="flex justify-end border-t border-rule px-6 py-4">
            <button type="button" onClick={onNew} className="press rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta shadow-card">
              New loan
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
