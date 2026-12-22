import { expect, test } from './helpers';

// Uses a fresh browser profile: the "real" database here is a throwaway one
// created for the test, never anyone's actual records.
test('demo mode never touches the real database or settings', async ({ page }) => {
  await page.goto('/');
  await page.locator('#main').waitFor();
  await page.evaluate(async () => {
    const req = indexedDB.open('ledgerlight');
    const db = await new Promise<IDBDatabase>((res) => (req.onsuccess = () => res(req.result)));
    const tx = db.transaction('expenses', 'readwrite');
    tx.objectStore('expenses').put({ id: 'real-marker', name: 'REAL MARKER', amount: 4242, date: '2026-12-01', categoryId: null, accountId: null, text: '', updatedAt: 5, deleted: false });
    await new Promise((res) => (tx.oncomplete = res));
    db.close();
    localStorage.setItem('ft.visualTheme', 'emerald');
  });
  // Let the real app finish its own first-load writes (it records which goals
  // are already reached) before taking the snapshot the demo must not change.
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ft.celebratedGoals'))).not.toBeNull();
  const realStorage = await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));

  await page.goto('/demo');
  await expect(page.getByText('Demo mode.').first()).toBeVisible();
  await expect(page.getByText('Everyday Checking').first()).toBeVisible();
  await expect(page.getByText('REAL MARKER')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /Demo data/ }).first()).toBeVisible(); // icon-only on phones
  await page.getByRole('button', { name: 'Appearance: theme and motion' }).first().click();
  await page.getByRole('button', { name: /Pearl Glass/ }).click();
  await page.keyboard.press('Escape');

  await page.getByText('Exit demo').first().click();
  await expect(page.getByText('Demo mode.')).toHaveCount(0);
  const after = await page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => !k.startsWith('demo:')).sort()));
  expect(after).toBe(realStorage);
  const real = await page.evaluate(async () => {
    const req = indexedDB.open('ledgerlight');
    const db = await new Promise<IDBDatabase>((res) => (req.onsuccess = () => res(req.result)));
    const keys = await new Promise<IDBValidKey[]>((res) => {
      const q = db.transaction('expenses').objectStore('expenses').getAllKeys();
      q.onsuccess = () => res(q.result);
    });
    db.close();
    return keys.map(String);
  });
  expect(real).toContain('real-marker');
  expect(real.filter((k) => k.startsWith('demo-'))).toEqual([]);
});
