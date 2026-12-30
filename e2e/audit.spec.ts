import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, openDemo, runCommand, test, showAllAccounts } from './helpers';

const amounts = async (page: Page) => {
  await page.waitForTimeout(500);
  return (await page.locator('body').innerText()).match(/[$₹]\s?[\d,]+(\.\d\d)?/g)?.length ?? 0;
};

test('privacy mode hides every amount on every page, sheet and search result', async ({ page }) => {
  await openDemo(page);
  expect(await amounts(page)).toBeGreaterThan(20);
  await page.getByRole('button', { name: 'Hide balances' }).first().click();
  expect(await amounts(page)).toBe(0);
  for (const path of ['/reports', '/review']) {
    await page.goto(path);
    expect(await amounts(page), path).toBe(0);
  }
  await page.goto('/');
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  await runCommand(page, 'full history');
  expect(await amounts(page), 'full history').toBe(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('coffee');
  expect(await amounts(page), 'search').toBe(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /View all investments/ }).click();
  expect(await amounts(page), 'investments').toBe(0);
  await page.keyboard.press('Escape');
  await runCommand(page, 'all loans');
  expect(await amounts(page), 'loans').toBe(0);
});

test('backup and restore round trip: same records, same figures; bad files change nothing', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-phone', 'the data menu is in the desktop top bar');
  await openDemo(page);
  const tables = ['accounts', 'categories', 'incomeCategories', 'expenses', 'incomes', 'transfers', 'savingsGoals', 'recurringEntries', 'loans', 'loanEvents', 'investmentPlatforms', 'investmentTypes', 'investmentActivities', 'investmentAssets'];
  const state = () =>
    page.evaluate(async (tables) => {
      const conn: IDBDatabase = await new Promise((res) => { const r = indexedDB.open('ledgerlight-demo'); r.onsuccess = () => res(r.result); });
      const out: Record<string, string[]> = {};
      for (const t of tables) {
        out[t] = await new Promise((res) => {
          const q = conn.transaction(t).objectStore(t).getAll();
          q.onsuccess = () => res((q.result as Array<{ id: string; deleted: boolean; amount?: number }>).filter((r) => !r.deleted).map((r) => `${r.id}:${r.amount ?? ''}`).sort());
        });
      }
      conn.close();
      return out;
    }, tables);
  const figures = async () => {
    await page.waitForTimeout(400);
    await showAllAccounts(page);
    const wallet = await page.locator('#wallet-cards [aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    const facts = await page.locator('dl dd').allInnerTexts();
    return { wallet, facts };
  };
  const before = await state();
  const shown = await figures();

  await page.getByRole('button', { name: 'Your data: backup and restore' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a backup file' }).click()]);
  const file = info.outputPath('backup.json');
  writeFileSync(file, readFileSync((await download.path())!));
  await page.keyboard.press('Escape');

  // Change things after the backup: one edit, one delete.
  await runCommand(page, 'new expense');
  const d = page.getByRole('dialog', { name: 'New expense' });
  await d.getByRole('textbox', { name: 'Name', exact: true }).fill('After the backup');
  await d.getByLabel(/Amount/).first().fill('12');
  await d.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(d).toBeHidden();
  expect(await state()).not.toEqual(before);

  // A malformed file and a newer version's file are refused without changes.
  const bad = info.outputPath('bad.json');
  const snap = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(bad, JSON.stringify({ ...snap, expenses: [{ ...snap.expenses[0], amount: '12.50' }] }));
  const newer = info.outputPath('newer.json');
  writeFileSync(newer, JSON.stringify({ ...snap, schemaVersion: snap.schemaVersion + 1 }));
  const changed = await state();
  await page.getByRole('button', { name: 'Your data: backup and restore' }).click();
  await page.locator('input[type=file]').setInputFiles(bad);
  await expect(page.getByText(/amount that isn’t a whole number of cents\. Nothing was changed\./)).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(newer);
  await expect(page.getByText(/made by a newer version of the app/)).toBeVisible();
  expect(await state()).toEqual(changed);

  // The real backup restores exactly, and restoring twice adds nothing.
  for (let i = 0; i < 2; i++) {
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('button', { name: 'Replace my data' }).click();
    await expect(page.getByText(/^Restored /)).toBeVisible();
  }
  expect(await state()).toEqual(before);
  await page.keyboard.press('Escape');
  expect(await figures()).toEqual(shown);
});

test('logging a bill from Upcoming writes one row, even on a double click and after a reload', async ({ page }) => {
  await openDemo(page);
  const occurrences = () =>
    page.evaluate(async () => {
      const conn: IDBDatabase = await new Promise((res) => { const r = indexedDB.open('ledgerlight-demo'); r.onsuccess = () => res(r.result); });
      const all: Array<{ recurringId?: string; occurrence?: string; deleted: boolean }> = [];
      for (const t of ['expenses', 'incomes', 'transfers']) {
        all.push(...(await new Promise<typeof all>((res) => { const q = conn.transaction(t).objectStore(t).getAll(); q.onsuccess = () => res(q.result); })));
      }
      conn.close();
      return all.filter((r) => r.recurringId && !r.deleted).map((r) => `${r.recurringId}@${r.occurrence}`);
    });
  const before = await occurrences();
  await page.locator('#bills-title').scrollIntoViewIfNeeded();
  await page.getByRole('radio', { name: '30 days' }).or(page.getByRole('button', { name: '30 days' })).first().click();
  const list = page.getByRole('list', { name: 'Next 30 days' });
  await list.getByRole('button', { name: 'Log', exact: true }).first().dblclick();
  await expect.poll(async () => (await occurrences()).length).toBe(before.length + 1);
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  await page.waitForTimeout(500);
  const after = await occurrences();
  expect(after.length).toBe(before.length + 1);
  expect(new Set(after).size).toBe(after.length);
});

test('animated totals finish on the exact amount, to the cent', async ({ page }) => {
  await openDemo(page);
  const pairs = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[aria-hidden="true"] + .sr-only')]
        .filter((sr) => /\d/.test(sr.textContent ?? ''))
        .map((sr) => [sr.previousElementSibling?.textContent ?? '', sr.textContent ?? '']),
    );
  await expect.poll(async () => (await pairs()).filter(([shown, real]) => shown !== real), { timeout: 15_000 }).toEqual([]);
  expect((await pairs()).length).toBeGreaterThan(3);
});
