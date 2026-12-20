import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CalendarHealth } from './calendar-health';
import { Clock } from './clock';
import { FamilyStore } from './family';
import { ServerHealth } from './server-health';
import { DAILY_AFTER_MS, RELOAD_GAP_MS, STUCK_AFTER_MS, WALL_RELOAD, WallKeeper } from './wall-keeper';

describe('wall keeper', () => {
  // 2 pm in New York.
  const start = new Date('2026-12-18T19:00:00Z');
  const now = signal(start);
  const stale = signal<Date | null>(null);
  const reload = vi.fn();
  let quiet = true;
  let keeper: WallKeeper;
  let http: HttpTestingController;

  const answer = (version: string | null) => http.expectOne('/health').flush({ status: 'Healthy', version });
  const later = (ms: number) => now.set(new Date(now().getTime() + ms));

  beforeEach(() => {
    sessionStorage.clear();
    now.set(start);
    stale.set(null);
    reload.mockClear();
    quiet = true;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Clock, useValue: { now } },
        { provide: CalendarHealth, useValue: { stale } },
        { provide: FamilyStore, useValue: { family: signal({ timeZone: 'America/New_York' }) } },
        { provide: WALL_RELOAD, useValue: reload },
        WallKeeper,
      ],
    });
    keeper = TestBed.inject(WallKeeper);
    http = TestBed.inject(HttpTestingController);
    keeper.start(() => quiet);
    http.expectNone('/health');
    keeper.check();
    answer('0.14.0');
  });
  afterEach(() => http.verify());

  it('takes the release the page started with from its first health check', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Clock, useValue: { now } },
        { provide: CalendarHealth, useValue: { stale } },
        { provide: FamilyStore, useValue: { family: signal({ timeZone: 'America/New_York' }) } },
        { provide: WALL_RELOAD, useValue: reload },
        WallKeeper,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const server = TestBed.inject(ServerHealth);
    server.check();
    http.expectOne('/health').flush({ status: 'Healthy', version: '0.14.0' });
    keeper = TestBed.inject(WallKeeper);
    keeper.start(() => true);
    keeper.check();
    answer('0.15.0');
    expect(reload).toHaveBeenCalledWith('release');
  });

  it('lives with the wall, not the app, so leaving the wall stops it and it never reloads another screen', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    expect(() => TestBed.inject(WallKeeper)).toThrow();
  });

  it('keeps the page while the server runs the release it came from', () => {
    later(5 * 60_000);
    keeper.check();
    answer('0.14.0');
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads for a new release, but only once nobody is in the middle of something', () => {
    quiet = false;
    keeper.check();
    answer('0.15.0');
    expect(reload).not.toHaveBeenCalled();
    quiet = true;
    keeper.check();
    answer('0.15.0');
    expect(reload).toHaveBeenCalledWith('release');
  });

  it('never reloads when the server does not answer, so a wall keeps its last calendar', () => {
    stale.set(new Date(now().getTime() - STUCK_AFTER_MS - 60_000));
    keeper.check();
    http.expectOne('/health').error(new ProgressEvent('error'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads a page whose calendar has stopped updating while the server answers', () => {
    stale.set(new Date(now().getTime() - STUCK_AFTER_MS + 60_000));
    keeper.check();
    answer('0.14.0');
    expect(reload).not.toHaveBeenCalled();
    stale.set(new Date(now().getTime() - STUCK_AFTER_MS - 60_000));
    keeper.check();
    answer('0.14.0');
    expect(reload).toHaveBeenCalledWith('stuck');
  });

  it('does not reload twice within a quarter of an hour, so a fault that survives a reload cannot loop', () => {
    keeper.check();
    answer('0.15.0');
    expect(reload).toHaveBeenCalledTimes(1);
    later(RELOAD_GAP_MS - 60_000);
    keeper.check();
    answer('0.15.0');
    expect(reload).toHaveBeenCalledTimes(1);
    later(2 * 60_000);
    keeper.check();
    answer('0.15.0');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('reloads a page open since yesterday once, at 3 am family time', () => {
    // 2 am the day after next: open long enough, but not the hour.
    later(36 * 60 * 60_000);
    expect(36 * 60 * 60_000).toBeGreaterThan(DAILY_AFTER_MS);
    keeper.check();
    answer('0.14.0');
    expect(reload).not.toHaveBeenCalled();
    later(60 * 60_000);
    keeper.check();
    answer('0.14.0');
    expect(reload).toHaveBeenCalledWith('daily');
  });
});
