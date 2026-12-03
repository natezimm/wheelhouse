import { test, expect } from '@playwright/test';

const family = {
  id: 'family',
  name: 'The Marlowes',
  timeZone: 'America/New_York',
  weekStartsOn: 'Monday',
  nightModeFrom: '22:00:00',
  nightModeTo: '06:00:00',
  units: 'Imperial',
  latitude: 41.9,
  longitude: -73.97,
  members: [{ id: 'm1', displayName: 'Ben', initial: 'B', role: 'Parent', color: '#2F5FC4' }],
};
const calendars = [{ id: 'c1', name: 'Ben', memberId: 'm1', canWrite: true }];
const event = (id, title, startsAt, endsAt) => ({
  id,
  calendarId: 'c1',
  memberId: 'm1',
  title,
  location: null,
  allDay: false,
  startsAt,
  endsAt,
  startDate: null,
  endDate: null,
  recurring: false,
  seriesId: null,
  creationId: null,
});
// Four at once on Monday afternoon, so a narrow day keeps one beside a "+N".
const events = [
  event('swim', 'Swim lesson', '2026-10-12T20:30:00Z', '2026-10-12T21:45:00Z'),
  event('call', 'Call with Sam', '2026-10-12T20:30:00Z', '2026-10-12T21:00:00Z'),
  event('art', 'Art club', '2026-10-12T20:30:00Z', '2026-10-12T21:30:00Z'),
  event('soccer', 'Soccer', '2026-10-12T20:45:00Z', '2026-10-12T21:30:00Z'),
];
const days = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'].map((date) => ({
  date,
  description: 'Partly cloudy',
  icon: 'PartlyCloudy',
  high: 64,
  low: 47,
}));
const weather = { temperature: 61, description: 'Clear', icon: 'Sun', high: 64, low: 47, unit: 'F', days };

async function open(page) {
  await page.clock.setFixedTime(new Date('2026-10-12T18:30:00Z'));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()).pathname;
    const body =
      url === '/api/session'
        ? { mode: 'Family', signedIn: true, canSignIn: true }
        : url === '/api/family'
          ? family
          : url === '/api/calendar'
            ? { calendars, events, changeNumber: 1, needsReconnect: false }
            : url === '/api/weather'
              ? weather
              : url === '/api/calendar/countdowns'
                ? []
                : {};
    await route.fulfill({ status: 200, json: body });
  });
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Week', exact: true }).first().click();
  await expect(page.locator('app-week-view .head app-day-forecast').first()).toContainText('64°');
}

/** Each part of each day's heading, and whether it lies inside that heading and clear of the others. */
const headings = (page) =>
  page.locator('app-week-view .head').evaluateAll((heads) =>
    heads.map((head) => {
      const box = head.getBoundingClientRect();
      const parts = [...head.querySelectorAll('.dow, .num, app-day-forecast')].map((part) => part.getBoundingClientRect());
      const inside = parts.every((r) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5);
      const apart = parts.every((a, i) => parts.every((b, j) => i === j || a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5));
      const low = head.querySelector('app-day-forecast .low');
      return { inside, apart, low: !!low && getComputedStyle(low).display !== 'none', width: Math.round(box.width) };
    }),
  );

for (const [width, height, low] of [
  [768, 1024, false],
  [820, 1180, false],
  [1024, 768, true],
  [1180, 820, true],
  [1440, 900, true],
]) {
  test(`a desktop Week ${width} px wide keeps every day's date and forecast inside its heading`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'wall', 'Sizes its own window');
    await page.setViewportSize({ width, height });
    await open(page);
    const heads = await headings(page);
    expect(heads).toHaveLength(7);
    for (const head of heads) {
      expect(head, `a ${head.width} px day`).toMatchObject({ inside: true, apart: true, low });
    }
  });
}

test('a tablet Week day keeps the time of an event beside a "+N" whole', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'wall', 'Sizes its own window');
  await page.setViewportSize({ width: 768, height: 1024 });
  await open(page);
  await expect(page.getByRole('button', { name: /more events/ })).toBeVisible();
  const time = page.locator('app-hour-grid .event .time').first();
  await expect(time).toHaveText(/4:30/);
  expect(await time.evaluate((element) => element.scrollWidth <= element.clientWidth + 0.5 && element.getBoundingClientRect().right <= element.closest('.event').getBoundingClientRect().right)).toBe(true);
});
