import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal, untracked } from '@angular/core';
import { Observable, catchError, defer, of, shareReplay, switchMap, tap, throwError, timeout } from 'rxjs';
import { Day, addDays, dayIn, minutesIn, timeIn, timeText } from './days';
import { FamilyStore, Member, refusalMessage } from './family';
import { overlaps, previewEvent, previewOccurrences, previewSeries } from './calendar-preview';
import { RepeatRule, parseRule } from './repeat-rule';

/** One of the family's Google calendars. A null member means it is the whole family's. */
export interface CalendarSource {
  id: string;
  name: string;
  memberId: string | null;
  /** Whether events can be added to and changed in it from the screens. */
  canWrite: boolean;
}

/**
 * A timed event has startsAt and endsAt, as instants; an all-day event has startDate and an
 * exclusive endDate, as days in the family's zone.
 */
export interface CalendarEvent {
  id: string;
  calendarId: string;
  memberId: string | null;
  title: string;
  location: string | null;
  allDay: boolean;
  startsAt: string | null;
  endsAt: string | null;
  startDate: Day | null;
  endDate: Day | null;
  /** One event of a repeating series. A change to it changes only this event, unless the whole series is asked for. */
  recurring: boolean;
  /** Opaque, family-scoped correlation shared by the loaded occurrences of a series. */
  seriesId?: string | null;
  /** Correlates an optimistic create with snapshots received before its HTTP response. */
  creationId?: string | null;
  /** The event's notes as Google keeps them, which may hold simple HTML; see notesText. */
  description?: string | null;
  /** Its series' repeat rule, such as "RRULE:FREQ=WEEKLY;BYDAY=TU,TH"; see describeRule. */
  recurrence?: string | null;
  /** The members it is for besides its calendar's owner (memberId), from a hidden tag on the Google event. */
  memberIds?: string[];
  /** Private in Google: a paired display shows only that the time is busy. */
  private?: boolean;
  /** A private event as a display gets it, titled "Busy" with nothing else told, and never changed here. */
  hidden?: boolean;
  /** The wall counts down the days to it, from a hidden tag on the Google event. */
  countdown?: boolean;
  /** When phones are reminded of it: REMIND_PHONE (0) for each phone's own lead, REMIND_NONE (-1), or minutes before. */
  remind?: number;
  /** Opaque: changes whenever anything shown of the event does. A change or delete sends back the one it was made from. */
  version?: string | null;
  pending?: boolean;
}

/** An event's reminder that leaves it to each phone's own lead time. */
export const REMIND_PHONE = 0;

/** An event's reminder that is off on every phone. */
export const REMIND_NONE = -1;

/**
 * An event as a screen sets it, in the family's days and clock. A timed event runs from
 * startTime on startDate to endTime on endDate, as 'HH:mm:ss'; an all-day one has no times and
 * an exclusive endDate. A recurrence rule makes a new event, or a change to one that does not repeat
 * yet, the first of a series, and gives a change to a whole series a new rule; left out, a change
 * leaves the rule alone.
 */
export interface EventRequest {
  calendarId: string;
  title: string;
  location: string | null;
  allDay: boolean;
  startDate: Day;
  startTime: string | null;
  endDate: Day;
  endTime: string | null;
  /** A repeat rule such as "RRULE:FREQ=WEEKLY;BYDAY=TU,TH" (see repeat-rule.ts), sent only to set one. */
  recurrence?: string | null;
  /** New notes, replacing the event's; left out, the notes stay as they are. Empty clears them. */
  description?: string | null;
  /** The members it is for besides its calendar's owner; left out, they stay as they are. */
  memberIds?: string[];
  /** Makes it private or not, which only a parent may; left out, it stays as it is. */
  private?: boolean;
  /** Counts down to it on the wall or stops; left out, it stays as it is. */
  countdown?: boolean;
  /** When phones are reminded of it (see CalendarEvent.remind); left out, it stays as it is. */
  remind?: number;
  /**
   * The version of the event the change was made from. When someone else saved it since, the
   * change is refused with their version. Left out, the store sends the version it holds.
   */
  version?: string | null;
}

export interface PendingCalendarChange {
  id: string;
  kind: 'add' | 'update' | 'remove';
  request?: EventRequest;
  original?: CalendarEvent;
  originals: CalendarEvent[];
  series: boolean;
  /** The change is for the event and every later one of its series, which become a series of their own. */
  following?: boolean;
  source: CalendarSource;
  zone: string;
  /** The version of the event the change or delete was made from, sent so a stale one is refused. */
  seen?: string | null;
  status: 'saving' | 'uncertain' | 'settling';
  settleAfter?: number;
  result?: CalendarEvent;
}

interface CalendarResponse {
  changeNumber: number;
  calendars: CalendarSource[];
  events: CalendarEvent[];
  /** Google stopped accepting the family's connection, so the events have stopped updating. */
  needsReconnect: boolean;
  /**
   * The days the server keeps of the family's Google calendars, the last exclusive; absent when
   * everything there is is kept, as on the demo. Days outside it are not empty, only unread.
   */
  syncedFrom?: Day | null;
  syncedTo?: Day | null;
  /** When the server last brought its least recently synced Google calendar up to date; absent without Google. */
  googleSyncedAt?: string | null;
}

export type CalendarState =
  | { status: 'idle' }
  | { status: 'loading'; from: Day; to: Day }
  | ({ status: 'ready'; from: Day; to: Day } & CalendarResponse)
  | { status: 'unavailable'; from: Day; to: Day };

/** The filter key for whole-family events. Members' events use the member's id. */
export const FAMILY = 'family';

/**
 * The color of whole-family events, which belong to no one member. It is a token, because Night
 * lightens it: the day's slate would all but vanish on a dark card.
 */
export const FAMILY_COLOR = 'var(--family)';

/**
 * Whose an event is, for the filter and the Day view's columns: its calendar's owner and the
 * other members it is for, or FAMILY for an event on the family's calendar that names no one.
 * A member who has left the family no longer counts, though Google's tag may still name them.
 */
export function ownersOf(event: CalendarEvent, members: readonly Member[]): string[] {
  const others = (event.memberIds ?? []).filter((id) => members.some((member) => member.id === id));
  const owners = [...new Set([...(event.memberId ? [event.memberId] : []), ...others])];
  return owners.length ? owners : [FAMILY];
}

/** The members an event is for, its calendar's owner first, leaving out anyone no longer in the family. */
export function peopleOf(event: CalendarEvent, members: readonly Member[]): Member[] {
  return ownersOf(event, members).map((id) => members.find((member) => member.id === id)).filter((member): member is Member => !!member);
}

/** The color an event takes: its first person's, or the family's. */
export function colorOf(event: CalendarEvent, members: readonly Member[]): string {
  return peopleOf(event, members)[0]?.color ?? FAMILY_COLOR;
}

/** Who an event is for, said for people: "Nora and Julian", or "Family". */
export function namesOf(event: CalendarEvent, members: readonly Member[]): string {
  const names = peopleOf(event, members).map((member) => member.displayName);
  return names.length ? names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : 'Family';
}

/** Two lists name the same members, in any order. */
export function sameMembers(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  const [first, second] = [new Set(a ?? []), new Set(b ?? [])];
  return first.size === second.size && [...first].every((id) => second.has(id));
}

/** The first and last of the family's days an event shows on. A timed event that ends at midnight does not reach the next day. */
export function spanOf(event: CalendarEvent, timeZone: string): { first: Day; last: Day } {
  const first = event.allDay ? event.startDate! : dayIn(timeZone, event.startsAt!);
  const last = event.allDay
    ? addDays(event.endDate!, -1)
    : dayIn(timeZone, new Date(new Date(event.endsAt!).getTime() - 1));
  return { first, last: last < first ? first : last };
}

/** Whether an event shows on one of the family's days, without listing the days of a long one. */
export function showsOn(event: CalendarEvent, day: Day, timeZone: string): boolean {
  const { first, last } = spanOf(event, timeZone);
  return first <= day && day <= last;
}

/**
 * The family's days an event shows on. With <code>within</code>, only those from its
 * <code>from</code> up to, not including, its <code>to</code>, so an event that runs for years
 * costs only the days on screen.
 */
export function daysOf(event: CalendarEvent, timeZone: string, within?: { from: Day; to: Day }): Day[] {
  const { first, last } = spanOf(event, timeZone);
  const from = within && within.from > first ? within.from : first;
  const to = within && within.to <= last ? addDays(within.to, -1) : last;
  const days: Day[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

/** When an event happens, as a short label for one of the days it shows on. */
export function whenOn(event: CalendarEvent, day: Day, timeZone: string): string {
  if (event.allDay) {
    return 'All day';
  }
  const starts = dayIn(timeZone, event.startsAt!) === day;
  const ends = dayIn(timeZone, new Date(new Date(event.endsAt!).getTime() - 1)) === day;
  if (starts) {
    return timeText(timeZone, event.startsAt!);
  }
  return ends ? `Until ${timeText(timeZone, event.endsAt!)}` : 'All day';
}

/** A timed event's times, such as "10:30 – 11:15 am", or "11:30 am – 12:15 pm" across noon. */
export function timeRange(event: CalendarEvent, timeZone: string): string {
  const start = timeText(timeZone, event.startsAt!);
  const end = timeText(timeZone, event.endsAt!);
  return start.slice(-2) === end.slice(-2) ? `${start.slice(0, -3)} – ${end}` : `${start} – ${end}`;
}

/**
 * The calendar for the days a screen is showing, and which people's events are filtered out.
 * Google Calendar stays the source of truth; this reads the server's copy of it.
 */
@Injectable({ providedIn: 'root' })
export class CalendarStore {
  private readonly http = inject(HttpClient);
  private readonly family = inject(FamilyStore);
  private familyEpoch = 0;
  private readonly operations = signal<PendingCalendarChange[]>([]);
  private readonly failure = signal<string | null>(null);
  readonly pending = this.operations.asReadonly();
  readonly saveFailure = this.failure.asReadonly();

  dismissFailure(): void { this.failure.set(null); }

  /** The last change that can be taken back, for a few seconds after it saved. */
  private readonly lastChange = signal<{ label: string; target: string | null; undo: () => Observable<unknown> } | null>(null);
  private undoTimer: ReturnType<typeof setTimeout> | undefined;
  /** How long Undo stays on offer after a change saves. */
  static readonly UNDO_MS = 10_000;

  /** What the last change was, while Undo is on offer, and whether it can run yet: a change still settling cannot be changed back. */
  readonly undoable = computed(() => {
    const change = this.lastChange();
    return change ? { label: change.label, ready: !change.target || !this.isPending(change.target) } : null;
  });

  /** Takes back the last change: a deleted event comes back as it was, and a changed one goes back to how it was. */
  undo(): Observable<unknown> {
    const change = this.lastChange();
    this.forgetUndo();
    return change ? change.undo() : of(undefined);
  }

  dismissUndo(): void { this.forgetUndo(); }

  private forgetUndo(): void {
    clearTimeout(this.undoTimer);
    this.lastChange.set(null);
  }

  /**
   * Offers Undo for a change to one event that does not repeat, or to one occurrence: a delete is
   * undone by adding the event again, a change by putting back what the change replaced. A series,
   * its later events or a new series are left to their editors.
   */
  private offerUndo(op: PendingCalendarChange, result: CalendarEvent | void): void {
    const original = op.original;
    this.forgetUndo();
    if (!original || op.kind === 'add' || op.series || op.following || startsSeries(op) || (op.kind === 'remove' && original.recurring)) return;
    const back = requestFor(original, op.zone, op.request);
    // The changed event as accepted, kept so Undo works after it leaves the days on screen.
    const changed = op.kind === 'update' ? (result || undefined) ?? original : undefined;
    const target = changed?.id ?? null;
    const moved = op.kind === 'update' && op.request!.title === original.title && (op.request!.location ?? null) === (original.location ?? null)
      && op.request!.calendarId === original.calendarId && op.request!.description === undefined && op.request!.memberIds === undefined
      && op.request!.private === undefined && op.request!.countdown === undefined && op.request!.remind === undefined;
    this.lastChange.set({
      label: op.kind === 'remove' ? 'Event deleted' : moved ? 'Event moved' : 'Event changed',
      target,
      undo: () => changed ? this.mutate('update', changed.id, { ...back, version: changed.version }, false, crypto.randomUUID(), changed) : this.add(back),
    });
    this.undoTimer = setTimeout(() => this.lastChange.set(null), CalendarStore.UNDO_MS);
  }
  isUncertain(id: string): boolean { return this.operations().some((op) => op.id === id && op.status === 'uncertain'); }
  isPending(id: string, wholeSeries = false): boolean {
    const event = this.current().status === 'ready' ? this.allEvents().find((e) => e.id === id) : undefined;
    return this.operations().some((op) => op.id === event?.creationId || op.original?.id === id
      || op.originals.some((e) => e.id === id)
      || (!!event?.seriesId && event.seriesId === op.original?.seriesId && (op.series || op.following || wholeSeries)));
  }

  private readonly current = signal<CalendarState>({ status: 'idle' });
  private readonly hiddenOwners = signal<ReadonlySet<string>>(new Set());

  private serial = 0;
  private active: number | null = null;
  private queued = false;
  private wanted = 0;
  private readonly accepted = signal<number | null>(null);
  private readonly fetching = signal(false);
  private readonly readFailed = signal(false);
  private readonly acceptedAt = signal<Date | null>(null);

  readonly state = computed<CalendarState>(() => {
    const state = this.current();
    return state.status === 'ready' ? { ...state, events: this.project(state) } : state;
  });
  /** The revision of the last accepted snapshot, never one a notification named. */
  readonly changeNumber = this.accepted.asReadonly();
  readonly refreshing = this.fetching.asReadonly();
  /** A failed background refresh retains the snapshot, but must still offer a visible retry. */
  readonly refreshFailed = this.readFailed.asReadonly();
  /** When the snapshot on screen was read, so a stale screen can say what time it shows. */
  readonly shownAt = this.acceptedAt.asReadonly();

  /** Forget another family's data and invalidate every outstanding response. */
  reset(): void {
    this.familyEpoch++;
    this.forgetUndo();
    this.operations.set([]);
    this.failure.set(null);
    this.serial++;
    this.active = null;
    this.queued = false;
    this.wanted = 0;
    this.accepted.set(null);
    this.fetching.set(false);
    this.readFailed.set(false);
    this.acceptedAt.set(null);
    this.knownCalendars.set([]);
    this.current.set({ status: 'idle' });
    this.hiddenOwners.set(new Set());
  }

  /** Notifications can skip revisions; only a fresh snapshot acknowledges them. */
  changed(changeNumber: number): void {
    if (!Number.isSafeInteger(changeNumber) || changeNumber < 0) return;
    this.wanted = Math.max(this.wanted, changeNumber);
    if (changeNumber <= (this.accepted() ?? -1) || this.active !== null) return;
    this.refresh();
  }

  /** Owners whose events are filtered out: member ids, or FAMILY. */
  readonly hidden = this.hiddenOwners.asReadonly();

  /** The calendars from the last snapshot, so columns, chips and Add event stay put while other days load. */
  private readonly knownCalendars = signal<CalendarSource[]>([]);

  readonly calendars = computed(() => {
    const state = this.current();
    return state.status === 'ready' ? state.calendars : this.knownCalendars();
  });

  /** Every event in range, filtered or not. */
  readonly allEvents = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.events : [];
  });

  /** The events in range that the filter lets through. */
  readonly events = computed(() => {
    const hidden = this.hiddenOwners();
    const members = this.family.members();
    return this.allEvents().filter((event) => ownersOf(event, members).some((owner) => !hidden.has(owner)));
  });

  /** Whether a parent has to connect Google again before the calendar updates. */
  readonly needsReconnect = computed(() => {
    const state = this.current();
    return state.status === 'ready' && state.needsReconnect;
  });

  /** When the server last caught up with Google, from the last snapshot; null without Google, as on the demo. */
  readonly googleSyncedAt = computed(() => {
    const state = this.current();
    return state.status === 'ready' && state.googleSyncedAt ? new Date(state.googleSyncedAt) : null;
  });

  /**
   * Where the days on screen reach past the days the server keeps: the first day kept, when they
   * start before it, and the last, when they end after it. Null when every day on screen is kept,
   * so a screen can say why days look empty rather than claim nothing is planned.
   */
  readonly outsideSync = computed<{ first: Day | null; last: Day | null } | null>(() => {
    const state = this.current();
    if (state.status !== 'ready' || !state.syncedFrom || !state.syncedTo) return null;
    const first = state.from < state.syncedFrom ? state.syncedFrom : null;
    const last = state.to > state.syncedTo ? addDays(state.syncedTo, -1) : null;
    return first || last ? { first, last } : null;
  });

  /** Whether the server keeps a day's events, so an empty day is known to be empty. */
  isSynced(day: Day): boolean {
    return this.unsyncedSide(day) === null;
  }

  /** Which side of the days kept a day falls on, or null when it is kept. */
  unsyncedSide(day: Day): 'back' | 'ahead' | null {
    const state = this.current();
    if (state.status !== 'ready' || !state.syncedFrom || !state.syncedTo) return null;
    return day < state.syncedFrom ? 'back' : day >= state.syncedTo ? 'ahead' : null;
  }

  /** Whether any calendar is the whole family's, so the filter needs a chip for it. */
  readonly hasFamilyCalendar = computed(() => this.calendars().some((calendar) => calendar.memberId === null));

  /** Shows the days from <code>from</code> up to, not including, <code>to</code>. Asking again for the same days does nothing. */
  show(from: Day, to: Day): void {
    // Views call this from effects. Untracked, so a failed read does not make their effect ask again at once.
    untracked(() => {
      const state = this.current();
      if (state.status !== 'idle' && state.status !== 'unavailable' && state.from === from && state.to === to) {
        return;
      }
      this.invalidateRead();
      this.current.set({ status: 'loading', from, to });
      this.fetch(from, to);
    });
  }

  /** Fetches the days on screen again. A failed attempt keeps what is shown. */
  refresh(): void {
    const state = this.current();
    if (state.status === 'idle') return;
    if (this.active !== null) {
      this.queued = true;
      return;
    }
    this.fetch(state.from, state.to, state.status === 'ready');
  }

  /** A confirmed write must not be overwritten by a snapshot started before it. */
  private invalidateRead(): void {
    this.serial++;
    this.active = null;
    this.queued = false;
  }

  /** Each subscription starts one optimistic operation; multiple subscribers share the save. */
  add(request: EventRequest, operationId: string = crypto.randomUUID()): Observable<CalendarEvent> {
    return this.mutate('add', undefined, request, false, operationId) as Observable<CalendarEvent>;
  }

  /** With <code>series</code> true the change is for the whole series; with 'following', for the event and every later one. */
  update(id: string, request: EventRequest, series: SeriesScope = false, operationId: string = crypto.randomUUID()): Observable<CalendarEvent> {
    return this.mutate('update', id, request, series, operationId) as Observable<CalendarEvent>;
  }

  /** <code>version</code> is the version of the event the person chose to delete, when they saw it a while ago. */
  remove(id: string, series: SeriesScope = false, operationId: string = crypto.randomUUID(), version?: string | null): Observable<void> {
    return this.mutate('remove', id, undefined, series, operationId, undefined, version) as Observable<void>;
  }

  /** Check a lost response first; retry the frozen intent, with the same create id if needed. */
  retry(id: string): Observable<CalendarEvent | void> {
    const op = this.operations().find((op) => op.id === id);
    return op ? this.mutate(op.kind, op.original?.id, op.request, op.following ? 'following' : op.series, id) : of(undefined);
  }

  private mutate(kind: PendingCalendarChange['kind'], eventId: string | undefined,
    request: EventRequest | undefined, scope: SeriesScope, operationId: string, known?: CalendarEvent, version?: string | null): Observable<CalendarEvent | void> {
    const series = scope === true;
    const following = scope === 'following';
    return defer(() => {
      const epoch = this.familyEpoch;
      const existing = this.operations().find((op) => op.id === operationId);
      if (existing && (existing.status !== 'uncertain' || existing.kind !== kind)) return throwError(() => new HttpErrorResponse({ status: 409, error: { title: 'This change is still saving.' } }));
      const original = existing?.original ?? this.allEvents().find((e) => e.id === eventId) ?? known;
      const source = existing?.source ?? this.calendars().find((c) => c.id === (request?.calendarId ?? original?.calendarId));
      if (!source || !source.canWrite || (kind !== 'add' && !original)) {
        return throwError(() => new HttpErrorResponse({ status: 400, error: { title: 'This event cannot be changed right now.' } }));
      }
      if (!existing && eventId && this.isPending(eventId, series || following)) {
        return throwError(() => new HttpErrorResponse({ status: 409, error: { title: 'This event is still saving.' } }));
      }
      const op: PendingCalendarChange = existing ?? {
        id: operationId, kind, request, original, series, following, source,
        originals: original ? orElse(this.allEvents().filter((e) => e.id === original.id || (!!original.seriesId && e.seriesId === original.seriesId
          && (series || (following && startOf(e) >= startOf(original))))), [original]) : [],
        zone: this.family.family()?.timeZone ?? 'UTC', status: 'saving',
        seen: request?.version ?? version ?? original?.version ?? null,
      };
      op.status = 'saving';
      this.failure.set(null);
      this.operations.update((ops) => [...ops.filter((p) => p.id !== op.id), op]);
      const send = () => kind === 'add'
        ? this.http.post<CalendarEvent>('/api/calendar/events', { ...op.request, creationId: op.id })
        : kind === 'update'
          // A split makes a new series; its id lets a retry find the one an earlier try made.
          ? this.http.put<CalendarEvent>(`/api/calendar/events/${op.original!.id}`, { ...op.request, version: op.seen ?? undefined, ...(op.following ? { creationId: op.id } : {}) }, { params: scopeParams(op) })
          : this.http.delete<void>(`/api/calendar/events/${op.original!.id}`, { params: { ...scopeParams(op), ...(op.seen ? { version: op.seen } : {}) } });
      const call = existing ? this.reconcile(op).pipe(switchMap((found) => found.resolved ? of(found.event) : send())) : send();
      return call.pipe(timeout(20_000), tap((result) => {
        if (epoch !== this.familyEpoch) return;
        this.invalidateRead();
        op.status = 'settling';
        op.settleAfter = this.serial + 1;
        op.result = result || undefined;
        this.operations.update((ops) => ops.map((p) => p.id === op.id ? { ...op } : p));
        this.offerUndo(op, result);
        if (result) this.current.update((state) => state.status === 'ready'
          ? { ...state, events: [...state.events.filter((e) => e.id !== result.id && e.id !== op.original?.id), result] } : state);
        this.refresh();
      }), catchError((error: unknown) => {
        if (epoch !== this.familyEpoch) return throwError(() => error);
        const http = error as HttpErrorResponse;
        const uncertain = !(error instanceof HttpErrorResponse) || http.status === 0 || http.status >= 500;
        this.operations.update((ops) => uncertain
          ? ops.map((p) => p.id === op.id ? { ...p, status: 'uncertain' } : p)
          : ops.filter((p) => p.id !== op.id));
        if (!uncertain && http.status === 409 && isEvent(http.error)) {
          this.invalidateRead();
          this.current.update((state) => state.status === 'ready'
            ? { ...state, events: [...state.events.filter((e) => e.id !== eventId), http.error as CalendarEvent] } : state);
          this.refresh();
        } else if (!uncertain && http.status === 404) {
          this.invalidateRead();
          this.current.update((state) => state.status === 'ready' ? { ...state, events: state.events.filter((e) => e.id !== eventId) } : state);
          this.refresh();
        }
        this.failure.set(uncertain ? 'A save could not be confirmed. Check it before trying again.' : eventRefusal(http).message);
        return throwError(() => error);
      }));
    }).pipe(shareReplay({ bufferSize: 1, refCount: false }));
  }

  private reconcile(op: PendingCalendarChange): Observable<{ resolved: boolean; event?: CalendarEvent }> {
    const day = op.request?.startDate ?? op.original!.startDate ?? dayIn(op.zone, op.original!.startsAt!);
    // Google gives an event that starts to repeat, or a split series, new ids, so the result is found by content.
    const starts = startsSeries(op) || (op.kind === 'update' && !!op.following);
    return this.http.get<CalendarResponse>('/api/calendar', { params: { from: day, to: addDays(day, 1) } }).pipe(
      timeout(15_000), switchMap((snapshot) => {
        const expected = op.kind === 'remove' ? undefined : op.series && op.original
          ? previewSeries(op.request!, op.source, op.original, op.zone)
          : previewEvent(op.request!, op.source, '', op.zone, op.original);
        // A split series counts down what is left of its rule, so without a new rule only its content is compared.
        const rules = !(op.following && !op.request?.recurrence);
        const matching = snapshot.events.filter((e) => op.kind === 'add' ? e.creationId === op.id
          : e.id === op.original?.id || (op.series && !!op.original?.seriesId && e.seriesId === op.original.seriesId)
            || (starts && e.recurring && sameContent(e, expected!, op.zone, rules)));
        if (op.kind === 'remove') {
          if (!matching.length) return of({ resolved: true });
          const current = matching.find((e) => e.id === op.original!.id) ?? matching[0];
          if (!sameContent(current, op.original!, op.zone)) return throwError(() => new HttpErrorResponse({ status: 409, error: current }));
          return of({ resolved: false });
        }
        const found = matching.find((e) => sameContent(e, expected!, op.zone, rules) && (!starts || e.recurring));
        if (op.kind === 'update' && !found && matching.length) {
          const current = matching.find((e) => e.id === op.original!.id) ?? matching[0];
          if (!sameContent(current, op.original!, op.zone)) return throwError(() => new HttpErrorResponse({ status: 409, error: current }));
        }
        // A known create is never repeated, even if someone changed it after our lost response.
        return of({ resolved: op.kind === 'add' ? matching.length > 0 : !!found, event: op.kind === 'add' ? matching[0] : found });
      }),
    );
  }

  private project(state: Extract<CalendarState, { status: 'ready' }>): CalendarEvent[] {
    if (this.operations().length === 0) return state.events;
    let events = state.events;
    for (const op of this.operations()) {
      const matches = (e: CalendarEvent) => e.id === op.original?.id || op.originals.some((old) => old.id === e.id)
        || (!!op.original?.seriesId && e.seriesId === op.original.seriesId
          && (op.series || (!!op.following && startOf(e) >= startOf(op.original))));
      if (op.kind === 'remove') { events = events.filter((e) => !matches(e)); continue; }
      if (op.kind === 'add') {
        const known = events.filter((e) => e.creationId === op.id || e.id === op.result?.id);
        const previews = previewOccurrences(op.request!, op.source, op.id, op.zone, state.from, state.to);
        const dayOf = (e: CalendarEvent) => e.startDate ?? dayIn(op.zone, e.startsAt!);
        const shown = previews.map((preview) => ({ ...(known.find((e) => dayOf(e) === dayOf(preview)) ?? preview), pending: true }));
        events = [...events.filter((e) => !known.includes(e)), ...shown,
          ...known.filter((e) => !previews.some((p) => dayOf(e) === dayOf(p))).map((e) => ({ ...e, pending: true }))];
      } else if (op.following && parseRule(op.request!.recurrence ?? op.original?.recurrence)) {
        // The event and those after it show as the new series they become, from the event's new day.
        const request = { ...op.request!, recurrence: op.request!.recurrence ?? op.original!.recurrence };
        events = [...events.filter((e) => !matches(e) && e.id !== op.result?.id && !(op.result?.seriesId && e.seriesId === op.result.seriesId)),
          ...previewOccurrences(request, op.source, op.id, op.zone, state.from, state.to).map((e) => ({ ...e, creationId: null }))];
      } else if (startsSeries(op)) {
        // An event that starts to repeat shows as the new series across the loaded days, in place of itself.
        events = [...events.filter((e) => !matches(e) && e.id !== op.result?.id && !(op.result?.seriesId && e.seriesId === op.result.seriesId)),
          ...previewOccurrences(op.request!, op.source, op.id, op.zone, state.from, state.to)];
      } else {
        const loaded = events.filter(matches);
        const originals = loaded.length ? loaded : op.originals;
        events = [...events.filter((e) => !matches(e)), ...originals.map((e) => op.series || op.following
          ? previewSeries(op.request!, op.source, e, op.zone)
          : previewEvent(op.request!, op.source, e.id, op.zone, e))];
      }
    }
    const zone = this.family.family()?.timeZone ?? 'UTC';
    return events.filter((e) => overlaps(e, state.from, state.to, zone)).sort((a, b) =>
      (a.startDate ?? a.startsAt!).localeCompare(b.startDate ?? b.startsAt!) || a.title.localeCompare(b.title));
  }

  /** Shows only <code>owner</code>'s events, of the <code>owners</code> there are. */
  showOnly(owner: string, owners: readonly string[]): void {
    this.hiddenOwners.set(new Set(owners.filter((o) => o !== owner)));
  }

  /** Shows everyone's events again. */
  showAll(): void {
    if (this.hiddenOwners().size) this.hiddenOwners.set(new Set());
  }

  toggle(owner: string): void {
    this.hiddenOwners.update((hidden) => {
      const next = new Set(hidden);
      if (!next.delete(owner)) {
        next.add(owner);
      }
      return next;
    });
  }

  private fetch(from: Day, to: Day, quietly = false): void {
    const serial = ++this.serial;
    this.active = serial;
    this.fetching.set(true);
    this.readFailed.set(false);
    this.http.get<CalendarResponse>('/api/calendar', { params: { from, to } }).pipe(timeout(15_000)).subscribe({
      next: (response) => {
        if (serial !== this.serial) return;
        // Older servers/test fixtures may omit the counter; production responses always include it.
        const revision = response.changeNumber ?? 0;
        if (revision >= (this.accepted() ?? 0)) {
          this.readFailed.set(false);
          this.accepted.set(revision);
          this.acceptedAt.set(new Date());
          this.knownCalendars.set(response.calendars);
          this.operations.update((ops) => ops.filter((op) => op.status !== 'settling' || serial < op.settleAfter!));
          this.current.set({ status: 'ready', from, to, ...response, changeNumber: revision });
        }
        this.finishRead(serial, revision < this.wanted);
      },
      error: () => {
        if (serial !== this.serial) return;
        this.readFailed.set(true);
        if (!quietly) this.current.set({ status: 'unavailable', from, to });
        // Do not spin on an unavailable server. The connection or recovery timer will retry.
        this.finishRead(serial, false);
      },
    });
  }

  private finishRead(serial: number, behind: boolean): void {
    if (serial !== this.serial) return;
    this.active = null;
    this.fetching.set(false);
    const again = this.queued || behind;
    this.queued = false;
    if (again) this.refresh();
  }
}

function sameContent(a: CalendarEvent, b: CalendarEvent, zone: string, rules = true): boolean {
  return a.title === b.title && a.location === b.location && a.calendarId === b.calendarId && a.allDay === b.allDay
    && (a.description ?? null) === (b.description ?? null) && !!a.private === !!b.private && !!a.countdown === !!b.countdown && (a.remind ?? 0) === (b.remind ?? 0) && sameMembers(others(a), others(b)) && (!rules || sameRule(a.recurrence, b.recurrence, zone))
    && (a.allDay ? a.startDate === b.startDate && a.endDate === b.endDate
      : Date.parse(a.startsAt!) === Date.parse(b.startsAt!) && Date.parse(a.endsAt!) === Date.parse(b.endsAt!));
}

/**
 * What puts an event back as it was. Notes, people, privacy, countdown and reminder go back only when <code>changed</code>
 * changed them, so notes kept as HTML are never rewritten.
 */
/** The list, or with nothing in it the fallback: an Undo's event may no longer be in the days on screen. */
function orElse<T>(list: T[], fallback: T[]): T[] {
  return list.length ? list : fallback;
}

function requestFor(event: CalendarEvent, zone: string, changed?: EventRequest): EventRequest {
  const clock = (instant: string) => {
    const minutes = minutesIn(zone, instant);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`;
  };
  return {
    calendarId: event.calendarId,
    title: event.title,
    location: event.location,
    allDay: event.allDay,
    startDate: event.allDay ? event.startDate! : dayIn(zone, event.startsAt!),
    startTime: event.allDay ? null : clock(event.startsAt!),
    endDate: event.allDay ? event.endDate! : dayIn(zone, event.endsAt!),
    endTime: event.allDay ? null : clock(event.endsAt!),
    ...(!changed || changed.description !== undefined ? { description: event.description ?? '' } : {}),
    ...(!changed || changed.memberIds !== undefined ? { memberIds: others(event) } : {}),
    ...(!changed || changed.private !== undefined ? { private: !!event.private } : {}),
    ...(!changed || changed.countdown !== undefined ? { countdown: !!event.countdown } : {}),
    ...(!changed || changed.remind !== undefined ? { remind: event.remind ?? REMIND_PHONE } : {}),
  };
}

/** The members an event is for besides its calendar's owner. */
function others(event: CalendarEvent): string[] {
  return (event.memberIds ?? []).filter((id) => id !== event.memberId);
}

/** Two repeat rules mean the same, though one may end on a day and the other at an instant, or list its parts in another order. */
function sameRule(a: string | null | undefined, b: string | null | undefined, zone: string): boolean {
  const [first, second] = [parseRule(a, zone), parseRule(b, zone)];
  if (!first || !second) return !first && !second && (a ?? null) === (b ?? null);
  const parts = (rule: RepeatRule) => JSON.stringify({ ...rule, byDay: [...rule.byDay].sort(), byMonthDay: [...rule.byMonthDay].sort(), byMonth: [...rule.byMonth].sort() });
  return parts(first) === parts(second);
}

/** A change that makes an event that does not repeat yet the first of a series. */
function startsSeries(op: PendingCalendarChange): boolean {
  return op.kind === 'update' && !op.series && !op.original?.recurring && !!op.request?.recurrence;
}

function scopeParams(op: PendingCalendarChange): Record<string, string> {
  return op.series ? { series: 'true' } : op.following ? { following: 'true' } : {};
}

/** When an event starts, comparable across all-day and timed events. */
function startOf(event: CalendarEvent): string {
  return event.startDate ?? event.startsAt!;
}

/** Which events of a series a change or delete is for: only the one (false), all (true), or it and every later one. */
export type SeriesScope = boolean | 'following';

/** A 409 for a change carries Google's version of the event; one for a lost connection carries a problem. */
function isEvent(body: unknown): body is CalendarEvent {
  return typeof body === 'object' && body !== null && 'calendarId' in body && 'title' in body;
}

/**
 * Why a change to an event was refused, said for people. When the event changed in Google
 * first, <code>changed</code> is Google's version, which the screen shows instead.
 */
export function eventRefusal(error: HttpErrorResponse): { message: string; changed: CalendarEvent | null } {
  if (error.status === 409 && isEvent(error.error)) {
    return {
      message: 'Someone changed this event first. This is their version now.',
      changed: error.error,
    };
  }
  if (error.status === 404) {
    return { message: 'This event was deleted in Google Calendar.', changed: null };
  }
  if (error.status === 400) {
    return { message: refusalMessage(error, "This event can't be saved."), changed: null };
  }
  const title = typeof error.error?.title === 'string' ? error.error.title : null;
  if (title && (error.status === 409 || error.status === 503)) {
    return { message: title, changed: null };
  }
  return { message: "Can't save right now. Try again in a moment.", changed: null };
}


