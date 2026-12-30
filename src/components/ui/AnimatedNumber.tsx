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
  // Where the current count started and where it is going, for the snap below.
  const runRef = useRef({ from: 0, to: 0 });

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const spring: Spring = new Spring(0, (v) => {
      // A critically damped spring creeps over its last few units for a long
      // time, so a total could sit a cent or two short of the real amount
      // and look settled. Once the count is within 0.2% of its distance (or
      // one unit), show the exact amount and stop.
      const { from, to } = runRef.current;
      if (v !== to && Math.abs(to - v) <= Math.max(1, Math.abs(to - from) * 0.002)) {
        spring.jump(to);
        return;
      }
      el.textContent = formatRef.current(Math.round(v));
    });
    springRef.current = spring;
    const start = isMinimalMotion() ? value : 0;
    runRef.current = { from: start, to: start };
    spring.jump(start);
    return () => spring.stop();
    // A fresh count from zero whenever the unit changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, hidden]);

  useEffect(() => {
    const spring = springRef.current;
    if (!spring) return;
    const run = () => {
      runRef.current = { from: spring.value, to: value };
      spring.set(value, SPRING.count);
    };
    if (delay > 0 && spring.value === 0 && value !== 0 && !isMinimalMotion()) {
      const t = window.setTimeout(run, delay);
      return () => window.clearTimeout(t);
    }
    run();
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
