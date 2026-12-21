import { useState } from 'react';
import type { Account, Category, IncomeCategory } from '../types';
import { loadDemoData } from '../lib/demoData';

const DISMISS_KEY = 'ft.demoDismissed';

/**
 * Shown only while the ledger is completely empty, so a new user can see the
 * budgets, charts and full-history view populated before entering a single
 * real transaction — rather than a blank dashboard with no obvious next step.
 */
export function DemoDataBanner({
  categories,
  accounts,
  incomeCategories,
  onChanged,
}: {
  categories: Category[];
  accounts: Account[];
  incomeCategories: IncomeCategory[];
  onChanged: () => void;
}) {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');
  const [loading, setLoading] = useState(false);

  if (dismissed) return null;

  function dismiss() {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  }

  async function load() {
    setLoading(true);
    try {
      await loadDemoData(categories, accounts, incomeCategories);
      onChanged();
      dismiss();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="spatial edge-flow intro-rise mb-4 flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div>
        <p className="font-display text-[15px] font-semibold text-ink">New here? <span className="text-brand-gradient">Take it for a spin.</span></p>
        <p className="text-[12.5px] text-muted">
          Load a few months of sample expenses, income and transfers to see the budgets, charts
          and full history in action — delete them anytime from Full history.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="press rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta disabled:opacity-60"
        >
          {loading ? 'Loading…' : 'Load sample data'}
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="btn-glass rounded-full px-4 py-2 text-[13px]"
        >
          No thanks
        </button>
      </div>
    </div>
  );
}
