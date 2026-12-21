import { useId } from 'react';
import { MARK, MARK_VIEWBOX } from '../../brand/mark';

/**
 * The Finance Tracker mark: a glowing core with two orbital rings and a
 * satellite — the same visual idea as the dashboard's Financial Orbit, so the
 * logo and the signature feature read as one identity. On the first visit of
 * a session the rings draw themselves in and the core ignites (index.css,
 * `[data-intro='play'] .brand-mark`).
 *
 * Geometry comes from src/brand/mark.ts, the same source the favicon, app
 * icons and logo files are generated from (scripts/build-brand.mjs). Colours
 * here follow the active theme through CSS variables.
 */
export function BrandMark({ size = 30 }: { size?: number }) {
  const id = useId();
  const { center: c, bloom, frontRing, backRing, core, satellite } = MARK;
  const rot = (deg: number) => `rotate(${deg} ${c.x} ${c.y})`;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`} className="brand-mark shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-ring`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--color-glow-1)" />
          <stop offset="100%" stopColor="var(--color-glow-2)" />
        </linearGradient>
        <radialGradient id={`${id}-core`} cx="38%" cy="32%" r="70%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="45%" stopColor="var(--color-glow-2)" />
          <stop offset="100%" stopColor="var(--color-glow-1)" />
        </radialGradient>
        <filter id={`${id}-bloom`} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation={bloom.blur} />
        </filter>
      </defs>
      <circle cx={c.x} cy={c.y} r={bloom.r} fill="var(--color-glow-1)" opacity={bloom.opacity} filter={`url(#${id}-bloom)`} className="core" style={{ transformOrigin: `${c.x}px ${c.y}px` }} />
      <ellipse className="stroke" cx={c.x} cy={c.y} rx={frontRing.rx} ry={frontRing.ry} fill="none" stroke={`url(#${id}-ring)`} strokeWidth={frontRing.stroke} transform={rot(frontRing.rotate)} />
      <ellipse className="stroke" cx={c.x} cy={c.y} rx={backRing.rx} ry={backRing.ry} fill="none" stroke={`url(#${id}-ring)`} strokeWidth={backRing.stroke} opacity={backRing.opacity} transform={rot(backRing.rotate)} />
      <circle cx={c.x} cy={c.y} r={core.r} fill={`url(#${id}-core)`} className="core" style={{ transformOrigin: `${c.x}px ${c.y}px` }} />
      <circle cx={satellite.x} cy={satellite.y} r={satellite.r} fill="var(--color-glow-2)" className="core" style={{ transformOrigin: `${satellite.x}px ${satellite.y}px` }} />
    </svg>
  );
}

/** Mark + wordmark lockup. */
export function BrandLockup({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <BrandMark size={compact ? 26 : 30} />
      <span className="font-display text-[16px] font-semibold tracking-[-0.02em] text-ink">
        <span className="intro-fade" style={{ ['--i' as string]: 3 }}>
          Finance
        </span>{' '}
        <span className="intro-fade text-brand-gradient" style={{ ['--i' as string]: 5 }}>
          Tracker
        </span>
      </span>
    </span>
  );
}
