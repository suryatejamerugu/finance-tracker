import { readFileSync } from 'node:fs';
import { expect, openDemo, runCommand, test } from './helpers';

test('PDF export: built on the device, no name or email by default', async ({ page }) => {
  await openDemo(page);
  const external: string[] = [];
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    if (host !== 'localhost' && !host.startsWith('fonts.g')) external.push(host);
  });
  await runCommand(page, 'full history');
  await page.getByRole('button', { name: 'Export PDF…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export a PDF report' });
  await expect(dialog).toContainText('Nothing is uploaded.');
  await expect(dialog).toContainText('does not include your name or email');
  await dialog.getByLabel('Period').selectOption('last3');
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Create PDF' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^finance-tracker-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}-USD\.pdf$/);
  const bytes = readFileSync((await download.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(20_000);
  expect(external).toEqual([]);
});

test('PDF and CSV ask before including amounts in privacy mode', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Hide balances' }).first().click();
  await runCommand(page, 'full history');
  let asked = '';
  page.once('dialog', (d) => {
    asked = d.message();
    void d.dismiss();
  });
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect.poll(() => asked).toContain('Amounts are hidden');

  await page.getByRole('button', { name: 'Export PDF…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export a PDF report' });
  await expect(dialog.getByLabel('Hide amounts in the PDF')).toBeChecked();
  await dialog.getByLabel('Show amounts in the PDF').check();
  await expect(dialog.getByRole('button', { name: 'Create PDF' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /I understand/ }).check();
  await expect(dialog.getByRole('button', { name: 'Create PDF' })).toBeEnabled();
});
