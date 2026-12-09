import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CalendarStore } from './calendar';
import { FreeTimes, freeBandsOn } from './free-times';

describe('free times on a day', () => {
  const zone = 'America/New_York';

  it('takes the part of each free time on the day, in the family’s clock', () => {
    const slots = [
      { start: '2026-11-07T17:15:00Z', end: '2026-11-07T23:00:00Z', memberIds: [] },
      { start: '2026-11-07T13:00:00Z', end: '2026-11-07T15:30:00Z', memberIds: [] },
      { start: '2026-11-08T14:00:00Z', end: '2026-11-08T15:00:00Z', memberIds: [] },
    ];
    expect(freeBandsOn(slots, '2026-11-07', zone)).toEqual([
      { start: 8 * 60, end: 10 * 60 + 30, time: '08:00', memberIds: [] },
      { start: 12 * 60 + 15, end: 18 * 60, time: '12:15', memberIds: [] },
    ]);
    expect(freeBandsOn(slots, '2026-11-09', zone)).toEqual([]);
  });

  it('runs a free time across midnight to the day’s end, and starts the next day at its midnight', () => {
    const slots = [{ start: '2026-11-08T03:00:00Z', end: '2026-11-08T07:00:00Z', memberIds: [] }];
    expect(freeBandsOn(slots, '2026-11-07', zone)).toEqual([{ start: 22 * 60, end: 24 * 60, time: '22:00', memberIds: [] }]);
    expect(freeBandsOn(slots, '2026-11-08', zone)).toEqual([{ start: 0, end: 2 * 60, time: '00:00', memberIds: [] }]);
  });
});

describe('free times from an answer', () => {
  const slot = { start: '2026-11-07T17:15:00Z', end: '2026-11-07T23:00:00Z', memberIds: ['nora'] };

  function setup() {
    const changeNumber = signal<number | null>(7);
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: CalendarStore, useValue: { changeNumber } }],
    });
    return { free: TestBed.inject(FreeTimes), changeNumber };
  }

  it('keeps the people a free time is for', () => {
    expect(freeBandsOn([slot], '2026-11-07', 'America/New_York')[0].memberIds).toEqual(['nora']);
  });

  it('stops drawing them once the calendar changes after the answer, and says so until cleared', () => {
    const { free, changeNumber } = setup();
    free.show([slot], 7);
    expect(free.slots()).toEqual([slot]);
    expect(free.stale()).toBe(false);
    changeNumber.set(8);
    expect(free.slots()).toEqual([]);
    expect(free.stale()).toBe(true);
    expect(free.held()).toBe(1);
    free.clear();
    expect(free.stale()).toBe(false);
    expect(free.held()).toBe(0);
  });

  it('is stale at once when the answer was already older than the calendar', () => {
    const { free } = setup();
    free.show([slot], 6);
    expect(free.slots()).toEqual([]);
    expect(free.stale()).toBe(true);
  });

  it('turns only when shown or cleared, not when they go stale', () => {
    const { free, changeNumber } = setup();
    free.show([slot], 7);
    const turn = free.turn();
    changeNumber.set(8);
    expect(free.turn()).toBe(turn);
    free.clear();
    expect(free.turn()).toBe(turn + 1);
  });
});
