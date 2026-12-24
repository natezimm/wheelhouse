import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  // On CI a failed test runs once more, with a trace, and the reporter names any test that needed
  // it. Locally a failure is a failure.
  retries: process.env.CI ? 1 : 0,
  // CI's runners have four cores; Playwright would use two.
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? [['dot'], ['./e2e/flaky-summary.mjs']] : 'list',
  // CHROMIUM_PATH points at a browser Playwright did not install itself, as in perf/load-budget.mjs.
  use: { baseURL: 'http://127.0.0.1:8123', trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure', launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined } },
  projects: [
    { name: 'wall', use: { viewport: { width: 1920, height: 1080 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: 'node e2e/server.mjs',
    url: 'http://127.0.0.1:8123',
    reuseExistingServer: !process.env.CI,
  },
});
