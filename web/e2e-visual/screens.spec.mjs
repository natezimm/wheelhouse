import { test, expect } from '@playwright/test';
import { serveFonts } from './fonts.mjs';

// Pictures of every screen in every look, compared with the ones saved in e2e-visual/screens, so a
// change that moves, recolors or resizes something by accident fails here. A change you meant: run
// `npm run test:visual:update`, look at the new pictures in the pull request, and commit them.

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
  theme: 'Daylight',
  nightMode: 'Off',
  members: [
    { id: 'm1', displayName: 'Ben', initial: 'B', role: 'Parent', color: '#2F5FC4', avatar: null },
    { id: 'm2', displayName: 'Ada', initial: 'A', role: 'Parent', color: '#B3261E', avatar: 'fox' },
    { id: 'm3', displayName: 'Milo', initial: 'M', role: 'Kid', color: '#137A6D', avatar: null },
    { id: 'm4', displayName: 'June', initial: 'J', role: 'Kid', color: '#8E44AD', avatar: null },
  ],
};
const calendars = [
  { id: 'c1', name: 'Ben', memberId: 'm1', canWrite: true },
  { id: 'c2', name: 'Ada', memberId: 'm2', canWrite: true },
  { id: 'c3', name: 'Milo', memberId: 'm3', canWrite: true },
  { id: 'c4', name: 'June', memberId: 'm4', canWrite: true },
  { id: 'c5', name: 'Family', memberId: null, canWrite: true },
  { id: 'c6', name: 'Holidays', memberId: null, canWrite: false },
];
const event = (id, calendarId, memberId, title, startsAt, endsAt, extra = {}) => ({
  id,
  calendarId,
  memberId,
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
  ...extra,
});
const allDay = (id, calendarId, memberId, title, startDate, endDate, extra = {}) =>
  event(id, calendarId, memberId, title, null, null, { allDay: true, startDate, endDate, ...extra });
// The week of Monday October 12 in New York (UTC-4): overlaps, all-day bars, a "+N", a private event.
const events = [
  allDay('trash', 'c5', null, 'Trash & recycling', '2026-10-12', '2026-10-13'),
  allDay('columbus', 'c6', null, 'Indigenous Peoples’ Day', '2026-10-12', '2026-10-13'),
  allDay('trip', 'c2', 'm2', 'Work trip', '2026-10-14', '2026-10-17'),
  event('standup', 'c1', 'm1', 'Standup', '2026-10-12T13:00:00Z', '2026-10-12T13:30:00Z', { recurring: true, seriesId: 's1', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' }),
  event('standup2', 'c1', 'm1', 'Standup', '2026-10-13T13:00:00Z', '2026-10-13T13:30:00Z', { recurring: true, seriesId: 's1' }),
  event('standup3', 'c1', 'm1', 'Standup', '2026-10-15T13:00:00Z', '2026-10-15T13:30:00Z', { recurring: true, seriesId: 's1' }),
  event('dentist', 'c1', 'm1', 'Dentist', '2026-10-12T19:00:00Z', '2026-10-12T20:00:00Z', { location: 'Main St Dental', description: 'Bring the insurance card.' }),
  event('swim', 'c3', 'm3', 'Swim lesson', '2026-10-12T20:30:00Z', '2026-10-12T21:45:00Z', { location: 'Pool', countdown: true }),
  event('call', 'c2', 'm2', 'Call with Sam', '2026-10-12T20:30:00Z', '2026-10-12T21:00:00Z', { private: true }),
  event('art', 'c4', 'm4', 'Art club', '2026-10-12T20:30:00Z', '2026-10-12T21:30:00Z'),
  event('soccer', 'c4', 'm4', 'Soccer', '2026-10-12T20:45:00Z', '2026-10-12T21:30:00Z'),
  event('dinner', 'c5', null, 'Dinner with the Okafors', '2026-10-12T23:00:00Z', '2026-10-13T00:30:00Z', { memberIds: ['m1', 'm3'] }),
  event('school', 'c4', 'm4', 'Parent–teacher meeting', '2026-10-13T12:00:00Z', '2026-10-13T12:45:00Z', { location: 'Room 12' }),
  event('piano', 'c3', 'm3', 'Piano', '2026-10-13T21:00:00Z', '2026-10-13T22:00:00Z'),
  event('busy', 'c2', 'm2', 'Busy', '2026-10-13T15:00:00Z', '2026-10-13T16:00:00Z', { private: true, hidden: true }),
  event('gym', 'c2', 'm2', 'Gym', '2026-10-14T11:00:00Z', '2026-10-14T12:00:00Z'),
  event('vet', 'c5', null, 'Vet: Biscuit', '2026-10-15T14:00:00Z', '2026-10-15T15:00:00Z'),
  event('lunch', 'c1', 'm1', 'Lunch with Priya', '2026-10-15T16:00:00Z', '2026-10-15T17:00:00Z', { location: 'Corner Café' }),
  event('scouts', 'c3', 'm3', 'Scouts', '2026-10-15T22:00:00Z', '2026-10-15T23:30:00Z'),
  event('movie', 'c5', null, 'Movie night', '2026-10-16T23:30:00Z', '2026-10-17T01:30:00Z'),
  event('book', 'c2', 'm2', 'Book club', '2026-10-16T22:00:00Z', '2026-10-16T23:00:00Z'),
  event('game', 'c4', 'm4', 'Game day', '2026-10-17T15:00:00Z', '2026-10-17T18:00:00Z', { location: 'Field 3' }),
  event('market', 'c5', null, 'Farmers market', '2026-10-18T14:00:00Z', '2026-10-18T15:30:00Z'),
  event('nextweek', 'c3', 'm3', 'Field trip', '2026-10-21T13:00:00Z', '2026-10-21T20:00:00Z'),
  allDay('cabin', 'c5', null, 'Cabin weekend', '2026-10-23', '2026-10-26', { countdown: true }),
  event('fall', 'c1', 'm1', 'Leaf cleanup', '2026-10-31T14:00:00Z', '2026-10-31T16:00:00Z'),
];
const countdowns = [
  allDay('cabin', 'c5', null, 'Cabin weekend', '2026-10-23', '2026-10-26', { countdown: true }),
  allDay('party', 'c3', 'm3', 'Milo’s party', '2026-11-14', '2026-11-15', { countdown: true }),
];
const days = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'].map((date, i) => ({
  date,
  description: i === 2 ? 'Rain' : i === 3 ? 'Partly cloudy' : 'Clear',
  icon: i === 2 ? 'Rain' : i === 3 ? 'PartlyCloudy' : 'Sun',
  high: 64 - i,
  low: 47 - i,
}));
// Each hour of the week, mild, with showers at today's swim lesson and Saturday's game, so their notes show.
const wet = new Set(['2026-10-12T16:00', '2026-10-12T17:00', '2026-10-17T11:00', '2026-10-17T12:00']);
const hours = Array.from({ length: 7 * 24 }, (_, i) => {
  const day = 12 + Math.floor(i / 24);
  const time = `2026-10-${day}T${String(i % 24).padStart(2, '0')}:00`;
  return { time, temperature: 55, rain: wet.has(time) ? 70 : 10 };
});
const weather = { temperature: 61, description: 'Clear', icon: 'Sun', high: 64, low: 47, unit: 'F', days, hours };

// What Ask answers on the desktop: four free times this week, so the card lists three behind Show all.
const ask = {
  kind: 'free',
  sentence: 'Everyone is free Tuesday 2:30–5 pm, Wednesday at noon, Thursday 1–5 pm and Friday morning.',
  slots: [
    { start: '2026-10-13T18:30:00Z', end: '2026-10-13T21:00:00Z', memberIds: [] },
    { start: '2026-10-14T16:00:00Z', end: '2026-10-14T17:00:00Z', memberIds: [] },
    { start: '2026-10-15T17:00:00Z', end: '2026-10-15T21:00:00Z', memberIds: [] },
    { start: '2026-10-16T13:00:00Z', end: '2026-10-16T15:30:00Z', memberIds: [] },
  ],
  events: [],
  changeNumber: 1,
  notCached: [],
};

const SIZES = {
  wall: { width: 1920, height: 1080 },
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1180 },
  'tablet-wide': { width: 1180, height: 820 },
  phone: { width: 390, height: 844 },
};

/**
 * Opens a screen at 2:30 PM on Monday October 12 in New York, the family in one look, its live
 * connection down so nothing changes while the picture is taken. `welcome` leaves the demo's first-visit card up.
 */
async function open(page, size, path, look = {}, { welcome = false } = {}) {
  await page.setViewportSize(SIZES[size]);
  await page.clock.setFixedTime(new Date('2026-10-12T18:30:00Z'));
  if (!welcome) await page.addInitScript(() => localStorage.setItem('wheelhouse.welcome.v1', 'seen'));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()).pathname;
    const body =
      url === '/api/session'
        ? { mode: 'Demo', signedIn: true, canSignIn: false, isDisplay: false, ai: { describe: true, ask: true } }
        : url === '/api/family'
          ? { ...family, ...look }
          : url === '/api/calendar'
            ? { calendars, events, changeNumber: 1, needsReconnect: false }
            : url === '/api/calendar/countdowns'
              ? countdowns
              : url === '/api/weather'
                ? weather
                : url === '/api/devices'
                  ? []
                  : url === '/api/calendar/search'
                    ? { events: events.slice(6, 10), total: 4, notCached: [], complete: true }
                    : url === '/api/ai/ask'
                      ? ask
                      : {};
    await route.fulfill({ status: 200, json: body });
  });
  await serveFonts(page);
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  await page.goto(path);
  await expect(page.locator('h1').first()).toBeVisible();
  await settle(page);
}

/** Waits for the splash to go, the fonts to load and anything moving to stop. */
async function settle(page) {
  await expect(page.locator('.splash')).toHaveCount(0);
  // The mouse leaves whatever it last clicked, so no picture holds a hover wash.
  await page.mouse.move(-10, -10);
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Endless animations, such as a loading shape's passing light, never finish; the pictures stop them anyway.
    const finite = document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
    // A scrolling grid opens near now from a height measured while the fonts may still be loading, so
    // it can land a few pixels apart from run to run. The pictures hold it at one place instead.
    for (const body of document.querySelectorAll('app-hour-grid .body.scrolls')) body.scrollTop = 360;
  });
}

const looks = ['Daylight', 'Groovy', 'Classic', 'Bold'].flatMap((theme) => [
  { theme, nightMode: 'Off' },
  { theme, nightMode: 'Always' },
]);
const lookName = (look) => `${look.theme.toLowerCase()}${look.nightMode === 'Always' ? '-night' : ''}`;
const view = async (page, name) => {
  await page.getByRole('button', { name, exact: true }).first().click();
  await settle(page);
};
const shot = (page, name) => expect(page).toHaveScreenshot([...name.split("/").slice(0, -1), `${name.split("/").at(-1)}.png`]);

for (const look of looks) {
  const name = lookName(look);

  test(`the wall in ${name}`, async ({ page }) => {
    await open(page, 'wall', '/wall', look);
    await shot(page, `${name}/wall-week`);
    await view(page, 'Day');
    await shot(page, `${name}/wall-day`);
    await view(page, 'Month');
    await shot(page, `${name}/wall-month`);
  });

  test(`a desktop window in ${name}`, async ({ page }) => {
    await open(page, 'desktop', '/', look);
    await view(page, 'Week');
    await shot(page, `${name}/desktop-week`);
    await view(page, 'Month');
    await shot(page, `${name}/desktop-month`);
  });

  test(`a phone in ${name}`, async ({ page }) => {
    await open(page, 'phone', '/', look);
    await view(page, 'Day');
    await shot(page, `${name}/phone-day`);
    await view(page, 'Week');
    await shot(page, `${name}/phone-week`);
    await view(page, 'Month');
    await shot(page, `${name}/phone-month`);
  });
}

// Panels and dialogs, in the default look by day and by night.
for (const look of [looks[0], looks[1]]) {
  const name = lookName(look);

  // A tablet upright and on its side: narrower days stack the forecast under the date.
  test(`a tablet in ${name}`, async ({ page }) => {
    await open(page, 'tablet', '/', look);
    await view(page, 'Week');
    await shot(page, `${name}/tablet-week`);
    await page.setViewportSize(SIZES['tablet-wide']);
    await settle(page);
    await shot(page, `${name}/tablet-wide-week`);
  });

  test(`the wall's panels in ${name}`, async ({ page }) => {
    await open(page, 'wall', '/wall', look);
    await page.getByRole('button', { name: /^Dentist/ }).click();
    const details = page.getByRole('dialog', { name: 'Dentist' });
    await expect(details).toBeVisible();
    await settle(page);
    await shot(page, `${name}/wall-details`);
    await details.getByRole('button', { name: 'Edit event', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit event' });
    await expect(editor).toBeVisible();
    await settle(page);
    await shot(page, `${name}/wall-editor`);
    await editor.getByRole('button', { name: 'A day later' }).click();
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    const question = page.getByRole('alertdialog');
    await expect(question).toBeVisible();
    await settle(page);
    await shot(page, `${name}/wall-editor-discard`);
    await question.getByRole('button', { name: 'Discard' }).click();
    await expect(editor).toHaveCount(0);
    await page.getByRole('button', { name: 'Show today at a glance' }).click();
    await expect(page.getByRole('dialog', { name: 'Today at a glance' })).toBeVisible();
    await settle(page);
    await shot(page, `${name}/wall-glance`);
  });

  test(`a desktop window's panels in ${name}`, async ({ page }) => {
    await open(page, 'desktop', '/', look, { welcome: true });
    await expect(page.getByRole('region', { name: 'Meet the Marlowes' })).toBeVisible();
    await settle(page);
    await shot(page, `${name}/desktop-welcome`);
    await page.getByRole('button', { name: 'Explore on my own' }).click();
    await view(page, 'Week');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('searchbox').fill('d');
    await expect(page.getByRole('dialog', { name: 'Search events' }).getByRole('heading').first()).toBeVisible();
    await settle(page);
    await shot(page, `${name}/desktop-search`);
    await page.keyboard.press('Escape');
    // Shortcuts wait while an overlay is open, and a leaving one stays for --motion-quick.
    await expect(page.getByRole('dialog', { name: 'Search events' })).toHaveCount(0);
    await page.keyboard.press('Shift+Slash');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await settle(page);
    await shot(page, `${name}/desktop-shortcuts`);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    // Ask's answer, then its free times on the week's grid.
    await page.keyboard.press('a');
    const panel = page.getByRole('dialog', { name: 'Ask the calendar' });
    await panel.getByRole('textbox', { name: 'Your question' }).fill('When are we all free this week?');
    await panel.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Show all 4 free times' })).toBeVisible();
    await settle(page);
    await shot(page, `${name}/desktop-ask`);
    await panel.getByRole('button', { name: 'Show on calendar' }).click();
    await expect(page.locator('app-hour-grid .free')).toHaveCount(4);
    await settle(page);
    await shot(page, `${name}/desktop-free-times`);
  });

  // The design system page's top: the look's colors, people and type, as a desktop window shows it.
  test(`the design system page in ${name}`, async ({ page }) => {
    await open(page, 'desktop', '/design', look);
    await expect(page.getByRole('heading', { name: 'Design system' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Look' }).getByRole('button', { name: look.theme ?? 'Daylight', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await settle(page);
    await shot(page, `${name}/design`);
    // The wall's on-screen keyboard, which only the wall's editor shows while a field is typed in.
    const keyboard = page.getByRole('group', { name: 'On-screen keyboard' });
    await keyboard.scrollIntoViewIfNeeded();
    await expect(keyboard).toHaveScreenshot([name, 'design-keyboard.png']);
  });

  test(`a phone's panels in ${name}`, async ({ page }) => {
    await open(page, 'phone', '/', look);
    await view(page, 'Day');
    await page.getByRole('button', { name: /^Dentist/ }).click();
    await expect(page.getByRole('dialog', { name: 'Dentist' })).toBeVisible();
    await settle(page);
    await shot(page, `${name}/phone-details`);
    await page.getByRole('button', { name: 'Edit event', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Edit event' })).toBeVisible();
    await settle(page);
    await shot(page, `${name}/phone-editor`);
    await page.getByLabel('Location').fill('Pool');
    await page.goBack();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await settle(page);
    await shot(page, `${name}/phone-editor-discard`);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await settle(page);
    await shot(page, `${name}/phone-settings`);
  });
}
