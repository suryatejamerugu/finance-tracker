import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Spring, SPRING } from '../../lib/spring';

/**
 * A pill-shaped segmented control whose selection indicator physically
 * slides (spring, slight overshoot) to the chosen option instead of the old
 * hard fill swap — used for every view/range/currency toggle so they all
 * move the same way. Buttons keep `aria-pressed`, so assistive tech and
 * existing tests see the same controls as before.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  fullWidth = false,
  className = '',
}: {
  options: ReadonlyArray<{ value: T; label: ReactNode; title?: string }>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'xs' | 'sm' | 'md';
  /** Stretch across the container, options sharing the width equally. */
  fullWidth?: boolean;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  const springs = useRef<{ x: Spring; w: Spring } | null>(null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const ind = indicatorRef.current;
    if (!ind) return;
    if (!springs.current) {
      springs.current = {
        x: new Spring(0, (v) => (ind.style.transform = `translateX(${v}px)`)),
        w: new Spring(0, (v) => (ind.style.width = `${v}px`)),
      };
    }
    const measure = (animate: boolean) => {
      const btn = buttons.current.get(value);
      const s = springs.current;
      if (!btn || !s) return;
      const x = btn.offsetLeft;
      const w = btn.offsetWidth;
      if (animate) {
        s.x.set(x, SPRING.indicator);
        s.w.set(w, SPRING.indicator);
      } else {
        s.x.jump(x);
        s.w.jump(w);
      }
    };
    measure(mounted.current);
    mounted.current = true;

    const ro = new ResizeObserver(() => measure(false));
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [value, options.length]);

  const pad = size === 'xs' ? 'px-2.5 py-1 text-[11.5px]' : size === 'md' ? 'px-4 py-2 text-[13px]' : 'px-3 py-1.5 text-[12px]';

  return (
    <div
      ref={wrapRef}
      role="group"
      aria-label={ariaLabel}
      className={`relative ${fullWidth ? 'flex w-full' : 'inline-flex shrink-0'} items-center rounded-full border border-rule bg-raised/40 p-[3px] ${className}`}
    >
      <span
        ref={indicatorRef}
        aria-hidden="true"
        className="absolute left-0 top-[3px] bottom-[3px] rounded-full border border-[var(--glass-edge-hi)] bg-gradient-to-b from-brand/30 to-brand/15 shadow-[0_4px_14px_-6px_var(--color-accent)]"
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              if (el) buttons.current.set(o.value, el);
              else buttons.current.delete(o.value);
            }}
            type="button"
            title={o.title}
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={`relative z-10 whitespace-nowrap rounded-full font-medium transition-colors duration-200 ${fullWidth ? 'flex-1' : ''} ${pad} ${
              active ? 'text-ink' : 'text-faint hover:text-muted'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
