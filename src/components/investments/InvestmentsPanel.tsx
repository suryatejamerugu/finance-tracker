import { ChevronRight, Link2, Plus, TrendingUp } from 'lucide-react';
import type { ISOMonth, InvestmentAsset } from '../../types';
import { byType, type InvestmentOverview, type ResolvedType } from '../../lib/investments';
import type { InvestmentActivity } from '../../types';
import { monthLabel } from '../../lib/money';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { CardHeader, EmptyState, SpatialCard } from '../ui/SpatialCard';
import { PlatformIcon, SMALL, type Money } from './shared';

/** How many platforms the dashboard card lists before "View all investments". */
export const PANEL_PLATFORMS = 3;
const PANEL_TYPES = 4;

/**
 * The dashboard's Investments card: recorded money put into platforms (per
 * currency, never summed across currencies), what went in during the
 * selected month, the top platforms and investment types. Sized to its content.
 */
export function InvestmentsPanel({
  overview,
  activities,
  types,
  month,
  locale,
  money,
  hidden,
  onLog,
  onOpen,
  onOpenPlatform,
  onAddPlatform,
  onLink,
  assetCount = 0,
  assets,
}: {
  overview: InvestmentOverview;
  activities: InvestmentActivity[];
  types: ResolvedType[];
  month: ISOMonth;
  locale: string;
  money: Money;
  hidden: boolean;
  onLog: () => void;
  onOpen: () => void;
  onOpenPlatform: (id: string) => void;
  onAddPlatform: () => void;
  onLink: () => void;
  assetCount?: number;
  /** Needed so split purchases and asset types count under the right investment type. */
  assets: InvestmentAsset[] | undefined;
}) {
  const active = overview.platforms.filter((p) => p.platform.status === 'active');
  const currencies = overview.currencies.filter((c) => overview.all.has(c) || active.some((p) => p.currency === c));
  const lead = currencies[0];
  const shown = [...active].sort((a, b) => b.all.net - a.all.net || a.platform.order - b.platform.order).slice(0, PANEL_PLATFORMS);
  const maxNet = Math.max(1, ...shown.map((p) => Math.max(0, p.all.net)));
  const typeSlices = lead ? byType(activities, types, lead, assets).slice(0, PANEL_TYPES) : [];
  const typeTotal = typeSlices.reduce((n, s) => n + s.amount, 0);
  const isCurrentMonth = month === new Date().toISOString().slice(0, 7);

  return (
    <SpatialCard aria-labelledby="investments-title" className="flex flex-col p-5 sm:p-6">
      <CardHeader
        id="investments-title"
        eyebrow="Investments"
        title="Investments"
        action={
          <button type="button" onClick={onLog} className={SMALL}>
            <Plus size={13} aria-hidden="true" /> New investment
          </button>
        }
      />

      {overview.platforms.length === 0 ? (
        <EmptyState
          icon={<TrendingUp size={18} />}
          action={
            <span className="mt-1 flex flex-wrap justify-center gap-2">
              <button type="button" onClick={onAddPlatform} className="press inline-flex items-center gap-1.5 rounded-full bg-brand-gradient px-4 py-2 text-[12.5px] font-medium text-on-cta">
                <Plus size={14} aria-hidden="true" /> Add a platform
              </button>
              <button type="button" onClick={onLink} className={SMALL}>
                <Link2 size={13} aria-hidden="true" /> Link past transactions
              </button>
            </span>
          }
        >
          Record what you put into brokerages, retirement plans, funds and deposits, and what you take out. No prices or market data needed.
        </EmptyState>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
            {currencies.slice(0, 2).map((c, i) => {
              const f = overview.all.get(c);
              return (
                <div key={c} className="min-w-0">
                  <dt className="text-[11.5px] text-faint">{currencies.length > 1 ? `Net contributed, ${c}` : 'Net contributed'}</dt>
                  <dd className="num mt-0.5 truncate text-[22px] font-semibold leading-tight text-ink">
                    <AnimatedNumber value={f?.net ?? 0} format={(v) => money(v, c, { always: true })} hidden={hidden} resetKey={c} delay={i * 80} />
                  </dd>
                </div>
              );
            })}
            {currencies.length < 2 && (
              <div className="min-w-0">
                <dt className="text-[11.5px] text-faint">Platforms</dt>
                <dd className="num mt-0.5 text-[22px] font-semibold leading-tight text-ink">{overview.activePlatforms}</dd>
              </div>
            )}
          </dl>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted">
            {currencies.map((c) => (
              <span key={c}>
                <span className="num font-semibold text-ink">{money(overview.month.get(c)?.putIn ?? 0, c)}</span> put in {isCurrentMonth ? 'this month' : `in ${monthLabel(month, locale)}`}
              </span>
            ))}
            {currencies.length >= 2 && (
              <span>
                <span className="num font-semibold text-ink">{overview.activePlatforms}</span> platforms
              </span>
            )}
            {assetCount > 0 && (
              <span>
                <span className="num font-semibold text-ink">{assetCount}</span> {assetCount === 1 ? 'asset' : 'assets'}
              </span>
            )}
          </div>

          {shown.length > 0 && (
            <ul className="-mx-2 mt-3 space-y-0.5" aria-label="Top platforms">
              {shown.map((p, i) => (
                <li key={p.platform.id} className="stagger-in" style={{ ['--i' as string]: i }}>
                  <button type="button" onClick={() => onOpenPlatform(p.platform.id)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-raised/35" aria-label={`Open ${p.platform.name}`}>
                    <PlatformIcon p={p.platform} size={34} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[13.5px] font-medium text-ink">{p.platform.name}</span>
                        <span className="num shrink-0 text-[13px] font-semibold text-ink">{money(p.all.net, p.currency)}</span>
                      </span>
                      <span className="mt-1 block h-[5px] overflow-hidden rounded-full bg-rule" aria-hidden="true">
                        <span className="block h-full rounded-full transition-[width] duration-1000 ease-[var(--ease-out-expo)]" style={{ width: `${Math.max(3, (Math.max(0, p.all.net) / maxNet) * 100)}%`, background: `linear-gradient(90deg, color-mix(in srgb, ${p.platform.color} 70%, var(--color-accent)), ${p.platform.color})` }} />
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {typeSlices.length > 0 && (
            <div className="mt-3">
              <div className="flex h-2 overflow-hidden rounded-full bg-rule" role="img" aria-label={`Invested by type in ${lead}: ${typeSlices.map((s) => `${s.label} ${Math.round((s.amount / typeTotal) * 100)}%`).join(', ')}`}>
                {typeSlices.map((s) => (
                  <span key={s.key} style={{ width: `${(s.amount / typeTotal) * 100}%`, background: s.color }} />
                ))}
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted">
                {typeSlices.map((s) => (
                  <li key={s.key} className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
                    {s.label} <span className="num text-faint">{Math.round((s.amount / typeTotal) * 100)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3">
            <button type="button" onClick={onOpen} className="press inline-flex items-center gap-1 rounded-full px-1 text-[12.5px] font-medium text-brand hover:underline">
              View all investments
              {active.length > shown.length && <span className="font-normal text-faint">· {active.length} platforms</span>}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
            <span className="text-[11px] text-faint">Recorded amounts, not market value</span>
          </div>
        </>
      )}
    </SpatialCard>
  );
}
