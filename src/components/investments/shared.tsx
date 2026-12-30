import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { InvestmentPlatform, LoanEvent } from '../../types';
import type { InvestmentData } from '../../lib/investments';
import { iconFor } from '../../lib/icons';

/** Everything the investments UI reads, loaded once by the dashboard. */
export type InvestUIData = InvestmentData & { loanEvents: LoanEvent[] };

export { FIELD, FIELD_AUTO, LABEL, PRIMARY, SECONDARY, SMALL, Field, MoneyInput, ErrorText, makeMoney, optionalCents, centsToInput, dateLabel, downloadText } from '../loans/shared';

export type Money = (c: number, currency: string, opts?: { signed?: boolean; always?: boolean }) => string;

/** A platform's (or type's) icon on a soft tile of its color. */
export function TileIcon({ icon, color, size = 40, label }: { icon: string; color: string; size?: number; label?: string }) {
  const Icon = iconFor(icon);
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-2xl"
      style={{ width: size, height: size, background: `color-mix(in srgb, ${color} 16%, transparent)`, color, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 24%, transparent)` }}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
    >
      <Icon size={Math.round(size * 0.47)} strokeWidth={2} />
    </span>
  );
}

export function PlatformIcon({ p, size = 40 }: { p: Pick<InvestmentPlatform, 'icon' | 'color'>; size?: number }) {
  return <TileIcon icon={p.icon} color={p.color} size={size} />;
}

/** A labelled figure with an optional definition shown under it. */
export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11.5px] text-faint">{label}</dt>
      <dd className="num mt-0.5 truncate text-[15px] font-semibold text-ink">{value}</dd>
      {hint && <dd className="mt-0.5 text-[11px] leading-snug text-faint">{hint}</dd>}
    </div>
  );
}

/** The one-line reminder that these are recorded cash amounts, not valuations. */
export const RECORDED_NOTE = 'Recorded cash put in and taken out. Not market value or performance.';

/** A horizontal bar list for a breakdown. */
export function BarList({ rows, money, currency, empty = 'Nothing recorded yet.' }: { rows: Array<{ key: string; label: string; color: string; icon?: string; amount: number }>; money: Money; currency: string; empty?: string }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.amount)));
  if (!rows.length) return <p className="py-2 text-[12.5px] text-faint">{empty}</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key} className="text-[12.5px]">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              {r.icon ? <TileIcon icon={r.icon} color={r.color} size={22} /> : <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden="true" />}
              <span className="truncate text-ink">{r.label}</span>
            </span>
            <span className="num shrink-0 font-medium text-ink">{money(r.amount, currency)}</span>
          </div>
          <div className="mt-1 h-[5px] overflow-hidden rounded-full bg-rule" aria-hidden="true">
            <div className="h-full rounded-full transition-[width] duration-700 ease-[var(--ease-out-expo)]" style={{ width: `${Math.max(2, (Math.abs(r.amount) / max) * 100)}%`, background: r.color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * A three-dot action menu: closes on outside click, Escape (focus returns to
 * the button) or after an item is chosen. Arrow keys move between items.
 */
export function ActionMenu({ label, items, align = 'right' }: { label: string; items: Array<MenuEntry | null | false>; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    wrap.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus();
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
  };
  const shown = items.filter((x): x is MenuEntry => !!x);
  return (
    <div ref={wrap} className="relative" onKeyDown={onKey}>
      <button ref={button} type="button" onClick={() => setOpen((v) => !v)} className="press rounded-full p-1.5 text-faint hover:bg-raised/60 hover:text-ink" aria-label={label} aria-haspopup="menu" aria-expanded={open}>
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" aria-label={label} className={`glass-strong absolute top-full z-30 mt-1 w-56 rounded-2xl p-1.5 text-[13px] shadow-card ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {shown.map((it, i) =>
            it.divider ? (
              <div key={`d${i}`} role="separator" className="my-1 h-px bg-rule" />
            ) : (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false);
                  it.onSelect?.();
                }}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left outline-none hover:bg-raised/60 focus-visible:bg-raised/60 disabled:opacity-40 ${it.danger ? 'text-over' : 'text-ink'}`}
                title={it.hint}
              >
                {it.icon && (
                  <span className="shrink-0 text-faint" aria-hidden="true">
                    {it.icon}
                  </span>
                )}
                {it.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export interface MenuEntry {
  label: string;
  icon?: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
  divider?: boolean;
}
