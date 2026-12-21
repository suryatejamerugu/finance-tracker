import { useEffect, useLayoutEffect, useRef } from 'react';
import { Spring, SPRING } from '../../lib/spring';
import { isMinimalMotion } from '../../lib/prefs';
import { HIDDEN_AMOUNT } from '../../lib/money';

/**
 * A financial figure that rolls to its real value — counting up from zero
 * when it first appears, and springing from the old value to the new one
 * when the month or data changes. The spring is critically damped, so the
 * display never overshoots past the actual amount, and it always settles on
 * exactly the formatted target.
 *
 * Frames are written straight to the DOM node, not through React state.
 * Screen readers get only the final value (the rolling digits are
 * aria-hidden), so nobody hears a count.
 *
 * `resetKey` (e.g. the currency code) restarts the count from zero, since
 * animating USD→INR between two unrelated numbers would be meaningless.
 */
export function AnimatedNumber({
  value,
  format,
  hidden,
  resetKey,
  delay = 0,
  className = '',
}: {
  /** Integer cents (or any integer unit `format` understands). */
  value: number;
  format: (value: number) => string;
  hidden?: boolean;
  resetKey?: string;
  delay?: number;
  className?: string;
}) {
  const textRef = useRef<HTMLSpanElement>(null);
  const springRef = useRef<Spring | null>(null);
  const formatRef = useRef(format);
  formatRef.current = format;

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const spring = new Spring(0, (v) => {
      el.textContent = formatRef.current(Math.round(v));
    });
    springRef.current = spring;
    if (isMinimalMotion()) {
      spring.jump(value);
    } else {
      spring.jump(0);
    }
    return () => spring.stop();
    // A fresh count from zero whenever the unit changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, hidden]);

  useEffect(() => {
    const spring = springRef.current;
    if (!spring) return;
    if (delay > 0 && spring.value === 0 && value !== 0 && !isMinimalMotion()) {
      const t = window.setTimeout(() => spring.set(value, SPRING.count), delay);
      return () => window.clearTimeout(t);
    }
    spring.set(value, SPRING.count);
  }, [value, delay, resetKey, hidden]);

  if (hidden) return <span className={className}>{HIDDEN_AMOUNT}</span>;

  return (
    <span className={className}>
      {/* Text is owned by the spring (set in the layout effect, before first paint) so React never reconciles against it. */}
      <span ref={textRef} aria-hidden="true" />
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
