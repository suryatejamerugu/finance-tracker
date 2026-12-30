import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, openDemo, runCommand, showAllAccounts, test } from './helpers';

/**
 * Dashboard layout and customization, on the fictional demo data only.
 * Every test that changes the layout also checks that no stored record and
 * no figure on screen changed: the layout is presentation only.
 */

const DB = 'ledgerlight-demo';
const DEFAULT = ['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'wallet', 'investments', 'loans', 'goals'];

const order = (page: Page) => page.locator('[data-dashboard-section]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.dashboardSection));

/** Every record in every table except the settings row, exactly as stored. */
function records(page: Page) {
  return page.evaluate(async (db) => {
    const conn = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(db);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const out: Record<string, unknown> = {};
    for (const name of [...conn.objectStoreNames].filter((n) => n !== 'settings').sort()) {
      const all = await new Promise<Array<Record<string, unknown>>>((res) => {
        const q = conn.transaction(name).objectStore(name).getAll();
        q.onsuccess = () => res(q.result);
      });
      // What a record says, not when it was last written: a restore rewrites timestamps.
      out[name] = all
        .map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'updatedAt' && k !== 'createdAt').sort(([a], [b]) => a.localeCompare(b)))))
        .sort();
    }
    conn.close();
    return JSON.stringify(out);
  }, DB);
}

function settings(page: Page) {
  return page.evaluate(async (db) => {
    const conn = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(db);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const row = await new Promise<Record<string, unknown>>((res) => {
      const q = conn.transaction('settings').objectStore('settings').get('settings');
      q.onsuccess = () => res(q.result);
    });
    conn.close();
    return row;
  }, DB);
}

function patchSettings(page: Page, patch: Record<string, unknown>) {
  return page.evaluate(
    async ({ db, patch }) => {
      const conn = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(db);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const store = conn.transaction('settings', 'readwrite').objectStore('settings');
      await new Promise<void>((res) => {
        const q = store.get('settings');
        q.onsuccess = () => {
          const next = { ...q.result, ...patch };
          for (const [k, v] of Object.entries(patch)) if (v === null) delete next[k];
          store.put(next).onsuccess = () => res();
        };
      });
      conn.close();
    },
    { db: DB, patch },
  );
}

/** The figures a person reads: the overview tiles and the wallet's net totals. */
async function figures(page: Page) {
  await page.waitForTimeout(300);
  const overview = await page.locator('[data-dashboard-section="overview"]').innerText();
  const net = await page.locator('#sec-wallet').getByText(/^Net (USD|INR)$/).evaluateAll((els) => els.map((e) => e.parentElement?.textContent ?? ''));
  return { overview, net };
}

async function openCustomizer(page: Page) {
  await page.getByRole('button', { name: 'Customize dashboard' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Customize dashboard' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Saves, then waits until the page shows the stored layout: sections on screen, top to bottom, in the stored order minus hidden ones. */
async function save(sheet: ReturnType<Page['getByRole']>) {
  const page = sheet.page();
  await sheet.getByRole('button', { name: 'Save layout' }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => {
      const d = (await settings(page)).dashboard as { order: string[]; hidden: string[] } | undefined;
      return d ? JSON.stringify(await order(page)) === JSON.stringify(d.order.filter((k) => !d.hidden.includes(k))) : false;
    })
    .toBe(true);
}

test('the default layout follows the new hierarchy, with paired columns on desktop', async ({ page }, info) => {
  await openDemo(page);
  expect(await order(page)).toEqual(DEFAULT);
  const box = async (k: string) => (await page.locator(`[data-dashboard-section="${k}"]`).boundingBox())!;
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const [activity, bills, wallet, investments, loans, goals, budget] = await Promise.all(['activity', 'bills', 'wallet', 'investments', 'loans', 'goals', 'budget'].map(box));
  if (info.project.name === 'chromium-phone') {
    // One column, read top to bottom in layout order.
    for (const b of [activity, bills, wallet, investments]) expect(Math.round(b.width)).toBe(Math.round(budget.width));
    expect(bills.y).toBeGreaterThan(activity.y);
  } else {
    expect(Math.abs(activity.y - bills.y)).toBeLessThan(2);
    expect(bills.x).toBeGreaterThan(activity.x + activity.width - 1);
    expect(Math.abs(wallet.y - investments.y)).toBeLessThan(2);
    expect(loans.y).toBeGreaterThan(investments.y);
    expect(goals.y).toBeGreaterThan(loans.y);
    expect(Math.abs(loans.x - investments.x)).toBeLessThan(2);
    expect(activity.width).toBeGreaterThan(bills.width);
  }
});

test('hide, collapse and reorder are saved, survive a reload and change no figure or record', async ({ page }) => {
  await openDemo(page);
  const before = await records(page);
  const shown = await figures(page);

  const sheet = await openCustomizer(page);
  await sheet.getByRole('button', { name: 'Hide Financial Orbit' }).click();
  await sheet.getByRole('button', { name: 'Collapse Monthly budgets' }).click();
  await sheet.getByRole('button', { name: 'Move Upcoming payments up' }).click();
  await expect(sheet.getByText('Hidden', { exact: true })).toBeVisible();
  await save(sheet);

  const expected = ['overview', 'bills', 'activity', 'orbit', 'breakdown', 'budget', 'wallet', 'investments', 'loans', 'goals'];
  const check = async () => {
    expect(await order(page)).toEqual(expected.filter((k) => k !== 'orbit'));
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(page.locator('#sec-budget').getByRole('button', { name: 'Expand' })).toBeVisible();
    // The breakdown has no Orbit beside it any more, so it takes the whole row.
    const breakdown = (await page.locator('[data-dashboard-section="breakdown"]').boundingBox())!;
    const overview = (await page.locator('[data-dashboard-section="overview"]').boundingBox())!;
    expect(Math.round(breakdown.width)).toBe(Math.round(overview.width));
  };
  await check();
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  await check();
  expect((await settings(page)).dashboard).toMatchObject({ hidden: ['orbit'], collapsed: ['budget'] });

  await page.locator('#sec-budget').getByRole('button', { name: 'Expand' }).click();
  await expect(page.locator('#sec-budget').getByRole('heading', { name: 'Budget' })).toBeVisible();

  expect(await records(page)).toBe(before);
  expect(await figures(page)).toEqual(shown);
});

test('sections reorder with the keyboard; Cancel discards and Save keeps the change', async ({ page }) => {
  await openDemo(page);
  let sheet = await openCustomizer(page);
  const rows = () => sheet.locator('[data-testid^="customize-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('customize-row-'.length)));

  // Keyboard drag: Space to lift, arrow to move, Space to drop.
  await sheet.getByRole('button', { name: 'Drag Recent activity' }).focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(250);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  await expect.poll(rows).toEqual(['overview', 'bills', 'activity', ...DEFAULT.slice(3)]);
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden();
  expect(await order(page)).toEqual(DEFAULT);

  sheet = await openCustomizer(page);
  await sheet.getByRole('button', { name: 'Move Savings goals up' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  // Focus stays on the same button as the row moves.
  await expect(sheet.getByRole('button', { name: 'Move Savings goals up' })).toBeFocused();
  await save(sheet);
  expect(await order(page)).toEqual(['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'wallet', 'goals', 'investments', 'loans']);
});

test('sections reorder by dragging with a mouse', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-phone', 'pointer drag is covered on desktop; phones use the same sensor with a touch delay');
  await openDemo(page);
  const sheet = await openCustomizer(page);
  const handle = sheet.getByRole('button', { name: 'Drag Savings goals' });
  const target = sheet.getByTestId('customize-row-wallet');
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  const to = (await target.boundingBox())!;
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + from.width / 2, from.y + ((to.y + 4 - from.y) * i) / 12);
  await page.mouse.up();
  await expect
    .poll(() => sheet.locator('[data-testid^="customize-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice(14))))
    .toEqual(['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'goals', 'wallet', 'investments', 'loans']);
  await save(sheet);
  expect(await order(page)).toEqual(['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'goals', 'wallet', 'investments', 'loans']);
});

test('presets rearrange the dashboard only, and Restore default brings back the default', async ({ page }) => {
  await openDemo(page);
  const before = await records(page);
  const shown = await figures(page);

  let sheet = await openCustomizer(page);
  await sheet.getByRole('radio', { name: /Debt Focus/ }).click();
  await save(sheet);
  expect((await order(page)).slice(0, 4)).toEqual(['overview', 'bills', 'loans', 'wallet']);

  sheet = await openCustomizer(page);
  await sheet.getByRole('radio', { name: /Minimal/ }).click();
  await expect(sheet.getByRole('radio', { name: /Minimal/ })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Show Spending breakdown' }).click();
  await expect(sheet.getByRole('radio', { name: /Minimal/ })).toContainText('(changed)');
  await save(sheet);
  expect(await order(page)).not.toContain('orbit');
  expect(await order(page)).toContain('breakdown');

  sheet = await openCustomizer(page);
  await sheet.getByRole('button', { name: 'Restore default' }).click();
  await save(sheet);
  expect(await order(page)).toEqual(DEFAULT);
  expect((await settings(page)).dashboard).toMatchObject({ preset: 'balanced', hidden: [], collapsed: [] });

  expect(await records(page)).toBe(before);
  expect(await figures(page)).toEqual(shown);
});

test('a hidden section still opens from the dock and the search menu', async ({ page }, info) => {
  await openDemo(page);
  const sheet = await openCustomizer(page);
  await sheet.getByRole('button', { name: 'Hide Wallet' }).click();
  await sheet.getByRole('button', { name: 'Hide Savings goals' }).click();
  await save(sheet);
  await expect(page.locator('#sec-wallet')).toHaveCount(0);

  if (info.project.name === 'chromium-phone') {
    await page.getByRole('navigation', { name: 'Main' }).last().getByRole('button', { name: 'Wallet' }).click();
  } else {
    await page.getByRole('navigation', { name: 'Main' }).first().getByRole('button', { name: 'Wallet' }).click();
  }
  await expect(page.locator('#sec-wallet')).toBeInViewport();
  await expect(page.getByText('Hidden on your dashboard. Shown for now.')).toBeVisible();

  await runCommand(page, 'savings goals');
  await expect(page.locator('#sec-goals')).toBeInViewport();

  // Keep one, hide the other again.
  await page.locator('#sec-wallet').getByRole('button', { name: 'Keep it on the dashboard' }).click();
  await page.locator('#sec-goals').getByRole('button', { name: 'Hide again' }).click();
  await expect(page.locator('#sec-goals')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  expect(await order(page)).toContain('wallet');
  expect(await order(page)).not.toContain('goals');
});

test('older or damaged saved layouts load safely with defaults', async ({ page }) => {
  await openDemo(page);
  await patchSettings(page, { dashboard: null, wallet: null });
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  expect(await order(page)).toEqual(DEFAULT);

  await patchSettings(page, { dashboard: { version: 1, order: ['wallet', 'nope', 7, 'wallet', 'overview'], hidden: 'orbit', collapsed: [null, 'goals'], preset: 'mystery' } });
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  const o = await order(page);
  expect([...o].sort()).toEqual([...DEFAULT].sort());
  expect(o[0]).toBe('wallet');
  await expect(page.locator('#sec-goals').getByRole('button', { name: 'Expand' })).toBeVisible();

  await patchSettings(page, { dashboard: 'not an object' });
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  expect(await order(page)).toEqual(DEFAULT);
});

test('wallet preview: show all, pin, hide from preview and group, without changing any total', async ({ page }, info) => {
  const phone = info.project.name === 'chromium-phone';
  await openDemo(page);
  const before = await records(page);
  const shown = await figures(page);
  const wallet = page.locator('#sec-wallet');
  const cards = () => wallet.locator('#wallet-cards [data-account-id]').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? e.querySelector('[title]')?.getAttribute('title') ?? '').split(',')[0]));

  expect((await cards()).length).toBe(phone ? 4 : 5);
  await wallet.getByRole('button', { name: /^Show all 11 accounts/ }).click();
  expect((await cards()).length).toBe(11);

  // Pin an account from further down, and hide the first one from the preview.
  await wallet.getByRole('button', { name: /^Mumbai NRE Savings,/ }).click({ position: { x: 60, y: 20 } });
  await wallet.getByRole('button', { name: 'Pin Mumbai NRE Savings to the top' }).click();
  await wallet.getByRole('button', { name: /^Everyday Checking,/ }).click({ position: { x: 60, y: 20 } });
  await wallet.getByRole('button', { name: 'Hide Everyday Checking from the wallet preview' }).click();
  await expect(wallet.getByText('· not in preview')).toBeVisible();
  await wallet.getByRole('button', { name: 'Group by type' }).click();
  await expect(wallet.getByRole('heading', { name: 'Credit cards' })).toBeVisible();
  await wallet.getByRole('button', { name: 'Show fewer accounts' }).click();

  const preview = async () => {
    const c = await cards();
    expect(c[0]).toBe('Mumbai NRE Savings');
    expect(c).not.toContain('Everyday Checking');
    expect(c.length).toBe(phone ? 4 : 5);
  };
  await preview();
  await page.reload();
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  await preview();
  expect((await settings(page)).wallet).toMatchObject({ grouped: true });

  // The list view shows the same preview; Show all brings back every account for reordering.
  await wallet.getByRole('group', { name: 'Wallet view' }).getByRole('button', { name: /List/ }).click();
  expect((await cards())[0]).toBe('Mumbai NRE Savings');
  await showAllAccounts(page);
  expect((await cards()).length).toBe(11);

  expect(await records(page)).toBe(before);
  expect(await figures(page)).toEqual(shown);
});

test('a backup includes the layout, and restoring it brings the layout back', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-phone', 'the data menu is in the desktop top bar');
  await openDemo(page);
  const sheet = await openCustomizer(page);
  await sheet.getByRole('button', { name: 'Hide Financial Orbit' }).click();
  await save(sheet);
  const before = await records(page);

  await page.getByRole('button', { name: 'Your data: backup and restore' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a backup file' }).click()]);
  const file = info.outputPath('backup.json');
  writeFileSync(file, readFileSync((await download.path())!));
  expect(JSON.parse(readFileSync(file, 'utf8')).settings.dashboard.hidden).toEqual(['orbit']);
  await page.keyboard.press('Escape');

  const again = await openCustomizer(page);
  await again.getByRole('button', { name: 'Restore default' }).click();
  await save(again);
  expect(await order(page)).toContain('orbit');

  await page.getByRole('button', { name: 'Your data: backup and restore' }).click();
  await page.locator('input[type=file]').setInputFiles(file);
  await page.getByRole('button', { name: 'Replace my data' }).click();
  await expect(page.getByText(/^Restored /)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => order(page)).not.toContain('orbit');
  expect(await records(page)).toBe(before);
});

test('the layout is kept across theme and currency changes and other pages', async ({ page }) => {
  await openDemo(page);
  const sheet = await openCustomizer(page);
  await sheet.getByRole('radio', { name: /Wealth Building/ }).click();
  await save(sheet);
  const wealth = await order(page);

  await page.getByRole('button', { name: 'Appearance: theme and motion' }).first().click();
  await page.getByRole('button', { name: /Pearl Glass/ }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: 'Currency' }).first().getByRole('button', { name: 'INR' }).click();
  expect(await order(page)).toEqual(wealth);
  await page.goto('/reports');
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  expect(await order(page)).toEqual(wealth);
});

test('recent activity is compact and links to the account a transaction used', async ({ page }) => {
  await openDemo(page);
  const list = page.getByRole('list', { name: 'Recent transactions' });
  await expect(list.locator(':scope > li')).toHaveCount(8);
  const row = list.locator(':scope > li').filter({ hasText: 'Groceries' }).first();
  await row.getByRole('button', { expanded: false }).first().click();
  await row.getByRole('button', { name: 'Open account' }).click();
  const open = page.locator('#sec-wallet [data-account-id][aria-expanded="true"]');
  await expect(open).toHaveCount(1);
  await expect(open).toBeInViewport();
});

test('customizing makes no network request and keeps amounts hidden', async ({ page }) => {
  await openDemo(page);
  const external: string[] = [];
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    if (host !== 'localhost' && host !== '127.0.0.1' && !/fonts\.(googleapis|gstatic)\.com$/.test(host)) external.push(r.url());
  });
  await page.getByRole('button', { name: 'Hide balances' }).first().click();
  const sheet = await openCustomizer(page);
  await sheet.getByRole('button', { name: 'Hide Spending breakdown' }).click();
  await save(sheet);
  await expect(page.locator('[data-dashboard-section="overview"]')).not.toContainText(/\$\d/);
  expect(external).toEqual([]);
});

test('every dock item has a name and goes to its section', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-phone', 'the phone bar has five slots and a More sheet');
  await openDemo(page);
  const dock = page.getByRole('navigation', { name: 'Main' }).first();
  for (const [name, id] of [
    ['Recent activity', 'activity'],
    ['Upcoming payments', 'bills'],
    ['Budget', 'budget'],
    ['Wallet', 'wallet'],
    ['Savings goals', 'goals'],
  ] as const) {
    await dock.getByRole('button', { name, exact: true }).click();
    await expect(page.locator(`#sec-${id}`)).toBeInViewport();
  }
  await dock.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(dock.getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'location');
});
