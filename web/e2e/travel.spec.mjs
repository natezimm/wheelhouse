import { test, expect } from '@playwright/test';

const family = {
  id: 'family',
  name: 'The Marlowes',
  timeZone: 'America/New_York',
  weekStartsOn: 'Monday',
  nightModeFrom: '22:00:00',
  nightModeTo: '06:00:00',
  units: 'Imperial',
  latitude: 40.73,
  longitude: -74.27,
  members: [
    { id: 'm1', displayName: 'Ben', initial: 'B', role: 'Parent', color: '#2F5FC4' },
    { id: 'm3', displayName: 'Milo', initial: 'M', role: 'Kid', color: '#137A6D' },
  ],
};
const calendars = [
  { id: 'c1', name: 'Ben', memberId: 'm1', canWrite: true },
  { id: 'c3', name: 'Milo', memberId: 'm3', canWrite: true },
];
const SOCCER = '7d9f8a2e-1b3c-4d5e-8f60-112233445566';
const HOMEWORK = '0a1b2c3d-4e5f-4a6b-9c7d-8e9fa0b1c2d3';
const event = (id, calendarId, memberId, title, startsAt, endsAt, location = null) => ({
  id,
  calendarId,
  memberId,
  title,
  location,
  allDay: false,
  startsAt,
  endsAt,
  startDate: null,
  endDate: null,
  recurring: false,
  seriesId: null,
  creationId: null,
});
// Monday October 12 at 10 AM in New York: soccer at 4 at the park, homework at home after.
const events = [
  event(SOCCER, 'c3', 'm3', 'Soccer practice', '2026-10-12T20:00:00Z', '2026-10-12T21:30:00Z', 'Memorial Park Field 2'),
  event(HOMEWORK, 'c3', 'm3', 'Homework', '2026-10-12T22:00:00Z', '2026-10-12T23:00:00Z'),
];

async function stub(page) {
  const asked = [];
  await page.clock.install({ time: new Date('2026-10-12T14:00:00Z') });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/travel/')) {
      asked.push(url.pathname);
      // 25 minutes to the park: leave by 3:35.
      return url.pathname.endsWith(SOCCER)
        ? route.fulfill({ status: 200, json: { minutes: 25, leaveBy: '2026-10-12T19:35:00Z' } })
        : route.fulfill({ status: 204 });
    }
    const body =
      url.pathname === '/api/session'
        ? { mode: 'Demo', signedIn: true, canSignIn: false, travel: true }
        : url.pathname === '/api/family'
          ? family
          : url.pathname === '/api/calendar'
            ? { calendars, events, changeNumber: 1, needsReconnect: false }
            : url.pathname === '/api/calendar/countdowns'
              ? []
              : url.pathname === '/api/weather'
                ? { temperature: 56, description: 'Cloudy', icon: 'Cloud', high: 60, low: 45, unit: 'F', days: [] }
                : {};
    await route.fulfill({ status: 200, json: body });
  });
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  return asked;
}

test('an event with a place says when to leave, on its details and the wall’s glance', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const asked = await stub(page);

  if (testInfo.project.name === 'wall') {
    await page.goto('/wall');
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    await page.locator('app-day-view button.event', { hasText: 'Soccer practice' }).click();
    const details = page.getByRole('dialog');
    await expect(details).toContainText('Leave by 3:35 pm · about 25 min drive');
    await page.screenshot({ path: testInfo.outputPath('wall-details.png') });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Show today at a glance' }).click();
    const glance = page.getByRole('dialog', { name: 'Today at a glance' });
    await expect(glance.locator('.events li', { hasText: 'Soccer practice' })).toContainText('Leave by 3:35 pm · 25 min drive');
    await expect(glance.locator('.events li', { hasText: 'Homework' }).locator('.leave')).toHaveCount(0);
    await glance.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    await page.screenshot({ path: testInfo.outputPath('wall-glance.png') });
  } else {
    await page.goto('/');
    await page.locator('.event', { hasText: 'Soccer practice' }).getByRole('button').click();
    await expect(page.getByRole('dialog')).toContainText('Leave by 3:35 pm · about 25 min drive');
    await page.screenshot({ path: testInfo.outputPath('phone-details.png') });
    await page.keyboard.press('Escape');
    // The closing details stay on the page while they fade out; wait for them to go.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('.event', { hasText: 'Homework' }).getByRole('button').click();
    await expect(page.getByRole('dialog')).toContainText('Homework');
    await expect(page.getByRole('dialog')).not.toContainText('Leave by');
  }
  // An event with no place is never asked about.
  expect(asked.some((path) => path.endsWith(HOMEWORK))).toBe(false);
  expect(errors).toEqual([]);
});
