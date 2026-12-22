import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests. They run against the production build in demo mode
 * (fictional data in its own database), in a fresh browser profile per
 * test, so no real records are ever read or changed.
 *
 *   npm run test:e2e                      Chromium, desktop and phone
 *   E2E_ALL_BROWSERS=1 npm run test:e2e   also Firefox and WebKit, when installed
 */
const PORT = 4180;
const all = process.env.E2E_ALL_BROWSERS === '1';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    acceptDownloads: true,
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
    { name: 'chromium-phone', use: { ...devices['Pixel 7'] } },
    ...(all
      ? [
          { name: 'firefox-desktop', use: { ...devices['Desktop Firefox'], viewport: { width: 1366, height: 900 } } },
          { name: 'webkit-phone', use: { ...devices['iPhone 14'] } },
        ]
      : []),
  ],
});
