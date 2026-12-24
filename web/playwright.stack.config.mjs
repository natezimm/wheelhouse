import { defineConfig } from '@playwright/test';

// Browser checks against the whole app, real API and database included, as `docker compose up`
// runs it. Each test's browser gets its own demo copy, so the checks never share data.
export default defineConfig({
  testDir: './e2e-stack',
  outputDir: './stack-results',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // As in playwright.config.mjs: one retry on CI, with a trace, and the retried tests named.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['dot'], ['./e2e/flaky-summary.mjs']] : 'list',
  // CHROMIUM_PATH points at a browser Playwright did not install itself, as in perf/load-budget.mjs.
  use: { baseURL: process.env.STACK_URL ?? 'http://127.0.0.1:8080', trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure', launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined } },
  projects: [
    { name: 'wall', use: { viewport: { width: 1920, height: 1080 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 } } },
  ],
});
