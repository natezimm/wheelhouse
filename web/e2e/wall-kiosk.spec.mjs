import { test, expect } from '@playwright/test';

/** A tablet added to its home screen from the wall should open the wall, full screen. */
test('the wall offers its own home screen app that opens the wall', async ({ page, request }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { mode: 'Demo', signedIn: false, canSignIn: false } }));
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: {} }));
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));

  await page.goto('/');
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', 'site.webmanifest');

  await page.goto('/wall');
  await expect(page.locator('app-wall-shell')).toBeAttached();
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', 'wall.webmanifest');

  const manifest = await (await request.get('/wall.webmanifest')).json();
  expect(manifest).toMatchObject({ id: '/wall', start_url: '/wall', display: 'fullscreen' });
});
