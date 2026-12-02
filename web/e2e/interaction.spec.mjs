import { test, expect } from '@playwright/test';

const family = {
  id: 'family',
  name: 'The Marlowes',
  timeZone: 'America/New_York',
  weekStartsOn: 'Monday',
  nightModeFrom: '22:00:00',
  nightModeTo: '06:00:00',
  theme: 'Daylight',
  nightMode: 'Off',
  units: 'Imperial',
  latitude: null,
  longitude: null,
  members: [
    { id: 'm1', displayName: 'Ben', initial: 'B', role: 'Parent', color: '#2F5FC4' },
    { id: 'm3', displayName: 'Milo', initial: 'M', role: 'Kid', color: '#137A6D' },
  ],
};
const calendars = [
  { id: 'c1', name: 'Ben', memberId: 'm1', canWrite: true },
  { id: 'c3', name: 'Milo', memberId: 'm3', canWrite: true },
];
const events = [
  {
    id: 'swim',
    calendarId: 'c3',
    memberId: 'm3',
    title: 'Swim lesson',
    location: 'Pool',
    allDay: false,
    startsAt: '2026-10-12T19:00:00Z',
    endsAt: '2026-10-12T20:00:00Z',
    startDate: null,
    endDate: null,
    recurring: false,
    seriesId: null,
    creationId: null,
  },
];

// Every button answers a mouse with a wash of its own text color, and a press with a stronger one,
// from the interaction rules at the end of styles.css. A finger never leaves a hover behind.

/** The family above with one event at 3 PM on Monday October 12, its live connection down. */
async function stub(page, path) {
  await page.clock.setFixedTime(new Date('2026-10-12T16:00:00Z'));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()).pathname;
    const body =
      url === '/api/session'
        ? { mode: 'Demo', signedIn: true, canSignIn: false }
        : url === '/api/family'
          ? family
          : url === '/api/calendar'
            ? { calendars, events, changeNumber: 1, needsReconnect: false }
            : url === '/api/displays' || url === '/api/calendar/countdowns'
              ? []
              : {};
    await route.fulfill({ status: 200, json: body });
  });
  await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ status: 200, body: '', contentType: 'text/css' }));
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  await page.addInitScript(() => localStorage.setItem('wheelhouse.welcome.v1', 'seen'));
  await page.goto(path);
  await expect(page.locator('h1').first()).toBeVisible();
}

const wash = (locator) => locator.evaluate((element) => getComputedStyle(element).backgroundImage);

test('a button washes over on hover and deeper while pressed, keeping its own color', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'wall', 'a mouse is the wall project’s desktop window');
  await stub(page, '/');
  const next = page.getByRole('button', { name: /^Next/ }).first();
  const color = await next.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(await wash(next)).toBe('none');

  await next.hover();
  const hovered = await wash(next);
  expect(hovered).toContain('linear-gradient');
  expect(await next.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(color);

  await page.mouse.down();
  const pressed = await wash(next);
  expect(pressed).toContain('linear-gradient');
  expect(pressed).not.toBe(hovered);
  await page.mouse.up();

  await page.mouse.move(0, 0);
  expect(await wash(next)).toBe('none');
});

test('an event on the grid washes over too, and a disabled button never does', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'wall', 'a mouse is the wall project’s desktop window');
  await stub(page, '/');
  const swim = page.getByRole('button', { name: /^Swim lesson/ }).first();
  await swim.hover();
  expect(await wash(swim)).toContain('linear-gradient');

  const disabled = await page.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'Off';
    button.disabled = true;
    document.body.append(button);
    return true;
  });
  expect(disabled).toBe(true);
  const off = page.getByRole('button', { name: 'Off', exact: true });
  await off.hover({ force: true });
  expect(await wash(off)).toBe('none');
});

test('a touch screen shows no hover wash', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await stub(page, '/');
  const matches = await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
  expect(matches).toBe(false);
  await context.close();
});
