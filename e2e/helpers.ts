import { expect, test as base, type Page } from '@playwright/test';

/** Collects page errors and console errors, and fails the test if there were any. */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => {
        if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)\.com/.test(m.text())) errors.push(m.text());
      });
      await use(errors);
      expect(errors, 'console or page errors').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** Opens demo mode with motion reduced, so tests don't wait on animations. */
export async function openDemo(page: Page, path = '/') {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('demo:ft.motion', 'minimal');
      localStorage.setItem('ft.motion', 'minimal');
      sessionStorage.setItem('ft.introPlayed', '1');
    } catch {
      /* storage blocked: the app still works */
    }
  });
  await page.goto('/demo');
  await expect(page.getByText('Demo mode.').first()).toBeVisible();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  if (path !== '/') await page.goto(path);
}

/** Row count in an IndexedDB store, read directly (no app code involved). */
export function countRows(page: Page, db: string, stores: string[]): Promise<number> {
  return page.evaluate(
    async ({ db, stores }) => {
      const req = indexedDB.open(db);
      const conn = await new Promise<IDBDatabase>((res, rej) => {
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      let total = 0;
      for (const s of stores) {
        total += await new Promise<number>((res) => {
          const q = conn.transaction(s).objectStore(s).count();
          q.onsuccess = () => res(q.result);
        });
      }
      conn.close();
      return total;
    },
    { db, stores },
  );
}

export const TX_STORES = ['expenses', 'incomes', 'transfers'];

export async function openPalette(page: Page) {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search and commands' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Runs a command from the Ctrl/Cmd+K menu by typing its name. */
export async function runCommand(page: Page, text: string) {
  const dialog = await openPalette(page);
  await page.keyboard.type(text);
  await expect(dialog.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Enter');
}

/** The wallet shows a preview of a few accounts; this lists every one (no-op when they all fit). */
export async function showAllAccounts(page: Page) {
  const button = page.locator('#sec-wallet').getByRole('button', { name: /^Show all \d+ accounts/ });
  if (await button.count()) await button.click();
}
