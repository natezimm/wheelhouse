import { allDay, timed } from '../testing/calendar';
import { arrange, compactTime, dayBars, endsBefore, hourLabel, hourRange, inAllDayLane, monthWeek, timedSegments } from './calendar-grid';
import { daysBetween } from './days';

describe('calendar grid', () => {
  const zone = 'America/New_York';
  const week = daysBetween('2026-10-19', '2026-10-26');
  /** A timed event on a New York day, from 'HH:mm' to 'HH:mm'. */
  const at = (title: string, day: string, from: string, to: string, memberId: string | null = 'm1') =>
    timed(title, memberId, new Date(`${day}T${from}:00-04:00`).toISOString(), new Date(`${day}T${to}:00-04:00`).toISOString());
  const segmentsOf = (...events: ReturnType<typeof at>[]) => timedSegments(events, week, zone);

  it('places timed events in the family’s clock, not the browser’s', () => {
    const segments = segmentsOf(at('Swim', '2026-10-22', '15:00', '16:00')).get('2026-10-22')!;
    expect(segments).toEqual([expect.objectContaining({ start: 15 * 60, end: 16 * 60, continuesBefore: false, continuesAfter: false })]);
  });

  it('splits an overnight event into a segment on each day, one event behind both', () => {
    const late = timed('Red-eye', 'm1', '2026-10-23T02:00:00Z', '2026-10-23T10:30:00Z'); // 10 pm to 6:30 am
    const segments = segmentsOf(late);
    expect(segments.get('2026-10-22')).toEqual([expect.objectContaining({ start: 22 * 60, end: 24 * 60, continuesAfter: true })]);
    expect(segments.get('2026-10-23')).toEqual([expect.objectContaining({ start: 0, end: 6 * 60 + 30, continuesBefore: true })]);
    expect(segments.get('2026-10-22')![0].event).toBe(segments.get('2026-10-23')![0].event);
  });

  it('ends an event at midnight on its own day', () => {
    const segments = segmentsOf(at('Late show', '2026-10-22', '22:00', '23:00'), timed('Party', 'm1', '2026-10-23T02:00:00Z', '2026-10-23T04:00:00Z'));
    expect(segments.get('2026-10-22')!.map((s) => s.end)).toEqual([23 * 60, 24 * 60]);
    expect(segments.get('2026-10-23')).toEqual([]);
  });

  it('clips segments to the visible days', () => {
    const segments = timedSegments([timed('Trip', 'm1', '2026-10-25T20:00:00Z', '2026-10-26T14:00:00Z')], week, zone);
    expect(segments.get('2026-10-25')).toEqual([expect.objectContaining({ start: 16 * 60, end: 24 * 60, continuesAfter: true })]);
    expect(segments.has('2026-10-26')).toBe(false);
  });

  it('measures days across daylight saving in the family’s clock', () => {
    const fallBack = timedSegments([timed('Early', 'm1', '2026-11-01T05:30:00Z', '2026-11-01T07:30:00Z')], ['2026-11-01'], zone);
    // 1:30 am EDT to 2:30 am EST: two real hours that the clock shows as one.
    expect(fallBack.get('2026-11-01')).toEqual([expect.objectContaining({ start: 90, end: 150 })]);
  });

  it('sends all-day events and timed ones of a day or more to the all-day lane', () => {
    expect(inAllDayLane(allDay('Visit', null, '2026-10-19', '2026-10-22'))).toBe(true);
    expect(inAllDayLane(timed('Conference', 'm1', '2026-10-20T13:00:00Z', '2026-10-21T13:00:00Z'))).toBe(true);
    expect(inAllDayLane(at('Swim', '2026-10-22', '15:00', '16:00'))).toBe(false);
    expect(segmentsOf(timed('Conference', 'm1', '2026-10-20T13:00:00Z', '2026-10-21T13:00:00Z')).get('2026-10-20')).toEqual([]);
  });

  it('puts overlapping events side by side, and touching ones one above the other', () => {
    const day = '2026-10-22';
    const { placed } = arrange(
      segmentsOf(at('Swim', day, '15:00', '16:00'), at('Orthodontist', day, '15:15', '16:15'), at('Soccer', day, '16:15', '17:00')).get(day)!,
    );
    expect(placed.map((p) => [p.event.title, p.lane, p.lanes])).toEqual([
      ['Swim', 0, 2],
      ['Orthodontist', 1, 2],
      ['Soccer', 0, 1],
    ]);
  });

  it('carries a chain of overlaps as one group, reusing a column once it frees up', () => {
    const day = '2026-10-22';
    const { placed } = arrange(
      segmentsOf(at('A', day, '09:00', '10:00'), at('B', day, '09:30', '11:00'), at('C', day, '10:00', '10:30'), at('D', day, '10:45', '11:30')).get(day)!,
    );
    expect(placed.map((p) => [p.event.title, p.lane, p.lanes])).toEqual([
      ['A', 0, 2],
      ['B', 1, 2],
      ['C', 0, 2],
      ['D', 0, 2],
    ]);
  });

  it('gathers events past three columns into a "+N" block in the last column', () => {
    const day = '2026-10-22';
    const { placed, more } = arrange(
      segmentsOf(at('A', day, '15:00', '16:00'), at('B', day, '15:00', '16:00'), at('C', day, '15:00', '16:00'), at('D', day, '15:30', '17:00')).get(day)!,
    );
    expect(placed.map((p) => [p.event.title, p.lane, p.lanes, p.folded])).toEqual([
      ['A', 0, 3, true],
      ['B', 1, 3, true],
    ]);
    expect(more).toEqual([expect.objectContaining({ day, lane: 2, lanes: 3, start: 15 * 60, end: 17 * 60, room: 7 * 60 })]);
    expect(more[0].events.map((e) => e.title)).toEqual(['C', 'D']);
  });

  it('with one column allowed keeps the first of an overlap and gathers the rest beside it', () => {
    const day = '2026-10-22';
    const { placed, more } = arrange(
      segmentsOf(at('A', day, '15:00', '16:00'), at('B', day, '15:30', '16:30'), at('C', day, '15:45', '17:00'), at('D', day, '18:00', '19:00')).get(day)!,
      1,
    );
    // An event with nothing beside it keeps the whole day's width.
    expect(placed.map((p) => [p.event.title, p.lane, p.lanes])).toEqual([
      ['A', 0, 2],
      ['D', 0, 1],
    ]);
    expect(more).toEqual([expect.objectContaining({ day, lane: 1, lanes: 2, start: 15 * 60 + 30, end: 17 * 60 })]);
    expect(more[0].events.map((e) => e.title)).toEqual(['B', 'C']);
  });

  it('orders the same events the same way however they arrive', () => {
    const day = '2026-10-22';
    const events = [at('Zumba', day, '09:00', '10:00'), at('Art', day, '09:00', '10:00'), at('Bake', day, '09:00', '11:00')];
    const order = (list: typeof events) => arrange(timedSegments(list, week, zone).get(day)!).placed.map((p) => p.event.title);
    expect(order(events)).toEqual(['Bake', 'Art', 'Zumba']);
    expect(order([...events].reverse())).toEqual(['Bake', 'Art', 'Zumba']);
  });

  it('says how much free room each event has below it', () => {
    const day = '2026-10-22';
    const { placed } = arrange(segmentsOf(at('Pickup', day, '15:00', '15:15'), at('Snack', day, '15:30', '16:00')).get(day)!);
    expect(placed.map((p) => p.room)).toEqual([15, 8 * 60]);
  });

  it('says how much free room each event has above it', () => {
    const day = '2026-10-22';
    const { placed, more } = arrange(
      segmentsOf(at('Walk', day, '09:00', '09:30'), at('Pickup', day, '15:00', '15:30'), at('Snack', day, '15:30', '16:30'), at('Call', day, '15:45', '16:00'), at('Chess', day, '15:45', '16:00'), at('Piano', day, '15:45', '16:00')).get(day)!,
    );
    // From the start of the day, from the group before, and from the event before it in its own column.
    expect(placed.map((p) => [p.event.title, p.before])).toEqual([
      ['Walk', 9 * 60],
      ['Pickup', 5 * 60 + 30],
      ['Snack', 0],
      ['Call', 15],
    ]);
    expect(more[0].before).toBe(15);
  });

  it('lays all-day bars across their days with exclusive ends, two lanes deep', () => {
    const { bars, lanes, hidden } = dayBars(
      [
        allDay('Grandma visiting', null, '2026-10-19', '2026-10-22'),
        allDay('Trash night', 'm1', '2026-10-20', '2026-10-21'),
        allDay('Library books due', 'm2', '2026-10-22', '2026-10-23'),
        allDay('Spirit Day', null, '2026-10-20', '2026-10-21'),
      ],
      week,
      zone,
    );
    expect(bars.map((b) => [b.event.title, b.first, b.span, b.lane])).toEqual([
      ['Grandma visiting', 0, 3, 0],
      ['Spirit Day', 1, 1, 1],
      ['Library books due', 3, 1, 0],
    ]);
    expect(lanes).toBe(2);
    expect(hidden).toEqual([0, 1, 0, 0, 0, 0, 0]);
  });

  it('clips a bar that runs past the week and says it does', () => {
    const { bars } = dayBars([allDay('Cabin weekend', null, '2026-10-24', '2026-10-28')], week, zone);
    expect(bars).toEqual([expect.objectContaining({ first: 5, span: 2, continuesBefore: false, continuesAfter: true })]);
  });

  it('grows the hours to fit early and late events', () => {
    const day = '2026-10-22';
    expect(hourRange(segmentsOf(at('Lunch', day, '12:00', '13:00')).get(day)!)).toEqual({ first: 7, last: 21 });
    expect(hourRange(segmentsOf(at('Run', day, '05:45', '06:30'), at('Late', day, '21:00', '22:10')).get(day)!)).toEqual({ first: 5, last: 23 });
  });

  it('labels hours the way the family reads them', () => {
    expect([0, 7, 12, 15].map(hourLabel)).toEqual(['12 am', '7 am', '12 pm', '3 pm']);
  });

  it('lists a month day’s timed events in order and counts what does not fit', () => {
    const day = '2026-10-22';
    const busy = ['08:00', '12:00', '15:00', '15:15', '17:30'].map((from, i) => at(`Event ${i}`, day, from, from.replace(/^\d+/, (h) => String(Number(h) + 1).padStart(2, '0'))));
    const row = monthWeek([...busy].reverse(), week, zone, () => 4);
    const thursday = row.days[3];
    expect(thursday.segments.map((s) => s.event.title)).toEqual(['Event 0', 'Event 1', 'Event 2']);
    expect(thursday.more).toBe(2);
    expect(row.days[0]).toEqual({ day: '2026-10-19', lanes: 0, segments: [], more: 0 });
  });

  it('shows every line when they all fit', () => {
    const day = '2026-10-22';
    const row = monthWeek([at('Swim', day, '15:00', '16:00'), at('Soccer', day, '17:30', '18:30')], week, zone, () => 2);
    expect(row.days[3].segments.length).toBe(2);
    expect(row.days[3].more).toBe(0);
  });

  it('keeps one more line when a short "+N more" line leaves room for it', () => {
    const day = '2026-10-22';
    const events = [0, 1, 2, 3, 4].map((i) => at(`Event ${i}`, day, `0${i + 1}:00`, `0${i + 1}:30`));
    const row = monthWeek(events, week, zone, () => 3, 2, () => 3);
    expect(row.days[3].segments.length).toBe(3);
    expect(row.days[3].more).toBe(2);
  });

  it('gives bars their rows and counts bars that did not fit as more', () => {
    const events = [
      allDay('Grandma visiting', null, '2026-10-19', '2026-10-22'),
      allDay('Trash night', 'm1', '2026-10-20', '2026-10-21'),
      allDay('Spirit Day', null, '2026-10-20', '2026-10-21'),
      at('Swim', '2026-10-20', '15:00', '16:00'),
    ];
    const row = monthWeek(events, week, zone, (lanes) => 4 - lanes);
    expect(row.lanes).toBe(2);
    expect(row.bars.map((b) => b.event.title)).toEqual(['Grandma visiting', 'Spirit Day']);
    expect(row.days[1]).toEqual(expect.objectContaining({ lanes: 2, more: 1 }));
    expect(row.days[1].segments.map((s) => s.event.title)).toEqual(['Swim']);
    // A day under one bar starts its lines under that bar, and one under none at the top.
    expect(row.days.map((d) => d.lanes)).toEqual([1, 2, 1, 0, 0, 0, 0]);
  });

  it('uses fewer rows of bars when a short day would have no line left', () => {
    const events = [allDay('Grandma visiting', null, '2026-10-19', '2026-10-22'), allDay('Spirit Day', null, '2026-10-19', '2026-10-20')];
    const row = monthWeek(events, week, zone, (lanes) => 2 - lanes);
    expect(row.lanes).toBe(1);
    expect(row.days[0].more).toBe(1);
  });

  it('writes a month line\'s times as every screen does', () => {
    expect(['9:00 AM', '3:30 PM', '12:00 PM', '10:00 AM'].map(compactTime)).toEqual(['9 am', '3:30 pm', '12 pm', '10 am']);
  });

  it('calls a timed event over once it ends, and an all-day one once its last day is past', () => {
    const swim = at('Swim', '2026-10-22', '15:00', '16:00');
    expect(endsBefore(swim, '2026-10-22', zone, new Date('2026-10-22T15:59:00-04:00'))).toBe(false);
    expect(endsBefore(swim, '2026-10-22', zone, new Date('2026-10-22T16:00:00-04:00'))).toBe(true);
    const fair = allDay('Fair', 'm1', '2026-10-21', '2026-10-23');
    expect(endsBefore(fair, '2026-10-22', zone, new Date())).toBe(false);
    expect(endsBefore(fair, '2026-10-23', zone, new Date())).toBe(true);
  });
});
