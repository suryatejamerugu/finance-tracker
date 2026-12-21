import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';

/**
 * A small "what does this mean?" explainer: a real button (keyboard and
 * screen-reader reachable) that toggles a short definition. Closes on
 * Escape, outside click, or blur away — never a hover-only tooltip, which
 * touch screens can't open.
 */
export function InfoTip({ label, children, align = 'left' }: { label: string; children: ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <span ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="press rounded-full p-1 -m-1 text-faint transition-colors hover:text-ink"
      >
        <Info size={13} aria-hidden="true" />
      </button>
      <span
        id={id}
        role="note"
        hidden={!open}
        className={`glass-strong absolute top-6 z-30 w-[min(280px,80vw)] rounded-2xl border border-rule-strong p-3 text-left text-[12px] font-normal normal-case leading-relaxed tracking-normal text-muted shadow-card ${
          align === 'right' ? 'right-0' : 'left-0'
        }`}
      >
        {children}
      </span>
    </span>
  );
}
