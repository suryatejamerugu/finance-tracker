import { useMemo } from 'react';

const COLORS = ['var(--color-glow-1)', 'var(--color-glow-2)', 'var(--color-under)', 'var(--color-amber)', 'var(--color-gold)', '#ffffff'];

/**
 * A short confetti burst — CSS-only particles thrown outward from the
 * center of their (relatively positioned) parent. Rendered only for the
 * moment a real milestone is reached; never at minimal motion (the caller
 * checks), and always aria-hidden.
 */
export function Celebration({ count = 22 }: { count?: number }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
        const dist = 38 + Math.random() * 46;
        return {
          dx: `${Math.cos(angle) * dist}px`,
          dy: `${Math.sin(angle) * dist - 18}px`,
          rot: `${Math.round(Math.random() * 540 - 270)}deg`,
          color: COLORS[i % COLORS.length],
          delay: `${Math.random() * 120}ms`,
        };
      }),
    [count],
  );
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-visible">
      {pieces.map((p, i) => (
        <span
          key={i}
          className="confetti-piece"
          style={{ background: p.color, animationDelay: p.delay, ['--dx' as string]: p.dx, ['--dy' as string]: p.dy, ['--rot' as string]: p.rot }}
        />
      ))}
    </span>
  );
}
