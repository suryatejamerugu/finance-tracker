import { db, DEFAULT_SETTINGS } from './db';
import { DEFAULT_LAYOUT, normalizeLayout, normalizeWalletPrefs, type DashboardLayout, type WalletPrefs } from './dashboardLayout';

/**
 * Saving dashboard and wallet presentation preferences. They live on the
 * settings row, so they survive reloads and updates, travel with backups and
 * Drive sync, and stay apart in demo mode (its own database). These writes
 * touch only those two fields; no financial record is read or changed.
 */
async function patchSettings(patch: (s: typeof DEFAULT_SETTINGS) => Partial<typeof DEFAULT_SETTINGS>) {
  await db.transaction('rw', db.settings, async () => {
    const s = (await db.settings.get('settings')) ?? DEFAULT_SETTINGS;
    await db.settings.put({ ...s, ...patch(s), id: 'settings', updatedAt: Date.now() });
  });
}

export function saveDashboardLayout(layout: DashboardLayout): Promise<void> {
  return patchSettings(() => ({ dashboard: normalizeLayout(layout) }));
}

/** Back to the default arrangement. Presentation only: records, balances and other settings are untouched. */
export function resetDashboardLayout(): Promise<void> {
  return saveDashboardLayout(DEFAULT_LAYOUT);
}

const LEGACY_VIEW_KEY = 'ft.walletView';

export function legacyWalletView(): string | null {
  try {
    return localStorage.getItem(LEGACY_VIEW_KEY);
  } catch {
    return null;
  }
}

export function saveWalletPrefs(change: Partial<WalletPrefs>): Promise<void> {
  if (change.view) {
    try {
      localStorage.setItem(LEGACY_VIEW_KEY, change.view);
    } catch {
      // Storage unavailable: the settings row still keeps it.
    }
  }
  return patchSettings((s) => ({ wallet: normalizeWalletPrefs({ ...normalizeWalletPrefs(s.wallet, legacyWalletView()), ...change }) }));
}
