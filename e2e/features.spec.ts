import { countRows, expect, openDemo, openPalette, runCommand, test } from './helpers';

test('command menu: search, privacy and navigation', async ({ page }) => {
  await openDemo(page);
  const palette = await openPalette(page);
  await page.keyboard.type('groceries');
  await expect(palette.getByRole('listbox')).toContainText('$');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Hide balances' }).first().click();
  await openPalette(page);
  await page.keyboard.type('g');
  await expect(palette.getByRole('listbox')).not.toContainText('Transactions');
  await page.keyboard.type('roceries');
  await expect(palette.getByRole('listbox')).toContainText('Groceries');
  await expect(palette.getByRole('listbox')).not.toContainText('$');
});

test('reconciliation never changes a balance without a note and confirmation', async ({ page }) => {
  await openDemo(page);
  const before = await countRows(page, 'ledgerlight-demo', ['incomes', 'expenses']);
  await runCommand(page, 'reconcile');
  const dialog = page.getByRole('dialog', { name: 'Reconcile an account' });
  await dialog.locator('select').first().selectOption({ label: 'Everyday Checking (USD)' });
  await dialog.locator('input[inputmode=decimal]').fill('100');
  await expect(dialog).toContainText('Difference');
  await dialog.getByRole('button', { name: /Add an adjustment/ }).click();
  const add = dialog.getByRole('button', { name: 'Add adjustment' });
  await expect(add).toBeDisabled();
  await dialog.getByPlaceholder(/For example/).fill('E2E check');
  await expect(add).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await add.click();
  await expect(dialog).toBeHidden();
  expect(await countRows(page, 'ledgerlight-demo', ['incomes', 'expenses'])).toBe(before + 1);
});

test('upcoming cash flow: skip and undo', async ({ page }) => {
  await openDemo(page);
  await page.locator('#bills-title').scrollIntoViewIfNeeded();
  await page.getByRole('radio', { name: '30 days' }).or(page.getByRole('button', { name: '30 days' })).first().click();
  const list = page.getByRole('list', { name: 'Next 30 days' });
  await expect(list).toBeVisible();
  await list.getByRole('button', { name: 'Skip' }).first().click();
  await expect(list).toContainText('Skipped');
  await list.getByRole('button', { name: 'Undo skip' }).first().click();
  await expect(list).not.toContainText('Skipped');
});

test('monthly review marks an unfinished month as in progress', async ({ page }) => {
  await openDemo(page, '/review');
  await expect(page.getByText(/In progress: day \d+ of \d+/)).toBeVisible();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByText('Complete month, compared with the month before.')).toBeVisible();
});

test('command menu: a named command runs first, a keyword match does not jump ahead', async ({ page }) => {
  await openDemo(page);
  const palette = await openPalette(page);
  await page.keyboard.type('pay aurora');
  await expect(palette.getByRole('option').first()).toContainText('Pay Aurora Rewards Card');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('paycheck');
  await expect(palette.getByRole('option').first()).not.toContainText('New income');
});
