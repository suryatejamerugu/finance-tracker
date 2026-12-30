import { readFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { expect, openDemo, runCommand } from './helpers';

// The policy shipped in netlify.toml, enforced here so anything it would block shows up as a failure.
const csp = /Content-Security-Policy-Report-Only = "([^"]+)"/.exec(readFileSync('netlify.toml', 'utf8'))![1];

test('the app runs under the shipped Content Security Policy without violations', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/fonts\.(googleapis|gstatic)\.com|Executing inline script violates/.test(m.text()) && errors.push(m.text()));
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': csp } });
  });
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await openDemo(page);
  // Proof the policy is in force: an injected inline script must not run.
  const ran = await page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = 'window.__injected = true';
    document.head.appendChild(s);
    return (window as unknown as { __injected?: boolean }).__injected ?? false;
  });
  expect(ran).toBe(false);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp.length)).toBe(1);
  await page.evaluate(() => ((window as unknown as { __csp: string[] }).__csp.length = 0));
  await runCommand(page, 'monthly review');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.goto('/demo');
  await expect(page.getByText('Income − spending').first()).toBeVisible();
  await runCommand(page, 'full history');
  await page.getByRole('button', { name: 'Export PDF…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export a PDF report' });
  const [pdf] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Create PDF' }).click()]);
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
  // Google Fonts cannot load in the test sandbox; only same-origin and inline violations matter here.
  const violations = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  expect(violations.filter((v) => !/fonts\.(googleapis|gstatic)\.com/.test(v))).toEqual([]);
  expect(errors).toEqual([]);
});
