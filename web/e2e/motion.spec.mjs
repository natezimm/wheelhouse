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

// Panels arrive and leave with the motion tokens in styles.css, and the calendar slides towards the
// week it moves to. Someone who asks for less motion still sees things fade, but nothing travel.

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

/** The names of the CSS animations running on what a selector finds, and its offset on the way. */
const moving = (page, selector) =>
  page.locator(selector).first().evaluate((element) => ({
    names: element.getAnimations({ subtree: false }).map((a) => a.animationName ?? 'slide'),
    translate: getComputedStyle(element).translate,
  }));

const eventButton = (page) => page.getByRole('button', { name: /^Swim lesson/ }).first();

test('details arrive with motion, leave after a moment, and hand focus back', async ({ page }, testInfo) => {
  const wall = testInfo.project.name === 'wall';
  await stub(page, wall ? '/wall' : '/');
  await eventButton(page).click();
  const panel = 'app-event-details > [role=dialog]';
  // Caught on its way in: moving, and not yet where it comes to rest.
  await expect
    .poll(async () => {
      const { names, translate } = await moving(page, panel);
      return names.length ? { names, travelling: translate !== 'none' } : null;
    })
    .toEqual({ names: [wall ? 'motion-drawer' : 'motion-sheet'], travelling: true });

  // Watch the panel as it goes: it is still on the page for a moment, taking no taps, hidden from
  // screen readers and the keyboard, and then gone.
  await page.locator('app-event-details').evaluate((host) => {
    window.leaving = new Promise((done) => {
      const watch = new MutationObserver(() => {
        if (host.classList.contains('overlay-out')) {
          watch.disconnect();
          const taps = getComputedStyle(host).pointerEvents;
          const onPage = host.isConnected;
          const dialog = host.querySelector('[role=dialog]');
          queueMicrotask(() => done({ taps, onPage, inert: dialog.inert, hidden: dialog.getAttribute('aria-hidden') }));
        }
      });
      watch.observe(host, { attributes: true, attributeFilter: ['class'] });
    });
  });
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.leaving)).toEqual({ taps: 'none', onPage: true, inert: true, hidden: 'true' });
  await expect(page.locator('app-event-details')).toHaveCount(0);
  await expect(eventButton(page)).toBeFocused();
});

test('the calendar slides in from the side of the week it moves to', async ({ page }, testInfo) => {
  const wall = testInfo.project.name === 'wall';
  await stub(page, wall ? '/wall' : '/');
  if (!wall) await page.getByRole('button', { name: 'Week', exact: true }).click();
  const view = wall ? 'app-week-view app-hour-grid' : 'app-phone-week';

  // Caught on its way: offset towards the side it comes from.
  const offset = () => moving(page, view).then(({ names, translate }) => (names.includes('slide') ? Math.sign(parseFloat(translate)) : null));
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect.poll(offset).toBe(1);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));

  await page.getByRole('button', { name: 'Previous week' }).click();
  await expect.poll(offset).toBe(-1);
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('panels and weeks fade without moving', async ({ page }, testInfo) => {
    const wall = testInfo.project.name === 'wall';
    await stub(page, wall ? '/wall' : '/');
    await eventButton(page).click();
    await expect
      .poll(async () => {
        const { names, translate } = await moving(page, 'app-event-details > [role=dialog]');
        return names.length ? { names, translate } : null;
      })
      .toEqual({ names: ['motion-fade'], translate: 'none' });
    await page.keyboard.press('Escape');
    await expect(page.locator('app-event-details')).toHaveCount(0);

    if (!wall) await page.getByRole('button', { name: 'Week', exact: true }).click();
    const view = wall ? 'app-week-view app-hour-grid' : 'app-phone-week';
    await page.getByRole('button', { name: 'Next week' }).click();
    // It fades, but from where it is.
    const still = () => moving(page, view).then(({ names, translate }) => (names.includes('slide') ? translate : null));
    await expect.poll(still).toMatch(/^0px/);
  });
});
