import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import type { InvestmentPlatform, ISODate, ISOMonth } from '../../types';
import { investmentOverview, investmentTypeList, liveActivities } from '../../lib/investments';
import { distinctAssetCount } from '../../lib/investmentAssets';
import { todayISO } from '../../lib/money';
import { InvestmentsPanel } from './InvestmentsPanel';
import { LogInvestmentSheet, type LogRequest } from './LogInvestmentSheet';
import { PlatformFormSheet, type PlatformFocus } from './PlatformFormSheet';
import { LinkInvestmentsSheet } from './LinkInvestmentsSheet';
import { makeMoney, type InvestUIData } from './shared';
import type { InvestTab } from './InvestmentDetailSheet';

const InvestmentDetailSheet = lazy(() => import('./InvestmentDetailSheet'));

export type InvestmentRequest =
  | { type: 'log'; platformId?: string; entryId?: string; dueDate?: ISODate }
  | { type: 'historical'; platformId?: string }
  | { type: 'withdraw'; platformId?: string }
  | { type: 'link'; platformId?: string }
  | { type: 'platform' }
  | { type: 'open'; platformId?: string; tab?: InvestTab };

type Mode =
  | { kind: 'none' }
  | { kind: 'log'; req: LogRequest; n: number }
  | { kind: 'platform'; editing: InvestmentPlatform | null; focus?: PlatformFocus }
  | { kind: 'link'; platformId?: string; preselect?: string[] };

/**
 * The Investments card plus every investment sheet. The detail view stays
 * open underneath the forms, so finishing one returns you to it.
 */
export function InvestmentsHub({
  data,
  month,
  hideBalances,
  defaultCurrency,
  onChanged,
  request,
  onToast,
}: {
  data: InvestUIData;
  month: ISOMonth;
  hideBalances: boolean;
  defaultCurrency: string;
  onChanged: () => void;
  request: { req: InvestmentRequest; n: number } | null;
  onToast?: (text: string) => void;
}) {
  const locale = data.settings.locale;
  const money = useMemo(() => makeMoney(locale, hideBalances), [locale, hideBalances]);
  const today = todayISO();
  const overview = useMemo(() => investmentOverview(data, today, month), [data, today, month]);
  const types = useMemo(() => investmentTypeList(data.investmentTypes), [data.investmentTypes]);
  const activities = useMemo(() => liveActivities(data), [data]);
  const assetCount = useMemo(() => distinctAssetCount(activities, data.investmentAssets), [activities, data.investmentAssets]);
  const [mode, setMode] = useState<Mode>({ kind: 'none' });
  const [detail, setDetail] = useState<{ tab: InvestTab; platformId?: string; n: number } | null>(null);
  const [linked, setLinked] = useState<{ batch: string; count: number } | null>(null);

  const open = (tab: InvestTab = 'overview', platformId?: string) => setDetail({ tab, platformId, n: Date.now() });
  const log = (req: LogRequest) => setMode({ kind: 'log', req, n: Date.now() });

  useEffect(() => {
    if (!request) return;
    const r = request.req;
    if (r.type === 'log') log({ platformId: r.platformId, entryId: r.entryId, dueDate: r.dueDate });
    else if (r.type === 'historical') log({ historical: true, platformId: r.platformId });
    else if (r.type === 'withdraw') log({ kind: 'withdrawal', platformId: r.platformId });
    else if (r.type === 'link') setMode({ kind: 'link', platformId: r.platformId });
    else if (r.type === 'platform') setMode({ kind: 'platform', editing: null });
    else open(r.tab ?? (r.platformId ? 'platforms' : 'overview'), r.platformId);
    // Only react to a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.n]);

  async function exportPdf(platformId: string | null, from: ISODate | '', to: ISODate | '') {
    const { exportInvestmentStatement } = await import('../../lib/investmentPdf');
    await exportInvestmentStatement(data, { platformId, from, to, locale, hidden: hideBalances });
  }

  return (
    <>
      <InvestmentsPanel
        overview={overview}
        activities={activities}
        types={types}
        month={month}
        locale={locale}
        money={money}
        hidden={hideBalances}
        onLog={() => log({})}
        onOpen={() => open()}
        onOpenPlatform={(id) => open('activity', id)}
        onAddPlatform={() => setMode({ kind: 'platform', editing: null })}
        onLink={() => setMode({ kind: 'link' })}
        assetCount={assetCount}
        assets={data.investmentAssets}
      />

      {detail && (
        <Suspense fallback={null}>
          <InvestmentDetailSheet
            key={detail.n}
            data={data}
            overview={overview}
            money={money}
            locale={locale}
            hidden={hideBalances}
            initialTab={detail.tab}
            platformId={detail.platformId}
            linked={linked}
            onClose={() => setDetail(null)}
            onLog={log}
            onAddPlatform={() => setMode({ kind: 'platform', editing: null })}
            onEditPlatform={(p, focus) => setMode({ kind: 'platform', editing: p, focus })}
            onToast={onToast}
            onLink={(platformId) => setMode({ kind: 'link', platformId })}
            onExportPdf={(p, f, t) => void exportPdf(p, f, t)}
            onChanged={onChanged}
            onDismissLinked={() => setLinked(null)}
          />
        </Suspense>
      )}

      {mode.kind === 'log' && (
        <LogInvestmentSheet
          key={mode.n}
          data={data}
          request={mode.req}
          money={money}
          defaultCurrency={defaultCurrency}
          onClose={() => setMode({ kind: 'none' })}
          onSaved={(msg) => {
            onChanged();
            onToast?.(msg);
          }}
        />
      )}
      {mode.kind === 'platform' && (
        <PlatformFormSheet
          data={data}
          editing={mode.editing}
          focus={mode.focus}
          defaultCurrency={defaultCurrency}
          onClose={() => setMode({ kind: 'none' })}
          onSaved={() => {
            onChanged();
            onToast?.(mode.editing ? 'Platform saved.' : 'Platform added.');
          }}
        />
      )}
      {mode.kind === 'link' && (
        <LinkInvestmentsSheet
          data={data}
          platformId={mode.platformId}
          preselect={mode.preselect}
          money={money}
          locale={locale}
          onClose={() => setMode({ kind: 'none' })}
          onLinked={(batch, count, platformId) => {
            setLinked({ batch, count });
            onChanged();
            open('activity', platformId);
          }}
        />
      )}
    </>
  );
}
