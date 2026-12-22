import { useEffect, useState } from 'react';
import { PieChart as PieChartIcon } from 'lucide-react';
import type { Settings } from '../types';
import { formatBig, formatMoney, HIDDEN_AMOUNT } from '../lib/money';
import type { SpendingBreakdown } from '../lib/selectors';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';

/**
 * This month's spending by category as a hand-drawn SVG donut. Arcs are
 * GROSS spending per category (lib/selectors.spendingBreakdown), so every
 * share is a share of the same total and they add up to 100%. Refunds and
 * other credits are listed once underneath, and gross minus credits is the
 * net figure the Spending tile shows, so the two never disagree.
 * The small gaps between slices are taken only from slices large enough to
 * spare them, so no slice is visually misrepresented.
 */
export function SpendDonut({
  breakdown,
  currency,
  settings,
  hideBalances,
}: {
  breakdown: SpendingBreakdown;
  /** The dashboard's current currency lens — slices are already scoped to it. */
  currency: string;
  settings: Settings;
  hideBalances?: boolean;
}) {
  const { locale } = settings;
  const [active, setActive] = useState<number | null>(null);
  const [drawn, setDrawn] = useState(false);
  const slices = breakdown.slices;
  const sum = breakdown.gross;

  useEffect(() => {
    const t = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(t);
  }, []);

  const money = (c: number) => (hideBalances ? HIDDEN_AMOUNT : formatBig(c, currency, locale));
  const exact = (c: number) => (hideBalances ? HIDDEN_AMOUNT : formatMoney(c, { currency, locale }));
  const SIZE = 200;
  const R = 78;
  let cursor = 0;
  const arcs = slices.map((s, i) => {
    const share = sum > 0 ? s.value / sum : 0;
    const len = share * 100;
    const gap = slices.length > 1 && len > 2 ? 0.7 : 0;
    const arc = { ...s, i, share, start: cursor, len: Math.max(0, len - gap) };
    cursor += len;
    return arc;
  });
  const focus = active !== null ? arcs[active] : null;

  return (
    <SpatialCard aria-labelledby="breakdown-title" className="flex h-full flex-col p-5 sm:p-6">
      <CardHeader
        id="breakdown-title"
        eyebrow="This month"
        title="Spending breakdown"
        action={slices.length > 0 ? <span className="text-[11.5px] text-faint">{slices.length} {slices.length === 1 ? 'category' : 'categories'}</span> : undefined}
      />
      {slices.length === 0 ? (
        <EmptyState icon={<PieChartIcon size={18} />}>No spending this month.</EmptyState>
      ) : (
        <div className="mt-4 flex flex-1 flex-col items-center gap-5 sm:flex-row sm:items-center lg:flex-col xl:flex-row">
          <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
            <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} className="-rotate-90 overflow-visible" role="img" aria-label="Spending by category">
              <defs>
                <filter id="donut-glow" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="6" />
                </filter>
              </defs>
              <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke="var(--color-rule)" strokeWidth={18} />
              {focus && (
                <circle
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={R}
                  fill="none"
                  stroke={focus.color}
                  strokeWidth={22}
                  pathLength={100}
                  strokeDasharray={`${focus.len} ${100 - focus.len}`}
                  strokeDashoffset={-focus.start}
                  filter="url(#donut-glow)"
                  opacity={0.6}
                />
              )}
              {arcs.map((a) => {
                const dim = active !== null && active !== a.i;
                return (
                  <circle
                    key={a.id}
                    cx={SIZE / 2}
                    cy={SIZE / 2}
                    r={R}
                    fill="none"
                    stroke={a.color}
                    strokeWidth={active === a.i ? 24 : 18}
                    strokeLinecap="butt"
                    pathLength={100}
                    strokeDasharray={`${drawn ? a.len : 0} ${100 - (drawn ? a.len : 0)}`}
                    strokeDashoffset={-a.start}
                    opacity={dim ? 0.28 : 1}
                    onMouseEnter={() => setActive(a.i)}
                    onMouseLeave={() => setActive(null)}
                    style={{
                      cursor: 'pointer',
                      transition: `stroke-dasharray 1s var(--ease-out-expo) ${a.i * 70}ms, stroke-width 0.3s var(--ease-out-quint), opacity 0.3s ease`,
                    }}
                  >
                    <title>{`${a.name}: ${exact(a.value)} (${pctLabel(a.share)})`}</title>
                  </circle>
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center" aria-live="polite">
              <span className="max-w-[120px] truncate text-[11px] text-faint">{focus ? focus.name : breakdown.credits > 0 ? 'gross spending' : 'spent'}</span>
              <span className="figure mt-1 text-[22px] text-ink">{focus ? money(focus.value) : money(breakdown.gross)}</span>
              {focus && <span className="mt-1 text-[11.5px] font-medium" style={{ color: focus.color }}>{pctLabel(focus.share)}</span>}
            </div>
          </div>

          <div className="w-full min-w-0 flex-1">
          <ul className="space-y-1">
            {arcs.slice(0, LEGEND_ROWS).map((a) => (
              <li
                key={a.id}
                onMouseEnter={() => setActive(a.i)}
                onMouseLeave={() => setActive(null)}
                className={`rounded-xl px-2.5 py-1.5 transition-colors duration-200 ${active === a.i ? 'bg-raised/60' : ''}`}
              >
                <div className="flex items-center gap-2 text-[12.5px]">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: a.color, boxShadow: `0 0 8px ${a.color}` }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-muted" title={a.name}>{a.name}</span>
                  <span className="num w-9 text-right text-[11.5px] text-faint">{pctLabel(a.share)}</span>
                  <span className="num w-[86px] text-right font-medium text-ink">{money(a.value)}</span>
                </div>
                <div className="ml-4 mt-1 h-[3px] overflow-hidden rounded-full bg-rule" aria-hidden="true">
                  <div
                    className="h-full rounded-full transition-[width] duration-1000 ease-[var(--ease-out-expo)]"
                    style={{ width: drawn ? `${a.share * 100}%` : '0%', background: a.color, transitionDelay: `${a.i * 70}ms` }}
                  />
                </div>
              </li>
            ))}
          </ul>
          {arcs.length > LEGEND_ROWS && (
            <p className="mt-1 px-2.5 text-[11.5px] text-faint">
              {arcs.length - LEGEND_ROWS} more {arcs.length - LEGEND_ROWS === 1 ? 'category' : 'categories'}:{' '}
              <span className="num">{money(arcs.slice(LEGEND_ROWS).reduce((t, a) => t + a.value, 0))}</span>
            </p>
          )}
          <dl className="mt-3 space-y-1 border-t border-rule px-2.5 pt-2.5 text-[12px]">
            {breakdown.credits > 0 && (
              <>
                <div className="flex justify-between gap-3 text-faint">
                  <dt>Gross spending</dt>
                  <dd className="num">{exact(breakdown.gross)}</dd>
                </div>
                <div className="flex justify-between gap-3 text-faint">
                  <dt>Refunds and credits</dt>
                  <dd className="num text-under">{hideBalances ? HIDDEN_AMOUNT : `−${formatMoney(breakdown.credits, { currency, locale })}`}</dd>
                </div>
              </>
            )}
            <div className="flex justify-between gap-3 font-medium text-muted">
              <dt>Net spending</dt>
              <dd className="num text-ink">{exact(breakdown.net)}</dd>
            </div>
          </dl>
          </div>
        </div>
      )}
    </SpatialCard>
  );
}

const LEGEND_ROWS = 8;

/** Whole percentages, except that a real but small share reads "<1%" rather than "0%". */
function pctLabel(share: number): string {
  const p = Math.round(share * 100);
  return p === 0 && share > 0 ? '<1%' : `${p}%`;
}
