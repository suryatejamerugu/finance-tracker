import { useEffect, useState } from 'react';
import { PieChart as PieChartIcon } from 'lucide-react';
import type { Settings } from '../types';
import { formatBig, HIDDEN_AMOUNT } from '../lib/money';
import { CardHeader, EmptyState, SpatialCard } from './ui/SpatialCard';

/**
 * This month's spending by category as a hand-drawn SVG donut: each arc
 * sweeps in on mount, hovering an arc or its legend row lifts that slice and
 * dims the rest, and the center reads out the highlighted slice (or the
 * total). Arc lengths are exact shares of the total — the small gaps between
 * slices are taken only from slices large enough to spare them, so no slice
 * is visually misrepresented.
 */
export function SpendDonut({
  slices,
  total,
  currency,
  settings,
  hideBalances,
}: {
  slices: Array<{ name: string; value: number; color: string }>;
  total: number;
  /** The dashboard's current currency lens — slices are already scoped to it. */
  currency: string;
  settings: Settings;
  hideBalances?: boolean;
}) {
  const { locale } = settings;
  const [active, setActive] = useState<number | null>(null);
  const [drawn, setDrawn] = useState(false);
  const sum = slices.reduce((t, s) => t + s.value, 0);

  useEffect(() => {
    const t = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(t);
  }, []);

  const money = (c: number) => (hideBalances ? HIDDEN_AMOUNT : formatBig(c, currency, locale));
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
        action={slices.length > 0 ? <span className="text-[11.5px] text-faint">{slices.length} categories</span> : undefined}
      />
      {slices.length === 0 ? (
        <EmptyState icon={<PieChartIcon size={18} />}>No spending logged this month.</EmptyState>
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
                    key={a.name}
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
                    <title>{`${a.name}: ${hideBalances ? HIDDEN_AMOUNT : formatBig(a.value * 100, currency, locale)} (${Math.round(a.share * 100)}%)`}</title>
                  </circle>
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center" aria-live="polite">
              <span className="max-w-[120px] truncate text-[11px] text-faint">{focus ? focus.name : 'spent'}</span>
              <span className="figure mt-1 text-[22px] text-ink">{focus ? money(focus.value * 100) : money(total)}</span>
              {focus && <span className="mt-1 text-[11.5px] font-medium" style={{ color: focus.color }}>{Math.round(focus.share * 100)}%</span>}
            </div>
          </div>

          <ul className="w-full min-w-0 flex-1 space-y-1">
            {arcs.slice(0, 8).map((a) => (
              <li
                key={a.name}
                onMouseEnter={() => setActive(a.i)}
                onMouseLeave={() => setActive(null)}
                className={`rounded-xl px-2.5 py-1.5 transition-colors duration-200 ${active === a.i ? 'bg-raised/60' : ''}`}
              >
                <div className="flex items-center gap-2 text-[12.5px]">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: a.color, boxShadow: `0 0 8px ${a.color}` }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-muted">{a.name}</span>
                  <span className="num w-9 text-right text-[11.5px] text-faint">{Math.round(a.share * 100)}%</span>
                  <span className="num w-[86px] text-right font-medium text-ink">{money(a.value * 100)}</span>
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
        </div>
      )}
    </SpatialCard>
  );
}
