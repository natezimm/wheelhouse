import { defineConfig } from '@playwright/test';

// Screenshot checks: each screen in each look, compared with the picture saved in e2e-visual/screens.
// Type renders a little differently on every system, so these run only in Playwright's own Linux image,
// locally too: `npm run test:visual` (and `npm run test:visual:update` after a change you meant).
export default defineConfig({
  testDir: './e2e-visual',
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  snapshotPathTemplate: '{testDir}/screens/{arg}{ext}',
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      // Antialiasing can move a few pixels between runs; a real change moves far more.
      maxDiffPixelRatio: 0.001,
      threshold: 0.15,
    },
  },
  use: { baseURL: 'http://127.0.0.1:8123', trace: 'retain-on-failure', locale: 'en-US', timezoneId: 'America/New_York' },
  webServer: {
    command: 'node e2e/server.mjs',
    url: 'http://127.0.0.1:8123',
    reuseExistingServer: !process.env.CI,
  },
});
