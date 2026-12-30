import { useId, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { InvestmentActivity, InvestmentAsset } from '../../types';
import { assetLabel, cleanTicker, duplicateAsset, searchAssets, type AssetRef } from '../../lib/investmentAssets';
import type { ResolvedType } from '../../lib/investments';
import { nameKey } from '../../lib/names';
import { FIELD } from './shared';

/** What the picker holds: nothing, an existing asset, a new one to create on save, or a free-text name from before assets existed. */
export type AssetValue = { kind: 'none' } | { kind: 'asset'; id: string } | { kind: 'new'; name: string; ticker: string } | { kind: 'text'; text: string };

export const NO_ASSET_VALUE: AssetValue = { kind: 'none' };

export function initialAssetValue(a: Pick<InvestmentActivity, 'assetId' | 'asset'> | null | undefined): AssetValue {
  if (a?.assetId) return { kind: 'asset', id: a.assetId };
  if (a?.asset?.trim()) return { kind: 'text', text: a.asset.trim() };
  return NO_ASSET_VALUE;
}

/** The store's form of a value. A free-text name stays as it is (null here, kept as text). */
export function assetRefOf(v: AssetValue, typeId?: string | null): AssetRef | null {
  if (v.kind === 'asset') return { id: v.id };
  if (v.kind === 'new') return { name: v.name, ticker: v.ticker, ...(typeId !== undefined ? { typeId } : {}) };
  return null;
}

/** A key that is the same for two values naming the same asset (for split checks). */
export function assetValueKey(v: AssetValue, assets: InvestmentAsset[]): string {
  if (v.kind === 'asset') return v.id;
  if (v.kind === 'new') {
    const dup = duplicateAsset(assets, v.name, v.ticker, null);
    return dup ? dup.asset.id : `new:${nameKey(v.name)}`;
  }
  return '';
}

export function assetValueLabel(v: AssetValue, assets: InvestmentAsset[]): string {
  if (v.kind === 'asset') {
    const a = assets.find((x) => x.id === v.id);
    return a ? assetLabel(a) : 'Removed asset';
  }
  if (v.kind === 'new') return assetLabel({ name: v.name, ticker: cleanTicker(v.ticker) });
  if (v.kind === 'text') return v.text;
  return '';
}

/**
 * A searchable asset field. Type to search earlier assets by name or
 * ticker; pick one, or keep what you typed as a new asset (created when the
 * record is saved, never before). A name that matches an existing asset,
 * ignoring case and spacing, uses that asset instead of making a duplicate.
 */
export function AssetPicker({
  assets,
  types,
  value,
  onChange,
  typeId = null,
  label = 'Asset',
  compact = false,
  placeholder = 'Search or add, for example Apple or AAPL',
}: {
  assets: InvestmentAsset[];
  types: ResolvedType[];
  value: AssetValue;
  onChange: (v: AssetValue) => void;
  typeId?: string | null;
  label?: string;
  compact?: boolean;
  placeholder?: string;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQueryState] = useState<string | null>(null);
  // The latest query, for the blur handler (which runs after a click has already chosen an option).
  const live = useRef<string | null>(null);
  const setQuery = (v: string | null) => {
    live.current = v;
    setQueryState(v);
  };
  const [active, setActive] = useState(0);
  const shown = assetValueLabel(value, assets);
  const text = query ?? shown;
  const open = query !== null;
  const matches = useMemo(() => (open ? searchAssets(assets, query ?? '').slice(0, 8) : []), [assets, query, open]);
  const q = (query ?? '').trim();
  const exact = q ? duplicateAsset(assets, q, '', null) : null;
  const options: Array<{ id: string; label: string; asset?: InvestmentAsset }> = [
    ...matches.map((a) => ({ id: a.id, label: assetLabel(a), asset: a })),
    ...(exact && exact.asset.status === 'archived' && !matches.includes(exact.asset) ? [{ id: exact.asset.id, label: `${assetLabel(exact.asset)} (archived)`, asset: exact.asset }] : []),
    ...(q && !exact ? [{ id: '__new', label: `Add “${q}” as a new asset` }] : []),
  ];
  const typeOf = (a?: InvestmentAsset) => (a?.typeId ? types.find((t) => t.id === a.typeId) : undefined);

  function choose(i: number) {
    const o = options[i];
    if (!o) return;
    onChange(o.id === '__new' ? { kind: 'new', name: q, ticker: '' } : { kind: 'asset', id: o.id });
    setQuery(null);
  }

  /** Leaving the field keeps what was typed: an existing asset if it matches exactly, else a new one. */
  function commit() {
    if (live.current === null) return;
    const typed = live.current.trim();
    const match = typed ? duplicateAsset(assets, typed, '', null) : null;
    if (!typed) onChange(NO_ASSET_VALUE);
    else if (typed !== shown) onChange(match ? { kind: 'asset', id: match.asset.id } : { kind: 'new', name: typed, ticker: value.kind === 'new' ? value.ticker : '' });
    setQuery(null);
  }

  const dupOfNew = value.kind === 'new' ? duplicateAsset(assets, value.name, value.ticker, typeId) : null;
  const chosen = value.kind === 'asset' ? assets.find((a) => a.id === value.id) : undefined;

  return (
    <div className="min-w-0">
      <div className="relative">
        <input
          ref={input}
          className={`${FIELD} ${compact ? 'py-1.5 text-[12.5px]' : ''} pr-8`}
          role="combobox"
          aria-label={label}
          aria-expanded={open && options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          value={text}
          placeholder={placeholder}
          maxLength={80}
          autoComplete="off"
          onFocus={() => {
            setQuery(value.kind === 'none' ? '' : shown);
            setActive(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) setQuery(shown);
              setActive((i) => (options.length ? (i + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length : 0));
            } else if (e.key === 'Enter' && open && options.length) {
              e.preventDefault();
              choose(active);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              setQuery(null);
            }
          }}
          onBlur={() => window.setTimeout(commit, 120)}
        />
        {value.kind !== 'none' && !open && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-faint hover:text-ink" onClick={() => onChange(NO_ASSET_VALUE)} aria-label={`Clear ${label.toLowerCase()}`}>
            <X size={13} aria-hidden="true" />
          </button>
        )}
        {open && options.length > 0 && (
          <ul id={listId} role="listbox" aria-label={`${label} suggestions`} className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-2xl border border-rule bg-paper p-1.5 text-[13px] shadow-card">
            {options.map((o, i) => {
              const t = typeOf(o.asset);
              return (
                <li
                  key={o.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    choose(i);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 ${i === active ? 'bg-raised/70' : ''}`}
                >
                  {o.id === '__new' ? <Plus size={13} className="shrink-0 text-brand" aria-hidden="true" /> : <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t?.color ?? 'var(--color-rule)' }} aria-hidden="true" />}
                  <span className={`min-w-0 flex-1 truncate ${o.id === '__new' ? 'font-medium text-brand' : 'text-ink'}`}>{o.label}</span>
                  {t && <span className="shrink-0 text-[11px] text-faint">{t.name}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {value.kind === 'new' && !open && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px]">
          <span className="rounded-full bg-brand-soft px-2 py-0.5 font-medium text-brand">New asset</span>
          <input
            className={`${FIELD} num w-28! py-1 text-[12px] uppercase`}
            value={value.ticker}
            onChange={(e) => onChange({ ...value, ticker: e.target.value })}
            placeholder="Ticker (optional)"
            aria-label={`Ticker for ${value.name}`}
            maxLength={15}
            autoComplete="off"
          />
          {dupOfNew ? (
            <span className="text-amber">
              Same as {assetLabel(dupOfNew.asset)}.{' '}
              <button type="button" className="font-medium underline" onClick={() => onChange({ kind: 'asset', id: dupOfNew.asset.id })}>
                Use it
              </button>
            </span>
          ) : (
            <span className="text-faint">Added to your assets when you save.</span>
          )}
        </div>
      )}
      {value.kind === 'text' && !open && !compact && <p className="mt-1 text-[11.5px] text-faint">Entered before the asset list. Choose or add an asset to group it with others.</p>}
      {chosen?.status === 'archived' && !open && !compact && <p className="mt-1 text-[11.5px] text-faint">This asset is archived. Its records stay in your history.</p>}
    </div>
  );
}
