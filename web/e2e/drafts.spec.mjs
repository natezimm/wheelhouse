import { test, expect } from '@playwright/test';

const family = {
  id: 'family', name: 'The Marlowes', timeZone: 'America/New_York', weekStartsOn: 'Monday',
  nightModeFrom: '22:00:00', nightModeTo: '06:00:00', theme: 'Daylight', nightMode: 'Off',
  units: 'Imperial', latitude: null, longitude: null,
  members: [{ id: 'm3', displayName: 'Milo', initial: 'M', role: 'Kid', color: '#137A6D' }],
};

/** The family above with nothing planned, on a page the browser came to from another one. */
async function stub(page, path) {
  const posts = [];
  await page.clock.install({ time: new Date('2026-10-12T16:00:00Z') });
  await page.addInitScript(() => localStorage.setItem('wheelhouse.welcome.v1', 'seen'));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST' && url === '/api/calendar/events') {
      posts.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        json: { id: 'new', calendarId: 'c3', memberId: 'm3', title: 'Dentist', location: null, allDay: false, startsAt: '2026-10-12T17:00:00Z', endsAt: '2026-10-12T18:00:00Z', startDate: null, endDate: null, recurring: false },
      });
      return;
    }
    const body =
      url === '/api/session'
        ? { mode: 'Demo', signedIn: true, canSignIn: false, ai: { describe: true, ask: false } }
        : url === '/api/family'
          ? family
          : url === '/api/calendar'
            ? { calendars: [{ id: 'c3', name: 'Milo', memberId: 'm3', canWrite: true }], events: [], changeNumber: 1, needsReconnect: false }
            : url === '/api/calendar/countdowns'
              ? []
              : {};
    await route.fulfill({ status: 200, json: body });
  });
  await page.route('**/health', (route) => route.fulfill({ status: 200, body: 'Healthy' }));
  await page.route('**/hubs/**', (route) => route.fulfill({ status: 503, body: 'Offline' }));
  await page.goto('/privacy');
  await page.goto(path);
  return posts;
}

const editor = (page) => page.getByRole('dialog', { name: 'New event' });
const question = (page) => page.getByRole('alertdialog', { name: 'Discard this event?' });
const open = async (page) => {
  await page.getByRole('button', { name: 'Add event', exact: true }).first().click();
  await expect(editor(page)).toBeVisible();
};

test('closing an editor with something typed asks first, and keeping it keeps every word', async ({ page }, testInfo) => {
  const wall = testInfo.project.name === 'wall';
  await stub(page, wall ? '/wall' : '/');
  await open(page);
  const title = editor(page).locator('input[type=text]').first();
  await title.fill('Dentist');

  const ways = [
    () => page.keyboard.press('Escape'),
    () => editor(page).getByRole('button', { name: 'Close', exact: true }).click(),
    () => editor(page).getByRole('button', { name: 'Cancel', exact: true }).click(),
    ...(wall ? [() => page.mouse.click(8, 540)] : []),
  ];
  for (const way of ways) {
    await way();
    await expect(question(page)).toBeVisible();
    await expect(question(page).getByRole('button', { name: 'Keep editing' })).toBeFocused();
    for (const choice of await question(page).getByRole('button').all()) {
      expect((await choice.boundingBox()).height).toBeGreaterThanOrEqual(wall ? 56 : 44);
    }
    await page.screenshot({ path: testInfo.outputPath('question.png') });
    await question(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.locator('app-discard-prompt')).toHaveCount(0);
    await expect(title).toHaveValue('Dentist');
  }

  // Escape at the question keeps the event too, and focus goes back to the field.
  await title.focus();
  await page.keyboard.press('Escape');
  await expect(question(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('app-discard-prompt')).toHaveCount(0);
  await expect(title).toBeFocused();

  await page.keyboard.press('Escape');
  await question(page).getByRole('button', { name: 'Discard' }).click();
  await expect(editor(page)).toHaveCount(0);
  await open(page);
  await expect(title).toHaveValue('');
  // Nothing typed, nothing asked.
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
});

test('Back closes the editor rather than leaving, and asks first when something was typed', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'wall') await page.setViewportSize({ width: 1280, height: 800 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const posts = await stub(page, '/');
  const home = page.url();

  await open(page);
  await page.goBack();
  await expect(editor(page)).toHaveCount(0);
  expect(page.url()).toBe(home);

  await open(page);
  await editor(page).getByLabel('Title').fill('Dentist');
  await page.goBack();
  await expect(question(page)).toBeVisible();
  await question(page).getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.locator('app-discard-prompt')).toHaveCount(0);
  await expect(editor(page).getByLabel('Title')).toHaveValue('Dentist');
  // It holds for a second Back as well.
  await page.goBack();
  await expect(question(page)).toBeVisible();
  await question(page).getByRole('button', { name: 'Keep editing' }).click();

  await editor(page).getByRole('button', { name: /^Save/ }).click();
  await expect(editor(page)).toHaveCount(0);
  expect(posts).toHaveLength(1);

  // Closed by saving, by the X or by Discard, the editor leaves nothing behind for Back to go through.
  await open(page);
  await editor(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
  await open(page);
  await editor(page).getByLabel('Title').fill('Dentist');
  await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await question(page).getByRole('button', { name: 'Discard' }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => !!history.state?.wheelhouseEditor)).toBe(false);
  // Nor does an editor that was open when the page was reloaded.
  await open(page);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Add event', exact: true }).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!history.state?.wheelhouseEditor)).toBe(false);
  expect(errors).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(/privacy/);
});

test('words typed into Describe it but not read yet are asked about too', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'wall') await page.setViewportSize({ width: 1280, height: 800 });
  await stub(page, '/');
  await open(page);
  await editor(page).getByRole('button', { name: /^Describe it/ }).click();
  await editor(page).getByRole('textbox', { name: 'Describe it' }).fill('Dentist Tuesday at 3');
  await editor(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(question(page)).toBeVisible();
});

test('the wall withdraws an unanswered question and keeps the draft', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'wall', 'the wall comes back to now by itself');
  await stub(page, '/wall');
  await open(page);
  await editor(page).locator('#event-title').fill('Dentist');
  await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question(page)).toBeVisible();
  await page.clock.runFor(2 * 60_000 + 1000);
  await expect(page.locator('app-discard-prompt')).toHaveCount(0);
  await expect(editor(page).locator('#event-title')).toHaveValue('Dentist');
});
