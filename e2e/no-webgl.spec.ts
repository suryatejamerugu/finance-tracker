import { expect, openDemo, test } from './helpers';

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] } });

test('the Orbit falls back to its flat view without WebGL', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'WebGL switches are Chromium flags');
  await openDemo(page);
  const orbit = page.locator('[aria-labelledby="orbit-title"]');
  await orbit.scrollIntoViewIfNeeded();
  await expect(orbit.locator('svg').first()).toBeVisible();
  await expect(orbit.locator('canvas')).toHaveCount(0);
  await expect(orbit).toContainText('Income');
});
