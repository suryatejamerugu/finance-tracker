import { useState } from 'react';
import { DEMO_PATH } from '../lib/mode';

const DISMISS_KEY = 'ft.demoDismissed';

/**
 * Shown only while the ledger is completely empty. Instead of writing sample
 * rows into your own data (which you'd then have to delete), it opens the
 * separate demo, which has its own database and never touches yours.
 */
export function DemoDataBanner() {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  if (dismissed) return null;

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
    setDismissed(true);
  }

  return (
    <div className="spatial edge-flow intro-rise mb-4 flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div>
        <p className="font-display text-[15px] font-semibold text-ink">New here?</p>
        <p className="text-[12.5px] text-muted">
          Try the demo to see six months of sample data. It runs separately, so nothing you do there changes this ledger.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <a href={DEMO_PATH} className="press rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta">
          Open the demo
        </a>
        <button type="button" onClick={dismiss} className="btn-glass rounded-full px-4 py-2 text-[13px]">
          No thanks
        </button>
      </div>
    </div>
  );
}
