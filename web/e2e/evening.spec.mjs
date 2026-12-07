import { test, expect } from '@playwright/test';

const family = {
  id: 'family', name: 'The Marlowes', timeZone: 'America/New_York', weekStartsOn: 'Monday',
  nightModeFrom: '22:00:00', nightModeTo: '06:00:00', units: 'Imperial', latitude: null, longitude: null,
  members: [{ id: 'm3', displayName: 'Milo', initial: 'M', role: 'Kid', color: '#137A6D' }],
};
const calendars = [{ id: 'c3', name: 'Milo', memberId: 'm3', canWrite: true }];
const timed = (id, title, startsAt, endsAt) => ({
  id, calendarId: 'c3', memberId: 'm3', memberIds: [], title, location: null, allDay: false, startsAt, endsAt,
  startDate: null, endDate: null, recurring: false, seriesId: null, creationId: null,
});
const allDay = (id, title, startDate, endDate) => ({ ...timed(id, title, null, null), allDay: true, startDate, endDate });
// Friday, October 16 in New York: dinner is over; Saturday has a fair, a game and a party, and a lesson after them.
const events = [
  timed('dinner', 'Pizza dinner', '2026-10-16T22:00:00Z', '2026-10-16T23:30:00Z'),
  allDay('fair', 'Harvest fair', '2026-10-17', '2026-10-18'),
  timed('game', 'Soccer game', '2026-10-17T13:00:00Z', '2026-10-17T14:30:00Z'),
  timed('party', 'Birthday party', '2026-10-17T18:00:00Z', '2026-10-17T20:00:00Z'),
  timed('lesson', 'Guitar lesson', '2026-10-17T21:00:00Z', '2026-10-17T22:00:00Z'),
];

/** 11:40 pm on Friday, October 16 in New York. */
async function lateFriday(page) {
  await page.addInitScript(() => localStorage.setItem('wheelhouse.welcome.v1', 'seen'));
  await page.clock.install({ time: new Date('2026-10-17T03:40:00Z') });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({
      status: 200,
      json:
        path === '/api/session'
          ? { mode: 'Demo', signedIn: true, canSignIn: false }
          : path === '/api/family'
            ? family
            : path === '/api/calendar'
              ? { calendars, events, changeNumber: 1, needsReconnect: false }
              : path === '/api/calendar/countdowns'
                ? []
                : {},
    });
  });
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
}

test('late on a Friday the wall’s week starts today, not on Monday', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'wall', 'the wall');
  await lateFriday(page);
  await page.goto('/wall');
  const heads = page.locator('app-week-view .head');
  await expect(heads.first()).toHaveAccessibleName('Open Friday, October 16');
  await expect(heads.last()).toHaveAccessibleName('Open Thursday, October 22');
  await expect(page.getByRole('heading', { level: 1, name: /October 16 – 22/ })).toBeVisible();
  await expect(page.locator('app-week-view .event', { hasText: 'Soccer game' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('wall-late-friday.png') });

  // A desktop window keeps the family's weeks.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Week' }).click();
  await expect(page.locator('app-week-view .head').first()).toHaveAccessibleName('Open Monday, October 12');
});

test('late on a finished day the phone looks at tomorrow’s first events', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the phone');
  await lateFriday(page);
  await page.goto('/');
  const tomorrow = page.getByRole('region', { name: /^Tomorrow, Saturday/ });
  await expect(tomorrow).toBeVisible();
  await expect(tomorrow.getByRole('heading')).toHaveText('Tomorrow, Saturday · 1 more');
  await expect(tomorrow.locator('.title')).toHaveText(['Harvest fair', 'Soccer game', 'Birthday party']);
  await page.screenshot({ path: testInfo.outputPath('phone-late-friday.png') });
  await tomorrow.getByRole('button', { name: /Soccer game/ }).click();
  await expect(page.getByRole('dialog', { name: 'Soccer game' })).toBeVisible();
});
