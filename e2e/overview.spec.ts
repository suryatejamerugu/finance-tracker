import { expect, openDemo, test } from './helpers';

test('overview shows the demo data and every main card', async ({ page }) => {
  await openDemo(page);
  for (const id of ['orbit-title', 'spending-title', 'income-title', 'net-title', 'bills-title']) {
    await expect(page.locator(`[aria-labelledby="${id}"]`).first()).toBeVisible();
  }
  for (const id of ['sec-wallet', 'sec-activity']) await expect(page.locator(`#${id}`)).toBeVisible();
  await expect(page.getByText('Everyday Checking').first()).toBeVisible();
});

test('pages open from their addresses', async ({ page }) => {
  await openDemo(page);
  await page.goto('/reports');
  await expect(page.getByText('Reports use your selected currency.')).toBeVisible();
  await page.goto('/review');
  await expect(page.getByText('Monthly review').first()).toBeVisible();
  await page.goto('/about');
  await expect(page.getByRole('heading', { name: 'About Finance Tracker' })).toBeVisible();
  await expect(page.locator('main').getByRole('link', { name: 'Send feedback' })).toBeVisible();
});

test('the chosen theme is kept after a reload', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Appearance: theme and motion' }).first().click();
  await page.getByRole('button', { name: /Pearl Glass/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pearl');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pearl');
});

test('privacy mode hides amounts on the overview', async ({ page }) => {
  await openDemo(page);
  const tile = page.locator('[aria-labelledby="spending-title"]').first();
  await expect(tile).toContainText('$');
  await page.getByRole('button', { name: 'Hide balances' }).first().click();
  await expect(tile).not.toContainText('$');
  await page.getByRole('button', { name: 'Show balances' }).first().click();
  await expect(tile).toContainText('$');
});
