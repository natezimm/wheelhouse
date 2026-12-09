import { WeatherStore } from '../core/weather';
import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { CalendarEvent, CalendarStore, colorOf, namesOf, peopleOf, showsOn, spanOf } from '../core/calendar';
import { Clock } from '../core/clock';
import { Day, EVENING_MINUTES, addDays, clockText, dayIn, formatDay, minutesIn, timeIn } from '../core/days';
import { FamilyStore } from '../core/family';
import { AvatarFace } from '../shared/avatar-face';
import { Icon } from '../shared/icon';

/** Events that ended longer ago than this fold away on today, behind "N earlier events". */
const EARLIER_THAN_MS = 60 * 60_000;

/** How many of tomorrow's events a finished evening shows. */
const TOMORROW_ROWS = 3;

/**
 * One day's events on the phone: all-day ones first, then timed ones in order with their start
 * and end on the left. On today a coral line marks now, and long-finished events fold away.
 */
@Component({
  selector: 'app-agenda-list',
  imports: [Icon, AvatarFace],
  template: `
    @if (agenda(); as agenda) {
      @if (agenda.allDay.length) {
        <div class="all-day">
          <span class="label">All day</span>
          @for (event of agenda.allDay; track event.id) {
            <button
              type="button"
              class="bar"
              [style.--member]="event.color"
              [class.calendar-pending]="event.pending"
              [attr.aria-busy]="event.pending"
              (click)="inspect.emit(event.id)"
            >
              <span class="mark" role="img" [attr.aria-label]="event.who"><app-avatar-face [initial]="event.initial" [avatar]="event.avatar" /></span>
              <span class="title">{{ event.title }}</span>
            </button>
          }
        </div>
      }
      @if (agenda.earlier > 0 && !showEarlier()) {
        <button type="button" class="earlier" (click)="showEarlier.set(true)">
          <app-icon name="chevron-up" />
          {{ agenda.earlier === 1 ? '1 earlier event' : agenda.earlier + ' earlier events' }}
        </button>
      }
      <ul>
        @for (row of agenda.rows; track row.id) {
          @if (row.now) {
            <li class="now" [attr.aria-label]="'Now, ' + row.start">
              <span class="time">{{ row.start }}</span>
              <span class="line" aria-hidden="true"></span>
            </li>
          } @else if (!row.folded || showEarlier()) {
            <li class="event" [style.--member]="row.color" [class.calendar-pending]="row.pending" [attr.aria-busy]="row.pending">
              <span class="when">
                <span class="start">{{ row.start }}</span>
                <span class="end">{{ row.end }}</span>
              </span>
              <button type="button" (click)="inspect.emit(row.id)">
                <span class="title">{{ row.title }}</span>
                <span class="meta">
                  <span class="mark" role="img" [attr.aria-label]="row.who"><app-avatar-face [initial]="row.initial" [avatar]="row.avatar" /></span>
                  <span class="detail">{{ row.detail }}</span>
                </span>
              </button>
            </li>
          }
        }
      </ul>
      @if (agenda.tomorrow; as tomorrow) {
        <section class="tomorrow" aria-labelledby="agenda-tomorrow">
          <h2 id="agenda-tomorrow" class="label">{{ tomorrow.heading }}</h2>
          <ul>
            @for (row of tomorrow.rows; track row.id) {
              <li class="event" [style.--member]="row.color" [class.calendar-pending]="row.pending" [attr.aria-busy]="row.pending">
                <span class="when">
                  <span class="start">{{ row.start }}</span>
                  <span class="end">{{ row.end }}</span>
                </span>
                <button type="button" (click)="inspect.emit(row.id)">
                  <span class="title">{{ row.title }}</span>
                  <span class="meta">
                    <span class="mark" role="img" [attr.aria-label]="row.who"><app-avatar-face [initial]="row.initial" [avatar]="row.avatar" /></span>
                    <span class="detail">{{ row.detail }}</span>
                  </span>
                </button>
              </li>
            }
          </ul>
        </section>
      }
      @if (agenda.empty) {
        <div class="empty">
          <span class="icon" aria-hidden="true">
            <app-icon name="calendar-empty" size="xl" />
          </span>
          <h2>{{ agenda.unsynced ? 'Not synced this far ' + agenda.unsynced : 'Nothing planned for ' + agenda.name }}</h2>
          <p>{{ agenda.empty }}</p>
          @if (canAdd()) {
            <button type="button" class="add" (click)="add.emit()">
              <app-icon name="plus" />
              Add event
            </button>
          }
        </div>
      }
    } @else if (calendar.state().status === 'loading') {
      <p class="sr-only" role="status">Loading the day…</p>
      <ul class="placeholders" aria-hidden="true">
        @for (height of [64, 88, 64]; track $index) {
          <li>
            <span class="skeleton stub"></span>
            <span class="skeleton block" [style.height.px]="height"></span>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }

    .all-day {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      padding-bottom: var(--space-2);
    }

    .label {
      font-size: var(--text-xs);
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
    }

    button {
      color: var(--ink);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }

    .bar {
      min-height: 44px;
      padding: 0 var(--space-7) 0 var(--space-4);
      border: 0;
      border-radius: min(12px, calc(var(--event-radius) + 2px));
      background: var(--member-bg);
      box-shadow: var(--bar-outline);
      border: var(--event-border);
      color: var(--event-ink);
      display: flex;
      align-items: center;
      gap: var(--space-5);
      font-size: var(--text-lg);
      font-weight: 600;
    }

    .mark {
      flex-shrink: 0;
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      box-sizing: border-box;
      color: var(--on-avatar);
      font-size: var(--text-sm);
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .event .mark {
      width: 22px;
      height: 22px;
      font-size: var(--text-xs);
    }

    .earlier {
      align-self: flex-start;
      min-height: 44px;
      padding: 0 var(--space-2);
      border: 0;
      background: transparent;
      color: var(--notice-ink);
      font-size: var(--text-base);
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }

    .event {
      display: flex;
      gap: var(--space-4);
    }

    /* Wide enough for "12:45 pm" on one line in every look's type. */
    .when {
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      width: 70px;
      white-space: nowrap;
      padding-top: var(--space-6);
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .start {
      font-size: var(--text-base);
      font-weight: 700;
    }

    .end {
      font-size: var(--text-sm);
      font-weight: 500;
      color: var(--muted);
    }

    .event button {
      flex: 1;
      min-width: 0;
      min-height: 44px;
      padding: var(--space-5) var(--space-7);
      border: 0;
      border-radius: min(14px, calc(var(--event-radius) + 4px));
      background: var(--member-bg);
      box-shadow: var(--event-outline);
      border: var(--event-border);
      color: var(--event-ink);
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
    }

    .title {
      min-width: 0;
      font-size: var(--text-lg);
      font-weight: 600;
      line-height: 1.25;
      overflow-wrap: anywhere;
    }

    .meta {
      display: flex;
      align-items: center;
      gap: var(--space-4);
      min-width: 0;
      font-size: var(--text-md);
      font-weight: 500;
      color: var(--event-quiet);
    }

    .detail {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .now {
      height: 22px;
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    .now .time {
      width: 70px;
      flex-shrink: 0;
      font-size: var(--text-sm);
      font-weight: 700;
      color: var(--now-text);
    }

    .line {
      position: relative;
      flex: 1;
      height: 2px;
      background: var(--now);
      /* As on the hour grid: a theme whose now color is pale outlines it so it reads on its ground. */
      box-shadow: 0 0 0 1px var(--now-edge);
    }

    .line::before {
      content: '';
      position: absolute;
      left: -5px;
      top: -4px;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--now);
      box-shadow: 0 0 0 1px var(--now-edge);
    }

    .empty {
      padding: var(--space-11) var(--space-6) var(--space-6);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-6);
      text-align: center;
    }

    .icon {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      background: var(--surface);
      color: var(--muted);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .empty h2 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-3xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
    }

    .empty p {
      max-width: 300px;
      margin: 0;
      font-size: var(--text-base);
      line-height: 1.45;
      color: var(--muted);
    }

    .empty .add {
      margin-top: var(--space-3);
      height: 48px;
      padding: 0 var(--space-9) 0 var(--space-8);
      border: var(--primary-border);
      border-radius: var(--pill);
      background: var(--primary);
      box-shadow: var(--primary-shadow);
      color: var(--on-primary);
      font-size: var(--text-lg);
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    /* Late on a finished day, a look at tomorrow's first events. */
    .tomorrow {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      margin-top: var(--space-6);
    }

    .tomorrow h2 {
      margin: 0;
    }

    /* While the day loads, faint rows shaped like its events (styles.css .skeleton). */
    .placeholders {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }

    .placeholders li {
      display: flex;
      gap: var(--space-4);
    }

    .placeholders .stub {
      flex-shrink: 0;
      width: 44px;
      height: 12px;
      margin: var(--space-7) var(--space-9) 0 0;
      border-radius: var(--pill);
    }

    .placeholders .block {
      flex: 1;
      border-radius: var(--radius-md);
    }
  `,
})
export class AgendaList {
  protected readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);
  private readonly weather = inject(WeatherStore);

  readonly day = input.required<Day>();

  /** An event was tapped to see its details; carries its id. */
  readonly inspect = output<string>();

  /** Add event was tapped on an empty day. */
  readonly add = output<void>();

  protected readonly canAdd = computed(() => this.calendar.calendars().some((calendar) => calendar.canWrite));

  /** Whether the folded early events have been opened; another day starts folded again. */
  protected readonly showEarlier = linkedSignal({ source: this.day, computation: () => false });

  protected readonly agenda = computed(() => {
    const family = this.family.family();
    const day = this.day();
    // A day still loading, or that failed to load, is never shown as an empty day.
    if (!family || this.calendar.state().status !== 'ready') {
      return null;
    }
    const zone = family.timeZone;
    const now = this.clock.now();
    const isToday = day === dayIn(zone, now);

    const events = this.calendar.events().filter((event) => showsOn(event, day, zone));
    const describe = (event: CalendarEvent) => {
      const member = peopleOf(event, family.members)[0];
      return {
        id: event.id,
        title: event.title,
        pending: !!event.pending,
        color: colorOf(event, family.members),
        who: namesOf(event, family.members),
        initial: member?.initial ?? 'F',
        avatar: member?.avatar ?? null,
      };
    };

    // A timed event that runs all through this day reads as all-day here.
    const spans = (event: CalendarEvent) => {
      const { first, last } = spanOf(event, zone);
      return !event.allDay && first !== day && last !== day;
    };
    const allDay = events.filter((event) => event.allDay || spans(event)).map(describe);

    type Row = ReturnType<typeof describe> & { start: string; end: string; detail: string; folded: boolean; now: boolean };
    const rows: Row[] = [];
    let earlier = 0;
    let nowPlaced = !isToday;
    for (const event of events.filter((event) => !event.allDay && !spans(event))) {
      const ends = new Date(event.endsAt!).getTime();
      if (!nowPlaced && new Date(event.startsAt!).getTime() > now.getTime()) {
        rows.push(this.nowRow(zone, now));
        nowPlaced = true;
      }
      const folded = isToday && ends < now.getTime() - EARLIER_THAN_MS;
      earlier += folded ? 1 : 0;
      const startsToday = spanOf(event, zone).first === day;
      const shown = describe(event);
      rows.push({
        ...shown,
        start: startsToday ? short(timeIn(zone, event.startsAt!)) : 'Until',
        end: short(timeIn(zone, event.endsAt!)),
        // Weather that matters for an outdoor event follows its place: "Riverside Park · 70% rain".
        detail: [shown.who, event.location, this.weather.noteFor(event, zone)?.text].filter(Boolean).join(' · '),
        folded,
        now: false,
      });
    }
    if (!nowPlaced) {
      rows.push(this.nowRow(zone, now));
    }

    // Once today's timed events are over in the evening, a look at tomorrow's first few.
    const evening = isToday && minutesIn(zone, now) >= EVENING_MINUTES;
    const finished = !events.some((event) => !event.allDay && Date.parse(event.endsAt!) > now.getTime());
    const tomorrow = evening && finished ? this.tomorrow(addDays(day, 1), zone, describe) : null;

    return {
      allDay,
      rows,
      earlier,
      tomorrow,
      // Why the day is empty, and how sure that is.
      empty:
        events.length > 0
          ? null
          : !this.calendar.isSynced(day)
            ? 'Wheelhouse keeps a little over a year ahead and three months back. Google Calendar has the rest.'
            : this.calendar.refreshFailed()
            ? 'This is from the last good refresh, so try again to be sure.'
            : this.calendar.hidden().size > 0
              ? 'Nothing on the calendars shown. Tap a name above to show more.'
              : 'No events on anyone’s calendar.',
      name: formatDay(day, { weekday: 'long' }),
      unsynced: events.length > 0 ? null : this.calendar.unsyncedSide(day),
    };
  });

  /** Tomorrow's first three events, all-day ones first, as rows beside today's. */
  private tomorrow(day: Day, zone: string, describe: (event: CalendarEvent) => { id: string; title: string; pending: boolean; color: string; who: string; initial: string; avatar: string | null }) {
    const events = this.calendar.events().filter((event) => showsOn(event, day, zone));
    if (events.length === 0) return null;
    const ordered = [...events.filter((e) => e.allDay || spanOf(e, zone).first !== day), ...events.filter((e) => !e.allDay && spanOf(e, zone).first === day)];
    const rows = ordered.slice(0, TOMORROW_ROWS).map((event) => {
      const shown = describe(event);
      const timed = !event.allDay && spanOf(event, zone).first === day;
      return {
        ...shown,
        start: timed ? short(timeIn(zone, event.startsAt!)) : 'All day',
        end: timed ? short(timeIn(zone, event.endsAt!)) : '',
        detail: [shown.who, event.location].filter(Boolean).join(' · '),
      };
    });
    const more = events.length - rows.length;
    return { heading: `Tomorrow, ${formatDay(day, { weekday: 'long' })}${more > 0 ? ` · ${more} more` : ''}`, rows };
  }

  private nowRow(zone: string, now: Date) {
    return { id: 'now', title: '', pending: false, color: '', who: '', initial: '', avatar: null, start: short(timeIn(zone, now)), end: '', detail: '', folded: false, now: true };
  }
}

/** A time for the column beside an event, written as everywhere else: "4:30 pm", "5 pm". */
function short(time: string): string {
  return clockText(time);
}
