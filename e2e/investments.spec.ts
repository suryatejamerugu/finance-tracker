import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, openDemo, test, showAllAccounts } from './helpers';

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
  await showAllAccounts(page);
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
  expect(snap.investmentAssets.length).toBe(live(await rows(page, 'investmentAssets')).length);
  const assets = live(await rows(page, 'investmentAssets')).map((a) => a.id).sort();

  for (let i = 0; i < 2; i++) {
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('button', { name: 'Replace my data' }).click();
    await expect(page.getByRole('button', { name: 'Replace my data' })).toBeHidden();
    await expect(page.getByText(/^Restored /)).toBeVisible();
  }
  expect(live(await rows(page, 'investmentActivities')).map((a) => a.id).sort()).toEqual(before);
  expect(live(await rows(page, 'investmentPlatforms')).map((a) => a.id).sort()).toEqual(platforms);
  expect(live(await rows(page, 'investmentAssets')).map((a) => a.id).sort()).toEqual(assets);
  expect(assets.length).toBeGreaterThan(0);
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

/* ------------------------- Platform management ------------------------- */

async function platformMenu(page: Page, sheet: ReturnType<Page['getByRole']>, name: string, item: string) {
  await sheet.getByRole('button', { name: `Manage ${name}` }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('platform menu: rename shows everywhere, archive and restore keep history', async ({ page }) => {
  await openDemo(page);
  const before = await transactions(page);
  const sheet = await openInvestments(page, 'Platforms');
  await platformMenu(page, sheet, 'Comet Exchange', 'Rename');
  const form = page.getByRole('dialog', { name: 'Rename Comet Exchange' });
  await expect(form.getByLabel('Platform name')).toBeFocused();
  await form.getByLabel('Platform name').fill('Comet Pro');
  await form.getByRole('button', { name: 'Save platform' }).click();
  await expect(form).toBeHidden();
  await expect(sheet.getByText('Comet Pro', { exact: true })).toBeVisible();
  const comet = live(await rows(page, 'investmentPlatforms')).filter((p) => p.id === 'demo-iplat-comet');
  expect(comet.map((p) => p.name)).toEqual(['Comet Pro']);
  expect(live(await rows(page, 'investmentPlatforms')).length).toBe(4);

  const activities = live(await rows(page, 'investmentActivities')).filter((a) => a.platformId === 'demo-iplat-comet').length;
  await platformMenu(page, sheet, 'Comet Pro', 'Archive');
  await expect(sheet.getByRole('heading', { name: 'Archived' })).toBeVisible();
  expect(live(await rows(page, 'investmentActivities')).filter((a) => a.platformId === 'demo-iplat-comet').length).toBe(activities);
  await platformMenu(page, sheet, 'Comet Pro', 'Restore');
  await expect(sheet.getByRole('heading', { name: 'Archived' })).toBeHidden();
  expect(await transactions(page)).toBe(before);
});

test('deleting a platform: unused ones go after a confirm, used ones move their records first', async ({ page }) => {
  await openDemo(page);
  const before = await transactions(page);
  const checking = await balance(page, 'Everyday Checking');
  const sheet = await openInvestments(page, 'Platforms');

  // An unused platform is simply deleted.
  await sheet.getByRole('button', { name: 'Add platform' }).click();
  const add = page.getByRole('dialog', { name: 'Add a platform' });
  await add.getByLabel('Platform name').fill('Spare Broker');
  await add.getByRole('button', { name: 'Add platform' }).click();
  await expect(add).toBeHidden();
  await platformMenu(page, sheet, 'Spare Broker', 'Delete platform');
  let dlg = page.getByRole('dialog', { name: 'Delete Spare Broker' });
  await expect(dlg.getByText('Spare Broker has no investment records.')).toBeVisible();
  await dlg.getByRole('button', { name: 'Delete platform' }).click();
  await expect(dlg).toBeHidden();
  await expect(sheet.getByText('Spare Broker')).toHaveCount(0);

  // A platform with records shows the count and offers archive or move.
  const comet = live(await rows(page, 'investmentActivities')).filter((a) => a.platformId === 'demo-iplat-comet');
  expect(comet.length).toBeGreaterThan(2);
  await platformMenu(page, sheet, 'Comet Exchange', 'Delete platform');
  dlg = page.getByRole('dialog', { name: 'Delete Comet Exchange' });
  await expect(dlg.getByText(`Comet Exchange has ${comet.length} investment records`, { exact: false })).toBeVisible();
  await dlg.getByText('Move its records to another platform, then delete it').click();
  await dlg.getByLabel('Move the records to').selectOption({ label: 'Index Brokerage · Individual' });
  await dlg.getByRole('button', { name: `Move ${comet.length} records and delete` }).click();
  await expect(dlg).toBeHidden();

  const after = live(await rows(page, 'investmentActivities'));
  expect(after.filter((a) => a.platformId === 'demo-iplat-comet').length).toBe(0);
  expect(after.filter((a) => comet.some((c) => c.id === a.id)).every((a) => a.platformId === 'demo-iplat-index')).toBe(true);
  expect(live(await rows(page, 'investmentPlatforms')).some((p) => p.id === 'demo-iplat-comet')).toBe(false);
  expect(await transactions(page)).toBe(before);
  await sheet.getByRole('button', { name: 'Close' }).click();
  expect(await balance(page, 'Everyday Checking')).toBe(checking);
});

test('merging a platform moves its records into the other, and only into the same currency', async ({ page }) => {
  await openDemo(page);
  const before = await transactions(page);
  const sheet = await openInvestments(page, 'Platforms');
  // Kaveri (INR) has no other INR platform, so it can't be merged.
  await sheet.getByRole('button', { name: 'Manage Kaveri Mutual Fund' }).click();
  await expect(page.getByRole('menuitem', { name: /Merge into another platform/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  const n = live(await rows(page, 'investmentActivities')).filter((a) => a.platformId === 'demo-iplat-k401').length;
  await platformMenu(page, sheet, 'Acme 401(k)', 'Merge into another platform');
  const dlg = page.getByRole('dialog', { name: 'Merge Acme 401(k)' });
  await dlg.getByLabel('Move the records to').selectOption({ label: 'Index Brokerage · Individual' });
  await expect(dlg.getByText(`Acme 401(k) has ${n} investment records`, { exact: false })).toBeVisible();
  await dlg.getByRole('button', { name: 'Merge into Index Brokerage' }).click();
  await expect(dlg).toBeHidden();
  expect(live(await rows(page, 'investmentActivities')).filter((a) => a.platformId === 'demo-iplat-k401').length).toBe(0);
  expect(live(await rows(page, 'recurringEntries')).filter((r) => (r.investment as { platformId?: string } | undefined)?.platformId === 'demo-iplat-k401').length).toBe(0);
  expect(await transactions(page)).toBe(before);
});

/* ------------------------------- Assets ------------------------------- */

test('an asset typed once is reused, not duplicated, and its ticker finds it', async ({ page }) => {
  await openDemo(page);
  const assetsBefore = live(await rows(page, 'investmentAssets')).length;
  for (const [typed, amount] of [['Tesla', '40'], ['tsla', '15']] as const) {
    await page.locator('#sec-investments').getByRole('button', { name: 'New investment' }).click();
    const form = page.getByRole('dialog', { name: 'Log an investment' });
    await form.getByLabel('Platform', { exact: true }).selectOption({ label: 'Index Brokerage · Individual (USD)' });
    const field = form.getByRole('combobox', { name: 'Asset' });
    await field.fill(typed);
    if (typed === 'Tesla') {
      await form.getByRole('option', { name: 'Add “Tesla” as a new asset' }).click();
      await form.getByLabel('Ticker for Tesla').fill('tsla');
    } else {
      await expect(form.getByRole('option', { name: /Tesla \(TSLA\)/ })).toBeVisible();
      await form.getByRole('option', { name: /Tesla \(TSLA\)/ }).click();
      await expect(field).toHaveValue('Tesla (TSLA)');
    }
    await form.getByRole('textbox', { name: 'Amount', exact: true }).fill(amount);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  }
  const assets = live(await rows(page, 'investmentAssets'));
  expect(assets.length).toBe(assetsBefore + 1);
  const tesla = assets.find((a) => a.name === 'Tesla')!;
  expect(tesla.ticker).toBe('TSLA');
  const acts = live(await rows(page, 'investmentActivities')).filter((a) => a.assetId === tesla.id);
  expect(acts.map((a) => a.amount).sort()).toEqual([1500, 4000]);

  // Typing the name of an existing asset as new shows the duplicate.
  await page.locator('#sec-investments').getByRole('button', { name: 'New investment' }).click();
  const form = page.getByRole('dialog', { name: 'Log an investment' });
  await form.getByRole('combobox', { name: 'Asset' }).fill('  APPLE ');
  await expect(form.getByRole('option', { name: /^Apple \(AAPL\)/ })).toBeVisible();
  await expect(form.getByRole('option', { name: /as a new asset/ })).toHaveCount(0);
});

test('giving past records an asset changes no transaction, amount, date or balance', async ({ page }) => {
  await openDemo(page);
  // Two purchases with no asset, like ones logged before assets existed.
  for (const [amount, date] of [['50', '2026-11-05'], ['10', '2026-10-27']]) {
    await page.locator('#sec-investments').getByRole('button', { name: 'New investment' }).click();
    const form = page.getByRole('dialog', { name: 'Log an investment' });
    await form.getByLabel('Platform', { exact: true }).selectOption({ label: 'Comet Exchange (USD)' });
    await form.getByRole('textbox', { name: 'Amount', exact: true }).fill(amount);
    await form.getByLabel('Date').fill(date);
    await form.getByRole('group', { name: 'Money came from' }).getByRole('button', { name: 'My account' }).click();
    await form.getByLabel('Funding account').selectOption({ label: 'Everyday Checking (USD)' });
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  }
  const before = await transactions(page);
  const checking = await balance(page, 'Everyday Checking');
  const actsBefore = live(await rows(page, 'investmentActivities')).length;

  const sheet = await openInvestments(page, 'Activity');
  for (const [date, asset] of [['2026-11-05', 'NVIDIA'], ['2026-10-27', 'Apple']]) {
    await sheet.getByRole('button', { name: `Edit Investment on ${date}` }).filter({ visible: true }).first().click();
    const form = page.getByRole('dialog', { name: 'Edit investment' });
    await form.getByRole('combobox', { name: 'Asset' }).fill(asset);
    await form.getByRole('option', { name: new RegExp(`^${asset} \\(`) }).click();
    await expect(form.getByText(/Only the details of this record/)).toBeVisible();
    await form.getByRole('button', { name: 'Save changes' }).click();
    await expect(form).toBeHidden();
  }
  expect(await transactions(page)).toBe(before);
  expect(live(await rows(page, 'investmentActivities')).length).toBe(actsBefore);
  const edited = live(await rows(page, 'investmentActivities')).filter((a) => a.platformId === 'demo-iplat-comet' && (a.date === '2026-11-05' || a.date === '2026-10-27') && !a.historical && (a.amount === 5000 || a.amount === 1000));
  expect(edited.map((a) => [a.date, a.amount, a.assetId]).sort()).toEqual([
    ['2026-10-27', 1000, 'demo-asset-aapl'],
    ['2026-11-05', 5000, 'demo-asset-nvda'],
  ]);
  await sheet.getByRole('button', { name: 'Close' }).click();
  expect(await balance(page, 'Everyday Checking')).toBe(checking);
});

test('a split purchase takes the money once and shows each asset’s part', async ({ page }) => {
  await openDemo(page);
  const checking = await balance(page, 'Everyday Checking');
  const transfersBefore = live(await rows(page, 'transfers')).length;
  await page.locator('#sec-investments').getByRole('button', { name: 'New investment' }).click();
  const form = page.getByRole('dialog', { name: 'Log an investment' });
  await form.getByLabel('Platform', { exact: true }).selectOption({ label: 'Index Brokerage · Individual (USD)' });
  await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('500');
  await form.getByRole('group', { name: 'Money came from' }).getByRole('button', { name: 'My account' }).click();
  await form.getByLabel('Funding account').selectOption({ label: 'Everyday Checking (USD)' });
  await form.getByRole('button', { name: 'Split across assets' }).click();
  await form.getByRole('button', { name: 'Add asset' }).click();
  const parts: Array<[string, string]> = [['Apple', '200'], ['NVIDIA', '200'], ['Bitcoin', '100']];
  for (const [i, [name, amount]] of parts.entries()) {
    await form.getByRole('combobox', { name: `Asset ${i + 1}` }).fill(name);
    await form.getByRole('option', { name: new RegExp(`^${name} \\(`) }).click();
    await form.getByRole('textbox', { name: `Amount for asset ${i + 1}` }).fill(amount);
  }
  // Over the total is refused until it matches.
  await form.getByRole('textbox', { name: 'Amount for asset 3' }).fill('150');
  await expect(form.getByText('$50.00 over the amount')).toBeVisible();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('The parts add up to more than the amount.')).toBeVisible();
  await form.getByRole('textbox', { name: 'Amount for asset 3' }).fill('100');
  await expect(form.getByText('Adds up to $500.00')).toBeVisible();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  await expect.poll(() => balance(page, 'Everyday Checking')).toBe(checking - 50000);
  expect(live(await rows(page, 'transfers')).length).toBe(transfersBefore + 1);
  const split = live(await rows(page, 'investmentActivities')).find((a) => a.amount === 50000 && Array.isArray(a.allocations) && (a.allocations as unknown[]).length === 3)!;
  expect(split.allocations).toEqual([
    { assetId: 'demo-asset-aapl', amount: 20000 },
    { assetId: 'demo-asset-nvda', amount: 20000 },
    { assetId: 'demo-asset-btc', amount: 10000 },
  ]);
});

test('the breakdown by asset combines platforms and opens an asset’s history', async ({ page }) => {
  await openDemo(page);
  const sheet = await openInvestments(page, 'Breakdown');
  await sheet.getByRole('group', { name: 'Breakdown view' }).getByRole('button', { name: 'Asset', exact: true }).click();
  const table = sheet.getByRole('table', { name: 'Recorded investment by asset' });
  await expect(table.getByText('Asset not specified')).toBeVisible();
  const btc = table.getByRole('row').filter({ has: page.getByRole('button', { name: 'Open Bitcoin (BTC)' }) });
  await expect(btc).toContainText('Comet Exchange');
  await expect(btc).toContainText('Index Brokerage');
  await btc.getByRole('button', { name: 'Open Bitcoin (BTC)' }).click();
  const detail = page.getByRole('dialog', { name: 'Bitcoin history' });
  await expect(detail.getByText('Not its value today', { exact: false })).toBeVisible();
  await expect(detail.getByText('Part of $500.00 split')).toBeVisible();
  await expect(detail.getByRole('img', { name: /Recorded purchases of Bitcoin by month/ })).toBeVisible();
  // Recorded amounts only: no percentages, prices, current value or profit and loss.
  await expect(detail).not.toContainText(/%|current value|market price|P\/L|unrealized/i);
  for (const view of ['By period', 'Platform', 'Type', 'Funding account', 'Currency']) {
    await detail.getByRole('button', { name: 'Close' }).isVisible().then((v) => (v ? detail.getByRole('button', { name: 'Close' }).click() : undefined));
    await sheet.getByRole('group', { name: 'Breakdown view' }).getByRole('button', { name: view, exact: true }).click();
  }
  await expect(sheet.getByText('Kept apart. Amounts in different currencies are never added together.')).toBeVisible();
});

test('Escape closes only the sheet on top', async ({ page }) => {
  await openDemo(page);
  const sheet = await openInvestments(page, 'Platforms');
  await sheet.getByRole('button', { name: 'Manage Comet Exchange' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(sheet).toBeVisible();
  await platformMenu(page, sheet, 'Comet Exchange', 'Rename');
  const form = page.getByRole('dialog', { name: 'Rename Comet Exchange' });
  await expect(form).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

/* ---------------------------- Filters and reconciliation ---------------------------- */

test('Overview filters by platform and type, and every figure follows', async ({ page }) => {
  await openDemo(page);
  const sheet = await openInvestments(page);
  const purchases = sheet.locator('dt', { hasText: /^Gross recorded purchases$/ }).first().locator('xpath=following-sibling::dd[1]');
  const all = await purchases.textContent();
  await sheet.getByLabel('Show platform').selectOption({ label: 'Index Brokerage · Individual' });
  await sheet.getByLabel('Show type').selectOption({ label: 'Stocks' });
  // The demo split: $500 bought as $200 Apple, $200 NVIDIA and $100 Bitcoin. Only $400 is stocks.
  await expect(purchases).toContainText('$400.00');
  const byType = sheet.getByRole('heading', { name: 'Invested by type' }).locator('..');
  await expect(byType).toContainText('Stocks');
  await expect(byType).not.toContainText('Crypto');
  await sheet.getByLabel('Show type').selectOption({ label: 'Crypto' });
  await expect(purchases).toContainText('$100.00');
  await sheet.getByRole('group', { name: 'Investment sections' }).getByRole('button', { name: 'Breakdown', exact: true }).click();
  await sheet.getByRole('group', { name: 'Breakdown view' }).getByRole('button', { name: 'Asset', exact: true }).click();
  const table = sheet.getByRole('table', { name: 'Recorded investment by asset' });
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table).toContainText('Bitcoin');
  await sheet.getByRole('button', { name: 'Clear' }).click();
  await sheet.getByRole('group', { name: 'Investment sections' }).getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(purchases).toHaveText(all!);
});

test('reconciling with a platform figure shows the difference, every record and why', async ({ page }) => {
  await openDemo(page);
  const before = await transactions(page);
  const sheet = await openInvestments(page, 'Platforms');
  await sheet.getByRole('button', { name: 'Manage Index Brokerage' }).click();
  await page.getByRole('menuitem', { name: 'Reconcile with platform' }).click();
  const r = page.getByRole('dialog', { name: 'Reconcile investments' });
  await r.getByLabel('Investment type').selectOption({ label: 'Stocks' });
  await r.getByRole('textbox', { name: 'Platform-reported amount' }).fill('410');
  const summary = r.getByRole('region', { name: 'Reconciliation summary' });
  await expect(summary).toContainText('$410.00');
  await expect(summary).toContainText('$400.00');
  await expect(summary).toContainText('+$10.00');
  await expect(summary).toContainText('Not reconciled: $10.00 more on the platform.');
  await expect(summary).toContainText('Likely the same measure');
  const records = r.getByRole('table', { name: 'Reconciliation records' });
  await r.getByLabel('Show', { exact: true }).selectOption('counted');
  await expect(records.locator('tbody tr')).toHaveCount(1);
  await expect(records).toContainText('Only 400.00 of this split is Stocks');
  await r.getByLabel('Show', { exact: true }).selectOption('excluded');
  await expect(records).toContainText('Another investment type');
  await expect(records).toContainText('Cash on the platform, not tied to a type');
  await r.getByLabel('Search records').fill('dividend');
  await expect(records.locator('tbody tr').first()).toContainText('Dividend');
  const [csv] = await Promise.all([page.waitForEvent('download'), r.getByRole('button', { name: 'Export CSV' }).click()]);
  expect(csv.suggestedFilename()).toMatch(/^index-brokerage-stocks-reconciliation-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = readFileSync((await csv.path())!, 'utf8');
  expect(text).toContain('Recorded 400.00; platform reports 410.00; difference 10.00; 1 records counted');
  expect(text).toContain('demo-inv-index-buy');
  // Matching the figure reconciles it. Nothing was written.
  await r.getByRole('textbox', { name: 'Platform-reported amount' }).fill('400');
  await expect(summary).toContainText('Reconciled: both show $400.00.');
  expect(await transactions(page)).toBe(before);
});

test('a linked transaction edited later is caught, and the record can be matched without moving a balance', async ({ page }) => {
  await openDemo(page);
  const link = live(await rows(page, 'investmentActivities')).find((a) => a.txTable === 'transfers' && !a.managed && String(a.id).startsWith('invlink_'))!;
  // Simulate editing the linked transaction in your history: $250.00 becomes $260.00.
  await page.evaluate(
    async ({ db, id }) => {
      const req = indexedDB.open(db);
      const conn = await new Promise<IDBDatabase>((res) => (req.onsuccess = () => res(req.result)));
      const store = conn.transaction('transfers', 'readwrite').objectStore('transfers');
      const row = await new Promise<Record<string, unknown>>((res) => {
        const q = store.get(id);
        q.onsuccess = () => res(q.result);
      });
      await new Promise((res) => {
        const tx = conn.transaction('transfers', 'readwrite');
        tx.objectStore('transfers').put({ ...row, amount: 26000, updatedAt: Date.now() });
        tx.oncomplete = res;
      });
      conn.close();
    },
    { db: DEMO, id: link.txId as string },
  );
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  const checking = await balance(page, 'Everyday Checking');
  const before = await transactions(page);

  const sheet = await openInvestments(page, 'Activity');
  await expect(sheet.getByText(/linked transaction now says 260\.00, this record 250\.00/).first()).toBeVisible();
  await sheet.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Reconcile with platform' }).click();
  const r = page.getByRole('dialog', { name: 'Reconcile investments' });
  await r.getByLabel('Platform', { exact: true }).selectOption({ label: 'Index Brokerage · Individual (USD)' });
  await expect(r.getByText('A record differs from the transaction behind it')).toBeVisible();
  await r.getByRole('button', { name: `Match the transaction for ${link.date}` }).click();
  const confirm = r.getByRole('group', { name: 'Correct the record' });
  await expect(confirm).toContainText('$250.00 → $260.00');
  await confirm.getByRole('button', { name: 'Correct the record' }).click();
  await expect(r.getByText('A record differs from the transaction behind it')).toBeHidden();
  const fixed = live(await rows(page, 'investmentActivities')).find((a) => a.id === link.id)!;
  expect([fixed.amount, fixed.date, fixed.platformId]).toEqual([26000, link.date, link.platformId]);
  expect(await transactions(page)).toBe(before);
  expect(live(await rows(page, 'investmentActivities')).length).toBe(live(await rows(page, 'investmentActivities')).length);
  await r.getByRole('button', { name: 'Close' }).click();
  await sheet.getByRole('button', { name: 'Close' }).click();
  expect(await balance(page, 'Everyday Checking')).toBe(checking);
});
