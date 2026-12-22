import { useState } from 'react';
import { FlaskConical, RotateCcw, LogOut } from 'lucide-react';
import { exitDemo } from '../lib/mode';
import { resetDemoDatabase } from '../lib/db';

/**
 * Always visible in demo mode, so nobody mistakes the sample data for their
 * own. Reset rebuilds the sample data; Exit returns to the real app, which
 * demo mode never opened or changed.
 */
export function DemoModeBar() {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function reset() {
    setBusy(true);
    try {
      await resetDemoDatabase();
      window.location.reload();
    } catch {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mb-3 max-w-[1440px] px-4 sm:px-6 lg:px-8" role="region" aria-label="Demo mode">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-amber/30 bg-amber-soft px-4 py-2.5 text-[12.5px] text-ink">
        <p className="flex items-center gap-2">
          <FlaskConical size={15} className="shrink-0 text-amber" aria-hidden="true" />
          <span>
            <strong className="font-semibold">Demo mode.</strong> All data here is fictional. Changes stay in this demo, and Drive backup is off.
          </span>
        </p>
        <span className="flex shrink-0 items-center gap-2">
          {confirming ? (
            <>
              <span className="text-muted">Start over with fresh sample data?</span>
              <button type="button" onClick={() => void reset()} disabled={busy} className="btn-glass rounded-full px-3 py-1 font-medium">
                {busy ? 'Resetting…' : 'Reset'}
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="rounded-full px-2 py-1 text-muted hover:text-ink">
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setConfirming(true)} className="btn-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1">
                <RotateCcw size={13} aria-hidden="true" /> Reset demo
              </button>
              <button type="button" onClick={exitDemo} className="btn-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1">
                <LogOut size={13} aria-hidden="true" /> Exit demo
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}
