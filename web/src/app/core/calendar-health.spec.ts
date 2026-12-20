import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CalendarStore } from './calendar';
import { CalendarLive, CalendarLiveState } from './calendar-live';
import { BROWSER_ONLINE, CalendarHealth, GOOGLE_BEHIND_MS, STALE_AFTER_MS, sinceText } from './calendar-health';
import { Clock } from './clock';
import { FamilyStore } from './family';

describe('calendar health', () => {
  const zone = 'America/New_York';
  // 4:32 pm in New York.
  const shown = new Date('2026-12-18T21:32:00Z');
  const now = signal(new Date(shown.getTime() + 30_000));
  const live = signal<CalendarLiveState>('connected');
  const status = signal<'ready' | 'unavailable'>('ready');
  const refreshFailed = signal(false);
  const refreshing = signal(false);
  const shownAt = signal<Date | null>(shown);
  const needsReconnect = signal(false);
  const googleSyncedAt = signal<Date | null>(null);
  const online = signal(true);
  let health: CalendarHealth;

  beforeEach(() => {
    now.set(new Date(shown.getTime() + 30_000));
    live.set('connected');
    status.set('ready');
    refreshFailed.set(false);
    refreshing.set(false);
    shownAt.set(shown);
    needsReconnect.set(false);
    googleSyncedAt.set(null);
    online.set(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: Clock, useValue: { now } },
        { provide: CalendarLive, useValue: { state: live, available: computed(() => live() !== 'stopped') } },
        {
          provide: CalendarStore,
          useValue: { state: computed(() => ({ status: status() })), refreshFailed, refreshing, shownAt, needsReconnect, googleSyncedAt },
        },
        { provide: FamilyStore, useValue: { family: signal({ timeZone: zone }) } },
        { provide: BROWSER_ONLINE, useValue: online },
      ],
    });
    health = TestBed.inject(CalendarHealth);
  });

  it('has nothing to say while the calendar is live and fresh', () => {
    expect(health.stale()).toBeNull();
    expect(health.googleBehind()).toBeNull();
    expect(health.problem()).toBeNull();
  });

  it('calls a calendar stale once it has gone a few minutes without a fresh read, though the socket says live', () => {
    now.set(new Date(shown.getTime() + STALE_AFTER_MS - 1000));
    expect(health.stale()).toBeNull();
    now.set(new Date(shown.getTime() + STALE_AFTER_MS + 1000));
    expect(health.stale()).toEqual(shown);
    expect(health.problem()).toEqual({ kind: 'stale', text: 'Not updated since 4:32 pm' });
  });

  it('does not call it stale while a read is under way, as when a tablet wakes and catches up', () => {
    now.set(new Date(shown.getTime() + STALE_AFTER_MS * 10));
    refreshing.set(true);
    expect(health.stale()).toBeNull();
  });

  it('says the wall is offline when the browser or the live connection is, with the time it shows', () => {
    live.set('reconnecting');
    expect(health.problem()).toEqual({ kind: 'offline', text: 'Reconnecting · showing 4:32 pm' });
    live.set('connected');
    online.set(false);
    expect(health.problem()).toEqual({ kind: 'offline', text: 'Offline · showing 4:32 pm' });
  });

  it('puts the worst problem first: unavailable, offline, failed, stale, then Google', () => {
    googleSyncedAt.set(new Date(shown.getTime() - GOOGLE_BEHIND_MS - 60_000));
    expect(health.problem()?.kind).toBe('google-behind');
    needsReconnect.set(true);
    expect(health.problem()).toEqual({ kind: 'reconnect', text: 'Google Calendar needs reconnecting' });
    now.set(new Date(shown.getTime() + STALE_AFTER_MS + 1000));
    expect(health.problem()?.kind).toBe('stale');
    refreshFailed.set(true);
    expect(health.problem()).toEqual({ kind: 'failed', text: "Couldn't refresh · showing 4:32 pm" });
    live.set('reconnecting');
    expect(health.problem()?.kind).toBe('offline');
    status.set('unavailable');
    expect(health.problem()).toEqual({ kind: 'unavailable', text: "Can't load the calendar" });
  });

  it('says when Google last synced once the server has fallen behind it', () => {
    googleSyncedAt.set(new Date(now().getTime() - GOOGLE_BEHIND_MS + 60_000));
    expect(health.googleBehind()).toBeNull();
    const synced = new Date('2026-12-18T19:05:00Z');
    googleSyncedAt.set(synced);
    expect(health.googleBehind()).toEqual(synced);
    expect(health.problem()).toEqual({ kind: 'google-behind', text: 'Google last synced 2:05 pm' });
  });

  it('names the day when the time is not from today', () => {
    expect(sinceText(zone, shown, now())).toBe('4:32 pm');
    expect(sinceText(zone, shown, new Date('2026-12-19T15:00:00Z'))).toBe('Fri 4:32 pm');
  });
});
