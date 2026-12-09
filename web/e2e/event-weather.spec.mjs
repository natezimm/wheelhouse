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
  members: [
    { id: 'm1', displayName: 'Ben', initial: 'B', role: 'Parent', color: '#2F5FC4' },
    { id: 'm3', displayName: 'Milo', initial: 'M', role: 'Kid', color: '#137A6D' },
  ],
};
const calendars = [
  { id: 'c1', name: 'Ben', memberId: 'm1', canWrite: true },
  { id: 'c3', name: 'Milo', memberId: 'm3', canWrite: true },
];
const event = (id, calendarId, memberId, title, location, startsAt, endsAt) => ({
  id, calendarId, memberId, title, location, allDay: false, startsAt, endsAt,
  startDate: null, endDate: null, recurring: false, seriesId: null, creationId: null,
});
// Monday, October 12, 2026 in New York. Soccer is outdoors in the rain, the dentist is indoors in the
// same rain (no place, so no note), and Wednesday's early hike is outdoors in the cold.
const events = [
  event('soccer', 'c3', 'm3', 'Soccer', 'Memorial Park', '2026-10-12T19:00:00Z', '2026-10-12T20:00:00Z'),
  event('dentist', 'c1', 'm1', 'Dentist', null, '2026-10-12T19:00:00Z', '2026-10-12T19:45:00Z'),
  event('hike', 'c1', 'm1', 'Hike', 'Bear Mountain', '2026-10-14T11:00:00Z', '2026-10-14T13:00:00Z'),
];
// Every hour of the week mild and dry, but for rain at 3 pm Monday and a cold Wednesday morning.
const hours = Array.from({ length: 7 * 24 }, (_, i) => {
  const time = `2026-10-${12 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`;
  const rain = time === '2026-10-12T15:00' ? 70 : 10;
  const temperature = time.startsWith('2026-10-14T0') ? 34 : 58;
  return { time, temperature, rain };
});
const days = Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-${12 + i}`, description: 'Clear', icon: 'Sun', high: 60, low: 45 }));
const weather = { temperature: 58, description: 'Clear', icon: 'Sun', high: 60, low: 45, unit: 'F', days, hours };

async function stub(page, layout) {
  // 9 AM in New York, before everything.
  await page.clock.install({ time: new Date('2026-10-12T13:00:00Z') });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const body =
      url.pathname === '/api/session'
        ? { mode: 'Demo', signedIn: true, canSignIn: false }
        : url.pathname === '/api/family'
          ? family
          : url.pathname === '/api/calendar'
            ? { calendars, events, changeNumber: 1, needsReconnect: false }
            : url.pathname === '/api/calendar/countdowns'
              ? []
              : url.pathname === '/api/weather'
                ? weather
                : {};
    await route.fulfill({ status: 200, json: body });
  });
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  await page.addInitScript(() => localStorage.setItem('wheelhouse.welcome.v1', 'closed'));
  await page.goto(layout === 'wall' ? '/wall' : '/');
}

test('an outdoor event says when the weather matters, and an indoor one says nothing', async ({ page }, testInfo) => {
  const layout = testInfo.project.name === 'wall' ? 'wall' : 'phone';
  await stub(page, layout);

  if (layout === 'wall') {
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    const week = page.locator('app-week-view');
    // The note rides in each event's name, and a drawing sits after its time.
    await expect(week.getByRole('button', { name: /^Soccer, .*70% rain/ })).toBeVisible();
    await expect(week.getByRole('button', { name: /^Soccer, / }).locator('app-weather-icon')).toHaveCount(1);
    await expect(week.getByRole('button', { name: /^Dentist, / })).not.toHaveAccessibleName(/rain/);
    await expect(week.getByRole('button', { name: /^Dentist, / }).locator('app-weather-icon')).toHaveCount(0);
    await expect(week.getByRole('button', { name: /^Hike, .*Cold, 34°/ })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('wall-week.png') });

    // Details say it in words.
    await week.getByRole('button', { name: /^Soccer, / }).click();
    await expect(page.locator('app-event-details li.weather')).toHaveText('70% rain');
  } else {
    const agenda = page.locator('app-agenda-list');
    await expect(agenda.getByRole('button', { name: /Soccer/ })).toContainText('Memorial Park · 70% rain');
    await expect(agenda.getByRole('button', { name: /Dentist/ })).not.toContainText('rain');
    await page.screenshot({ path: testInfo.outputPath('phone-day.png') });

    await agenda.getByRole('button', { name: /Soccer/ }).click();
    await expect(page.locator('app-event-details li.weather')).toHaveText('70% rain');
  }
});
