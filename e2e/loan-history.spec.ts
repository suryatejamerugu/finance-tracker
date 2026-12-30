import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, openDemo, runCommand, test, showAllAccounts } from './helpers';

// Historical loan payments and linked transactions, in demo mode only: fictional data in its own database.
const DEMO = 'ledgerlight-demo';

function rows<T = Record<string, unknown>>(page: Page, store: string): Promise<T[]> {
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

type Row = { id: string; deleted: boolean; type?: string; loanId?: string; txId?: string; txTable?: string; [k: string]: unknown };
const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100);
const live = (r: Row[]) => r.filter((x) => !x.deleted);

/** Every transaction exactly as stored: linking or entering history must never change these. */
async function transactions(page: Page) {
  return JSON.stringify([await rows(page, 'expenses'), await rows(page, 'incomes'), await rows(page, 'transfers')]);
}

/** Balances of every non-loan account as the wallet shows them. */
async function bankBalances(page: Page) {
  await showAllAccounts(page);
  const labels = await page.locator('#wallet-cards [aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  return labels.filter((l) => / balance /.test(l) && !/ loan, /i.test(l));
}

async function openLoan(page: Page, name: string, tab?: string) {
  await page.getByRole('button', { name: `Open ${name}`, exact: true }).click();
  const sheet = page.getByRole('dialog', { name: `${name} loan details` });
  await expect(sheet).toBeVisible();
  if (tab) await sheet.getByRole('button', { name: tab, exact: true }).click();
  return sheet;
}

async function stat(sheet: ReturnType<Page['getByRole']>, label: string | RegExp) {
  const dt = sheet.getByLabel('Payment totals').locator('dt').filter({ hasText: label }).first();
  return cents(await dt.locator('xpath=following-sibling::dd[1]').innerText());
}

async function openingDate(page: Page, accountName: string) {
  const accounts = await rows<Row & { name: string; openingDate?: string }>(page, 'accounts');
  return accounts.find((a) => a.name === accountName)!.openingDate as string;
}

const shiftDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

test('a historical payment before the opening date is recorded without changing any balance', async ({ page }) => {
  await openDemo(page);
  const opening = await openingDate(page, 'Grad school loan');
  const txBefore = await transactions(page);
  const banks = await bankBalances(page);
  const sheet = await openLoan(page, 'Grad school loan', 'Payments');
  const owed = await stat(sheet, 'Principal owed now');
  const before = await stat(sheet, /^Recorded before/);

  await sheet.getByRole('button', { name: 'Add historical payment' }).click();
  const form = page.getByRole('dialog', { name: 'Add historical payment' });
  await form.getByLabel('Payment date').fill(shiftDays(opening, -400));
  await form.getByLabel('Payment amount').fill('312.45');
  await form.getByRole('textbox', { name: 'Principal', exact: true }).fill('190');
  await form.getByRole('textbox', { name: 'Interest', exact: true }).fill('122.45');
  // Before the opening date it defaults to "already in the opening balance".
  await expect(form.getByRole('radio', { name: /Already in the opening balance/ })).toBeChecked();
  await expect(form.getByText('Fully assigned.', { exact: false })).toBeVisible();
  await form.getByRole('textbox', { name: 'Reference', exact: true }).fill('BP-OLD-1');
  await form.getByRole('button', { name: 'Add payment' }).click();
  await expect(form).toBeHidden();

  await expect(sheet.getByRole('row', { name: /BP-OLD-1/ })).toContainText('In opening balance');
  await expect.poll(() => stat(sheet, 'Principal owed now')).toBe(owed);
  await expect.poll(() => stat(sheet, /^Recorded before/)).toBe(before + 31245);
  expect(await transactions(page)).toBe(txBefore);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => bankBalances(page)).toEqual(banks);
});

test('a payment not yet reflected lowers the principal by its principal only; editing and deleting restore it', async ({ page }) => {
  await openDemo(page);
  const opening = await openingDate(page, 'Grad school loan');
  const txBefore = await transactions(page);
  const sheet = await openLoan(page, 'Grad school loan', 'Payments');
  const owed = await stat(sheet, 'Principal owed now');

  await sheet.getByRole('button', { name: 'Add historical payment' }).click();
  let form = page.getByRole('dialog', { name: 'Add historical payment' });
  await form.getByLabel('Payment date').fill(shiftDays(opening, -20));
  await form.getByLabel('Payment amount').fill('500');
  await form.getByRole('radio', { name: /Not reflected in the balance yet/ }).check();
  // Unknown split can't lower the balance: refused, nothing saved.
  await form.getByRole('button', { name: 'Add payment' }).click();
  await expect(form.getByRole('alert')).toContainText('enter the principal part');
  await form.getByRole('textbox', { name: 'Interest', exact: true }).fill('100');
  await form.getByRole('textbox', { name: 'Fees', exact: true }).fill('0');
  await form.getByRole('textbox', { name: 'Notes', exact: true }).fill('Missed in the opening balance');
  await form.getByRole('button', { name: 'Add payment' }).click();
  await expect(form).toBeHidden();
  // $500 paid, $100 of it interest: the principal goes down by $400, not $500.
  await expect.poll(() => stat(sheet, 'Principal owed now')).toBe(owed - 40000);
  await expect(sheet.getByRole('row', { name: /Missed in the opening balance/ })).toContainText('Lowered the balance');

  // Edit: more of it was interest.
  await sheet.getByRole('row', { name: /Missed in the opening balance/ }).getByRole('button', { name: 'Edit historical payment' }).click();
  form = page.getByRole('dialog', { name: 'Edit historical payment' });
  await form.getByRole('textbox', { name: 'Interest', exact: true }).fill('250');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toBeHidden();
  await expect.poll(() => stat(sheet, 'Principal owed now')).toBe(owed - 25000);

  // Delete: back to the opening figure. No transaction was ever created or changed.
  page.once('dialog', (d) => d.accept());
  await sheet.getByRole('row', { name: /Missed in the opening balance/ }).getByRole('button', { name: 'Delete' }).click();
  await expect(sheet.getByRole('row', { name: /Missed in the opening balance/ })).toHaveCount(0);
  await expect.poll(() => stat(sheet, 'Principal owed now')).toBe(owed);
  expect(await transactions(page)).toBe(txBefore);
});

test('unknown split stays unassigned, never zero interest or all principal', async ({ page }) => {
  await openDemo(page);
  const opening = await openingDate(page, 'Grad school loan');
  const sheet = await openLoan(page, 'Grad school loan', 'Payments');
  const unassigned = await stat(sheet, 'Not assigned yet');
  const principal = await stat(sheet, 'Principal repaid (recorded)');
  const interest = await stat(sheet, 'Interest paid (recorded)');
  await sheet.getByRole('button', { name: 'Add historical payment' }).click();
  const form = page.getByRole('dialog', { name: 'Add historical payment' });
  await form.getByLabel('Payment date').fill(shiftDays(opening, -300));
  await form.getByLabel('Payment amount').fill('312.45');
  await form.getByRole('textbox', { name: 'Notes', exact: true }).fill('No split on file');
  await form.getByRole('button', { name: 'Add payment' }).click();
  await expect(form).toBeHidden();
  await expect(sheet.getByRole('row', { name: /No split on file/ })).toContainText('split not known');
  await expect.poll(() => stat(sheet, 'Not assigned yet')).toBe(unassigned + 31245);
  await expect.poll(() => stat(sheet, 'Principal repaid (recorded)')).toBe(principal);
  await expect.poll(() => stat(sheet, 'Interest paid (recorded)')).toBe(interest);
});

test('bulk linking: review, preview, confirm; the transactions and bank balances never change; no double linking', async ({ page }) => {
  await openDemo(page);
  const txBefore = await transactions(page);
  const banks = await bankBalances(page);
  const sheet = await openLoan(page, 'Grad school loan', 'Payments');
  const owed = await stat(sheet, 'Principal owed now');
  const before = await stat(sheet, /^Recorded before/);

  await sheet.getByRole('button', { name: 'Link existing transactions' }).click();
  const link = page.getByRole('dialog', { name: 'Link existing transactions' });
  await expect(link.getByRole('checkbox', { name: /Brightpath autopay/ })).toBeDisabled(); // already linked in the demo
  await link.getByRole('checkbox', { name: /Brightpath student loan payment/ }).check();
  // A second, unsuggested transaction found by searching everything.
  await link.getByRole('button', { name: 'All', exact: true }).click();
  await link.getByLabel('Search transactions').fill('Pharmacy');
  await link.getByRole('checkbox').nth(1).check();
  await expect(link.getByText('2 selected')).toBeVisible();
  await link.getByRole('button', { name: /^Review/ }).click();
  await expect(link.getByRole('heading', { name: 'Review 2 payments' })).toBeVisible();
  // Drop the grocery one again: only real loan payments get linked.
  await link.getByRole('listitem').filter({ hasText: 'Pharmacy' }).getByRole('button', { name: 'Remove' }).click();
  const item = link.getByRole('listitem').filter({ hasText: 'Brightpath student loan payment' });
  await item.getByRole('textbox', { name: 'Interest', exact: true }).fill('112.45');
  await item.getByRole('textbox', { name: 'Fees', exact: true }).fill('0');
  const preview = link.getByLabel('What linking will do');
  await expect(preview).toContainText('Principal (confirmed)$200.00');
  await expect(preview).toContainText('Interest (confirmed)$112.45');
  await expect(preview).toContainText('no change');
  await expect(preview).toContainText('Bank and card balancesNo change');
  await link.getByRole('button', { name: 'Link 1 transaction' }).click();
  await expect(link).toBeHidden();
  await expect(sheet.getByRole('status')).toContainText('Linked 1 transaction');
  await expect(sheet.getByRole('row', { name: /Brightpath student loan payment/ })).toContainText('Linked');
  await expect.poll(() => stat(sheet, 'Principal owed now')).toBe(owed);
  await expect.poll(() => stat(sheet, /^Recorded before/)).toBe(before + 31245);
  expect(await transactions(page)).toBe(txBefore);

  // The same transaction can't be selected again.
  await sheet.getByRole('button', { name: 'Link existing transactions' }).click();
  await expect(link.getByRole('checkbox', { name: /Brightpath student loan payment/ })).toBeDisabled();
  await expect(link.getByText('Already linked to this loan').first()).toBeVisible();
  await link.getByRole('button', { name: 'Cancel' }).click();
  // One link row per transaction, with its stable id.
  const links = live(await rows<Row>(page, 'loanEvents')).filter((e) => e.type === 'link');
  expect(new Set(links.map((l) => `${l.txTable}:${l.txId}`)).size).toBe(links.length);
  expect(links.every((l) => l.id === `link_${l.txTable}_${l.txId}`)).toBe(true);

  // Undo the batch from the banner.
  await sheet.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(sheet.getByRole('row', { name: /Brightpath student loan payment/ })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => bankBalances(page)).toEqual(banks);
});

test('a USD transfer linked to an INR loan: credited amount, fee and split; the US account is untouched', async ({ page }) => {
  await openDemo(page);
  const txBefore = await transactions(page);
  const banks = await bankBalances(page);
  const sheet = await openLoan(page, 'Pune MTech loan', 'Payments');
  const owed = await stat(sheet, 'Principal owed now');
  await sheet.getByRole('button', { name: 'Link existing transactions' }).click();
  const link = page.getByRole('dialog', { name: 'Link existing transactions' });
  await link.getByRole('checkbox', { name: /Wire to India for MTech loan/ }).check();
  await link.getByRole('button', { name: /^Review/ }).click();
  // Only $600 of the $610 wire went to the loan; $10 was the fee; ₹49,000 credited.
  await link.getByLabel('Part of the transaction used for the loan').fill('600');
  await link.getByRole('textbox', { name: 'Transfer fee', exact: true }).fill('10');
  await link.getByLabel('Credited to the loan in INR').fill('49000');
  await link.getByRole('textbox', { name: 'Interest', exact: true }).fill('15000');
  await expect(link.getByRole('button', { name: 'Link 1 transaction' })).toBeDisabled(); // principal unknown can't lower the balance
  await link.getByRole('textbox', { name: 'Fees', exact: true }).fill('0');
  await expect(link.getByLabel('What linking will do')).toContainText('610.00 USD');
  await link.getByRole('button', { name: 'Link 1 transaction' }).click();
  await expect(link).toBeHidden();
  // Not in an opening balance (this loan has none): ₹34,000 of principal comes off, not ₹49,000.
  await expect.poll(() => stat(sheet, 'Principal owed now')).toBe(owed - 3400000);
  const row = sheet.getByRole('row', { name: /Wire to India/ });
  await expect(row).toContainText('sent 600.00 USD');
  await expect(row).toContainText('Lowered the balance');
  const ev = live(await rows<Row>(page, 'loanEvents')).find((e) => e.type === 'link' && e.loanId?.includes('edu'))!;
  expect([ev.amount, ev.allocated, ev.fxFee, ev.sourceCurrency, ev.principal ?? null, ev.interest]).toEqual([4900000, 60000, 1000, 'USD', null, 1500000]);
  expect(Number(ev.fxRate)).toBeCloseTo(49000 / 590, 4);
  expect(await transactions(page)).toBe(txBefore);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => bankBalances(page)).toEqual(banks);

  // Linked to one loan, it can't be linked to another.
  const student = await openLoan(page, 'Grad school loan', 'Payments');
  await student.getByRole('button', { name: 'Link existing transactions' }).click();
  await link.getByRole('button', { name: 'All', exact: true }).click();
  await link.getByLabel('Search transactions').fill('Wire to India');
  await expect(link.getByRole('checkbox', { name: /Wire to India/ })).toBeDisabled();
  await expect(link.getByText('Linked to Pune MTech loan')).toBeVisible();
});

test('link to loan from a transaction’s own details, see the loan in history, then unlink: the transaction stays', async ({ page }) => {
  await openDemo(page);
  const txBefore = await transactions(page);
  const palette = page.getByRole('dialog', { name: 'Search and commands' });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Brightpath student loan payment');
  await expect(palette.getByRole('option', { name: /Brightpath student loan payment/ }).first()).toBeVisible();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog').filter({ hasText: 'Save changes' });
  await editor.getByRole('button', { name: 'Link to loan' }).click();
  const dlg = page.getByRole('dialog', { name: 'Link to loan' });
  await dlg.getByLabel('Loan', { exact: true }).selectOption({ label: 'Grad school loan (USD)' });
  await dlg.getByRole('textbox', { name: 'Principal', exact: true }).fill('200.51');
  await dlg.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(dlg).toBeHidden();
  await expect(editor.getByText('Linked to Grad school loan')).toBeVisible();
  await expect(editor.getByText(/principal \$200\.51, \$111\.94 not assigned/)).toBeVisible();
  await editor.getByRole('button', { name: 'Cancel' }).click();

  await runCommand(page, 'full history');
  const history = page.getByRole('dialog', { name: 'Full history' });
  await history.getByLabel('Search history').fill('Brightpath student');
  await expect(history.getByText('Grad school loan', { exact: true }).first()).toBeVisible();
  await history.getByRole('button', { name: 'Edit Brightpath student loan payment' }).click();
  const again = page.getByRole('dialog').filter({ hasText: 'Save changes' });
  await again.getByRole('button', { name: 'Unlink' }).click();
  await expect(again.getByRole('button', { name: 'Link to loan' })).toBeVisible();
  expect(await transactions(page)).toBe(txBefore);
});

test('move a historical payment to another loan in the same currency', async ({ page }) => {
  await openDemo(page);
  const sheet = await openLoan(page, 'Grad school loan', 'Payments');
  const row = sheet.getByRole('row', { name: /BP-2400/ });
  await row.getByRole('button', { name: 'Move to another loan' }).click();
  const dlg = page.getByRole('dialog', { name: 'Move to another loan' });
  await expect(dlg.getByLabel('Move to loan').locator('option')).toHaveText(['Lakeview condo mortgage']); // the INR loan isn't offered
  await dlg.getByRole('button', { name: 'Move' }).click();
  await expect(sheet.getByRole('row', { name: /BP-2400/ })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).click();
  const mortgage = await openLoan(page, 'Lakeview condo mortgage', 'Payments');
  await expect(mortgage.getByRole('row', { name: /BP-2400/ })).toBeVisible();
});

test('backup and restore keep every historical payment and link once, with no duplicates', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-phone', 'the data menu is in the desktop top bar');
  await openDemo(page);
  const sheet = await openLoan(page, 'Grad school loan', 'Payments');
  const owed = await stat(sheet, 'Principal owed now');
  const lifetime = await stat(sheet, 'Principal repaid (recorded)');
  await sheet.getByRole('button', { name: 'Close' }).click();
  const before = live(await rows<Row>(page, 'loanEvents')).map((e) => e.id).sort();

  await page.getByRole('button', { name: 'Your data: backup and restore' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a backup file' }).click()]);
  const file = info.outputPath('backup.json');
  writeFileSync(file, readFileSync((await download.path())!));
  const snap = JSON.parse(readFileSync(file, 'utf8'));
  expect(snap.loanEvents.filter((e: Row) => !e.deleted && (e.type === 'payment' || e.type === 'link')).length).toBeGreaterThan(0);

  // Restore the same file twice: still one row per id.
  for (let i = 0; i < 2; i++) {
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('button', { name: 'Replace my data' }).click();
    await expect(page.getByRole('button', { name: 'Replace my data' })).toBeHidden();
    await expect(page.getByText(/^Restored /)).toBeVisible();
  }
  const after = live(await rows<Row>(page, 'loanEvents')).map((e) => e.id).sort();
  expect(after).toEqual(before);
  await page.keyboard.press('Escape');
  const again = await openLoan(page, 'Grad school loan', 'Payments');
  await expect.poll(() => stat(again, 'Principal owed now')).toBe(owed);
  await expect.poll(() => stat(again, 'Principal repaid (recorded)')).toBe(lifetime);
});

test('historical payments and links show in the overview totals and the yearly chart', async ({ page }) => {
  await openDemo(page);
  const sheet = await openLoan(page, 'Grad school loan');
  await expect(sheet.getByText('Recorded before tracking')).toBeVisible();
  await expect(sheet.getByText(/Lifetime figures include only payments recorded, entered or linked here, including 5 from before that date/)).toBeVisible();
  await sheet.getByRole('button', { name: 'All years', exact: true }).click();
  await expect(sheet.getByRole('heading', { name: 'Payments by year' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();
});

test('phone: the payments tab and the linking sheet fit without sideways scrolling', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-phone', 'phone layout');
  await openDemo(page);
  const sheet = await openLoan(page, 'Grad school loan', 'Payments');
  await expect(sheet.getByRole('button', { name: 'Add historical payment' })).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await sheet.getByRole('button', { name: 'Link existing transactions' }).click();
  const link = page.getByRole('dialog', { name: 'Link existing transactions' });
  await link.getByRole('checkbox', { name: /Brightpath student loan payment/ }).check();
  await link.getByRole('button', { name: /^Review/ }).click();
  await expect(link.getByLabel('What linking will do')).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
});
