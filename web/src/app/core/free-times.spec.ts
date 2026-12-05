import { freeBandsOn } from './free-times';

describe('free times on a day', () => {
  const zone = 'America/New_York';

  it('takes the part of each free time on the day, in the family’s clock', () => {
    const slots = [
      { start: '2026-11-07T17:15:00Z', end: '2026-11-07T23:00:00Z', memberIds: [] },
      { start: '2026-11-07T13:00:00Z', end: '2026-11-07T15:30:00Z', memberIds: [] },
      { start: '2026-11-08T14:00:00Z', end: '2026-11-08T15:00:00Z', memberIds: [] },
    ];
    expect(freeBandsOn(slots, '2026-11-07', zone)).toEqual([
      { start: 8 * 60, end: 10 * 60 + 30, time: '08:00' },
      { start: 12 * 60 + 15, end: 18 * 60, time: '12:15' },
    ]);
    expect(freeBandsOn(slots, '2026-11-09', zone)).toEqual([]);
  });

  it('runs a free time across midnight to the day’s end, and starts the next day at its midnight', () => {
    const slots = [{ start: '2026-11-08T03:00:00Z', end: '2026-11-08T07:00:00Z', memberIds: [] }];
    expect(freeBandsOn(slots, '2026-11-07', zone)).toEqual([{ start: 22 * 60, end: 24 * 60, time: '22:00' }]);
    expect(freeBandsOn(slots, '2026-11-08', zone)).toEqual([{ start: 0, end: 2 * 60, time: '00:00' }]);
  });
});
