import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Search, Star, X } from 'lucide-react';
import { catalogIcon, ICON_CATALOG, ICON_GROUPS, searchIcons, type CatalogIcon } from '../lib/iconCatalog';

const FIELD = 'rounded-lg border border-rule bg-paper px-3 py-2 text-[13px] text-ink outline-none focus:border-brand disabled:opacity-50';
const RECENT_KEY = 'ft.iconRecents';
const FAVORITE_KEY = 'ft.iconFavorites';
const MAX_RECENT = 16;

function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function writeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* storage unavailable: recents and favorites just don't persist */
  }
}

type View = 'all' | 'recent' | 'favorites' | (typeof ICON_GROUPS)[number];

/**
 * The full icon picker (loaded on demand by Pickers.IconPicker). Search by
 * name or synonym, browse by group, or pick from recents and favorites
 * (kept in this browser only). Arrow keys move through the grid; Enter or
 * Space picks. The preview uses the row's own color.
 */
export default function IconPickerPanel({
  value,
  onChange,
  color,
  onDone,
}: {
  value: string;
  onChange: (key: string) => void;
  color: string;
  onDone: () => void;
}) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState<View>('all');
  const [recents, setRecents] = useState(() => readList(RECENT_KEY));
  const [favorites, setFavorites] = useState(() => readList(FAVORITE_KEY));
  const [focusIndex, setFocusIndex] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => searchRef.current?.focus({ preventScroll: true }), []);

  const selected = catalogIcon(value);
  const items: CatalogIcon[] = useMemo(() => {
    if (query.trim()) return searchIcons(query);
    const resolve = (keys: string[]) => keys.map((k) => catalogIcon(k)).filter((i): i is CatalogIcon => !!i);
    if (view === 'recent') return resolve(recents);
    if (view === 'favorites') return resolve(favorites);
    if (view === 'all') return ICON_CATALOG;
    return ICON_CATALOG.filter((i) => i.groups.includes(view));
  }, [query, view, recents, favorites]);

  useEffect(() => setFocusIndex(0), [query, view]);

  function pick(icon: CatalogIcon) {
    onChange(icon.key);
    const next = [icon.key, ...recents.filter((k) => k !== icon.key)].slice(0, MAX_RECENT);
    setRecents(next);
    writeList(RECENT_KEY, next);
  }

  function toggleFavorite() {
    if (!selected) return;
    const next = favorites.includes(selected.key) ? favorites.filter((k) => k !== selected.key) : [selected.key, ...favorites];
    setFavorites(next);
    writeList(FAVORITE_KEY, next);
  }

  function columns(): number {
    const grid = gridRef.current;
    const first = grid?.querySelector<HTMLElement>('button');
    if (!grid || !first) return 1;
    return Math.max(1, Math.round(grid.clientWidth / (first.offsetWidth + 4)));
  }

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    const cols = columns();
    const last = items.length - 1;
    let next = focusIndex;
    if (e.key === 'ArrowRight') next = Math.min(last, focusIndex + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, focusIndex - 1);
    else if (e.key === 'ArrowDown') next = Math.min(last, focusIndex + cols);
    else if (e.key === 'ArrowUp') next = Math.max(0, focusIndex - cols);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else return;
    e.preventDefault();
    setFocusIndex(next);
    gridRef.current?.querySelectorAll<HTMLElement>('button')[next]?.focus();
  }

  const isFavorite = !!selected && favorites.includes(selected.key);
  const Preview = selected?.icon;

  return (
    <div className="rounded-xl border border-rule bg-raised/40 p-2.5">
      <div className="flex items-center gap-2.5">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
          style={{ background: `${color}26`, color }}
          aria-hidden="true"
        >
          {Preview ? <Preview size={20} strokeWidth={2} /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{selected?.label ?? 'Other'}</span>
          <span className="block truncate text-[11.5px] text-faint">{selected ? selected.groups[0] : 'Pick an icon'}</span>
        </span>
        {selected && (
          <button
            type="button"
            onClick={toggleFavorite}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? `Remove ${selected.label} from favorites` : `Add ${selected.label} to favorites`}
            title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            className={`flex h-8 w-8 items-center justify-center rounded-lg border border-rule ${isFavorite ? 'text-amber' : 'text-faint hover:text-ink'}`}
          >
            <Star size={15} fill={isFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        )}
        <button type="button" onClick={onDone} className="btn-glass rounded-lg px-3 py-1.5 text-[12.5px]">
          Done
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-2">
        <label className="relative min-w-[150px] flex-1">
          <span className="sr-only">Search icons</span>
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && items.length) {
                e.preventDefault();
                gridRef.current?.querySelector<HTMLElement>('button')?.focus();
              }
            }}
            placeholder="Search, e.g. rent, coffee, gas"
            className={`${FIELD} w-full pl-8 pr-7`}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-faint hover:text-ink">
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </label>
        <label className="min-w-[140px]">
          <span className="sr-only">Show</span>
          <select value={view} onChange={(e) => setView(e.target.value as View)} className={`${FIELD} w-full`} disabled={!!query.trim()}>
            <option value="all">All icons</option>
            <option value="recent">Recently used</option>
            <option value="favorites">Favorites</option>
            {ICON_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="sr-only" aria-live="polite">
        {items.length} {items.length === 1 ? 'icon' : 'icons'}
      </p>

      {items.length === 0 ? (
        <p className="py-6 text-center text-[12.5px] text-faint">
          {query.trim()
            ? 'No icons match that search.'
            : view === 'recent'
              ? 'Icons you pick will show up here.'
              : view === 'favorites'
                ? 'Star an icon to keep it here.'
                : 'No icons in this group.'}
        </p>
      ) : (
        <div
          ref={gridRef}
          role="listbox"
          aria-label="Icons"
          onKeyDown={onGridKey}
          className="mt-2.5 grid max-h-[204px] grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1 overflow-y-auto overscroll-contain pr-0.5"
        >
          {items.map((item, i) => {
            const Icon = item.icon;
            const active = item.key === selected?.key;
            return (
              <button
                key={item.key}
                type="button"
                role="option"
                aria-selected={active}
                aria-label={item.label}
                title={item.label}
                tabIndex={i === focusIndex ? 0 : -1}
                onFocus={() => setFocusIndex(i)}
                onClick={() => pick(item)}
                className={`flex h-9 items-center justify-center rounded-lg border transition-colors ${
                  active ? 'border-transparent' : 'border-transparent text-muted hover:border-rule hover:text-ink'
                }`}
                style={active ? { background: `${color}26`, color, boxShadow: `inset 0 0 0 1.5px ${color}` } : undefined}
              >
                <Icon size={17} strokeWidth={2} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
