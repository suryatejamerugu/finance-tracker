import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, openDemo, test } from './helpers';

// Investments, in demo mode only: fictional data in its own database.
const DEMO = 'ledgerlight-demo';

type Row = { id: string; deleted: boolean; [k: string]: unknown };

function rows<T = Row>(page: Page, store: string): Promise<T[]> {
  return page.evaluate(
    async ({ db, store }) => {
      const req = indexedDB.open(db);
      const conn = await new Promise<IDBDatabase>((res, rej) => {
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const all = await new Promise<unknown[]>((res) => {
        const q = conn.transaction(store).objectStore(store).getAll();
        q.onsuccess = () => res(q.result);
      });
      conn.close();
      return all as never;
    },
    { db: DEMO, store },
  );
}

const live = <T extends Row>(r: T[]) => r.filter((x) => !x.deleted);
const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100);

/** Every transaction exactly as stored. */
async function transactions(page: Page) {
  return JSON.stringify([await rows(page, 'expenses'), await rows(page, 'incomes'), await rows(page, 'transfers')]);
}

/** An account's balance as the wallet shows it. */
async function balance(page: Page, name: string) {
  const label = await page.locator(`#wallet-cards [aria-label^="${name},"]`).first().getAttribute('aria-label');
  return cents(label!.split(' balance ')[1]);
}

async function openInvestments(page: Page, tab?: string) {
  await page.locator('#sec-investments').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: /View all investments/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Investments' });
  await expect(sheet).toBeVisible();
  if (tab) await sheet.getByRole('group', { name: 'Investment sections' }).getByRole('button', { name: tab, exact: true }).click();
  return sheet;
}

test('the Investments card sits above Loans and Savings goals, and hides amounts in privacy mode', async ({ page }) => {
  await openDemo(page);
  const order = await page.evaluate(() => ['sec-wallet', 'sec-investments', 'sec-loans', 'sec-goals'].map((id) => document.getElementById(id)!.getBoundingClientRect().top + window.scrollY));
  // Wallet on the left (or first on phones), then Investments, Loans, Goals in that order.
  expect(order[1]).toBeLessThan(order[2]);
  expect(order[2]).toBeLessThan(order[3]);
  const card = page.locator('#sec-investments');
  await expect(card.getByText('Recorded amounts, not market value')).toBeVisible();
  await expect(card.getByText('Net contributed, USD')).toBeVisible();
  await expect(card.getByText('Net contributed, INR')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Open Kaveri Mutual Fund' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide balances' }).first().click();
  await expect(card).not.toContainText('$');
  await expect(card).not.toContainText('₹');
});

test('logging an investment from a tracked account moves that balance once; deleting it restores it', async ({ page }) => {
  await openDemo(page);
  const checking = await balance(page, 'Everyday Checking');
  const transfersBefore = live(await rows(page, 'transfers')).length;
  const incomesBefore = live(await rows(page, 'incomes')).length;

  await page.locator('#sec-investments').getByRole('button', { name: 'New investment' }).click();
  const form = page.getByRole('dialog', { name: 'Log an investment' });
  await form.getByLabel('Platform', { exact: true }).selectOption({ label: 'Comet Exchange (USD)' });
  await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('200');
  await form.getByRole('group', { name: 'Money came from' }).getByRole('button', { name: 'My account' }).click();
  await form.getByLabel('Funding account').selectOption({ label: 'Everyday Checking (USD)' });
  await expect(form.getByText(/Everyday Checking: [-−]\$200\.00/)).toBeVisible();
  await expect(form.getByText(/Counts as investing, not spending/)).toBeVisible();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  await expect.poll(() => balance(page, 'Everyday Checking')).toBe(checking - 20000);
  const created = live(await rows(page, 'transfers')).filter((t) => t.name === 'Investment · Comet Exchange');
  expect(created.length).toBe(1);
  expect(created[0]).toMatchObject({ amount: 20000, fromAccountId: 'demo-acct-checking', toAccountId: null, categoryId: 'demo-cat-invest' });
  expect(live(await rows(page, 'transfers')).length).toBe(transfersBefore + 1);
  expect(live(await rows(page, 'incomes')).length).toBe(incomesBefore);

  const sheet = await openInvestments(page, 'Activity');
  await sheet.getByLabel('Search investment activity').fill('Comet');
  const row = sheet.getByRole('row').filter({ hasText: '$200.00' });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /^Delete Investment/ }).click();
  await expect(row).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => balance(page, 'Everyday Checking')).toBe(checking);
  expect(live(await rows(page, 'transfers')).length).toBe(transfersBefore);
});

test('a historical investment changes no balance and no transaction', async ({ page }) => {
  await openDemo(page);
  const before = await transactions(page);
  const checking = await balance(page, 'Everyday Checking');
  const sheet = await openInvestments(page);
  await sheet.getByRole('button', { name: 'Add historical investment' }).click();
  const form = page.getByRole('dialog', { name: 'Add a historical investment' });
  await form.getByLabel('Platform', { exact: true }).selectOption({ label: 'Comet Exchange (USD)' });
  await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('750');
  await form.getByLabel('Date').fill('2024-03-15');
  await expect(form.getByText('No balances change.', { exact: false })).toBeVisible();
  await form.getByRole('button', { name: 'Add record' }).click();
  await expect(form).toBeHidden();

  const added = live(await rows(page, 'investmentActivities')).filter((a) => a.date === '2024-03-15' && a.amount === 75000);
  expect(added.length).toBe(1);
  expect(added[0]).toMatchObject({ historical: true, managed: false });
  expect(await transactions(page)).toBe(before);
  await sheet.getByRole('button', { name: 'Close' }).click();
  expect(await balance(page, 'Everyday Checking')).toBe(checking);
});

test('linking existing transactions in bulk keeps them unchanged, and Undo removes the links', async ({ page }) => {
  await openDemo(page);
  const before = await transactions(page);
  const linksBefore = live(await rows(page, 'investmentActivities')).length;
  const sheet = await openInvestments(page);
  await sheet.getByRole('button', { name: 'Link existing transactions' }).click();
  const link = page.getByRole('dialog', { name: 'Link existing transactions' });
  await link.getByLabel('Platform').selectOption({ label: 'Index Brokerage (USD)' });
  await link.getByRole('group', { name: 'Show' }).getByRole('button', { name: /^All/ }).click();
  await link.getByLabel('Search transactions').fill('Bookstore');
  const boxes = link.getByLabel('Transactions').getByRole('checkbox');
  await expect(boxes.first()).toBeVisible();
  const count = Math.min(2, await boxes.count());
  for (let i = 0; i < count; i++) await boxes.nth(i).check();
  await link.getByRole('button', { name: new RegExp(`^Review ${count}`) }).click();
  // Reclassifying is never automatic.
  await expect(link.getByRole('checkbox', { name: /as investing instead of spending/ })).not.toBeChecked();
  await expect(link.getByText('No account balance changes.', { exact: false })).toBeVisible();
  await expect(link.getByText(`${count} expenses stay counted as spending.`)).toBeVisible();
  await link.getByRole('button', { name: new RegExp(`^Link ${count} transaction`) }).click();
  await expect(link).toBeHidden();

  await expect(sheet.getByRole('status')).toContainText(`Linked ${count}`);
  expect(live(await rows(page, 'investmentActivities')).length).toBe(linksBefore + count);
  expect(await transactions(page)).toBe(before);
  await sheet.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => live(await rows(page, 'investmentActivities')).length).toBe(linksBefore);
  expect(await transactions(page)).toBe(before);
});

test('a withdrawal to a tracked account raises it once and is not income', async ({ page }) => {
  await openDemo(page);
  const checking = await balance(page, 'Everyday Checking');
  const incomesBefore = live(await rows(page, 'incomes')).length;
  const sheet = await openInvestments(page);
  await sheet.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Record withdrawal' }).click();
  const form = page.getByRole('dialog', { name: 'Record a withdrawal' });
  await form.getByLabel('Platform', { exact: true }).selectOption({ label: 'Comet Exchange (USD)' });
  await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('100');
  await form.getByLabel('Paid into').selectOption({ label: 'Everyday Checking (USD)' });
  await expect(form.getByText('Not income.', { exact: false })).toBeVisible();
  await form.getByRole('button', { name: 'Record withdrawal' }).click();
  await expect(form).toBeHidden();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => balance(page, 'Everyday Checking')).toBe(checking + 10000);
  expect(live(await rows(page, 'incomes')).length).toBe(incomesBefore);
});

test('a recurring investment is logged once per date and then moves to the next one', async ({ page }) => {
  await openDemo(page);
  const sheet = await openInvestments(page, 'Recurring');
  const sip = sheet.getByRole('listitem').filter({ hasText: 'Kaveri SIP' });
  const logButton = sip.getByRole('button', { name: /^Log / });
  const first = await logButton.innerText();
  await logButton.click();
  const form = page.getByRole('dialog', { name: 'Log an investment' });
  await expect(form.getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue(/10,?000/);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await expect(logButton).not.toHaveText(first);
  const logged = live(await rows(page, 'investmentActivities')).filter((a) => a.recurringId === 'demo-rec-sip');
  // One activity per occurrence date: no duplicates.
  expect(new Set(logged.map((a) => a.occurrence)).size).toBe(logged.length);
  const ids = logged.map((a) => a.id);
  expect(ids.every((id) => id.startsWith('invocc_demo-rec-sip_'))).toBe(true);
});

test('backup and restore keep investments once, with no duplicates', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-phone', 'the data menu is in the desktop top bar');
  await openDemo(page);
  const before = live(await rows(page, 'investmentActivities')).map((a) => a.id).sort();
  const platforms = live(await rows(page, 'investmentPlatforms')).map((a) => a.id).sort();

  await page.getByRole('button', { name: 'Your data: backup and restore' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a backup file' }).click()]);
  const file = info.outputPath('backup.json');
  writeFileSync(file, readFileSync((await download.path())!));
  const snap = JSON.parse(readFileSync(file, 'utf8'));
  expect(snap.investmentPlatforms.length).toBe(platforms.length);
  expect(snap.investmentActivities.filter((a: Row) => !a.deleted).length).toBe(before.length);

  for (let i = 0; i < 2; i++) {
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('button', { name: 'Replace my data' }).click();
    await expect(page.getByRole('button', { name: 'Replace my data' })).toBeHidden();
    await expect(page.getByText(/^Restored /)).toBeVisible();
  }
  expect(live(await rows(page, 'investmentActivities')).map((a) => a.id).sort()).toEqual(before);
  expect(live(await rows(page, 'investmentPlatforms')).map((a) => a.id).sort()).toEqual(platforms);
});

test('a platform statement exports as PDF and CSV on the device', async ({ page }) => {
  await openDemo(page);
  const sheet = await openInvestments(page, 'Statement');
  await sheet.getByLabel('Statement for').selectOption({ label: 'Kaveri Mutual Fund' });
  await expect(sheet.getByRole('heading', { name: 'Kaveri Mutual Fund investment statement' })).toBeVisible();
  const [pdf] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Export PDF' }).click()]);
  expect(pdf.suggestedFilename()).toMatch(/^kaveri-mutual-fund-investment-statement-\d{4}-\d{2}-\d{2}\.pdf$/);
  const bytes = readFileSync((await pdf.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  const [csv] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Export CSV' }).click()]);
  const text = readFileSync((await csv.path())!, 'utf8');
  expect(text).toContain('Kaveri');
  expect(text.toLowerCase()).toContain('not market value');
  expect(text).not.toContain('Comet Exchange');
});

test('platform pickers follow the order you set', async ({ page }) => {
  await openDemo(page);
  const sheet = await openInvestments(page);
  await sheet.getByRole('button', { name: 'Link existing transactions' }).click();
  const link = page.getByRole('dialog', { name: 'Link existing transactions' });
  await expect(link.getByLabel('Platform')).toHaveValue('demo-iplat-index');
  const options = await link.getByLabel('Platform').locator('option').allInnerTexts();
  expect(options).toEqual(['Index Brokerage (USD)', 'Comet Exchange (USD)', 'Kaveri Mutual Fund (INR)', 'Acme 401(k) (USD)']);
});
