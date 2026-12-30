import { countRows, expect, openDemo, runCommand, test, TX_STORES } from './helpers';

test('add, edit, delete and undo an expense', async ({ page }) => {
  await openDemo(page);
  const before = await countRows(page, 'ledgerlight-demo', TX_STORES);

  await runCommand(page, 'new expense');
  let dialog = page.getByRole('dialog', { name: 'New expense' });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('E2E bookshop');
  await dialog.getByLabel(/Amount/).first().fill('12.34');
  await dialog.getByLabel('Category', { exact: true }).selectOption({ label: 'Entertainment/Shopping' });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await countRows(page, 'ledgerlight-demo', TX_STORES)).toBe(before + 1);
  await expect(page.locator('#sec-activity')).toContainText('E2E bookshop');

  // Edit through search: Enter on the result opens the editor.
  const palette = page.getByRole('dialog', { name: 'Search and commands' });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('E2E bookshop');
  await expect(palette.getByRole('option', { name: /E2E bookshop/ }).first()).toBeVisible();
  await page.keyboard.press('Enter');
  dialog = page.getByRole('dialog').filter({ hasText: 'Save changes' });
  await dialog.getByLabel(/Amount/).first().fill('20');
  await dialog.getByRole('button', { name: /Save changes/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#sec-activity')).toContainText('$20.00');

  // Delete from Full history, then undo.
  await runCommand(page, 'full history');
  const history = page.getByRole('dialog', { name: 'Full history' });
  page.once('dialog', (d) => d.accept());
  await history.getByRole('button', { name: 'Delete E2E bookshop' }).click();
  await expect(history.getByRole('button', { name: 'Delete E2E bookshop' })).toHaveCount(0);
  expect(await countRows(page, 'ledgerlight-demo', TX_STORES)).toBe(before + 1); // soft delete: the row is kept, marked deleted
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(history.getByRole('button', { name: 'Delete E2E bookshop' })).toHaveCount(1);
});

test('a payment to a credit card is recorded as a card payment, not spending', async ({ page }) => {
  await openDemo(page);
  const spending = page.locator('[aria-labelledby="spending-title"] .figure .sr-only').first();
  const before = await spending.textContent();
  await runCommand(page, 'pay aurora');
  const dialog = page.getByRole('dialog', { name: 'New transfer' });
  await expect(dialog.getByLabel('To account').locator('option:checked')).toContainText('Aurora Rewards Card');
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('E2E card payment');
  await dialog.getByLabel(/Amount/).first().fill('50');
  await expect(dialog.getByLabel('Transfer type').locator('option:checked')).toHaveText('Credit card payment');
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect(dialog).toBeHidden();
  await expect(spending).toHaveText(before ?? '');
});

test('category suggestions come from history and never override a choice', async ({ page }) => {
  await openDemo(page);
  await runCommand(page, 'new expense');
  const dialog = page.getByRole('dialog').last();
  const category = dialog.getByLabel('Category', { exact: true });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Groceries');
  await expect(category.locator('option:checked')).toHaveText('Groceries');
  await expect(dialog).toContainText('You used Groceries');
  await category.selectOption({ label: 'Travel' });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Groceries again');
  await expect(category.locator('option:checked')).toHaveText('Travel');
});

test('a double click on Save writes one transaction, and negative amounts are refused', async ({ page }) => {
  await openDemo(page);
  const before = await countRows(page, 'ledgerlight-demo', TX_STORES);
  await runCommand(page, 'new expense');
  const d = page.getByRole('dialog', { name: 'New expense' });
  await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Double click');
  await d.getByLabel(/Amount/).first().fill('-5');
  await d.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(d.getByRole('alert')).toHaveText(/Enter a positive amount/);
  await d.getByLabel(/Amount/).first().fill('1e9');
  await d.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(d.getByRole('alert')).toHaveText('Enter an amount');
  await d.getByLabel(/Amount/).first().fill('5');
  await d.getByRole('button', { name: 'Save', exact: true }).dblclick();
  await expect(d).toBeHidden();
  await page.waitForTimeout(300);
  expect(await countRows(page, 'ledgerlight-demo', TX_STORES)).toBe(before + 1);
});
