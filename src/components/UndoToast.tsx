import { useSyncExternalStore } from 'react';
import { RotateCcw } from 'lucide-react';
import { dismissUndo, DURATION_MS, getUndoState, performUndo, subscribeUndo } from '../lib/undo';

/**
 * A single, app-wide "Undo" toast — every edit and delete in store.ts records
 * what it overwrote, and this is the one place that offers to put it back.
 * It rises above the dock on a spring curve, and a thin bar drains for
 * exactly as long as the undo stays available.
 */
export function UndoToast({ onChanged }: { onChanged: () => void }) {
  const state = useSyncExternalStore(subscribeUndo, getUndoState);
  if (!state) return null;

  async function undo() {
    await performUndo();
    onChanged();
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[104px] z-[70] flex justify-center px-4 md:bottom-[96px]">
      <div
        key={`${state.id}-${state.label}`}
        role="status"
        className="glass pointer-events-auto relative flex items-center gap-3 overflow-hidden rounded-2xl py-2.5 pl-3.5 pr-3"
        style={{ animation: 'toast-in 0.5s var(--ease-out-expo)' }}
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-soft text-brand" aria-hidden="true">
          <RotateCcw size={14} />
        </span>
        <span className="text-[13px] text-muted">{state.label}.</span>
        <button type="button" onClick={() => void undo()} className="press rounded-full bg-brand-gradient px-3 py-1 text-[12.5px] font-medium text-on-cta">
          Undo
        </button>
        <button type="button" onClick={dismissUndo} aria-label="Dismiss" className="p-1.5 text-[13px] text-faint hover:text-ink">
          ✕
        </button>
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-[2px] w-full origin-left bg-gradient-to-r from-brand to-brand-2"
          style={{ animation: `drain ${DURATION_MS}ms linear forwards` }}
        />
      </div>
    </div>
  );
}
