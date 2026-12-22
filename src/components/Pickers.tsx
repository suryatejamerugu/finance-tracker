import { lazy, Suspense, useState } from 'react';
import { ACCOUNT_TYPES, iconFor, iconLabel, loadIconCatalog, useIconCatalog } from '../lib/icons';
import type { AccountType } from '../types';

const IconPickerPanel = lazy(() => import('./IconPickerPanel'));

/**
 * The icon picker used everywhere an icon can be chosen. Collapsed, it shows
 * the current icon in the row's color with a Change button; expanded, it
 * loads the full searchable library (IconPickerPanel, its own chunk).
 */
export function IconPicker({
  value,
  onChange,
  color = 'var(--color-brand)',
  label = 'Icon',
}: {
  value: string;
  onChange: (key: string) => void;
  color?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  useIconCatalog(); // re-render once the library arrives, so the label is right
  const Icon = iconFor(value);
  if (open) {
    return (
      <Suspense fallback={<div className="skeleton h-[300px] rounded-xl" aria-busy="true" aria-label="Loading icons" />}>
        <IconPickerPanel value={value} onChange={onChange} color={color} onDone={() => setOpen(false)} />
      </Suspense>
    );
  }
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `color-mix(in srgb, ${color} 15%, transparent)`, color }} aria-hidden="true">
        <Icon size={18} strokeWidth={2} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{iconLabel(value)}</span>
      <button
        type="button"
        onClick={() => {
          void loadIconCatalog();
          setOpen(true);
        }}
        onPointerEnter={() => void loadIconCatalog()}
        className="btn-glass rounded-lg px-3 py-1.5 text-[12.5px]"
        aria-label={`Change ${label.toLowerCase()}`}
      >
        Change
      </button>
    </div>
  );
}

/** Account type is a bounded list, so this shows the actual icon in each option rather than a plain text <select>. */
export function AccountTypePicker({
  value,
  onChange,
}: {
  value: AccountType;
  onChange: (type: AccountType) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {ACCOUNT_TYPES.map(({ value: v, label, icon: Icon }) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-[11px] transition-colors ${
            value === v
              ? 'border-brand bg-brand-soft text-brand'
              : 'border-rule text-muted hover:border-brand hover:text-brand'
          }`}
        >
          <Icon size={16} strokeWidth={2} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
