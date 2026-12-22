import { createRequire } from 'node:module';
import { expect, openDemo, runCommand, test } from './helpers';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

async function axe(page: import('@playwright/test').Page) {
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => {
    const r = await (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: Array<{ id: string; nodes: unknown[] }> }> } }).axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
      resultTypes: ['violations'],
    });
    return r.violations.map((v) => `${v.id} (${v.nodes.length})`);
  });
}

for (const theme of ['midnight', 'pearl', 'emerald']) {
  test(`no WCAG A/AA violations on main pages, ${theme} theme`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('demo:ft.visualTheme', t), theme);
    await openDemo(page);
    for (const path of ['/', '/review', '/reports', '/about']) {
      await page.goto(path);
      await page.waitForTimeout(1200);
      expect(await axe(page), `${theme} ${path}`).toEqual([]);
    }
  });
}

test('dialogs pass the accessibility check', async ({ page }) => {
  await openDemo(page);
  await runCommand(page, 'full history');
  expect(await axe(page), 'full history').toEqual([]);
  await page.getByRole('button', { name: 'Export PDF…' }).click();
  await expect(page.getByRole('dialog', { name: 'Export a PDF report' })).toBeVisible();
  expect(await axe(page), 'export dialog').toEqual([]);
});

test('no sideways scrolling at small widths', async ({ page }) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await openDemo(page);
    for (const path of ['/', '/review', '/reports', '/about']) {
      await page.goto(path);
      await page.waitForTimeout(800);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width}px ${path}`).toBeLessThanOrEqual(0);
    }
  }
});

test('the dock never covers the end of the page', async ({ page }) => {
  await openDemo(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(500);
  const gap = await page.evaluate(() => {
    const dock = [...document.querySelectorAll('nav[aria-label="Main"]')].map((n) => n.getBoundingClientRect()).find((r) => r.height > 0);
    const footer = document.querySelector('footer');
    if (!dock || !footer) return 0;
    const textBottom = Math.max(...[...footer.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent?.trim()).map((e) => e.getBoundingClientRect().bottom));
    return dock.top - textBottom;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
});
