import type { Page } from '@playwright/test';
import { expect, runCommand, test, showAllAccounts } from './helpers';

/*
 * The audit's independent financial scenario, entered through the app's own
 * forms in a fresh, empty profile (never demo or real data). Expected values
 * were worked out by hand:
 *   start: checking $1,000 · savings $100 · card $0 · loan $500
 *   1 salary $1,000 · 2 debit purchase $100 · 3 card purchase $200
 *   4 card payment $150 · 5 card refund $30 · 6 checking→savings $50
 *   7 loan payment $120 ($30 interest) · 8 investment $80 · 9 goal transfer $40
 */

async function fresh(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('ft.motion', 'minimal');
    sessionStorage.setItem('ft.introPlayed', '1');
  });
  await page.goto('/');
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  const skip = page.getByRole('button', { name: 'No thanks' });
  if (await skip.isVisible()) await skip.click();
}

async function addAccount(page: Page, name: string, type: string, amount: string) {
  await runCommand(page, 'new account');
  const d = page.getByRole('dialog', { name: 'New account' });
  await d.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await d.getByRole('button', { name: type, exact: true }).click();
  await d.getByRole('textbox', { name: /Initial amount|Amount already owed/ }).fill(amount);
  await d.getByRole('button', { name: /^Save/ }).click();
  await expect(d).toBeHidden();
}

async function add(page: Page, kind: 'expense' | 'income' | 'transfer', fill: (d: ReturnType<Page['getByRole']>) => Promise<void>) {
  await runCommand(page, `new ${kind}`);
  const d = page.getByRole('dialog', { name: `New ${kind}` });
  await fill(d);
  await d.getByRole('button', { name: /^Save/ }).click();
  await expect(d).toBeHidden();
}

/** A figure from the dashboard, read from the page the way a person sees it. */
const fact = (page: Page, label: string) => page.locator('dl div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}`) }) }).locator('dd').first();
const walletRow = (page: Page, name: string) => page.locator('#wallet-cards').getByRole('button', { name: new RegExp(`^${name},`) });

test('scenario: balances, liabilities, income, spending and cash reconcile through the UI', async ({ page }) => {
  test.setTimeout(120_000);
  await fresh(page);
  await addAccount(page, 'Audit Checking', 'Checking', '1000');
  await addAccount(page, 'Audit Savings', 'Savings', '100');
  await addAccount(page, 'Audit Card', 'Credit Card', '0');
  await addAccount(page, 'Audit Loan', 'Loan', '500');

  await add(page, 'income', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Paycheck');
    await d.getByLabel('Amount').fill('1000');
    await d.getByLabel('Source').selectOption({ label: 'Salary' });
    await d.getByLabel('Account').selectOption({ label: 'Audit Checking' });
  });
  await add(page, 'expense', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Market');
    await d.getByLabel('Amount').fill('100');
    await d.getByLabel('Category', { exact: true }).selectOption({ label: 'Groceries' });
    await d.getByLabel('Account').selectOption({ label: 'Audit Checking' });
  });
  await add(page, 'expense', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Headphones');
    await d.getByLabel('Amount').fill('200');
    await d.getByLabel('Category', { exact: true }).selectOption({ label: 'Entertainment/Shopping' });
    await d.getByLabel('Account').selectOption({ label: 'Audit Card' });
  });
  await add(page, 'transfer', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Card payment');
    await d.getByLabel('Amount').fill('150');
    await d.getByLabel('From account').selectOption({ label: 'From: Audit Checking (USD)' });
    await d.getByLabel('To account').selectOption({ label: 'To: Audit Card (USD)' });
    await expect(d.getByLabel('Transfer type').locator('option:checked')).toHaveText('Credit card payment');
  });
  await add(page, 'income', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Headphones refund');
    await d.getByLabel('Amount').fill('30');
    await d.getByLabel('Source').selectOption({ label: 'Return / Refund Credits' });
    await d.getByLabel('Account').selectOption({ label: 'Audit Card' });
  });
  await add(page, 'transfer', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('To savings');
    await d.getByLabel('Amount').fill('50');
    await d.getByLabel('From account').selectOption({ label: 'From: Audit Checking (USD)' });
    await d.getByLabel('To account').selectOption({ label: 'To: Audit Savings (USD)' });
  });
  await add(page, 'transfer', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Loan payment');
    await d.getByLabel('Amount').fill('120');
    await d.getByLabel('From account').selectOption({ label: 'From: Audit Checking (USD)' });
    await d.getByLabel('To account').selectOption({ label: 'To: Audit Loan (USD)' });
    await expect(d.getByLabel('Transfer type').locator('option:checked')).toHaveText('Loan repayment');
    await d.getByLabel('Interest portion').fill('30');
  });

  // 8. Investment from checking, through the Investments module.
  await page.locator('#sec-investments').scrollIntoViewIfNeeded();
  await runCommand(page, 'new investment platform');
  const plat = page.getByRole('dialog', { name: 'Add a platform' });
  await plat.getByLabel('Platform name').fill('Audit Broker');
  await plat.getByRole('button', { name: 'Add platform' }).click();
  await expect(plat).toBeHidden();
  await runCommand(page, 'log an investment');
  const form = page.getByRole('dialog', { name: 'Log an investment' });
  await form.getByLabel('Platform', { exact: true }).selectOption({ label: 'Audit Broker (USD)' });
  await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('80');
  await form.getByRole('group', { name: 'Money came from' }).getByRole('button', { name: 'My account' }).click();
  await form.getByLabel('Funding account').selectOption({ label: 'Audit Checking (USD)' });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  const close = page.getByRole('dialog', { name: 'Investments' });
  if (await close.isVisible()) await close.getByRole('button', { name: 'Close' }).click();

  await add(page, 'transfer', async (d) => {
    await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Emergency fund');
    await d.getByLabel('Amount').fill('40');
    await d.getByLabel('From account').selectOption({ label: 'From: Audit Checking (USD)' });
    await d.getByLabel('To account').selectOption({ label: 'To: Audit Savings (USD)' });
    await d.getByLabel('Budget category for this transfer').selectOption({ label: 'Counts toward: Emergency Fund' });
  });

  // Wallet.
  await showAllAccounts(page);
  await expect(walletRow(page, 'Audit Checking')).toHaveAccessibleName(/balance \$1,460\.00/);
  await expect(walletRow(page, 'Audit Savings')).toHaveAccessibleName(/balance \$190\.00/);
  await expect(walletRow(page, 'Audit Card')).toHaveAccessibleName(/\$20\.00/);
  await expect(walletRow(page, 'Audit Loan')).toHaveAccessibleName(/\$410\.00/);

  // Headline figures.
  await expect(fact(page, 'Net cash')).toHaveText('+$550.00');
  await expect(fact(page, 'Cash in')).toHaveText('$1,000.00');
  await expect(fact(page, 'Debt paid')).toHaveText('$240.00');
  await expect(fact(page, 'To savings')).toHaveText('$170.00');
  const hero = page.locator('span.text-muted', { hasText: /^Income \$/ }).first();
  await expect(hero).toHaveText(/Income \$1,000\.00\s*·\s*Spending \$300\.00/);

  // Spending breakdown: gross $330, credits $30, net $300.
  const breakdown = page.locator('[aria-labelledby="breakdown-title"]');
  await expect(breakdown).toContainText('$330.00');
  await expect(breakdown).toContainText('−$30.00');
  await expect(breakdown).toContainText('$300.00');

  // Editing the card purchase to $250: card owes $70, spending $350, checking unchanged.
  await runCommand(page, 'full history');
  const history = page.getByRole('dialog', { name: 'Full history' });
  await history.getByRole('button', { name: /Edit Headphones$/ }).click();
  const edit = page.getByRole('dialog').filter({ hasText: 'Save changes' });
  await edit.getByLabel('Amount').fill('250');
  await edit.getByRole('button', { name: /Save changes/ }).click();
  await expect(edit).toBeHidden();
  await history.getByRole('button', { name: 'Close' }).click();
  await showAllAccounts(page);
  await expect(walletRow(page, 'Audit Card')).toHaveAccessibleName(/\$70\.00/);
  await expect(walletRow(page, 'Audit Checking')).toHaveAccessibleName(/balance \$1,460\.00/);
  await expect(hero).toContainText('Spending $350.00');

  // Deleting the card payment: checking +$150, card owes $220, spending unchanged.
  await runCommand(page, 'full history');
  page.once('dialog', (d) => d.accept());
  await history.getByRole('button', { name: 'Delete Card payment' }).click();
  await history.getByRole('button', { name: 'Close' }).click();
  await showAllAccounts(page);
  await expect(walletRow(page, 'Audit Checking')).toHaveAccessibleName(/balance \$1,610\.00/);
  await expect(walletRow(page, 'Audit Card')).toHaveAccessibleName(/\$220\.00/);
  await expect(hero).toContainText('Spending $350.00');

  // Reload: everything persisted once.
  await page.reload();
  await showAllAccounts(page);
  await expect(walletRow(page, 'Audit Checking')).toHaveAccessibleName(/balance \$1,610\.00/);
  await expect(fact(page, 'Net cash')).toHaveText('+$700.00');
});
