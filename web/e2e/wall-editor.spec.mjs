import { test, expect } from '@playwright/test';

const family = {
  id: 'family', name: 'The Marlowes', timeZone: 'America/New_York', weekStartsOn: 'Monday',
  nightModeFrom: '22:00:00', nightModeTo: '06:00:00', units: 'Imperial', latitude: null, longitude: null,
  members: [
    { id: 'm1', displayName: 'Ben', initial: 'B', role: 'Parent', color: '#2F5FC4' },
    { id: 'm3', displayName: 'Milo', initial: 'M', role: 'Kid', color: '#137A6D' },
  ],
};
const calendars = [
  { id: 'c1', name: 'Ben', memberId: 'm1', canWrite: true },
  { id: 'c3', name: 'Milo', memberId: 'm3', canWrite: true },
  { id: 'c4', name: 'Family', memberId: null, canWrite: true },
];
const at = (id, calendarId, memberId, title, startsAt, endsAt, location = null) => ({
  id, calendarId, memberId, memberIds: [], title, location, allDay: false, startsAt, endsAt,
  startDate: null, endDate: null, recurring: false, seriesId: null, creationId: null,
});
// Soccer practice twice this week, so it is the family's usual event.
const events = [
  at('a', 'c3', 'm3', 'Soccer practice', '2026-10-13T21:30:00Z', '2026-10-13T22:45:00Z', 'Field 2'),
  at('b', 'c3', 'm3', 'Soccer practice', '2026-10-15T21:30:00Z', '2026-10-15T22:45:00Z', 'Field 2'),
  at('c', 'c1', 'm1', 'Dentist', '2026-10-14T14:00:00Z', '2026-10-14T15:00:00Z'),
];

async function stub(page) {
  const writes = [];
  await page.clock.install({ time: new Date('2026-10-12T13:22:00Z') });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && path === '/api/calendar/events') {
      writes.push(request.postDataJSON());
      await route.fulfill({ status: 200, json: { ...events[0], id: 'new', ...request.postDataJSON() } });
      return;
    }
    await route.fulfill({
      status: 200,
      json:
        path === '/api/session'
          ? { mode: 'Demo', signedIn: true, canSignIn: false }
          : path === '/api/family'
            ? family
            : path === '/api/calendar'
              ? { calendars, events, changeNumber: 1, needsReconnect: false }
              : {},
    });
  });
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  return writes;
}

test('the wall adds an event by touch alone: a usual event, one Who row and an on-screen keyboard', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'wall', 'the wall');
  const writes = await stub(page);
  await page.goto('/wall');
  await page.getByRole('button', { name: 'Add event' }).click();
  const editor = page.locator('app-event-dialog [role=dialog]');
  const title = editor.getByLabel('TITLE');
  const keyboard = page.getByRole('group', { name: 'On-screen keyboard' });

  // Nothing takes the keyboard at the start, and no keyboard covers the form.
  await expect(editor).toBeVisible();
  await expect(title).not.toBeFocused();
  await expect(keyboard).toHaveCount(0);

  // One Who row: the event starts for the family, and the first person tapped takes it to their calendar.
  const who = editor.getByRole('group', { name: 'WHO' });
  await expect(who.getByRole('button')).toHaveText([/Ben/, /Milo/, /Family/]);
  await expect(who.getByRole('button', { name: 'Family, for everyone' })).toHaveAttribute('aria-pressed', 'true');
  await expect(editor.getByText('CALENDAR', { exact: true })).toHaveCount(0);

  // A usual event fills the title, place and person in one tap.
  const usual = editor.getByRole('group', { name: 'Start from a usual event' });
  await usual.getByRole('button', { name: 'Soccer practice' }).click();
  await expect(title).toHaveValue('Soccer practice');
  await expect(who.getByRole('button', { name: 'Milo, in their calendar' })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: testInfo.outputPath('usual.png') });

  // Tapping the title brings up the keyboard, whose keys take a finger and type into it.
  await title.click();
  await expect(keyboard).toBeVisible();
  await title.press('End');
  for (const key of ['space', '2']) {
    if (key === '2') await keyboard.getByRole('button', { name: 'Numbers and symbols' }).click();
    await keyboard.getByRole('button', { name: key, exact: true }).click();
  }
  await expect(title).toHaveValue('Soccer practice 2');
  await expect(title).toBeFocused();
  await keyboard.getByRole('button', { name: 'Delete' }).click();
  await expect(title).toHaveValue('Soccer practice ');
  for (const button of await keyboard.getByRole('button').all()) {
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(56);
  }
  // The keyboard is part of the dialog, and Save stays in view above it.
  await expect(editor.getByRole('group', { name: 'On-screen keyboard' })).toBeVisible();
  const save = await editor.getByRole('button', { name: 'Save event' }).boundingBox();
  const keys = await keyboard.boundingBox();
  expect(save.y + save.height).toBeLessThanOrEqual(keys.y);
  await page.screenshot({ path: testInfo.outputPath('keyboard.png') });

  await keyboard.getByRole('button', { name: 'Done' }).click();
  await expect(keyboard).toHaveCount(0);
  await editor.getByRole('button', { name: 'Save event' }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ calendarId: 'c3', title: 'Soccer practice', location: 'Field 2' });
});

test('a desktop window keeps its own keyboard: the title takes focus and no keys are drawn', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'wall', 'a desktop window');
  await stub(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add event' }).first().click();
  const editor = page.locator('app-event-dialog [role=dialog]');
  await expect(editor.getByLabel('TITLE')).toBeFocused();
  await expect(page.getByRole('group', { name: 'On-screen keyboard' })).toHaveCount(0);
});
