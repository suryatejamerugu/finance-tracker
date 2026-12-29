import type { ReactNode } from 'react';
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
