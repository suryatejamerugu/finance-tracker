import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Cents } from '../../types';
import type { SectionId } from '../../lib/commands';
import { formatMoney, HIDDEN_AMOUNT } from '../../lib/money';
import { usePrefs } from '../../hooks/usePrefs';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { CardHeader, SpatialCard } from '../ui/SpatialCard';
import type { Fmt } from '../overview/MetricTiles';
import { ORBIT_PALETTE, type OrbitKey } from './palette';
import { OrbitFallback } from './OrbitFallback';

const OrbitCanvas = lazy(() => import('./OrbitCanvas'));

export interface OrbitDatum {
  key: OrbitKey;
  label: string;
  value: Cents;
  section: SectionId;
  caption: string;
}

let webglSupport: boolean | null = null;
function canUseWebGL(): boolean {
  if (webglSupport !== null) return webglSupport;
  try {
    const c = document.createElement('canvas');
    webglSupport = Boolean(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    webglSupport = false;
  }
  return webglSupport;
}

/**
 * The signature view: income, spending, savings, accounts and debt as five
 * orbits around a glass core, each orbit's trail as long as that figure's
 * share of the largest. Purely a visual summary — the exact amounts live in
 * the legend beside it, which is also the accessible, keyboard-operable
 * version: focusing or hovering a row lights its orbit, and activating it
 * jumps to the section that figure comes from (the orbits themselves are
 * clickable too).
 *
 * Real WebGL only on desktop-class devices with a fine pointer, WebGL
 * support and motion above Minimal; everyone else gets the SVG orbit, which
 * is also what shows while the 3D chunk loads. The chunk isn't fetched at all
 * until the card is near the viewport.
 */
export function FinancialOrbit({
  data,
  fmt,
  onNavigate,
}: {
  data: OrbitDatum[];
  fmt: Fmt;
  onNavigate: (section: SectionId) => void;
}) {
  const prefs = usePrefs();
  const [active, setActive] = useState<OrbitKey | null>(null);
  const [failed, setFailed] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const desktop = useMediaQuery('(min-width: 768px) and (pointer: fine)');

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setNearViewport(true);
          io.disconnect();
        }
      },
      { rootMargin: '300px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const use3D = desktop && nearViewport && !failed && prefs.effectiveMotion !== 'minimal' && canUseWebGL();
  const animate = prefs.effectiveMotion === 'immersive' && !prefs.ambientPaused;
  const palette = ORBIT_PALETTE[prefs.theme];
  const max = Math.max(0, ...data.map((d) => d.value));
  // While balances are hidden, every trail is drawn the same length — the
  // proportions would otherwise still give the figures away.
  const shareOf = (v: number) => (fmt.hidden ? 0.55 : max > 0 ? v / max : 0);
  const sceneKey = data.map((d) => `${d.key}:${shareOf(d.value).toFixed(4)}`).join('|') + prefs.theme;
  const sceneData = useMemo(
    () => data.map((d) => ({ key: d.key, share: shareOf(d.value), color: palette[d.key], label: d.label })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sceneKey],
  );
  const money = (c: Cents) => (fmt.hidden ? HIDDEN_AMOUNT : formatMoney(c, { currency: fmt.currency, locale: fmt.locale }));
  const select = (key: OrbitKey) => {
    const d = data.find((x) => x.key === key);
    if (d) onNavigate(d.section);
  };

  const fallback = <OrbitFallback data={sceneData} active={active} animate={animate} onHover={setActive} onSelect={select} />;

  return (
    <SpatialCard ref={cardRef} aria-labelledby="orbit-title" className="flex h-full flex-col overflow-hidden p-5 sm:p-6">
      <CardHeader
        id="orbit-title"
        eyebrow="Signature view"
        title="Financial Orbit"
        action={<span className="rounded-full border border-rule px-2.5 py-1 text-[11px] text-faint">{fmt.currency}</span>}
      />

      <div className="mt-2 grid flex-1 items-center gap-x-6 gap-y-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="relative -mx-2 h-[210px] sm:h-[250px] md:h-[300px]" role="img" aria-label="Orbit visualization of this month's income, spending, savings, accounts and debt. Exact figures are listed alongside.">
          {use3D ? (
            <Suspense fallback={fallback}>
              <OrbitCanvas
                data={sceneData}
                theme={prefs.theme}
                animate={animate}
                active={active}
                onHover={setActive}
                onSelect={select}
                onFail={() => setFailed(true)}
              />
            </Suspense>
          ) : (
            fallback
          )}
        </div>

        <ul className="grid grid-cols-2 gap-1.5 md:grid-cols-1" aria-label="Orbit figures">
          {data.map((d) => {
            const lit = active === d.key;
            const dim = active !== null && !lit;
            const color = palette[d.key];
            return (
              <li key={d.key} className={d.key === 'debt' ? 'col-span-2 md:col-span-1' : ''}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(d.key)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(d.key)}
                  onBlur={() => setActive(null)}
                  onClick={() => onNavigate(d.section)}
                  className={`group w-full rounded-xl border px-3 py-2 text-left transition-[background-color,border-color,opacity] duration-300 ${
                    lit ? 'border-[var(--glass-edge-hi)] bg-raised/60' : 'border-transparent hover:bg-raised/40'
                  } ${dim ? 'opacity-55' : ''}`}
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full transition-transform duration-300"
                      style={{ background: color, boxShadow: `0 0 ${lit ? 14 : 8}px ${color}`, transform: lit ? 'scale(1.35)' : 'none' }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="text-[12.5px] font-medium text-ink">{d.label}</span>
                        <span className="num text-[13px] font-semibold text-ink">{money(d.value)}</span>
                      </span>
                      <span className="mt-1 flex items-center gap-2">
                        <span className="h-[3px] flex-1 overflow-hidden rounded-full bg-rule" aria-hidden="true">
                          <span
                            className="block h-full rounded-full transition-[width] duration-1000 ease-[var(--ease-out-expo)]"
                            style={{ width: `${shareOf(d.value) * 100}%`, background: color }}
                          />
                        </span>
                        <span className="hidden text-[10.5px] text-faint sm:inline">{d.caption}</span>
                      </span>
                    </span>
                    <ChevronRight size={14} className="shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
                  </span>
                  <span className="sr-only">. Go to {d.section}.</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </SpatialCard>
  );
}
