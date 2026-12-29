import type { Page } from '@playwright/test';
import { countRows, expect, openDemo, runCommand, test, TX_STORES } from './helpers';

// Loans run in demo mode only: fictional data in its own database.
const DEMO = 'ledgerlight-demo';

/** Reads every row of an IndexedDB store, without app code. */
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

const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100);

function loanRow(page: Page, name: string) {
  return page.locator('#sec-loans li').filter({ has: page.getByRole('button', { name: `Open ${name}`, exact: true }) });
}

async function owed(page: Page, name: string) {
  const text = await loanRow(page, name).getByText(/^[$₹][\d,]+\.\d\d$/).first().innerText();
  return cents(text);
}

test('the loans panel sits above savings goals, with each currency kept apart', async ({ page }) => {
  await openDemo(page);
  const panel = page.locator('#sec-loans');
  await expect(panel.getByRole('heading', { name: 'Loans and repayments' })).toBeVisible();
  await expect(panel.getByText('3', { exact: true }).first()).toBeVisible();
  // Two currencies, two totals; never one combined figure.
  await expect(panel.getByText(/^₹[\d,]+\.\d\d$/).first()).toBeVisible();
  await expect(panel.getByText(/^\$[\d,]+\.\d\d$/).first()).toBeVisible();
  const goals = await page.locator('#sec-goals').boundingBox();
  const loans = await panel.boundingBox();
  expect(loans!.y).toBeLessThan(goals!.y);
  // The demo car loan has no loan details yet: offered, never converted on its own.
  await expect(panel.getByRole('button', { name: 'Add details to Car Loan' })).toBeVisible();
});

test('an existing loan starts from today: no deposit and no invented history', async ({ page }) => {
  await openDemo(page);
  const before = await countRows(page, DEMO, TX_STORES);
  await runCommand(page, 'new loan');
  const sheet = page.getByRole('dialog', { name: 'New loan' });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Name').fill('E2E family loan');
  await sheet.getByRole('textbox', { name: 'Principal you owe now' }).fill('5000');
  await sheet.getByRole('button', { name: 'Add loan' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('#sec-loans').getByText('4', { exact: true }).first()).toBeVisible();
  expect(await countRows(page, DEMO, TX_STORES)).toBe(before);
  const loan = (await rows<{ accountId: string; origin: string }>(page, 'loans')).find((l) => !('id' in l && String((l as { id: string }).id).startsWith('demo-')));
  expect(loan?.origin).toBe('existing');
  const account = (await rows<{ id: string; initialAmount: number; type: string }>(page, 'accounts')).find((a) => a.id === loan!.accountId);
  expect(account).toMatchObject({ type: 'loan', initialAmount: -500000 });
});

test('a tracked payment with a known split reduces principal by the principal part only, once', async ({ page }) => {
  await openDemo(page);
  const start = await owed(page, 'Grad school loan');
  await page.getByRole('button', { name: 'Log a payment for Grad school loan' }).click();
  const sheet = page.getByRole('dialog', { name: 'Log a loan payment' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('textbox', { name: 'Amount paid' })).toHaveValue('312.45');
  await sheet.getByRole('button', { name: 'I know the split', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Interest' }).fill('100');
  await expect(sheet.getByText('What this changes')).toBeVisible();
  await sheet.getByRole('button', { name: 'Log payment' }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => owed(page, 'Grad school loan')).toBe(start - 21245);

  const paid = (await rows<{ toAccountId: string; amount: number; interest: number; occurrence?: string; fromAccountId: string }>(page, 'transfers')).filter(
    (t) => t.toAccountId === 'demo-acct-student' && t.occurrence && t.amount === 31245 && t.interest === 10000,
  );
  expect(paid).toHaveLength(1);
  expect(paid[0].fromAccountId).toBe('demo-acct-checking');

  // Reloading never creates repayments, and the due date already paid is not offered again.
  const count = await countRows(page, DEMO, TX_STORES);
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  expect(await countRows(page, DEMO, TX_STORES)).toBe(count);
  await page.getByRole('button', { name: 'Log a payment for Grad school loan' }).click();
  const again = page.getByRole('dialog', { name: 'Log a loan payment' });
  const due = await again.getByLabel('For the payment due').locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(due).not.toContain(paid[0].occurrence);
});

test('a payment by someone else moves only the loan, and an unknown split is flagged', async ({ page }) => {
  await openDemo(page);
  const start = await owed(page, 'Lakeview condo mortgage');
  await page.getByRole('button', { name: 'Log a payment for Lakeview condo mortgage' }).click();
  const sheet = page.getByRole('dialog', { name: 'Log a loan payment' });
  await sheet.getByRole('button', { name: 'Someone else', exact: true }).click();
  await sheet.getByLabel('Who paid (optional)').fill('E2E Uncle');
  await sheet.getByRole('textbox', { name: 'Amount paid' }).fill('400');
  await sheet.getByRole('button', { name: 'Not sure yet', exact: true }).click();
  await sheet.getByRole('button', { name: 'Log payment' }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => owed(page, 'Lakeview condo mortgage')).toBe(start - 40000);
  const t = (await rows<{ payer?: string; funding?: string; fromAccountId: string | null; interest?: number | null; categoryId?: string | null }>(page, 'transfers')).find((r) => r.payer === 'E2E Uncle');
  expect(t).toMatchObject({ funding: 'third_party', fromAccountId: null });
  expect(t!.interest ?? null).toBeNull();
  await expect(loanRow(page, 'Lakeview condo mortgage').getByText(/split/i)).toBeVisible();
});

test('reconciling and the what-if simulator never rewrite payments', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Open Pune MTech loan', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Pune MTech loan loan details' });
  await expect(detail).toBeVisible();
  const before = await countRows(page, DEMO, TX_STORES);

  await detail.getByRole('button', { name: 'What if', exact: true }).click();
  await detail.getByRole('textbox', { name: 'Extra with every payment' }).fill('5000');
  await expect(detail.getByText(/^Saves .+ in interest/)).toBeVisible();
  expect(await countRows(page, DEMO, TX_STORES)).toBe(before);

  await detail.getByRole('button', { name: 'Statement', exact: true }).click();
  await detail.getByRole('textbox', { name: 'Principal on the statement' }).fill('790000');
  await expect(detail.getByText('Difference', { exact: true })).toBeVisible();
  const events = await countRows(page, DEMO, ['loanEvents']);
  await detail.getByRole('button', { name: 'Save statement' }).click();
  await expect.poll(() => countRows(page, DEMO, ['loanEvents'])).toBe(events + 1);
  expect(await countRows(page, DEMO, TX_STORES)).toBe(before);
});

test('the loan module works on a phone and in every theme', async ({ page, isMobile }) => {
  for (const theme of ['midnight', 'pearl', 'emerald']) {
    await page.addInitScript((t) => {
      localStorage.setItem('demo:ft.visualTheme', t);
      localStorage.setItem('ft.visualTheme', t);
    }, theme);
    await openDemo(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const panel = page.locator('#sec-loans');
    await panel.scrollIntoViewIfNeeded();
    const box = await panel.boundingBox();
    const width = page.viewportSize()!.width;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.getByRole('button', { name: 'Open Grad school loan', exact: true }).click();
    const detail = page.getByRole('dialog', { name: 'Grad school loan loan details' });
    await expect(detail.getByText('Principal owed').first()).toBeVisible();
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(scroll, `no sideways scroll in ${theme}${isMobile ? ' on a phone' : ''}`).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
  }
});

test('many loans: the panel stays short and View all loans lists every one', async ({ page }) => {
  await openDemo(page);
  await page.evaluate(async (db) => {
    const req = indexedDB.open(db);
    const conn = await new Promise<IDBDatabase>((res) => (req.onsuccess = () => res(req.result)));
    const tx = conn.transaction(['accounts', 'loans'], 'readwrite');
    for (let i = 0; i < 14; i++) {
      tx.objectStore('accounts').put({ id: `e2e-acct-${i}`, name: `E2E loan ${i + 1}`, type: 'loan', initialAmount: -100000 * (i + 1), currency: i % 2 ? 'INR' : 'USD', creditLimit: null, statementDay: null, paymentDueDay: null, color: '#6D5DF6', order: 50 + i, updatedAt: 5, deleted: false });
      tx.objectStore('loans').put({ id: `e2e-loan-${i}`, accountId: `e2e-acct-${i}`, loanType: 'personal', lender: '', origin: 'existing', status: 'repaying', tracking: 'estimate', order: 10 + i, updatedAt: 5, deleted: false });
    }
    await new Promise((res) => (tx.oncomplete = res));
    conn.close();
  }, DEMO);
  await page.reload();
  const panel = page.locator('#sec-loans');
  await expect(panel.getByText('17', { exact: true }).first()).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Open / })).toHaveCount(3);
  await panel.getByRole('button', { name: /View all loans/ }).click();
  const all = page.getByRole('dialog', { name: 'All loans' });
  await expect(all.getByText('E2E loan 14')).toBeVisible();
  await expect(all.getByText('Combined estimate')).toBeVisible();
});

test('a cross-currency payment records what was sent and what the loan received', async ({ page }) => {
  await openDemo(page);
  const start = await owed(page, 'Pune MTech loan');
  await page.getByRole('button', { name: 'Log a payment for Pune MTech loan' }).click();
  const sheet = page.getByRole('dialog', { name: 'Log a loan payment' });
  await sheet.getByLabel('For the payment due').selectOption('');
  await sheet.getByRole('combobox', { name: 'Account', exact: true }).selectOption({ label: 'Everyday Checking (USD)' });
  await sheet.getByRole('textbox', { name: 'Amount paid' }).fill('102');
  await sheet.getByRole('textbox', { name: 'Amount credited to the loan' }).fill('8300');
  await sheet.getByRole('textbox', { name: 'Transfer fee' }).fill('2');
  await sheet.getByRole('button', { name: 'Not sure yet', exact: true }).click();
  await sheet.getByRole('button', { name: 'Log payment' }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => owed(page, 'Pune MTech loan')).toBe(start - 830000);
  const t = (await rows<{ amount: number; toAmount?: number; fxFee?: number; fromAccountId: string; toAccountId: string }>(page, 'transfers')).find((r) => r.toAmount === 830000);
  expect(t).toMatchObject({ amount: 10200, fxFee: 200, fromAccountId: 'demo-acct-checking', toAccountId: 'demo-acct-edu' });
});

test('a loan payment due in Upcoming opens the loan payment form, not a plain transfer', async ({ page }) => {
  await openDemo(page);
  const bills = page.locator('#sec-bills');
  await bills.getByRole('button', { name: '30 days', exact: true }).click();
  await bills.getByRole('button', { name: 'Log payment' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Log a loan payment' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('For the payment due')).not.toHaveValue('');
});
