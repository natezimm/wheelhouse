import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from './app.routes';
import { CalendarEvent } from './core/calendar';
import { marloweCalendars, timed } from './testing/calendar';
import { marlowes } from './testing/marlowes';

/** Adding, changing and deleting events, with the clock at 5:22 pm on Monday, October 12, 2026 in New York. */
describe('event screens', () => {
  let http: HttpTestingController;

  const swim = timed('Swim lesson', 'm3', '2026-10-12T21:30:00Z', '2026-10-12T22:15:00Z', 'Riverside Rec Center');
  const soccer = { ...timed('Soccer practice', 'm3', '2026-10-14T21:30:00Z', '2026-10-14T22:45:00Z'), recurring: true };
  const events: CalendarEvent[] = [swim, soccer];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-12T21:22:00Z'));
    TestBed.configureTestingModule({
      providers: [provideRouter(routes, withComponentInputBinding()), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => vi.useRealTimers());

  async function open(url: string) {
    const harness = await RouterTestingHarness.create(url);
    http.expectOne('/api/family').flush(marlowes);
    await harness.fixture.whenStable();
    http.expectOne((r) => r.url === '/api/calendar').flush({ calendars: marloweCalendars, events });
    await harness.fixture.whenStable();
    return { page: harness.routeNativeElement as HTMLElement, settle: () => harness.fixture.whenStable() };
  }

  const button = (root: HTMLElement, label: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.getAttribute('aria-label') === label || b.textContent?.replace(/\s+/g, ' ').trim() === label,
    )!;

  /** Opens the first event of a day on the wall's week, then its editor from the details. */
  async function edit(page: HTMLElement, settle: () => Promise<void>, day: string): Promise<void> {
    page.querySelector<HTMLButtonElement>(`[role="group"][aria-label="${day}"] .event`)!.click();
    await settle();
    button(page.querySelector('app-event-details')!, 'Edit event').click();
    await settle();
  }

  function type(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  describe('on the wall', () => {
    it('duplicates an event into a new one like it, sending what it copies', async () => {
      const { page, settle } = await open('/wall');

      page.querySelector<HTMLButtonElement>('[aria-label^="Swim lesson"]')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Duplicate').click();
      await settle();
      expect(page.querySelector('app-event-details')).toBeNull();
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      expect(dialog.querySelector('h1')?.textContent).toBe('New event');
      expect(dialog.querySelector<HTMLInputElement>('#event-title')!.value).toBe('Swim lesson');
      button(dialog, 'Start later').click();
      await settle();
      button(dialog, 'Save event').click();

      const request = http.expectOne({ method: 'POST', url: '/api/calendar/events' });
      expect(request.request.body).toMatchObject({
        calendarId: 'c3',
        title: 'Swim lesson',
        location: 'Riverside Rec Center',
        startDate: '2026-10-12',
        startTime: '17:45:00',
        endTime: '18:30:00',
      });
      expect(request.request.body).not.toHaveProperty('recurrence');
      request.flush(timed('Swim lesson', 'm3', '2026-10-12T21:45:00Z', '2026-10-12T22:30:00Z'));
      http.match((r) => r.url === '/api/calendar');
    });

    it('adds a weekly event from the steppers and chips, and shows it once the server has it', async () => {
      const { page, settle } = await open('/wall');

      button(page, 'Add event').click();
      await settle();
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      expect(dialog.querySelector('h1')?.textContent).toBe('New event');
      // The wall has no keyboard, so nothing takes it at the start; the title waits for a tap.
      expect(document.activeElement).not.toBe(dialog.querySelector('#event-title'));
      type(dialog.querySelector('#event-title')!, 'Parent & tot swim');
      button(dialog, 'Start later').click();
      button(dialog, 'Start later').click();
      button(dialog, 'A day later').click();
      Array.from(dialog.querySelectorAll<HTMLButtonElement>('.chip')).find((chip) => chip.textContent?.trim().endsWith('Milo'))!.click();
      // Weekly is named from the day the event is on by now.
      await settle();
      button(dialog, 'Weekly').click();
      await settle();
      expect(button(dialog, 'Weekly').getAttribute('aria-pressed')).toBe('true');
      expect(Array.from(dialog.querySelectorAll('.stepper .face'), (s) => s.textContent?.trim())).toEqual([
        'Tue, Oct 13',
        '6:00 pm',
        '7:00 pm',
      ]);
      button(dialog, 'Save event').click();

      const request = http.expectOne({ method: 'POST', url: '/api/calendar/events' });
      expect(request.request.body).toMatchObject({
        calendarId: 'c3',
        title: 'Parent & tot swim',
        location: null,
        allDay: false,
        startDate: '2026-10-13',
        startTime: '18:00:00',
        endDate: '2026-10-13',
        endTime: '19:00:00',
        recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU',
      });
      request.flush(timed('Parent & tot swim', 'm3', '2026-10-13T22:00:00Z', '2026-10-13T23:00:00Z'));
      http.expectOne((r) => r.url === '/api/calendar');
      await settle();

      expect(page.querySelector('app-event-dialog')).toBeNull();
      const tuesday = page.querySelectorAll('[role="group"][aria-label="Tuesday, October 13"] .event .title');
      expect(Array.from(tuesday, (t) => t.textContent)).toEqual(['Parent & tot swim']);
    });

    it('shows Google’s version when the event changed there first', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Monday, October 12');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      expect(dialog.querySelector('h1')?.textContent).toBe('Edit event');
      type(dialog.querySelector('#event-title')!, 'Swim lesson (cancelled)');
      button(dialog, 'Save changes').click();

      const request = http.expectOne({ method: 'PUT', url: `/api/calendar/events/${swim.id}` });
      expect(request.request.body).toMatchObject({ title: 'Swim lesson (cancelled)', startTime: '17:30:00', endTime: '18:15:00' });
      request.flush({ ...swim, title: 'Swim lesson, indoor pool', version: 'theirs' }, { status: 409, statusText: 'Conflict' });
      http.expectOne((r) => r.url === '/api/calendar');
      await settle();

      expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('changed this event first');
      expect(dialog.querySelector<HTMLInputElement>('#event-title')!.value).toBe('Swim lesson, indoor pool');

      // Saving again is made from their version, so it is not refused again.
      button(dialog, 'Save changes').click();
      const again = http.expectOne({ method: 'PUT', url: `/api/calendar/events/${swim.id}` });
      expect(again.request.body.version).toBe('theirs');
      again.flush({ ...swim, title: 'Swim lesson, indoor pool', version: 'mine' });
      http.expectOne((r) => r.url === '/api/calendar');
      await settle();
    });

    it('makes an event that does not repeat yet into a weekly series', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Monday, October 12');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      expect(button(dialog, 'Never').getAttribute('aria-pressed')).toBe('true');
      button(dialog, 'Weekly').click();
      await settle();
      expect(button(dialog, 'Weekly').getAttribute('aria-pressed')).toBe('true');
      button(dialog, 'Save changes').click();

      const request = http.expectOne({ method: 'PUT', url: `/api/calendar/events/${swim.id}` });
      expect(request.request.body).toMatchObject({ title: 'Swim lesson', startDate: '2026-10-12', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO' });
      await settle();
      const swims = page.querySelectorAll('.event[aria-busy="true"] .title');
      expect(Array.from(swims, (t) => t.textContent)).toEqual(['Swim lesson']);
    });

    it('picks the day on a month calendar and the times on wheels, with no typing', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Monday, October 12');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      const face = (label: string) => dialog.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)!;
      expect(dialog.querySelectorAll('input[type="text"]').length).toBe(2);
      expect([face('Start time').textContent?.trim(), face('End time').textContent?.trim()]).toEqual(['5:30 pm', '6:15 pm']);

      face('Day, ').click();
      await settle();
      const month = dialog.querySelector<HTMLElement>('app-date-field [role="dialog"]')!;
      expect(month.querySelector('[role="grid"]')?.getAttribute('aria-label')).toBe('October 2026');
      button(month, 'Next month').click();
      await settle();
      expect(month.querySelector('[role="grid"]')?.getAttribute('aria-label')).toBe('November 2026');
      button(month, 'Previous month').click();
      await settle();
      month.querySelector<HTMLButtonElement>('[aria-label="Wednesday, October 14, 2026"]')!.click();
      await settle();
      expect(dialog.querySelector('app-date-field [role="dialog"]')).toBeNull();
      expect(face('Day, ').textContent?.trim()).toBe('Wed, Oct 14');

      face('Start time').click();
      await settle();
      const wheels = dialog.querySelector<HTMLElement>('app-time-wheel [role="dialog"]')!;
      const wheel = (name: string) => wheels.querySelector<HTMLElement>(`[role="listbox"][aria-label="${name}"]`)!;
      const option = (name: string, label: string) => Array.from(wheel(name).querySelectorAll<HTMLElement>('[role="option"]')).find((o) => o.textContent?.trim() === label)!;
      option('Hour', '4').click();
      await settle();
      expect([face('Start time').textContent?.trim(), face('End time').textContent?.trim()]).toEqual(['4:30 pm', '5:15 pm']);
      wheel('Minute').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }));
      await settle();
      expect(face('Start time').textContent?.trim()).toBe('4:25 pm');
      expect(option('Minute', '25').getAttribute('aria-selected')).toBe('true');

      face('End time').click();
      await settle();
      const endWheels = dialog.querySelectorAll<HTMLElement>('app-time-wheel [role="dialog"]');
      const endWheel = endWheels[endWheels.length - 1];
      const endOption = (name: string, label: string) => Array.from(endWheel.querySelectorAll<HTMLElement>(`[role="listbox"][aria-label="${name}"] [role="option"]`)).find((o) => o.textContent?.trim() === label)!;
      endOption('am or pm', 'am').click();
      await settle();
      endOption('Hour', '1').click();
      await settle();
      endOption('Minute', '00').click();
      await settle();
      expect(face('End time').getAttribute('aria-label')).toBe('End time, Thu, Oct 15, 1:00 am');
      http.expectNone({ method: 'PUT' });
      button(dialog, 'Save changes').click();

      const request = http.expectOne({ method: 'PUT', url: `/api/calendar/events/${swim.id}` });
      expect(request.request.body).toMatchObject({ startDate: '2026-10-14', startTime: '16:25:00', endDate: '2026-10-15', endTime: '01:00:00' });
    });

    it('changes every event of a series, keeping each on its own day', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Wednesday, October 14');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      const chip = (name: string) => Array.from(dialog.querySelectorAll<HTMLButtonElement>('.chip')).find((chip) => chip.textContent?.trim().endsWith(name))!;
      const tess = () => chip('Tess');
      expect(button(dialog, 'This event').getAttribute('aria-pressed')).toBe('true');
      expect(button(dialog, 'Weekly')).toBeUndefined();
      // One event keeps its series' calendar: the owner and the family's calendar cannot change, though others can be named.
      expect(chip('Milo').disabled).toBe(true);
      expect(chip('Family').disabled).toBe(true);
      expect(tess().disabled).toBe(false);

      button(dialog, 'A day later').click();
      button(dialog, 'All events').click();
      await settle();
      expect(button(dialog, 'A day later').disabled).toBe(true);
      expect(dialog.querySelector('app-date-field .face')?.textContent?.trim()).toBe('Wed, Oct 14');
      // Naming Tess, then taking Milo off, hands the series to Tess's calendar.
      tess().click();
      await settle();
      chip('Milo').click();
      await settle();
      expect(chip('Tess').classList.contains('owner')).toBe(true);
      button(dialog, 'Start later').click();
      button(dialog, 'Save changes').click();

      const request = http.expectOne({ method: 'PUT', url: `/api/calendar/events/${soccer.id}?series=true` });
      expect(request.request.body).toMatchObject({ calendarId: 'c2', startDate: '2026-10-14', startTime: '17:45:00', endTime: '19:00:00' });
    });

    it('sets a custom repeat with steppers and weekday buttons', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Monday, October 12');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      button(dialog, 'Custom').click();
      await settle();
      const custom = dialog.querySelector<HTMLElement>('[aria-label="Custom repeat"]')!;
      expect(button(custom, 'Monday').getAttribute('aria-pressed')).toBe('true');
      button(custom, 'More').click();
      await settle();
      button(custom, 'Wednesday').click();
      await settle();
      button(custom, 'After').click();
      await settle();
      button(custom, 'Fewer times').click();
      await settle();
      expect(dialog.querySelector('app-repeat-picker .said')?.textContent).toBe('Every 2 weeks on Monday and Wednesday, 9 times');
      button(dialog, 'Save changes').click();

      expect(http.expectOne({ method: 'PUT', url: `/api/calendar/events/${swim.id}` }).request.body)
        .toMatchObject({ recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=9' });
    });

    it('changes an event and those after it, which may move and take another calendar', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Wednesday, October 14');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      button(dialog, 'This and following').click();
      await settle();
      expect(button(dialog, 'A day later').disabled).toBe(false);
      button(dialog, 'A day later').click();
      const chip = (name: string) => Array.from(dialog.querySelectorAll<HTMLButtonElement>('.chip')).find((chip) => chip.textContent?.trim().endsWith(name))!;
      chip('Tess').click();
      await settle();
      chip('Milo').click();
      await settle();
      button(dialog, 'Save changes').click();

      const request = http.expectOne({ method: 'PUT', url: `/api/calendar/events/${soccer.id}?following=true` });
      expect(request.request.body).toMatchObject({ calendarId: 'c2', startDate: '2026-10-15' });
      // The new series' id, so a retry finds the series this try made.
      expect(request.request.body.creationId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('says a missing title beside the title, focuses it, and keeps Save out of the scrolling', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Monday, October 12');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      const title = dialog.querySelector<HTMLInputElement>('#event-title')!;
      type(title, '   ');
      await settle();
      button(dialog, 'Save changes').click();
      await settle();

      http.expectNone({ method: 'PUT' });
      expect(title.getAttribute('aria-invalid')).toBe('true');
      expect(dialog.querySelector(`#${title.getAttribute('aria-describedby')}`)?.textContent).toBe('Give the event a title.');
      expect(document.activeElement).toBe(title);
      // Save sits in the footer, outside the fields that scroll.
      expect(dialog.querySelector('.fields .actions')).toBeNull();
      expect(dialog.querySelector('.footer .actions')).not.toBeNull();

      type(title, 'Swim');
      await settle();
      expect(title.getAttribute('aria-invalid')).toBeNull();
      expect(dialog.querySelector('#event-title-problem')).toBeNull();
    });

    it('drops an earlier problem once delete is asked for', async () => {
      const { page, settle } = await open('/wall');

      await edit(page, settle, 'Monday, October 12');
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      button(dialog, 'Save changes').click();
      http.expectOne({ method: 'PUT' }).flush({ title: 'Google could not be reached. Try again in a moment.' }, { status: 503, statusText: 'Service Unavailable' });
      await settle();
      expect(dialog.querySelector('[role="alert"]')).not.toBeNull();

      button(dialog, 'Delete').click();
      await settle();
      expect(dialog.querySelector('[role="alert"]')).toBeNull();
      expect(dialog.querySelector('.confirm')?.textContent).toBe('Delete this event?');
    });

    it('deletes an event only once it is confirmed', async () => {
      const { page, settle } = await open('/wall');

      page.querySelector<HTMLButtonElement>('[role="group"][aria-label="Monday, October 12"] .event')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Delete').click();
      await settle();
      const dialog = page.querySelector<HTMLElement>('app-event-dialog form')!;
      expect(dialog.querySelector('.confirm')?.textContent).toBe('Delete this event?');
      http.expectNone({ method: 'DELETE' });
      button(dialog, 'Delete event').click();
      http.expectOne({ method: 'DELETE', url: `/api/calendar/events/${swim.id}` }).flush(null, { status: 204, statusText: 'No Content' });
      await settle();

      expect(page.querySelector('app-event-dialog')).toBeNull();
      expect(page.querySelectorAll('[role="group"][aria-label="Monday, October 12"] .event').length).toBe(0);
    });
  });

  describe('on the phone', () => {
    it('adds an event on the day chosen in the week strip', async () => {
      const { page, settle } = await open('/');

      page.querySelector<HTMLButtonElement>('.strip button[aria-label="Thursday, October 15"]')!.click();
      await settle();
      button(page, 'Add event').click();
      await settle();
      const sheet = page.querySelector<HTMLElement>('app-event-sheet form')!;
      type(sheet.querySelector('input[type="text"]')!, 'Piano recital');
      const allDay = sheet.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      allDay.checked = true;
      allDay.dispatchEvent(new Event('change'));
      await settle();
      button(sheet, 'Save').click();

      const request = http.expectOne({ method: 'POST', url: '/api/calendar/events' });
      expect(request.request.body).toMatchObject({
        calendarId: 'c1',
        title: 'Piano recital',
        allDay: true,
        startDate: '2026-10-15',
        endDate: '2026-10-16',
      });
    });

    it('deletes a whole series when asked to', async () => {
      const { page, settle } = await open('/');

      page.querySelector<HTMLButtonElement>('.strip button[aria-label="Wednesday, October 14"]')!.click();
      await settle();
      page.querySelector<HTMLButtonElement>('app-agenda-list li button')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Edit event').click();
      await settle();
      const sheet = page.querySelector<HTMLElement>('app-event-sheet form')!;
      const change = Array.from(sheet.querySelectorAll('select')).find((select) => select.parentElement?.textContent?.includes('Change'))!;
      change.value = 'all';
      change.dispatchEvent(new Event('change'));
      await settle();
      expect(sheet.querySelector<HTMLButtonElement>('app-date-field button')!.disabled).toBe(true);
      button(sheet, 'Delete event').click();
      await settle();
      button(sheet, 'Delete all events').click();

      http.expectOne({ method: 'DELETE', url: `/api/calendar/events/${soccer.id}?series=true` }).flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne((r) => r.url === '/api/calendar');
      await settle();
      expect(page.querySelector('app-event-sheet')).toBeNull();
    });

    it('makes an existing event repeat from its Repeat choice', async () => {
      const { page, settle } = await open('/');

      page.querySelector<HTMLButtonElement>('app-agenda-list li button')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Edit event').click();
      await settle();
      const sheet = page.querySelector<HTMLElement>('app-event-sheet form')!;
      const repeat = Array.from(sheet.querySelectorAll('select')).find((select) => select.parentElement?.textContent?.includes('Repeat'))!;
      repeat.value = 'monthly';
      repeat.dispatchEvent(new Event('change'));
      await settle();
      button(sheet, 'Save').click();

      expect(http.expectOne({ method: 'PUT', url: `/api/calendar/events/${swim.id}` }).request.body).toMatchObject({ recurrence: 'RRULE:FREQ=MONTHLY;BYMONTHDAY=12' });
    });

    it('gives a whole series a new repeat, and none when only one event changes', async () => {
      const { page, settle } = await open('/');

      page.querySelector<HTMLButtonElement>('.strip button[aria-label="Wednesday, October 14"]')!.click();
      await settle();
      page.querySelector<HTMLButtonElement>('app-agenda-list li button')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Edit event').click();
      await settle();
      const sheet = page.querySelector<HTMLElement>('app-event-sheet form')!;
      const repeatOf = () => Array.from(sheet.querySelectorAll('select')).find((select) => select.parentElement?.textContent?.includes('Repeat'));
      expect(repeatOf()).toBeUndefined();
      const change = Array.from(sheet.querySelectorAll('select')).find((select) => select.parentElement?.textContent?.includes('Change'))!;
      change.value = 'all';
      change.dispatchEvent(new Event('change'));
      await settle();
      expect(Array.from(repeatOf()!.options, (o) => o.textContent?.trim())).not.toContain('Does not repeat');
      repeatOf()!.value = 'weekdays';
      repeatOf()!.dispatchEvent(new Event('change'));
      await settle();
      button(sheet, 'Save').click();

      expect(http.expectOne({ method: 'PUT', url: `/api/calendar/events/${soccer.id}?series=true` }).request.body)
        .toMatchObject({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' });
    });

    it('deletes an event and those after it', async () => {
      const { page, settle } = await open('/');

      page.querySelector<HTMLButtonElement>('.strip button[aria-label="Wednesday, October 14"]')!.click();
      await settle();
      page.querySelector<HTMLButtonElement>('app-agenda-list li button')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Edit event').click();
      await settle();
      const sheet = page.querySelector<HTMLElement>('app-event-sheet form')!;
      const change = Array.from(sheet.querySelectorAll('select')).find((select) => select.parentElement?.textContent?.includes('Change'))!;
      change.value = 'following';
      change.dispatchEvent(new Event('change'));
      await settle();
      button(sheet, 'Delete event').click();
      await settle();
      button(sheet, 'Delete this and later events').click();

      http.expectOne({ method: 'DELETE', url: `/api/calendar/events/${soccer.id}?following=true` }).flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne((r) => r.url === '/api/calendar');
    });

    it('says a missing title beside the title and focuses it, with no stale message by Delete', async () => {
      const { page, settle } = await open('/');

      page.querySelector<HTMLButtonElement>('app-agenda-list li button')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Edit event').click();
      await settle();
      const sheet = page.querySelector<HTMLElement>('app-event-sheet form')!;
      const title = sheet.querySelector<HTMLInputElement>('input[type="text"]')!;
      type(title, '');
      await settle();
      button(sheet, 'Save').click();
      await settle();

      http.expectNone({ method: 'PUT' });
      expect(title.getAttribute('aria-invalid')).toBe('true');
      expect(sheet.querySelector(`#${title.getAttribute('aria-describedby')}`)?.textContent).toBe('Give the event a title.');
      expect(document.activeElement).toBe(title);
      expect(sheet.querySelector('[role="alert"]')).toBeNull();

      button(sheet, 'Delete event').click();
      await settle();
      expect(sheet.querySelector('#sheet-title-problem')).toBeNull();
    });

    it('keeps a refused event open with the server’s reason', async () => {
      const { page, settle } = await open('/');

      page.querySelector<HTMLButtonElement>('app-agenda-list li button')!.click();
      await settle();
      button(page.querySelector('app-event-details')!, 'Edit event').click();
      await settle();
      const sheet = page.querySelector<HTMLElement>('app-event-sheet form')!;
      button(sheet, 'Save').click();
      http
        .expectOne({ method: 'PUT' })
        .flush(
          { title: 'Google could not be reached. Try again in a moment.' },
          { status: 503, statusText: 'Service Unavailable' },
        );
      await settle();

      expect(page.querySelector('app-event-sheet')).not.toBeNull();
      expect(sheet.querySelector('[role="alert"]')?.textContent).toBe('Google could not be reached. Try again in a moment.');
    });
  });
});

