import { test, expect } from '@playwright/test';

const family = {
  id: 'family',
  name: 'The Marlowes',
  timeZone: 'America/New_York',
  weekStartsOn: 'Monday',
  nightModeFrom: '22:00:00',
  nightModeTo: '06:00:00',
  units: 'Imperial',
  latitude: null,
  longitude: null,
  members: [{ id: 'm1', displayName: 'Ben', initial: 'B', role: 'Parent', color: '#2F5FC4' }],
};
const calendars = [{ id: 'c1', name: 'Ben', memberId: 'm1', canWrite: true }];
const dentist = {
  id: 'e1',
  calendarId: 'c1',
  memberId: 'm1',
  title: 'Dentist',
  location: null,
  allDay: false,
  startsAt: '2026-10-12T14:00:00Z',
  endsAt: '2026-10-12T15:00:00Z',
  startDate: null,
  endDate: null,
  recurring: false,
  seriesId: null,
  creationId: null,
};

/**
 * The family's first read answers at once; every later read waits until `release` is called, so
 * the next week, day or month stays loading for as long as the test needs.
 */
async function stub(page, path) {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let reads = 0;
  await page.clock.install({ time: new Date('2026-10-12T15:00:00Z') });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/calendar') {
      reads += 1;
      if (reads > 1) await held;
      return route.fulfill({ status: 200, json: { calendars, events: reads > 1 ? [] : [dentist], changeNumber: 1, needsReconnect: false } });
    }
    const body = url.pathname === '/api/session' ? { mode: 'Family', signedIn: true, canSignIn: true } : url.pathname === '/api/family' ? family : {};
    await route.fulfill({ status: 200, json: body });
  });
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  await page.goto(path);
  await expect(page.getByText('Dentist').first()).toBeVisible();
  return () => release();
}

for (const view of ['Week', 'Day', 'Month']) {
  test(`a ${view} still loading shows faint shapes where its events will be`, async ({ page }, testInfo) => {
    const wall = testInfo.project.name === 'wall';
    const release = await stub(page, wall ? '/wall' : '/');
    await page.getByRole('button', { name: view, exact: true }).first().click();
    // Stepping back from a Monday reaches days outside the first read, even on the phone's Day.
    await page.getByRole('button', { name: /^Previous/ }).first().click();

    // Screen readers hear it in words; the shapes themselves are hidden from them.
    await expect(page.getByRole('status').filter({ hasText: /^Loading/ }).first()).toBeAttached();
    const shapes = page.locator('.skeleton');
    await expect(shapes.first()).toBeVisible();
    // Find and check the shapes in one script in the page. A locator finds them first and checks them
    // after, so a shape Angular removed in between (the month before Previous giving way) was checked
    // detached from its hidden parent and failed.
    const hidden = await page.evaluate(() => {
      const found = [...document.querySelectorAll('.skeleton')];
      return found.length > 0 && found.every((element) => element.closest('[aria-hidden="true"]') !== null);
    });
    expect(hidden).toBe(true);

    release();
    await expect(shapes).toHaveCount(0);
  });
}
