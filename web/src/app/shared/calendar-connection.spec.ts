import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CalendarStore } from '../core/calendar';
import { CalendarLive, CalendarLiveState } from '../core/calendar-live';
import { STALE_AFTER_MS, GOOGLE_BEHIND_MS } from '../core/calendar-health';
import { Clock } from '../core/clock';
import { FamilyStore } from '../core/family';
import { SessionStore } from '../core/session';
import { marlowes } from '../testing/marlowes';
import { allDay, marloweCalendars } from '../testing/calendar';
import { CalendarConnection } from './calendar-connection';

describe('calendar connection controls', () => {
  let fixture: ComponentFixture<CalendarConnection>;
  let calendar: CalendarStore;
  let http: HttpTestingController;
  const state = signal<CalendarLiveState>('connected');
  const now = signal(new Date());
  const resync = vi.fn(() => calendar.refresh());
  const event = allDay('Family dinner', null, '2026-10-12', '2026-10-13');
  const snapshot = (needsReconnect = false) => ({
    calendars: marloweCalendars,
    events: [event],
    needsReconnect,
    changeNumber: 1,
  });
  const read = () => http.expectOne((r) => r.url === '/api/calendar');
  const page = () => fixture.nativeElement as HTMLElement;
  const button = () => page().querySelector<HTMLButtonElement>('button')!;
  const loadFamily = () => {
    TestBed.inject(FamilyStore).load();
    http.expectOne('/api/family').flush(marlowes);
  };
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };

  beforeEach(() => {
    state.set('connected');
    now.set(new Date());
    resync.mockClear();
    TestBed.configureTestingModule({
      providers: [
        { provide: Clock, useValue: { now } },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: CalendarLive,
          useValue: {
            state,
            available: computed(() => state() !== 'stopped'),
            recovering: computed(() => calendar?.refreshing() ?? false),
            resync,
          },
        },
      ],
    });
    calendar = TestBed.inject(CalendarStore);
    http = TestBed.inject(HttpTestingController);
    calendar.show('2026-10-12', '2026-10-19');
    read().flush(snapshot());
    fixture = TestBed.createComponent(CalendarConnection);
  });
  afterEach(() => {
    http.match((r) => r.url === '/api/calendar/countdowns');
    http.verify();
  });

  it('distinguishes the live connection from snapshot progress and exposes a disabled busy action', async () => {
    await settle();
    expect(page().querySelector('[role=status]')?.textContent).toContain('Live');
    button().click();
    await settle();
    expect(resync).toHaveBeenCalledTimes(1);
    expect(button().disabled).toBe(true);
    expect(button().getAttribute('aria-label')).toBe('Resyncing…');
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(page().querySelector('[role=status]')?.textContent).toContain('Refreshing');
    read().flush(snapshot());
    await settle();
    expect(button().disabled).toBe(false);
    expect(button().getAttribute('aria-label')).toBe('Resync now');
  });

  it('says the calendar has stopped updating once reads stop landing, though the connection says live', async () => {
    loadFamily();
    await settle();
    expect(page().querySelector('.stale')).toBeNull();
    now.set(new Date(Date.now() + STALE_AFTER_MS + 60_000));
    await settle();
    const pill = page().querySelector('.stale')!;
    expect(pill.textContent).toContain('Not updated since');
    expect(page().textContent).not.toContain('Live');
    button().click();
    expect(resync).toHaveBeenCalledTimes(1);
    read().flush(snapshot());
    now.set(new Date());
    await settle();
    expect(page().querySelector('.stale')).toBeNull();
  });

  it('says when Google last synced once the server has fallen behind it', async () => {
    loadFamily();
    calendar.refresh();
    read().flush({ ...snapshot(), googleSyncedAt: new Date(Date.now() - GOOGLE_BEHIND_MS - 60_000).toISOString() });
    await settle();
    expect(page().querySelector('.behind')?.textContent).toContain('Google last synced');
    calendar.refresh();
    read().flush({ ...snapshot(), googleSyncedAt: new Date().toISOString() });
    await settle();
    expect(page().querySelector('.behind')).toBeNull();
  });

  it('says Connecting quietly the first time, with no pill or button, and nothing in the phone banners', async () => {
    state.set('connecting');
    await settle();
    expect(page().querySelector('[role=status]')?.textContent?.trim()).toBe('Connecting…');
    expect(page().querySelector('.pill')).toBeNull();
    expect(page().querySelector('button')).toBeNull();

    fixture.componentRef.setInput('show', 'problems');
    await settle();
    expect(page().textContent?.trim()).toBe('');

    // Nor does the phone's header claim Live before the first connection.
    fixture.componentRef.setInput('show', 'live');
    await settle();
    expect(page().querySelector('.dot')).toBeNull();
  });

  it('shows Reconnecting immediately and retains the accepted calendar', async () => {
    state.set('reconnecting');
    await settle();
    expect(page().querySelector('.pill')?.textContent).toContain('Reconnecting');
    expect(button().textContent?.trim()).toBe('Resync now');
    expect(calendar.events()).toEqual([event]);
    expect(button().disabled).toBe(false);
  });

  it('offers a clear retry after a failed quiet refresh and clears the error on recovery', async () => {
    await settle();
    button().click();
    read().flush(null, { status: 503, statusText: 'Offline' });
    await settle();
    expect(page().querySelector('[role=alert]')?.textContent).toContain("Couldn't refresh");
    expect(button().textContent?.trim()).toBe('Try again');
    expect(button().disabled).toBe(false);
    expect(calendar.events()).toEqual([event]);
    button().click();
    read().flush(snapshot());
    await settle();
    expect(page().querySelector('[role=alert]')).toBeNull();
  });

  it('keeps the Google reconnect notice separate from live connection recovery', async () => {
    const start = TestBed.inject(SessionStore).start();
    http.expectOne('/api/session').flush({ mode: 'Family', signedIn: true, canSignIn: true });
    await start;
    calendar.refresh();
    read().flush(snapshot(true));
    await settle();
    expect(page().querySelector('[role=status]')?.textContent).toContain('Live');
    expect(page().querySelector('.reconnect')?.textContent).toContain('Google Calendar needs reconnecting');
    expect(page().querySelector('a')?.getAttribute('href')).toBe('/settings/calendars');
    button().click();
    read().flush(snapshot(true));
    await settle();
    expect(page().querySelector('.reconnect')).not.toBeNull();
    http.expectNone((r) => r.url.includes('/google'));
  });

  it('hides recovery controls when there is no authenticated subscription', async () => {
    state.set('stopped');
    await settle();
    expect(page().querySelector('button')).toBeNull();
    // The server-health line takes its place until there is a subscription.
    http.expectOne('/health').flush({ status: 'Healthy', checks: {} });
    await settle();
    expect(page().querySelector('app-status-line')?.textContent).toContain('Server connected');
  });

  it('says which days are kept when the days on screen reach past them, instead of looking empty', async () => {
    const kept = { syncedFrom: '2026-07-29', syncedTo: '2026-12-01' };
    calendar.show('2026-11-16', '2026-11-23');
    read().flush({ ...snapshot(), ...kept });
    await settle();
    expect(page().querySelector('.synced')).toBeNull();

    calendar.show('2026-11-30', '2026-12-07');
    read().flush({ ...snapshot(), ...kept });
    await settle();
    expect(page().querySelector('.synced')?.textContent).toContain('Synced through Nov 30, 2026');
  });
});
