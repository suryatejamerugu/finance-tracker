import { useMemo, useState } from 'react';
import { Link2, Unlink } from 'lucide-react';
import { paymentParts, linkId } from '../../lib/accounting';
import { summarizeLoans } from '../../lib/loans';
import { removePastPayment, unlinkExpense } from '../../lib/loanStore';
import { todayISO } from '../../lib/money';
import { LinkOneDialog } from './PastPayments';
import { makeMoney, SMALL, type LoanUIData } from './shared';

/**
 * Inside a transaction's own details: which loan it is a payment on, if any,
 * with "Link to loan", "Edit link" and "Unlink". Linking never changes the
 * transaction; it only records it in the loan's history.
 */
export function LoanLinkSection({ data, table, id, onChanged }: { data: LoanUIData; table: 'expenses' | 'transfers'; id: string; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locale = data.settings.locale;
  const money = makeMoney(locale, false);
  const summaries = useMemo(() => summarizeLoans(data, todayISO(), money), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const tx = table === 'expenses' ? data.expenses.find((e) => e.id === id) : data.transfers.find((t) => t.id === id);
  if (!summaries.length || !tx) return null;
  const loanAccounts = new Set(data.accounts.filter((a) => a.type === 'loan').map((a) => a.id));
  if (table === 'transfers') {
    const t = tx as (typeof data.transfers)[number];
    if ((t.fromAccountId && loanAccounts.has(t.fromAccountId)) || (t.toAccountId && loanAccounts.has(t.toAccountId))) return null;
  }
  const legacy = table === 'expenses' ? ((tx as (typeof data.expenses)[number]).loanAccountId ?? null) : null;
  const ev = data.loanEvents.find((e) => e.id === linkId(table, id) && !e.deleted);
  const s = ev ? summaries.find((x) => x.loan.id === ev.loanId) : null;

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }

  return (
    <div className="rounded-xl border border-rule p-3 text-[12.5px]" aria-label="Loan link">
      {legacy ? (
        <div className="flex items-center gap-2">
          <Link2 size={14} className="shrink-0 text-brand" aria-hidden="true" />
          <span className="flex-1 text-muted">Counted as a payment on {data.accounts.find((a) => a.id === legacy)?.name ?? 'a loan'} (linked by an earlier version).</span>
          <button type="button" className={SMALL} onClick={() => void act(() => unlinkExpense(id))}>
            <Unlink size={13} aria-hidden="true" /> Unlink
          </button>
        </div>
      ) : ev && s ? (
        <div className="space-y-2">
          <div className="flex items-start gap-2">
            <Link2 size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-medium text-ink">Linked to {s.account.name}</span>
              <span className="block text-faint">
                {(() => {
                  const p = paymentParts(ev.amount ?? 0, ev.principal, ev.interest, ev.fees);
                  const m = (c: number) => money(c, s.currency);
                  const split = p.unallocated === 0 ? `principal ${m(p.principal ?? 0)}, interest ${m(p.interest ?? 0)}, fees ${m(p.fees ?? 0)}` : p.principal != null ? `principal ${m(p.principal)}, ${m(p.unallocated)} not assigned` : 'split not known';
                  return `${m(ev.amount ?? 0)} credited · ${split} · ${ev.reflected === 'balance' ? 'lowered the balance' : 'in the opening balance'}`;
                })()}
              </span>
            </span>
          </div>
          <div className="flex gap-2">
            <button type="button" className={SMALL} onClick={() => setOpen(true)}>
              Edit link
            </button>
            <button type="button" className={SMALL} onClick={() => void act(() => removePastPayment(ev.id))}>
              <Unlink size={13} aria-hidden="true" /> Unlink
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="flex-1 text-faint">Was this a payment on one of your loans?</span>
          <button type="button" className={SMALL} onClick={() => setOpen(true)}>
            <Link2 size={13} aria-hidden="true" /> Link to loan
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-over">
          {error}
        </p>
      )}
      {open && <LinkOneDialog summaries={summaries} data={data} money={money} txTable={table} txId={id} loanId={ev?.loanId} locale={locale} onClose={() => setOpen(false)} onSaved={() => onChanged?.()} />}
    </div>
  );
}
