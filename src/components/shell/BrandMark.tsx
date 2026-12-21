import { useId } from 'react';

/**
 * The Finance Tracker mark: a glowing core with two orbital rings and a
 * satellite — the same visual idea as the dashboard's Financial Orbit, so the
 * logo and the signature feature read as one identity. On the first visit of
 * a session the rings draw themselves in and the core ignites (index.css,
 * `[data-intro='play'] .brand-mark`).
 */
export function BrandMark({ size = 30 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className="brand-mark shrink-0 overflow-visible" aria-hidden="true">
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
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      <circle cx="16" cy="16" r="6" fill="var(--color-glow-1)" opacity="0.55" filter={`url(#${id}-bloom)`} className="core" style={{ transformOrigin: '16px 16px' }} />
      <ellipse className="stroke" cx="16" cy="16" rx="14" ry="5.6" fill="none" stroke={`url(#${id}-ring)`} strokeWidth="1.7" transform="rotate(-30 16 16)" />
      <ellipse className="stroke" cx="16" cy="16" rx="14" ry="5.6" fill="none" stroke={`url(#${id}-ring)`} strokeWidth="1.1" opacity="0.45" transform="rotate(38 16 16)" />
      <circle cx="16" cy="16" r="4.6" fill={`url(#${id}-core)`} className="core" style={{ transformOrigin: '16px 16px' }} />
      <circle cx="27.4" cy="9.6" r="1.9" fill="var(--color-glow-2)" className="core" style={{ transformOrigin: '27.4px 9.6px' }} />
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
