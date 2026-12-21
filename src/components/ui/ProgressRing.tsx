import { useEffect, useId, useState, type ReactNode } from 'react';
import { isMinimalMotion } from '../../lib/prefs';

/**
 * A circular progress ring that sweeps to its value on mount and eases
 * between values afterwards. `value` is a 0..1 fraction of the ring that's
 * filled — the caller clamps and decides what "full" means (e.g. a budget
 * over 100% stays a full ring, with the over state shown by `tone`).
 */
export function ProgressRing({
  value,
  size = 120,
  stroke = 10,
  tone = 'brand',
  track = 'var(--color-rule)',
  children,
  label,
}: {
  value: number;
  size?: number;
  stroke?: number;
  tone?: 'brand' | 'under' | 'amber' | 'over';
  track?: string;
  children?: ReactNode;
  label: string;
}) {
  const id = useId();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, value));
  const [shown, setShown] = useState(() => (isMinimalMotion() ? clamped : 0));

  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(clamped));
    return () => cancelAnimationFrame(t);
  }, [clamped]);

  const colors: Record<string, [string, string]> = {
    brand: ['var(--color-glow-1)', 'var(--color-glow-2)'],
    under: ['var(--color-under)', 'var(--color-brand-2)'],
    amber: ['var(--color-amber)', 'var(--color-gold)'],
    over: ['var(--color-over)', '#f97316'],
  };
  const [a, b] = colors[tone];

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={a} />
            <stop offset="100%" stopColor={b} />
          </linearGradient>
          <filter id={`${id}-glow`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3.5" />
          </filter>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${id}-g)`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown)}
          opacity="0.55"
          filter={`url(#${id}-glow)`}
          style={{ transition: 'stroke-dashoffset 1.2s var(--ease-out-expo)' }}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${id}-g)`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown)}
          style={{ transition: 'stroke-dashoffset 1.2s var(--ease-out-expo)' }}
        />
      </svg>
      {children && <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>}
    </div>
  );
}
