/**
 * Demo mode: a separate, fully fictional copy of the app for portfolio
 * visitors, reachable at /demo (or ?demo=1 on any page).
 *
 * Isolation is structural, not a promise each feature has to keep:
 *  - IndexedDB: demo uses its own database, `ledgerlight-demo` (lib/db.ts).
 *    The real `ledgerlight` database is never opened in demo mode.
 *  - localStorage: every key read or written in demo mode is transparently
 *    prefixed with `demo:` (see installDemoStorage), so theme, filters, the
 *    Drive sign-in token and sync bookkeeping can't read or touch the real ones.
 *  - Sync: Drive backup is disabled (google.isConfigured() returns false
 *    and useSync never runs a sync) so demo records can never reach a backup.
 *
 * The flag lives in sessionStorage, so demo mode stays on while you navigate
 * and reload in that tab, and a new tab opens your real data as usual.
 * This module must be imported before anything else (see main.tsx).
 */
export const DEMO_DB_NAME = 'ledgerlight-demo';
export const REAL_DB_NAME = 'ledgerlight';
const FLAG = 'ft.demo';
const PREFIX = 'demo:';

function detect(): boolean {
  if (typeof window === 'undefined') return false;
  const url = new URL(window.location.href);
  const path = url.pathname.replace(/\/+$/, '');
  const param = url.searchParams.get('demo');
  try {
    if (param === '0') {
      window.sessionStorage.removeItem(FLAG);
      url.searchParams.delete('demo');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      return false;
    }
    if (path === '/demo' || param === '1' || param === '') {
      window.sessionStorage.setItem(FLAG, '1');
      url.searchParams.delete('demo');
      // /demo itself is not a page: show the overview, keep the rest of the URL.
      const nextPath = path === '/demo' ? '/' : url.pathname;
      window.history.replaceState(null, '', nextPath + url.search + url.hash);
      return true;
    }
    return window.sessionStorage.getItem(FLAG) === '1';
  } catch {
    // No sessionStorage (very locked-down browser): only the URL decides.
    return path === '/demo' || param === '1';
  }
}

export const IS_DEMO = detect();

/** Prefixes every localStorage key in demo mode, so nothing the demo stores can collide with the real app's keys. */
function installDemoStorage() {
  let real: Storage;
  try {
    real = window.localStorage;
  } catch {
    return;
  }
  const demoKeys = () => {
    const keys: string[] = [];
    for (let i = 0; i < real.length; i++) {
      const k = real.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    return keys;
  };
  const scoped: Storage = {
    get length() {
      return demoKeys().length;
    },
    key: (i: number) => demoKeys()[i]?.slice(PREFIX.length) ?? null,
    getItem: (k: string) => real.getItem(PREFIX + k),
    setItem: (k: string, v: string) => real.setItem(PREFIX + k, v),
    removeItem: (k: string) => real.removeItem(PREFIX + k),
    clear: () => demoKeys().forEach((k) => real.removeItem(k)),
  };
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => scoped });
  } catch {
    /* If the browser refuses, the demo still uses its own database and has sync disabled. */
  }
}

if (IS_DEMO) installDemoStorage();

/** Leaves demo mode and opens the real app. Nothing in the real database or storage was touched. */
export function exitDemo() {
  try {
    window.sessionStorage.removeItem(FLAG);
  } catch {
    /* ignore */
  }
  window.location.assign('/');
}

/** The URL a portfolio links to. */
export const DEMO_PATH = '/demo';
