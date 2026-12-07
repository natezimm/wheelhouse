import { marloweCalendars, allDay, timed } from '../testing/calendar';
import { marlowes } from '../testing/marlowes';
import { clockLabel, copyOf, draftOf, fromDescription, endAt, moveDays, moveEnd, moveStart, movedTo, newDraft, onDayOf, peopleChoices, problemWith, remindChoices, remindText, requestOf, resizedTo, revise, startAt, togglePerson, writableCalendars, whoChoices, toggleWho, usualEvents, fromUsual } from './event-draft';

describe('event drafts', () => {
  const zone = 'America/New_York';

  it('start a new event at the next half hour today, and at 9 am on another day', () => {
    const now = new Date('2026-10-12T21:22:00Z'); // 5:22 pm in New York

    expect(newDraft('2026-10-12', 'c1', zone, now)).toMatchObject({ startTime: '17:30', endDate: '2026-10-12', endTime: '18:30' });
    expect(newDraft('2026-10-12', 'c1', zone, new Date('2026-10-12T21:40:00Z'))).toMatchObject({ startTime: '18:00' });
    expect(newDraft('2026-10-14', 'c1', zone, now)).toMatchObject({ startTime: '09:00', endTime: '10:00' });
  });

  it('start a new event at the time picked on the grid, across midnight if it must', () => {
    const now = new Date('2026-10-12T21:22:00Z');

    expect(newDraft('2026-10-14', 'c1', zone, now, '15:30')).toMatchObject({ startDate: '2026-10-14', startTime: '15:30', endDate: '2026-10-14', endTime: '16:30' });
    expect(newDraft('2026-10-14', 'c1', zone, now, '23:30')).toMatchObject({ startTime: '23:30', endDate: '2026-10-15', endTime: '00:30' });
  });

  it('read an event in the family’s own clock, with an all-day event’s last day inclusive', () => {
    expect(draftOf(timed('Swim', 'm3', '2026-10-12T21:30:00Z', '2026-10-12T22:15:00Z'), zone)).toMatchObject({
      startDate: '2026-10-12',
      startTime: '17:30',
      endTime: '18:15',
      allDay: false,
    });
    expect(draftOf(allDay('Grandma in town', null, '2026-10-10', '2026-10-14'), zone)).toMatchObject({
      startDate: '2026-10-10',
      endDate: '2026-10-13',
    });
  });

  it('send an all-day event’s end as the day after its last, and times with seconds', () => {
    const trip = { ...newDraft('2026-10-12', 'c4', zone, new Date()), title: ' Trip ', allDay: true, endDate: '2026-10-13' };

    expect(requestOf(trip)).toEqual({
      calendarId: 'c4',
      title: 'Trip',
      location: null,
      allDay: true,
      startDate: '2026-10-12',
      startTime: null,
      endDate: '2026-10-14',
      endTime: null,
    });
    expect(requestOf({ ...trip, allDay: false, endDate: '2026-10-12' })).toMatchObject({ startTime: '09:00:00', endTime: '10:00:00' });
  });

  it('keep the length when the start moves and never let the end pass it', () => {
    const late = { ...newDraft('2026-10-14', 'c1', zone, new Date()), startTime: '22:30', endTime: '23:30' };

    expect(moveStart(late, 60)).toMatchObject({ startTime: '23:30', endDate: '2026-10-15', endTime: '00:30' });
    expect(moveStart(late, 24 * 60)).toMatchObject({ startDate: '2026-10-14', startTime: '23:45' });
    expect(moveEnd(late, -120)).toMatchObject({ endDate: '2026-10-14', endTime: '22:45' });
    expect(clockLabel('00:30')).toBe('12:30 am');
    expect(clockLabel('17:05')).toBe('5:05 pm');
  });

  it('keep the length when a start is picked, and end at the first picked end time after the start', () => {
    const swim = { ...newDraft('2026-10-14', 'c1', zone, new Date()), startTime: '17:30', endTime: '18:15' };

    expect(startAt(swim, '23:40')).toMatchObject({ startDate: '2026-10-14', startTime: '23:40', endDate: '2026-10-15', endTime: '00:25' });
    expect(startAt(swim, '08:00')).toMatchObject({ startTime: '08:00', endDate: '2026-10-14', endTime: '08:45' });
    expect(endAt(swim, '20:00')).toMatchObject({ endDate: '2026-10-14', endTime: '20:00' });
    expect(endAt(swim, '01:00')).toMatchObject({ endDate: '2026-10-15', endTime: '01:00' });
    expect(endAt({ ...swim, endDate: '2026-10-15', endTime: '01:00' }, '19:00')).toMatchObject({ endDate: '2026-10-14', endTime: '19:00' });
    expect(problemWith({ ...endAt(swim, '17:30'), title: 'Swim' })).toBe('End the event after it starts.');
    // An event a day long or more keeps its last day.
    const day = { ...swim, startTime: '09:00', endDate: '2026-10-15', endTime: '09:00' };
    expect(endAt(day, '09:15')).toMatchObject({ endDate: '2026-10-15', endTime: '09:15' });
    expect(endAt(day, '09:00')).toMatchObject({ endDate: '2026-10-15', endTime: '09:00' });
    expect(endAt({ ...swim, endDate: '2026-10-16' }, '09:00')).toMatchObject({ endDate: '2026-10-16', endTime: '09:00' });
  });

  it('keep the length when moved to another day and time, past midnight and across clock changes', () => {
    const swim = timed('Swim', 'm3', '2026-10-14T21:30:00Z', '2026-10-14T22:15:00Z');

    expect(movedTo(swim, '2026-10-16', '09:00', zone)).toMatchObject({ startDate: '2026-10-16', startTime: '09:00', endDate: '2026-10-16', endTime: '09:45' });
    expect(movedTo(swim, '2026-10-16', '23:45', zone)).toMatchObject({ endDate: '2026-10-17', endTime: '00:30' });
    // 1:30 to 3:30 am on the spring-forward day lasts an hour, and stays an hour.
    const early = timed('Early', 'm1', '2026-03-08T06:30:00Z', '2026-03-08T07:30:00Z');
    expect(movedTo(early, '2026-03-09', '09:00', zone)).toMatchObject({ startTime: '09:00', endDate: '2026-03-09', endTime: '10:00' });
    // 1:45 EDT to 1:15 EST on the fall-back day lasts half an hour.
    const late = timed('Late', 'm1', '2026-11-01T05:45:00Z', '2026-11-01T06:15:00Z');
    expect(movedTo(late, '2026-11-02', '09:00', zone)).toMatchObject({ startTime: '09:00', endDate: '2026-11-02', endTime: '09:30' });
  });

  it('go back to their own day for a change to a whole series, keeping the new times', () => {
    const original = draftOf(timed('Soccer', 'm3', '2026-10-14T21:30:00Z', '2026-10-14T22:45:00Z'), zone);
    const moved = { ...moveStart({ ...original, startDate: '2026-10-16', endDate: '2026-10-16' }, 30), allDay: true };

    expect(onDayOf(moved, original)).toMatchObject({ allDay: false, startDate: '2026-10-14', startTime: '18:00', endDate: '2026-10-14', endTime: '19:15' });
  });

  it('need a title and an end after the start', () => {
    const draft = { ...newDraft('2026-10-14', 'c1', zone, new Date()), title: 'Dentist' };

    expect(problemWith(draft)).toBeNull();
    expect(problemWith({ ...draft, title: '  ' })).toBe('Give the event a title.');
    expect(problemWith({ ...draft, endTime: '09:00' })).toBe('End the event after it starts.');
  });

  it('offer the calendars that take new events, by whose they are', () => {
    const calendars = [...marloweCalendars, { id: 'c5', name: 'Holidays', memberId: null, canWrite: false }];

    expect(writableCalendars(calendars, marlowes.members).map((c) => c.label)).toEqual(['Ben', 'Tess', 'Milo', 'Family']);
  });

  it('sends notes only when they changed, so notes kept as HTML are not rewritten by an edit or a drag', () => {
    const event = { ...timed('Dentist', 'm1', '2026-10-12T13:00:00Z', '2026-10-12T14:00:00Z'), description: '<b>Bring</b> the card' };
    const draft = draftOf(event, 'America/New_York');
    expect(draft.notes).toBe('Bring the card');
    expect(requestOf(draft)).not.toHaveProperty('description');
    expect(requestOf(movedTo(event, '2026-10-13', '10:00', 'America/New_York'))).not.toHaveProperty('description');
    expect(requestOf({ ...draft, notes: '  Bring the new card ' }).description).toBe('Bring the new card');
    expect(requestOf({ ...draft, notes: '' }).description).toBe('');
    expect(requestOf({ ...newDraft('2026-10-12', 'c1', 'America/New_York', new Date('2026-10-12T12:00:00Z')), title: 'New' })).not.toHaveProperty('description');
  });

  it('send the people only when they changed, in any order, and always count the calendar’s owner', () => {
    const haircuts = { ...timed('Haircuts', 'm1', '2026-10-13T14:00:00Z', '2026-10-13T15:00:00Z'), memberIds: ['m3', 'm2'] };
    const draft = draftOf(haircuts, zone);

    expect(requestOf(draft)).not.toHaveProperty('memberIds');
    expect(requestOf({ ...draft, people: ['m2', 'm3'] })).not.toHaveProperty('memberIds');
    expect(requestOf({ ...draft, people: togglePerson(draft, 'm2') }).memberIds).toEqual(['m3']);
    expect(requestOf({ ...draft, people: [] }).memberIds).toEqual([]);
    expect(peopleChoices(draft, marloweCalendars, marlowes.members).map((p) => [p.id, p.owner, p.chosen])).toEqual([
      ['m1', true, true], ['m2', false, true], ['m3', false, true],
    ]);
    expect(peopleChoices({ ...draft, calendarId: 'c4', people: [] }, marloweCalendars, marlowes.members).every((p) => !p.owner && !p.chosen)).toBe(true);
  });

  it('copy an event as a new one that sends everything it keeps and does not repeat', () => {
    const therapy = {
      ...timed('Therapy', 'm2', '2026-10-13T14:00:00Z', '2026-10-13T15:00:00Z', 'Elm St'),
      private: true,
      description: 'Bring the form',
      memberIds: ['m1'],
      recurring: true,
      recurrence: 'RRULE:FREQ=WEEKLY',
      countdown: true,
      remind: 60,
    };
    const copy = copyOf(therapy, { id: 'c1', memberId: 'm1' }, zone);

    expect(requestOf(copy)).toMatchObject({
      calendarId: 'c1',
      title: 'Therapy',
      location: 'Elm St',
      startDate: '2026-10-13',
      startTime: '10:00:00',
      endTime: '11:00:00',
      description: 'Bring the form',
      // Tess's own event, copied into Ben's calendar, is still hers; Ben is its calendar's owner.
      memberIds: ['m2'],
      private: true,
      remind: 60,
    });
    expect(requestOf(copy)).not.toHaveProperty('recurrence');
    // A copy is not counted down to unless it is marked again.
    expect(copy.countdown).toBe(false);
    expect(requestOf(copy)).not.toHaveProperty('countdown');
    const swim = timed('Swim', 'm3', '2026-10-13T21:30:00Z', '2026-10-13T22:15:00Z');
    expect(requestOf(copyOf(swim, { id: swim.calendarId, memberId: 'm3' }, zone))).not.toHaveProperty('private');
    expect(requestOf(copyOf(swim, { id: swim.calendarId, memberId: 'm3' }, zone))).not.toHaveProperty('memberIds');
  });

  it('send privacy only when it changed', () => {
    const therapy = { ...timed('Therapy', 'm2', '2026-10-13T14:00:00Z', '2026-10-13T15:00:00Z'), private: true };
    const draft = draftOf(therapy, zone);

    expect(draft.isPrivate).toBe(true);
    expect(requestOf(draft)).not.toHaveProperty('private');
    expect(requestOf({ ...draft, isPrivate: false }).private).toBe(false);
    expect(requestOf({ ...newDraft('2026-10-13', 'c1', zone, new Date()), title: 'Gift', isPrivate: true }).private).toBe(true);
  });

  it('send the countdown mark only when it changed', () => {
    const cabin = { ...allDay('Cabin weekend', null, '2026-11-20', '2026-11-23'), countdown: true };
    const draft = draftOf(cabin, zone);

    expect(draft.countdown).toBe(true);
    expect(requestOf(draft)).not.toHaveProperty('countdown');
    expect(requestOf({ ...draft, countdown: false }).countdown).toBe(false);
    expect(requestOf({ ...newDraft('2026-10-13', 'c1', zone, new Date()), title: 'Party' })).not.toHaveProperty('countdown');
    expect(requestOf({ ...newDraft('2026-10-13', 'c1', zone, new Date()), title: 'Party', countdown: true }).countdown).toBe(true);
  });

  it('send the reminder time only when it changed, and never for an all-day event', () => {
    const game = { ...timed('Game', 'm3', '2026-10-17T15:00:00Z', '2026-10-17T16:15:00Z'), remind: 60 };
    const draft = draftOf(game, zone);

    expect(draft.remind).toBe(60);
    expect(requestOf(draft)).not.toHaveProperty('remind');
    expect(requestOf({ ...draft, remind: -1 }).remind).toBe(-1);
    expect(requestOf({ ...draft, remind: 0 }).remind).toBe(0);
    expect(requestOf({ ...draft, remind: 15, allDay: true })).not.toHaveProperty('remind');
    expect(requestOf({ ...newDraft('2026-10-13', 'c1', zone, new Date()), title: 'Party' })).not.toHaveProperty('remind');
  });

  it('offer reminder times, keeping one Google holds that is not among them', () => {
    expect(remindChoices(0).map((c) => c.label)).toEqual([
      'As set on each phone', 'No reminder', '5 min before', '10 min before', '15 min before', '30 min before', '1 hr before', '2 hr before', '1 day before',
    ]);
    expect(remindChoices(45, true).map((c) => c.short)).toEqual(['Usual', 'Off', '15 min', '30 min', '45 min', '1 hr', '1 day']);
    expect([remindText(90), remindText(2880)]).toEqual(['1 hr 30 min', '2 days']);
  });

  it('end a resized event at the new time on its own day, or at the midnight that ends it', () => {
    const swim = timed('Swim', 'm3', '2026-10-12T21:30:00Z', '2026-10-12T22:15:00Z'); // 5:30 to 6:15 pm

    expect(resizedTo(swim, 19 * 60, zone)).toMatchObject({ startDate: '2026-10-12', startTime: '17:30', endDate: '2026-10-12', endTime: '19:00' });
    expect(resizedTo(swim, 24 * 60, zone)).toMatchObject({ startTime: '17:30', endDate: '2026-10-13', endTime: '00:00' });
  });

  it('send a repeat rule only when it changed, and keep a series’ rule as it is', () => {
    const swim = { ...timed('Swim', 'm3', '2026-10-13T21:30:00Z', '2026-10-13T22:15:00Z'), recurring: true, recurrence: 'RRULE:FREQ=WEEKLY' };
    const draft = draftOf(swim, zone);

    expect(draft.recurrence).toBe('RRULE:FREQ=WEEKLY;BYDAY=TU');
    expect(requestOf(draft)).not.toHaveProperty('recurrence');
    expect(requestOf({ ...draft, recurrence: 'RRULE:FREQ=DAILY' })).toMatchObject({ recurrence: 'RRULE:FREQ=DAILY' });
    // A rule the screens do not understand is kept, and never sent back.
    expect(draftOf({ ...swim, recurrence: 'RRULE:FREQ=WEEKLY;BYSETPOS=1' }, zone).recurrence).toBe('RRULE:FREQ=WEEKLY;BYSETPOS=1');
    expect(draftOf({ ...swim, recurring: false }, zone).recurrence).toBeNull();
  });

  it('let a ready-made repeat follow a new event’s first day, but not a series’ own rule', () => {
    const fresh = { ...newDraft('2026-10-13', 'c1', zone, new Date()), recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU' };
    expect(revise(fresh, moveDays(fresh, 1)).recurrence).toBe('RRULE:FREQ=WEEKLY;BYDAY=WE');

    const series = { ...fresh, recurrenceFrom: fresh.recurrence };
    expect(revise(series, moveDays(series, 1)).recurrence).toBe('RRULE:FREQ=WEEKLY;BYDAY=TU');
  });

  describe('from what Describe it read', () => {
    const calendars = [
      { id: 'family', memberId: null },
      { id: 'nora', memberId: 'm4' },
    ];
    const base = newDraft('2026-11-04', 'family', zone, new Date('2026-11-04T14:00:00Z'));
    const soccer = {
      calendarId: 'nora',
      title: 'Soccer',
      location: 'Riverside Park',
      allDay: false,
      startDate: '2026-11-10',
      startTime: '17:15:00',
      endDate: '2026-11-10',
      endTime: '18:15:00',
      recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20270602T035959Z',
      memberIds: ['m1'],
      unclear: [],
    };

    it('fill in a new event that sends everything it holds on Save', () => {
      const draft = fromDescription(soccer, base, calendars, 'family', zone);

      expect(draft).toMatchObject({ calendarId: 'nora', title: 'Soccer', location: 'Riverside Park', startDate: '2026-11-10', startTime: '17:15', endTime: '18:15', people: ['m1'] });
      expect(draft.recurrence).toContain('FREQ=WEEKLY;BYDAY=TU');
      expect(requestOf(draft)).toMatchObject({ calendarId: 'nora', startTime: '17:15:00', memberIds: ['m1'], recurrence: draft.recurrence });
    });

    it('turn an all-day event’s exclusive end into its last day, keeping the editor’s times', () => {
      const draft = fromDescription({ ...soccer, allDay: true, startTime: null, endTime: null, endDate: '2026-11-12', recurrence: null }, base, calendars, 'family', zone);

      expect(draft).toMatchObject({ allDay: true, startDate: '2026-11-10', endDate: '2026-11-11', startTime: base.startTime, recurrence: null });
      expect(requestOf(draft)).toMatchObject({ endDate: '2026-11-12', startTime: null });
    });

    it('fall back to the first calendar this screen can add to, never listing its owner as an extra person', () => {
      const draft = fromDescription({ ...soccer, calendarId: 'gone', memberIds: ['m4', 'm1'] }, base, [{ id: 'nora', memberId: 'm4' }], 'nora', zone);

      expect(draft.calendarId).toBe('nora');
      expect(draft.people).toEqual(['m1']);
    });
  });

  describe('the Who row', () => {
    const members = marlowes.members;
    const draft = (calendarId: string, people: string[] = []) => ({ ...newDraft('2026-10-12', calendarId, zone, new Date('2026-10-12T13:00:00Z')), people });
    const chip = (d: ReturnType<typeof draft>, key: string) => whoChoices(d, marloweCalendars, members).find((c) => c.key === key)!;
    const tap = (d: ReturnType<typeof draft>, key: string, fixed = false) => toggleWho(d, chip(d, key), marloweCalendars, fixed);

    it('lists the members, then the calendars that are no one’s, marking the owner and who is named', () => {
      const choices = whoChoices(draft('c3', ['m1']), marloweCalendars, members);
      expect(choices.map((c) => [c.label, c.chosen, c.owner])).toEqual([
        ['Ben', true, false],
        ['Tess', false, false],
        ['Milo', true, true],
        ['Family', false, false],
      ]);
    });

    it('gives a member’s second calendar a chip of its own, which keeps whoever else is named', () => {
      const calendars = [...marloweCalendars, { id: 'c6', name: 'Ben’s work', memberId: 'm1', canWrite: true }];
      const d = draft('c3', ['m2']);
      const work = whoChoices(d, calendars, members).find((c) => c.key === 'calendar:c6')!;
      expect(work).toMatchObject({ label: 'Ben’s work', chosen: false, color: members.find((m) => m.id === 'm1')!.color });
      expect(whoChoices(d, calendars, members).some((c) => c.key === 'calendar:c1')).toBe(false);
      expect(toggleWho(d, work, calendars)).toEqual({ calendarId: 'c6', people: ['m2'] });
      expect(whoChoices({ ...d, calendarId: 'c6' }, calendars, members).find((c) => c.key === 'member:m1')).toMatchObject({ chosen: true, owner: true });
    });

    it('moves a family event to the first person tapped, and names the next ones', () => {
      const family = draft('c4');
      expect(tap(family, 'member:m3')).toEqual({ calendarId: 'c3', people: [] });
      const milo = { ...family, calendarId: 'c3' };
      expect(tap(milo, 'member:m1')).toEqual({ calendarId: 'c3', people: ['m1'] });
    });

    it('hands the event to the next person named when its owner is tapped off, or back to the family', () => {
      expect(tap(draft('c3', ['m2']), 'member:m3')).toEqual({ calendarId: 'c2', people: [] });
      expect(tap(draft('c3'), 'member:m3')).toEqual({ calendarId: 'c4', people: [] });
      expect(tap(draft('c3', ['m1']), 'member:m1')).toEqual({ calendarId: 'c3', people: [] });
    });

    it('gives the event to everyone from the family chip', () => {
      expect(tap(draft('c3', ['m1']), 'calendar:c4')).toEqual({ calendarId: 'c4', people: [] });
    });

    it('keeps one event of a series in its calendar, changing only who is named', () => {
      expect(tap(draft('c3'), 'member:m3', true)).toEqual({ calendarId: 'c3', people: [] });
      expect(tap(draft('c3'), 'calendar:c4', true)).toEqual({ calendarId: 'c3', people: [] });
      expect(tap(draft('c4'), 'member:m1', true)).toEqual({ calendarId: 'c4', people: ['m1'] });
    });
  });

  describe('usual events', () => {
    const writable = new Set(marloweCalendars.map((c) => c.id));

    it('puts repeated titles first, by how often, with what the latest one had', () => {
      const events = [
        timed('Soccer practice', 'm3', '2026-10-12T21:30:00Z', '2026-10-12T22:45:00Z', 'Field 2'),
        timed('Dentist', 'm1', '2026-10-13T14:00:00Z', '2026-10-13T15:00:00Z'),
        { ...timed('soccer practice', 'm3', '2026-10-14T21:30:00Z', '2026-10-14T23:00:00Z', 'Field 4'), memberIds: ['m1'] },
        { ...timed('Busy', 'm2', '2026-10-14T21:30:00Z', '2026-10-14T23:00:00Z'), hidden: true },
      ];
      expect(usualEvents(events, writable)).toEqual([
        { title: 'soccer practice', location: 'Field 4', calendarId: 'c3', people: ['m1'], minutes: 90 },
        { title: 'Dentist', location: '', calendarId: 'c1', people: [], minutes: 60 },
      ]);
      expect(usualEvents(events, new Set(['c1']))).toEqual([expect.objectContaining({ title: 'Dentist' })]);
    });

    it('starts a new event like a usual one, keeping its start and taking its length', () => {
      const d = newDraft('2026-10-15', 'c4', zone, new Date('2026-10-12T13:00:00Z'), '16:00');
      expect(fromUsual(d, { title: 'Swim', location: 'Pool', calendarId: 'c3', people: ['m2'], minutes: 45 })).toMatchObject({
        title: 'Swim', location: 'Pool', calendarId: 'c3', people: ['m2'], startTime: '16:00', endDate: '2026-10-15', endTime: '16:45',
      });
    });
  });
});
