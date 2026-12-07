import { CalendarEvent, CalendarSource, EventRequest, FAMILY_COLOR, sameMembers } from './calendar';
import { instantAt } from './calendar-preview';
import { Day, addDays, dayIn, minutesIn } from './days';
import { notesText } from './notes';
import { DescribedEvent } from './ai';
import { Member } from './family';
import { canonicalRule, followDay } from './repeat-rule';

/**
 * An event being added or changed on a screen, in the family's days and clock. Times are
 * 'HH:mm'. For an all-day event endDate is the last day it covers; for a timed one it is the day
 * its end time falls on.
 */
export interface EventDraft {
  calendarId: string;
  title: string;
  location: string;
  allDay: boolean;
  startDate: Day;
  startTime: string;
  endDate: Day;
  endTime: string;
  /**
   * Its repeat rule (see repeat-rule.ts), or null for an event that does not repeat. A change to
   * one event of a series leaves it alone; a change to the whole series may set a new one.
   */
  recurrence: string | null;
  /** The rule as the event had it. The rule is sent only when it changed. */
  recurrenceFrom: string | null;
  /** The notes, as plain text. */
  notes: string;
  /**
   * The notes as the event had them. Notes are sent only when they changed, so an edit never
   * rewrites notes kept as HTML into plain text.
   */
  notesFrom: string;
  /** The members it is for besides its calendar's owner. */
  people: string[];
  /** The people as the event had them; they are sent only when they changed. */
  peopleFrom: string[];
  /** Private in Google, so displays show it only as busy. Sent only when it changed. */
  isPrivate: boolean;
  privateFrom: boolean;
  /** Counted down to on the wall, and whether it was before this edit. */
  countdown: boolean;
  countdownFrom: boolean;
  /** When phones are reminded of it (CalendarEvent.remind), and as it was. Sent only when it changed. */
  remind: number;
  remindFrom: number;
}

/** How far one tap moves a time on the wall. */
export const STEP_MINUTES = 15;

const DAY_MINUTES = 24 * 60;

/**
 * A new event on <code>day</code> for an hour: at <code>at</code> ('HH:mm') when a time was
 * picked, otherwise the next half hour when it is today, or 9 AM on another day.
 */
export function newDraft(day: Day, calendarId: string, timeZone: string, now: Date, at: string | null = null): EventDraft {
  const today = dayIn(timeZone, now);
  const start = at
    ? minutesOf(day, at) - minutesOf(day, '00:00')
    : day === today
      ? Math.min(Math.floor(minutesIn(timeZone, now) / 30) + 1, 47) * 30
      : 9 * 60;
  const [endDate, endTime] = split(minutesOf(day, clock(start)) + 60);
  return {
    calendarId,
    title: '',
    location: '',
    allDay: false,
    startDate: day,
    startTime: clock(start),
    endDate,
    endTime,
    recurrence: null,
    recurrenceFrom: null,
    notes: '',
    notesFrom: '',
    people: [],
    peopleFrom: [],
    isPrivate: false,
    privateFrom: false,
    countdown: false,
    countdownFrom: false,
    remind: 0,
    remindFrom: 0,
  };
}

/** An event as it is now, ready to change. */
export function draftOf(event: CalendarEvent, timeZone: string): EventDraft {
  const notes = notesText(event.description);
  const first = event.startDate ?? dayIn(timeZone, event.startsAt!);
  // A rule the screens do not understand is kept as Google wrote it, and is never sent back.
  const recurrence = event.recurring ? canonicalRule(event.recurrence, first, timeZone) ?? event.recurrence ?? null : null;
  const people = event.memberIds ?? [];
  if (event.allDay) {
    return {
      calendarId: event.calendarId,
      title: event.title,
      location: event.location ?? '',
      allDay: true,
      startDate: event.startDate!,
      startTime: '09:00',
      endDate: addDays(event.endDate!, -1),
      endTime: '10:00',
      recurrence,
      recurrenceFrom: recurrence,
      notes,
      notesFrom: notes,
      people,
      peopleFrom: people,
      isPrivate: !!event.private,
      privateFrom: !!event.private,
      countdown: !!event.countdown,
      countdownFrom: !!event.countdown,
      remind: event.remind ?? 0,
      remindFrom: event.remind ?? 0,
    };
  }
  return {
    calendarId: event.calendarId,
    title: event.title,
    location: event.location ?? '',
    allDay: false,
    startDate: dayIn(timeZone, event.startsAt!),
    startTime: clock(minutesIn(timeZone, event.startsAt!)),
    endDate: dayIn(timeZone, event.endsAt!),
    endTime: clock(minutesIn(timeZone, event.endsAt!)),
    recurrence,
    recurrenceFrom: recurrence,
    notes,
    notesFrom: notes,
    people,
    peopleFrom: people,
    isPrivate: !!event.private,
    privateFrom: !!event.private,
    countdown: !!event.countdown,
    countdownFrom: !!event.countdown,
    remind: event.remind ?? 0,
    remindFrom: event.remind ?? 0,
  };
}

/**
 * A new event like <code>event</code>: the same title, place, times, notes, people and privacy,
 * in <code>calendar</code>, which is its calendar when that takes new events. Copied into another
 * calendar it keeps its own calendar's owner among its people. It does not repeat, even when
 * copied from a series, and is not counted down to until marked; everything it keeps, its reminder time included, is sent, since nothing holds it yet.
 */
export function copyOf(event: CalendarEvent, calendar: Pick<CalendarSource, 'id' | 'memberId'>, timeZone: string): EventDraft {
  const draft = draftOf(event, timeZone);
  const owners = calendar.id !== event.calendarId && event.memberId ? [event.memberId, ...draft.people] : draft.people;
  return {
    ...draft,
    calendarId: calendar.id,
    people: [...new Set(owners)].filter((id) => id !== calendar.memberId),
    recurrence: null,
    recurrenceFrom: null,
    notesFrom: '',
    peopleFrom: [],
    privateFrom: false,
    countdown: false,
    countdownFrom: false,
    remindFrom: 0,
  };
}

/**
 * A new event from what Describe it read: unsaved, with everything it holds sent on Save as for any
 * new event. Times come as 'HH:mm:ss' and become the editor's 'HH:mm'; an all-day event's exclusive
 * end becomes its last day. A calendar it did not name, or one this screen cannot add to, falls back
 * to <code>fallback</code>.
 */
export function fromDescription(
  described: DescribedEvent,
  base: EventDraft,
  calendars: Pick<CalendarSource, 'id' | 'memberId'>[],
  fallback: string,
  timeZone: string,
): EventDraft {
  const named = calendars.find((c) => c.id === described.calendarId);
  const calendar = named ?? calendars.find((c) => c.id === fallback);
  const people = [...new Set(described.memberIds)].filter((id) => id !== calendar?.memberId);
  const startTime = described.startTime?.slice(0, 5) ?? base.startTime;
  const endTime = described.endTime?.slice(0, 5) ?? base.endTime;
  return {
    ...base,
    calendarId: calendar?.id ?? fallback,
    title: described.title,
    location: described.location ?? '',
    allDay: described.allDay,
    startDate: described.startDate,
    startTime,
    endDate: described.allDay ? addDays(described.endDate, -1) : described.endDate,
    endTime,
    recurrence: described.recurrence ? canonicalRule(described.recurrence, described.startDate, timeZone) ?? described.recurrence : null,
    recurrenceFrom: null,
    people,
    peopleFrom: [],
  };
}

/**
 * A draft put back on <code>original</code>'s day, all day or timed as it was, keeping its new
 * times and length: a change to a whole series keeps each event on its own day.
 */
export function onDayOf(draft: EventDraft, original: EventDraft): EventDraft {
  const days = (Date.parse(original.startDate) - Date.parse(draft.startDate)) / (24 * 60 * 60_000);
  return moveDays({ ...draft, allDay: original.allDay }, days);
}

/** What the server is sent for a draft. */
export function requestOf(draft: EventDraft): EventRequest {
  return {
    calendarId: draft.calendarId,
    title: draft.title.trim(),
    location: draft.location.trim() || null,
    allDay: draft.allDay,
    startDate: draft.startDate,
    startTime: draft.allDay ? null : `${draft.startTime}:00`,
    endDate: draft.allDay ? addDays(draft.endDate, 1) : draft.endDate,
    endTime: draft.allDay ? null : `${draft.endTime}:00`,
    ...(draft.recurrence && draft.recurrence !== draft.recurrenceFrom ? { recurrence: draft.recurrence } : {}),
    ...(draft.notes.trim() !== draft.notesFrom.trim() ? { description: draft.notes.trim() } : {}),
    ...(!sameMembers(draft.people, draft.peopleFrom) ? { memberIds: draft.people } : {}),
    ...(draft.isPrivate !== draft.privateFrom ? { private: draft.isPrivate } : {}),
    ...(draft.countdown !== draft.countdownFrom ? { countdown: draft.countdown } : {}),
    // An all-day event has no time to be early for, so its reminder is never sent.
    ...(!draft.allDay && draft.remind !== draft.remindFrom ? { remind: draft.remind } : {}),
  };
}

/**
 * A draft changed to <code>next</code>. A repeat being set for the first time follows a new first
 * day, so Weekly on Tuesday becomes Weekly on Wednesday, and so does the rule of events that become
 * a series of their own (<code>splitting</code>); otherwise a series' own rule stays as it is.
 */
export function revise(draft: EventDraft, next: EventDraft, splitting = false): EventDraft {
  return next.startDate === draft.startDate || (next.recurrenceFrom !== null && !splitting) || next.recurrence !== draft.recurrence
    ? next
    : { ...next, recurrence: followDay(next.recurrence, draft.startDate, next.startDate) };
}

/** What stops a draft from being saved, said for people, or null when it can be. */
/** What an editor says of an event saved with no title, beside its title field. */
export const TITLE_PROBLEM = 'Give the event a title.';

export function problemWith(draft: EventDraft): string | null {
  if (!draft.title.trim()) {
    return TITLE_PROBLEM;
  }
  if (draft.allDay) {
    return draft.endDate < draft.startDate ? 'End the event on or after the day it starts.' : null;
  }
  return endOf(draft) <= startOf(draft) ? 'End the event after it starts.' : null;
}

/** Moves the whole event by whole days. */
export function moveDays(draft: EventDraft, days: number): EventDraft {
  return { ...draft, startDate: addDays(draft.startDate, days), endDate: addDays(draft.endDate, days) };
}

/**
 * A timed event moved to start at <code>time</code> ('HH:mm') on <code>day</code>, keeping how long
 * it really lasts: an event that spans a clock change keeps its elapsed length, not its clock times.
 */
export function movedTo(event: CalendarEvent, day: Day, time: string, timeZone: string): EventDraft {
  const end = new Date(Date.parse(instantAt(day, time, timeZone)) + Date.parse(event.endsAt!) - Date.parse(event.startsAt!));
  return { ...draftOf(event, timeZone), startDate: day, startTime: time, endDate: dayIn(timeZone, end), endTime: clock(minutesIn(timeZone, end)) };
}

/** A timed event given a new end on its first day, <code>end</code> minutes after that day's midnight; 24:00 is the next midnight. */
export function resizedTo(event: CalendarEvent, end: number, timeZone: string): EventDraft {
  const draft = draftOf(event, timeZone);
  return end >= DAY_MINUTES
    ? { ...draft, endDate: addDays(draft.startDate, 1), endTime: '00:00' }
    : { ...draft, endDate: draft.startDate, endTime: clock(end) };
}

/** Moves an all-day event's last day, never before its first. */
export function moveLastDay(draft: EventDraft, days: number): EventDraft {
  const endDate = addDays(draft.endDate, days);
  return endDate < draft.startDate ? draft : { ...draft, endDate };
}

/** Moves the start within its day, keeping the event's length. */
export function moveStart(draft: EventDraft, minutes: number): EventDraft {
  const start = minutesOf(draft.startDate, draft.startTime);
  const moved = Math.min(Math.max(start + minutes, minutesOf(draft.startDate, '00:00')), minutesOf(draft.startDate, '23:45'));
  const [endDate, endTime] = split(endOf(draft) + moved - start);
  return { ...draft, startTime: clock(moved % DAY_MINUTES), endDate, endTime };
}

/** Moves the end, never to or before the start. */
export function moveEnd(draft: EventDraft, minutes: number): EventDraft {
  const end = Math.max(endOf(draft) + minutes, startOf(draft) + STEP_MINUTES);
  const [endDate, endTime] = split(end);
  return { ...draft, endDate, endTime };
}

/**
 * Starts the event at <code>time</code> ('HH:mm') on its own day, keeping its length, as picking a
 * start does.
 */
export function startAt(draft: EventDraft, time: string): EventDraft {
  const start = minutesOf(draft.startDate, draft.startTime);
  const [endDate, endTime] = split(endOf(draft) + minutesOf(draft.startDate, time) - start);
  return { ...draft, startTime: time, endDate, endTime };
}

/**
 * Ends the event at <code>time</code> ('HH:mm'), as picking an end does: at the first such time
 * from its start, so a time before the start ends it the next day. An event a day long or more keeps
 * its last day while the time still falls after the start.
 */
export function endAt(draft: EventDraft, time: string): EventDraft {
  const start = startOf(draft);
  const onLastDay = minutesOf(draft.endDate, time);
  const end = endOf(draft) - start >= DAY_MINUTES && onLastDay > start ? onLastDay
    : minutesOf(draft.startDate, time) + (time < draft.startTime ? DAY_MINUTES : 0);
  const [endDate, endTime] = split(end);
  return { ...draft, endDate, endTime };
}

/** A time such as '17:30' as an editor's field shows it, "5:30 pm" (minutes kept, even on the hour). */
export function clockLabel(time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'am' : 'pm'}`;
}

/** A calendar an event can go in, labelled by whose it is. */
export interface CalendarChoice {
  id: string;
  label: string;
  initial: string;
  /** The owner's picture, if they chose one. */
  avatar?: string | null;
  color: string;
}

/**
 * The calendars events can be added to, in the members' order and then the family's. A
 * member's calendar takes their name, unless they have more than one.
 */
export function writableCalendars(calendars: readonly CalendarSource[], members: readonly Member[]): CalendarChoice[] {
  const writable = calendars.filter((calendar) => calendar.canWrite);
  const owned = (memberId: string | null) => writable.filter((calendar) => calendar.memberId === memberId);
  const choices: CalendarChoice[] = [];
  for (const member of members) {
    const theirs = owned(member.id);
    for (const calendar of theirs) {
      const label = theirs.length === 1 ? member.displayName : calendar.name;
      choices.push({ id: calendar.id, label, initial: member.initial, avatar: member.avatar, color: member.color });
    }
  }
  for (const calendar of writable.filter((c) => !choices.some((choice) => choice.id === c.id))) {
    choices.push({ id: calendar.id, label: calendar.name, initial: 'F', color: FAMILY_COLOR });
  }
  return choices;
}

/** A member an event can be for: always its calendar's owner, and anyone else who is chosen. */
export interface PersonChoice {
  id: string;
  name: string;
  initial: string;
  avatar: string | null;
  color: string;
  /** The calendar's owner, whose event it is already. */
  owner: boolean;
  chosen: boolean;
}

/** Who the draft's event can be for, in the members' order. */
export function peopleChoices(draft: EventDraft, calendars: readonly CalendarSource[], members: readonly Member[]): PersonChoice[] {
  const owner = calendars.find((calendar) => calendar.id === draft.calendarId)?.memberId ?? null;
  return members.map((member) => ({
    id: member.id,
    name: member.displayName,
    initial: member.initial,
    avatar: member.avatar ?? null,
    color: member.color,
    owner: member.id === owner,
    chosen: member.id === owner || draft.people.includes(member.id),
  }));
}

/** The draft's people with <code>id</code> added, or taken away when it was there. */
export function togglePerson(draft: EventDraft, id: string): string[] {
  return draft.people.includes(id) ? draft.people.filter((person) => person !== id) : [...draft.people, id];
}

/**
 * One chip of the editors' Who row, which chooses the people and the calendar together: a member,
 * whose own calendar the event goes in when they are the first one chosen, or a calendar that is
 * no one's (the family's), which takes the event for everyone.
 */
export interface WhoChoice {
  key: string;
  kind: 'member' | 'calendar';
  /** The member's id, or the calendar's. */
  id: string;
  label: string;
  initial: string;
  avatar: string | null;
  color: string;
  chosen: boolean;
  /** The member whose calendar holds the event. */
  owner: boolean;
}

/**
 * The Who row: every member, then each writable calendar that is no one's, and a member's second
 * or later writable calendar. A member is chosen when the event is in their calendar or names
 * them; a calendar when the event is in it.
 */
export function whoChoices(draft: EventDraft, calendars: readonly CalendarSource[], members: readonly Member[]): WhoChoice[] {
  const owner = calendars.find((calendar) => calendar.id === draft.calendarId)?.memberId ?? null;
  const people: WhoChoice[] = members.map((member) => ({
    key: `member:${member.id}`,
    kind: 'member',
    id: member.id,
    label: member.displayName,
    initial: member.initial,
    avatar: member.avatar ?? null,
    color: member.color,
    chosen: member.id === owner || draft.people.includes(member.id),
    owner: member.id === owner,
  }));
  const writable = calendars.filter((calendar) => calendar.canWrite);
  const memberOf = (calendar: CalendarSource) => members.find((m) => m.id === calendar.memberId);
  // A member's first writable calendar is their chip; any more of theirs get chips of their own,
  // so each of a member's calendars can still be chosen.
  const shared: WhoChoice[] = writable
    .filter((calendar) => {
      const member = memberOf(calendar);
      return !member || writable.find((other) => other.memberId === member.id) !== calendar;
    })
    .map((calendar) => {
      const member = memberOf(calendar);
      return {
        key: `calendar:${calendar.id}`,
        kind: 'calendar',
        id: calendar.id,
        label: calendar.name,
        initial: member?.initial ?? 'F',
        avatar: null,
        color: member?.color ?? FAMILY_COLOR,
        chosen: calendar.id === draft.calendarId,
        owner: false,
      };
    });
  return [...people, ...shared];
}

/**
 * The calendar and people after tapping a Who chip. A member not yet chosen joins the event: an
 * event in a shared calendar with no one named moves to their calendar, otherwise they are named
 * on it. A chosen member leaves it: the owner hands the event to the next person named who has a
 * calendar, or to the first shared calendar. A shared calendar takes the event for everyone.
 * <code>fixed</code> keeps the calendar as it is (one event of a series), so only names change.
 */
export function toggleWho(
  draft: EventDraft,
  choice: WhoChoice,
  calendars: readonly CalendarSource[],
  fixed = false,
): Pick<EventDraft, 'calendarId' | 'people'> {
  const writable = calendars.filter((calendar) => calendar.canWrite);
  const current = calendars.find((calendar) => calendar.id === draft.calendarId);
  const owner = current?.memberId ?? null;
  const calendarOf = (memberId: string) => writable.find((calendar) => calendar.memberId === memberId);
  const keep = { calendarId: draft.calendarId, people: draft.people };
  if (choice.kind === 'calendar') {
    if (fixed || choice.chosen) return keep;
    // A member's other calendar keeps whoever else is named; a shared one takes it for everyone.
    const holder = calendars.find((calendar) => calendar.id === choice.id)?.memberId ?? null;
    return { calendarId: choice.id, people: holder ? draft.people.filter((id) => id !== holder) : [] };
  }
  if (!choice.chosen) {
    const theirs = calendarOf(choice.id);
    if (!fixed && owner === null && draft.people.length === 0 && theirs) {
      return { calendarId: theirs.id, people: [] };
    }
    return { calendarId: draft.calendarId, people: [...draft.people, choice.id] };
  }
  if (!choice.owner) {
    return { calendarId: draft.calendarId, people: draft.people.filter((person) => person !== choice.id) };
  }
  if (fixed) {
    return keep;
  }
  const next = draft.people.find((person) => calendarOf(person));
  if (next) {
    return { calendarId: calendarOf(next)!.id, people: draft.people.filter((person) => person !== next) };
  }
  const shared = writable.find((calendar) => calendar.memberId === null);
  return shared ? { calendarId: shared.id, people: draft.people } : keep;
}

/** A title the family uses often, with what its latest event had, for starting a new one like it. */
export interface UsualEvent {
  title: string;
  location: string;
  calendarId: string;
  people: string[];
  /** How long its latest event was, in minutes; null for an all-day one. */
  minutes: number | null;
}

/**
 * The titles the family uses most among <code>events</code>, at most <code>limit</code>: repeated
 * ones first, by how often, then by how recently, each with its latest event's place, calendar and
 * people. Events seen only as busy are left out, and so is a calendar that takes no changes.
 */
export function usualEvents(events: readonly CalendarEvent[], writable: ReadonlySet<string>, limit = 6): UsualEvent[] {
  const byTitle = new Map<string, { count: number; latest: CalendarEvent; at: number }>();
  for (const event of events) {
    const title = event.title.trim();
    if (!title || event.hidden || event.pending || !writable.has(event.calendarId)) continue;
    const at = Date.parse(event.startsAt ?? `${event.startDate}T00:00:00Z`);
    const key = title.toLowerCase();
    const seen = byTitle.get(key);
    if (!seen) {
      byTitle.set(key, { count: 1, latest: event, at });
    } else {
      seen.count++;
      if (at > seen.at) {
        seen.latest = event;
        seen.at = at;
      }
    }
  }
  return [...byTitle.values()]
    .sort((a, b) => b.count - a.count || b.at - a.at)
    .slice(0, limit)
    .map(({ latest }) => ({
      title: latest.title.trim(),
      location: latest.location ?? '',
      calendarId: latest.calendarId,
      people: latest.memberIds ?? [],
      minutes: latest.allDay || !latest.startsAt || !latest.endsAt ? null : Math.round((Date.parse(latest.endsAt) - Date.parse(latest.startsAt)) / 60_000),
    }));
}

/**
 * A new event's draft started from a usual one: its title, place, calendar and people, and for a
 * timed event its length from the draft's start. Days, times and anything else stay as they were.
 */
export function fromUsual(draft: EventDraft, usual: UsualEvent): EventDraft {
  const next = { ...draft, title: usual.title, location: usual.location, calendarId: usual.calendarId, people: [...usual.people] };
  if (usual.minutes === null || draft.allDay) return next;
  const [endDate, endTime] = split(startOf(draft) + Math.max(STEP_MINUTES, usual.minutes));
  return { ...next, endDate, endTime };
}

function startOf(draft: EventDraft): number {
  return minutesOf(draft.startDate, draft.startTime);
}

function endOf(draft: EventDraft): number {
  return minutesOf(draft.endDate, draft.endTime);
}

/** Minutes since the start of 1970's first day, for comparing and adding to a day and time. */
function minutesOf(day: Day, time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return (Date.parse(`${day}T00:00:00Z`) / 60_000) + hours * 60 + minutes;
}

function split(total: number): [Day, string] {
  const day = new Date(Math.floor(total / DAY_MINUTES) * DAY_MINUTES * 60_000).toISOString().slice(0, 10);
  return [day, clock(((total % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES)];
}

function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** A reminder time for an event, as the editors offer it: a full label for the phone's list and a short one for the wall's buttons. */
export interface RemindChoice {
  minutes: number;
  label: string;
  short: string;
}

/** "15 min", "1 hr 30 min" or "2 days": how long before an event its reminder comes. */
export function remindText(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? '1 day' : `${minutes / 1440} days`;
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 === 0 ? `${minutes / 60} hr` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

const REMIND_MINUTES = [5, 10, 15, 30, 60, 120, 1440];

/** The wall's buttons leave out the times between, which the phone's list has. */
const REMIND_SHORT = new Set([15, 30, 60, 1440]);

/**
 * The reminder times the editors offer, with <code>current</code> among them when Google holds
 * another, so an edit never changes it unasked. <code>short</code> keeps only the wall's few.
 */
export function remindChoices(current: number, short = false): RemindChoice[] {
  const minutes = REMIND_MINUTES.filter((m) => !short || REMIND_SHORT.has(m));
  if (current > 0 && !minutes.includes(current)) minutes.push(current);
  return [
    { minutes: 0, label: 'As set on each phone', short: 'Usual' },
    { minutes: -1, label: 'No reminder', short: 'Off' },
    ...minutes.sort((a, b) => a - b).map((m) => ({ minutes: m, label: `${remindText(m)} before`, short: remindText(m) })),
  ];
}
