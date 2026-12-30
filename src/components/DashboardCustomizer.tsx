import { useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Minimize2, Maximize2, RotateCcw } from 'lucide-react';
import {
  DEFAULT_LAYOUT,
  isModified,
  moveSection,
  packRows,
  PRESET_KEYS,
  PRESETS,
  presetLayout,
  REQUIRED,
  SECTIONS,
  toggle,
  type DashboardLayout,
  type SectionKey,
} from '../lib/dashboardLayout';
import { saveDashboardLayout } from '../lib/presentation';
import { Sheet } from './Sheet';
import { DragHandle, SortableList, SortableRow } from './dnd';

/**
 * Customize dashboard: pick a preset, then reorder, show, hide or collapse
 * sections. Changes stay in a draft until Save; Cancel or closing discards
 * them. Presentation only: nothing here touches financial records.
 */
export function DashboardCustomizer({ layout, onClose }: { layout: DashboardLayout; onClose: () => void }) {
  const [draft, setDraft] = useState<DashboardLayout>(layout);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const hidden = new Set(draft.hidden);
  const collapsed = new Set(draft.collapsed);
  const changed = JSON.stringify(draft) !== JSON.stringify(layout);
  const isDefault = JSON.stringify(draft) === JSON.stringify(DEFAULT_LAYOUT);

  const update = (next: Partial<DashboardLayout>, message?: string) => {
    setDraft((d) => ({ ...d, ...next }));
    if (message) setStatus(message);
  };
  const move = (key: SectionKey, delta: number) => {
    const order = moveSection(draft.order, key, delta);
    if (order === draft.order) return;
    update({ order }, `${SECTIONS[key].label} moved to position ${order.indexOf(key) + 1} of ${order.length}.`);
    // Keep focus on the same button after the row moves.
    requestAnimationFrame(() => document.getElementById(`move-${delta < 0 ? 'up' : 'down'}-${key}`)?.focus());
  };

  async function save(close: () => void) {
    setSaving(true);
    try {
      await saveDashboardLayout(draft);
      close();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet ariaLabel="Customize dashboard" onClose={onClose} surfaceClassName="flex max-h-[92dvh] w-full max-w-2xl flex-col">
      {(close) => (
        <>
          <div className="border-b border-rule px-5 pb-4 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">Customize dashboard</h2>
            <p className="mt-1 text-[12.5px] text-faint">Choose what shows on your dashboard and in what order. This changes the layout only, never your records.</p>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            <fieldset>
              <legend className="eyebrow mb-2">Preset</legend>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Layout preset">
                {PRESET_KEYS.map((k) => {
                  const selected = draft.preset === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => update({ ...presetLayout(k), collapsed: draft.collapsed }, `${PRESETS[k].label} layout selected.`)}
                      className={`press rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${selected ? 'border-brand bg-brand-soft' : 'border-rule hover:border-rule-strong hover:bg-raised/40'}`}
                    >
                      <span className="block text-[13.5px] font-medium text-ink">
                        {PRESETS[k].label}
                        {selected && isModified(draft) && <span className="ml-1.5 text-[11.5px] font-normal text-faint">(changed)</span>}
                      </span>
                      <span className="block text-[11.5px] text-faint">{PRESETS[k].description}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="mt-5">
              <h3 className="eyebrow mb-2">Preview</h3>
              <LayoutPreview layout={draft} />
            </div>

            <div className="mt-5">
              <h3 className="eyebrow mb-1">Sections</h3>
              <p className="mb-2 text-[11.5px] text-faint">Drag a row, or use the arrows. Hidden sections are still one tap away in the dock and the search menu.</p>
              <SortableList
                ids={draft.order}
                onReorder={(order) => update({ order: order as SectionKey[] })}
                labelOf={(id) => SECTIONS[id as SectionKey].label}
              >
                <ul aria-label="Dashboard sections" className="space-y-1.5">
                  {draft.order.map((key, i) => {
                    const meta = SECTIONS[key];
                    const required = REQUIRED.has(key);
                    const isHidden = hidden.has(key);
                    const isCollapsed = collapsed.has(key);
                    return (
                      <li key={key}>
                        <SortableRow id={key}>
                          {(handle) => (
                            <div
                              data-testid={`customize-row-${key}`}
                              className={`flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 ${isHidden ? 'border-dashed border-rule bg-transparent' : 'border-rule bg-raised/40'}`}
                            >
                              <DragHandle {...handle} visible label={`Drag ${meta.label}`} />
                              <span className="min-w-0 flex-1">
                                <span className={`block truncate text-[13.5px] font-medium ${isHidden ? 'text-faint' : 'text-ink'}`}>
                                  {meta.label}
                                  {isHidden && <span className="ml-1.5 text-[11px] font-normal">Hidden</span>}
                                  {!isHidden && isCollapsed && <span className="ml-1.5 text-[11px] font-normal text-faint">Collapsed</span>}
                                </span>
                                <span className="block truncate text-[11.5px] text-faint">{required ? 'Always shown' : meta.description}</span>
                              </span>
                              <IconToggle id={`move-up-${key}`} label={`Move ${meta.label} up`} disabled={i === 0} onClick={() => move(key, -1)}>
                                <ArrowUp size={15} aria-hidden="true" />
                              </IconToggle>
                              <IconToggle id={`move-down-${key}`} label={`Move ${meta.label} down`} disabled={i === draft.order.length - 1} onClick={() => move(key, 1)}>
                                <ArrowDown size={15} aria-hidden="true" />
                              </IconToggle>
                              {!required && (
                                <>
                                  <IconToggle
                                    label={isCollapsed ? `Expand ${meta.label}` : `Collapse ${meta.label}`}
                                    pressed={isCollapsed}
                                    disabled={isHidden}
                                    onClick={() => update({ collapsed: toggle(draft.collapsed, key, !isCollapsed) }, `${meta.label} ${isCollapsed ? 'expanded' : 'collapsed'}.`)}
                                  >
                                    {isCollapsed ? <Maximize2 size={14} aria-hidden="true" /> : <Minimize2 size={14} aria-hidden="true" />}
                                  </IconToggle>
                                  <IconToggle
                                    label={isHidden ? `Show ${meta.label}` : `Hide ${meta.label}`}
                                    pressed={isHidden}
                                    onClick={() => update({ hidden: toggle(draft.hidden, key, !isHidden) }, `${meta.label} ${isHidden ? 'shown' : 'hidden'}.`)}
                                  >
                                    {isHidden ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                                  </IconToggle>
                                </>
                              )}
                            </div>
                          )}
                        </SortableRow>
                      </li>
                    );
                  })}
                </ul>
              </SortableList>
            </div>
            <p className="sr-only" role="status" aria-live="polite">
              {status}
            </p>
          </div>

          <div className="safe-bottom flex flex-wrap items-center justify-between gap-2 border-t border-rule px-5 py-3.5 sm:pb-3.5">
            <button
              type="button"
              onClick={() => update({ ...DEFAULT_LAYOUT }, 'Default layout restored. Save to keep it.')}
              disabled={isDefault}
              className="btn-glass press inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] disabled:opacity-50"
            >
              <RotateCcw size={13} aria-hidden="true" /> Restore default
            </button>
            <div className="flex gap-2">
              <button type="button" onClick={close} className="btn-glass press rounded-full px-4 py-2 text-[13px]">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void save(close)}
                disabled={!changed || saving}
                className="press rounded-full bg-brand-gradient px-5 py-2 text-[13px] font-medium text-on-cta disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save layout'}
              </button>
            </div>
          </div>
        </>
      )}
    </Sheet>
  );
}

function IconToggle({
  id,
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  id?: string;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      id={id}
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-faint transition-colors hover:bg-raised/70 hover:text-ink disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/** A schematic of the desktop arrangement, so the result is clear before saving. */
function LayoutPreview({ layout }: { layout: DashboardLayout }) {
  const collapsed = new Set(layout.collapsed);
  const rows = packRows(layout);
  const name = (k: SectionKey | null) => (k ? SECTIONS[k].label : '');
  const description = rows
    .map((r) => (r.kind === 'full' ? name(r.key) : [r.main, ...r.side].filter(Boolean).map((k) => name(k)).join(' beside ')))
    .join(', then ');
  const box = (key: SectionKey) => (
    <div
      key={key}
      className={`truncate rounded-lg border border-rule px-2 text-[10.5px] text-muted ${collapsed.has(key) ? 'bg-transparent py-0.5' : 'bg-raised/60 py-2'}`}
      title={SECTIONS[key].label}
    >
      {SECTIONS[key].label}
    </div>
  );
  return (
    <div className="space-y-1.5 rounded-2xl border border-rule bg-raised/20 p-2.5" aria-label={`Preview: ${description}`} role="img">
      {rows.map((r, i) =>
        r.kind === 'full' ? (
          <div key={r.key}>{box(r.key)}</div>
        ) : !r.main ? (
          <div key={i} className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(3, r.side.length)}, minmax(0, 1fr))` }}>
            {r.side.map(box)}
          </div>
        ) : !r.side.length ? (
          <div key={i}>{box(r.main)}</div>
        ) : (
          <div key={i} className="grid grid-cols-[7fr_5fr] items-start gap-1.5">
            {box(r.main)}
            <div className="space-y-1.5">{r.side.map(box)}</div>
          </div>
        ),
      )}
    </div>
  );
}
