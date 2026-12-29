import { useState } from 'react';
import { Link2, TrendingUp, Unlink } from 'lucide-react';
import { ACTIVITY_LABELS, investmentLinkId } from '../../lib/investments';
import { linkId } from '../../lib/accounting';
import { deleteActivity } from '../../lib/investmentStore';
import { dispatchCommand } from '../../lib/commands';
import { LinkInvestmentsSheet } from './LinkInvestmentsSheet';
import { LogInvestmentSheet } from './LogInvestmentSheet';
import { makeMoney, SMALL, type InvestUIData } from './shared';

/**
 * Inside a transaction's details: which investment it belongs to, if any,
 * with "Link to investment", "Edit" and "Unlink". Linking never changes the
 * transaction itself. A transaction created by Investments is edited there.
 */
export function InvestmentLinkSection({ data, table, id, onChanged }: { data: InvestUIData; table: 'expenses' | 'transfers' | 'incomes'; id: string; onChanged?: () => void }) {
  const [mode, setMode] = useState<'none' | 'link' | 'edit'>('none');
  const [error, setError] = useState<string | null>(null);
  const money = makeMoney(data.settings.locale, false);
  const platforms = data.investmentPlatforms.filter((p) => !p.deleted);
  if (!platforms.length) return null;
  const live = data.investmentActivities.filter((a) => !a.deleted);
  const linked = live.find((a) => a.id === investmentLinkId(table, id));
  const managed = live.find((a) => a.managed && ((a.txTable === table && a.txId === id) || (table === 'expenses' && a.feeTxId === id)));
  const onLoan = data.loanEvents?.some((e) => e.id === linkId(table === 'incomes' ? 'expenses' : table, id) && !e.deleted);
  if (onLoan && !linked && !managed) return null;
  const platformName = (pid: string) => platforms.find((p) => p.id === pid)?.name ?? 'a platform';

  async function unlink(activityId: string) {
    setError(null);
    try {
      await deleteActivity(activityId);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }

  return (
    <div className="rounded-xl border border-rule p-3 text-[12.5px]" aria-label="Investment link">
      {managed ? (
        <div className="flex items-start gap-2">
          <TrendingUp size={14} className="mt-0.5 shrink-0 text-under" aria-hidden="true" />
          <span className="flex-1">
            <span className="block font-medium text-ink">Created by Investments</span>
            <span className="block text-faint">
              {managed.feeTxId === id ? 'Fee on' : ACTIVITY_LABELS[managed.kind]} · {platformName(managed.platformId)} · {money(managed.amount, managed.currency)}. Change it in Investments so both stay in step.
            </span>
          </span>
          <button type="button" className={SMALL} onClick={() => dispatchCommand({ type: 'investment', action: 'open', platformId: managed.platformId })}>
            Open
          </button>
        </div>
      ) : linked ? (
        <div className="space-y-2">
          <div className="flex items-start gap-2">
            <Link2 size={14} className="mt-0.5 shrink-0 text-under" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-medium text-ink">Linked to {platformName(linked.platformId)}</span>
              <span className="block text-faint">
                {ACTIVITY_LABELS[linked.kind]} · {money(linked.amount, linked.currency)} · {linked.reclassify ? 'counted as investing, not spending' : 'still counted as it was'}. Balances unchanged.
              </span>
            </span>
          </div>
          <div className="flex gap-2">
            <button type="button" className={SMALL} onClick={() => setMode('edit')}>
              Edit link
            </button>
            <button type="button" className={SMALL} onClick={() => void unlink(linked.id)}>
              <Unlink size={13} aria-hidden="true" /> Unlink
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="flex-1 text-faint">Was this money put into an investment?</span>
          <button type="button" className={SMALL} onClick={() => setMode('link')} disabled={!platforms.some((p) => p.status === 'active')}>
            <Link2 size={13} aria-hidden="true" /> Link to investment
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-over">
          {error}
        </p>
      )}
      {mode === 'link' && (
        <LinkInvestmentsSheet
          data={data}
          preselect={[`${table}:${id}`]}
          money={money}
          locale={data.settings.locale}
          onClose={() => setMode('none')}
          onLinked={() => onChanged?.()}
        />
      )}
      {mode === 'edit' && linked && (
        <LogInvestmentSheet data={data} request={{ editingId: linked.id }} money={money} defaultCurrency={linked.currency} onClose={() => setMode('none')} onSaved={() => onChanged?.()} />
      )}
    </div>
  );
}
