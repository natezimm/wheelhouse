import { Component, ElementRef, computed, effect, inject, input, output, viewChild } from '@angular/core';
import { CalendarEvent, CalendarStore, colorOf, namesOf, peopleOf } from '../core/calendar';
import { dayBars, endsBefore, timedSegments } from '../core/calendar-grid';
import { Clock } from '../core/clock';
import { Day, addDays, dayIn, formatDay, timeIn } from '../core/days';
import { weekStart } from '../core/calendar-period';
import { FamilyStore } from '../core/family';
import { slideOnChange } from '../shared/slide-on';
import { GridColumn, GridNote, GridSlot, HourGrid } from './hour-grid';
import { AvatarFace } from '../shared/avatar-face';
import { DayForecast } from '../shared/day-forecast';

export type { GridSlot } from './hour-grid';

/**
 * The week on a shared hour grid: seven aligned day columns, all-day and long events as bars
 * above them, timed events placed by their real start and length, side by side where they
 * overlap, and the now line on today. Used by the wall and by a desktop window.
 */
@Component({
  selector: 'app-week-view',
  imports: [AvatarFace, DayForecast, HourGrid],
  host: { '[class]': 'layout()' },
  template: `
    @if (week(); as week) {
      <div class="heads">
        <span></span>
        @for (day of week.days; track day.day) {
          <button type="button" class="head" [class.today]="day.isToday" [class.past]="day.isPast" [attr.aria-label]="'Open ' + day.name" (click)="openDay.emit(day.day)">
            <span class="date">
              <span class="dow">{{ day.dow }}</span>
              <span class="num">{{ day.num }}</span>
            </span>
            <app-day-forecast [day]="day.day" />
          </button>
        }
      </div>

      <div class="all-day">
        <span class="label">All day</span>
        <div class="bars" [style.--rows]="week.rows">
          @for (bar of week.bars; track bar.key) {
            <button
              type="button"
              class="bar"
              [style.grid-column]="bar.column"
              [style.grid-row]="bar.row"
              [style.--member]="bar.color"
              [class.before]="bar.before"
              [class.after]="bar.after"
              [class.selected]="bar.id === selected()"
              [class.calendar-pending]="bar.pending"
              [class.past]="bar.past"
              [attr.aria-busy]="bar.pending"
              [attr.aria-label]="bar.label"
              (click)="inspect.emit(bar.id)"
            >
              <span class="mark" aria-hidden="true"><app-avatar-face [initial]="bar.initial" [avatar]="bar.avatar" /></span>
              <span class="title">{{ bar.title }}</span>
            </button>
          }
          @for (more of week.barsMore; track more.day) {
            <button type="button" class="bar-more" [style.grid-column]="more.column" [style.grid-row]="week.rows" [attr.aria-label]="more.label" (click)="openDay.emit(more.day)">
              +{{ more.count }} more
            </button>
          }
        </div>
      </div>

      <app-hour-grid
        [columns]="columns()"
        [layout]="layout()"
        [anchor]="start() ?? ''"
        [selected]="selected()"
        [canAdd]="canAdd()"
        [note]="note()"
        (inspect)="inspect.emit($event)"
        (moreOpened)="openDay.emit($event.column.day)"
        (create)="create.emit($event)"
      />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      --gutter: 76px;
    }

    :host(.desktop) {
      --gutter: 62px;
    }

    .heads,
    .all-day {
      flex-shrink: 0;
      display: grid;
      grid-template-columns: var(--gutter) minmax(0, 1fr);
      border-bottom: 1px solid var(--rule);
    }

    .heads {
      height: 58px;
      border-bottom: var(--head-rule);
      grid-template-columns: var(--gutter) repeat(7, minmax(0, 1fr));
    }

    :host(.desktop) .heads {
      height: 50px;
    }

    .head {
      min-width: 0;
      padding: 0 var(--space-7);
      border: 0;
      border-left: 1px solid var(--rule);
      background: transparent;
      color: var(--ink);
      font: inherit;
      display: flex;
      align-items: center;
      gap: var(--space-5);
      cursor: pointer;
    }

    :host(.desktop) .head {
      padding: 0 var(--space-5);
      gap: var(--space-4);
    }

    .date {
      display: flex;
      align-items: center;
      gap: inherit;
      white-space: nowrap;
    }

    .head.today {
      background: var(--today-head);
    }

    /* Inside the ring, which the calendar's rounded card would otherwise cut off at the top. */
    .head:focus-visible {
      outline-offset: -3px;
    }

    .head app-day-forecast {
      margin-left: auto;
    }

    :host(.desktop) .head app-day-forecast {
      font-size: var(--text-xs);
      --forecast-icon: 18px;
    }

    .dow {
      font-size: var(--text-md);
      font-weight: 700;
      letter-spacing: 0.08em;
      color: var(--faint);
    }

    /* Days already gone step back, so the week reads from today on. */
    .head.past {
      background: var(--past-day);
    }

    .head.past .num {
      color: var(--muted);
    }

    .bar.past:not(.selected) {
      filter: var(--past-filter);
    }

    .today .dow {
      color: var(--today-dow);
    }

    .num {
      font-variant-numeric: tabular-nums;
      font-family: var(--font-display);
      font-size: var(--text-4xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      line-height: 1;
    }

    .today .num {
      box-sizing: border-box;
      width: 40px;
      height: 40px;
      border: var(--today-num-border);
      border-radius: var(--today-num-radius);
      background: var(--today-num);
      color: var(--on-today-num);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    :host(.desktop) .dow {
      font-size: var(--text-xs);
    }

    :host(.desktop) .num {
      font-size: var(--text-2xl);
    }

    :host(.desktop) .today .num {
      width: 32px;
      height: 32px;
    }

    /* A desktop window measures its own width, so a tablet's narrower days can lay their headings out anew. */
    :host(.desktop) {
      container: week / inline-size;
    }

    /* Days under about 150 px (a tablet, a small window) have no room for the forecast beside the date:
       the weekday and date take the first line and the forecast sits under them. */
    @container week (max-width: 1111px) {
      :host(.desktop) .heads {
        height: var(--space-13);
      }

      :host(.desktop) .head {
        padding: 0 var(--space-2);
        flex-wrap: wrap;
        justify-content: center;
        align-content: center;
        row-gap: var(--space-2);
      }

      :host(.desktop) .head app-day-forecast {
        margin-left: 0;
        flex-basis: 100%;
        justify-content: center;
      }
    }

    /* Under about 100 px a day keeps the high and leaves the low out. */
    @container week (max-width: 761px) {
      :host(.desktop) .head app-day-forecast {
        --forecast-low: none;
      }
    }

    .all-day {
      padding: var(--space-5) 0;
    }

    :host(.desktop) .all-day {
      padding: var(--space-4) 0;
    }

    .label {
      padding: var(--space-5) var(--space-6) 0 0;
      text-align: right;
      font-size: var(--text-sm);
      font-weight: 700;
      color: var(--faint);
    }

    :host(.desktop) .label {
      padding: var(--space-4) var(--space-5) 0 0;
      font-size: var(--text-xs);
    }

    .bars {
      --bar: 48px;
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      grid-template-rows: repeat(var(--rows), var(--bar));
      row-gap: var(--space-4);
    }

    :host(.desktop) .bars {
      --bar: 30px;
      row-gap: var(--space-2);
    }

    .bar,
    .bar-more {
      min-width: 0;
      margin: 0 var(--space-2);
      border: 0;
      border-radius: var(--event-radius);
      font: inherit;
      cursor: pointer;
      display: flex;
      align-items: center;
      position: relative;
    }

    /* On the wall a bar's hit area takes half the gap on each side, so it is 56 px tall. */
    .bar::after,
    .bar-more::after {
      content: '';
      position: absolute;
      inset: -4px 0;
    }

    :host(.desktop) .bar::after,
    :host(.desktop) .bar-more::after {
      inset: 0;
    }

    .bar {
      box-sizing: border-box;
      padding: 0 var(--space-6) 0 var(--space-4);
      gap: var(--space-4);
      background: var(--member-bg);
      box-shadow: var(--bar-outline);
      border: var(--event-border);
      color: var(--event-ink);
      font-size: var(--text-base);
      font-weight: 600;
      text-align: left;
    }

    /* A bar that runs on past the week is squared off on that side. */
    .bar.before {
      margin-left: 0;
      border-top-left-radius: 0;
      border-bottom-left-radius: 0;
    }

    .bar.after {
      margin-right: 0;
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }

    .bar-more {
      padding: 0 var(--space-5);
      background: transparent;
      color: var(--quiet);
      font-size: var(--text-md);
      font-weight: 700;
    }

    :host(.desktop) .bar {
      margin: 0 var(--space-2);
      padding: 0 var(--space-5) 0 var(--space-3);
      gap: var(--space-3);
      border-radius: var(--event-radius-small);
      font-size: var(--text-sm);
    }

    .title {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .mark {
      flex-shrink: 0;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      box-sizing: border-box;
      color: var(--on-avatar);
      font-size: var(--text-xs);
      font-weight: 700;
      line-height: 1;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    :host(.desktop) .mark {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      font-size: var(--text-2xs);
    }

    .bar.selected {
      outline: 3px solid var(--ink);
      outline-offset: 1px;
      z-index: 1;
    }

    app-hour-grid {
      flex: 1;
    }
  `,
})
export class WeekView {
  protected readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);

  /** The current minute, so what has finished updates as the minute turns rather than every second. */
  private readonly minute = computed(() => Math.floor(this.clock.now().getTime() / 60_000));

  /** A day in the week to show; null shows this week. */
  readonly focus = input<Day | null>(null);

  /** The wall fits the day's hours on screen; a desktop window scrolls them. */
  readonly layout = input<'wall' | 'desktop'>('wall');

  /** The wall's week starts today, since a family looks ahead; a desktop window keeps the family's weekdays. */
  readonly rolling = input(false);

  /** The event whose details are open, outlined so it can be found on the grid. */
  readonly selected = input<string | null>(null);

  /** Whether tapping an empty half hour starts a new event there. */
  readonly canAdd = input(false);

  /** An event was tapped to see its details; carries its id. */
  readonly inspect = output<string>();

  /** A day's heading or a "+N" was tapped, to see the whole day. */
  readonly openDay = output<Day>();

  /** An empty half hour was tapped, to add an event there. */
  readonly create = output<GridSlot>();

  private readonly grid = viewChild(HourGrid);

  private readonly settings = this.family.family;

  private readonly today = computed(() => {
    const family = this.settings();
    return family ? dayIn(family.timeZone, this.clock.now()) : null;
  });

  protected readonly start = computed(() => {
    const family = this.settings();
    const day = this.focus() ?? this.today();
    const today = this.today();
    return family && day && today ? weekStart(day, today, family.weekStartsOn, this.rolling()) : null;
  });

  private readonly days = computed(() => {
    const start = this.start();
    return start ? Array.from({ length: 7 }, (_, i) => addDays(start, i)) : [];
  });

  /** A grid column for each day, with its timed events. */
  protected readonly columns = computed<GridColumn[]>(() => {
    const family = this.settings();
    if (!family) {
      return [];
    }
    const segments = timedSegments(this.calendar.events(), this.days(), family.timeZone);
    return this.days().map((day) => ({
      key: day,
      day,
      name: formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' }),
      segments: segments.get(day) ?? [],
    }));
  });

  /** Over the grid while the week loads, or when it could not: an empty grid would read as an empty week. */
  protected readonly note = computed<GridNote | null>(() => {
    const status = this.calendar.state().status;
    return status === 'loading' ? { text: 'Loading the week…', waiting: true } : status === 'unavailable' ? { text: "Couldn't load the week", detail: 'Trying again on its own' } : null;
  });

  protected readonly week = computed(() => {
    const family = this.settings();
    const days = this.days();
    if (!family || days.length === 0) {
      return null;
    }
    const zone = family.timeZone;
    const writable = new Set(this.calendar.calendars().filter((c) => c.canWrite).map((c) => c.id));

    const allDay = dayBars(this.calendar.events(), days, zone);
    const rows = Math.max(1, allDay.lanes) + (allDay.hidden.some((n) => n > 0) ? 1 : 0);
    const bars = allDay.bars.map((bar) => {
      const event = bar.event;
      const member = peopleOf(event, family.members)[0];
      const readOnly = !writable.has(event.calendarId) || !!event.hidden;
      return {
        id: event.id,
        title: event.title,
        color: colorOf(event, family.members),
        initial: member?.initial ?? 'F',
        avatar: member?.avatar ?? null,
        pending: !!event.pending,
        key: event.id,
        column: `${bar.first + 1} / span ${bar.span}`,
        row: `${bar.lane + 1}`,
        before: bar.continuesBefore,
        after: bar.continuesAfter,
        past: !event.pending && endsBefore(event, this.today(), zone, new Date(this.minute() * 60_000)),
        label: `${event.title}, ${spanLabel(event, zone)}, ${namesOf(event, family.members)}${readOnly ? ', read only' : ''}${event.pending ? ', saving' : ''}`,
      };
    });
    const barsMore = allDay.hidden
      .map((count, i) => ({ count, day: days[i], column: `${i + 1}`, label: `${count} more all-day ${count === 1 ? 'event' : 'events'} on ${formatDay(days[i], { weekday: 'long' })}` }))
      .filter((more) => more.count > 0);

    return {
      rows,
      bars,
      barsMore,
      days: days.map((day) => ({
        day,
        name: formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' }),
        dow: formatDay(day, { weekday: 'short' }).toUpperCase(),
        num: Number(day.slice(8)),
        isToday: day === this.today(),
        isPast: day < (this.today() ?? ''),
      })),
    };
  });

  private readonly host: HTMLElement = inject(ElementRef).nativeElement;

  constructor() {
    // A later or earlier week slides in from that side.
    slideOnChange(() => this.start(), () => this.host.querySelector<HTMLElement>('app-hour-grid'));
    effect(() => {
      const start = this.start();
      if (start) {
        this.calendar.show(start, addDays(start, 7));
      }
    });
  }

  /** Scrolls the grid back to the current hour, as when it opens. */
  scrollToNow(): void {
    this.grid()?.scrollToNow();
  }
}

/** The days an all-day or long event covers, for its name read aloud. */
export function spanLabel(event: CalendarEvent, timeZone: string): string {
  if (!event.allDay) {
    return `${formatDay(dayIn(timeZone, event.startsAt!), { weekday: 'long' })} ${timeIn(timeZone, event.startsAt!)} to ${formatDay(dayIn(timeZone, event.endsAt!), { weekday: 'long' })} ${timeIn(timeZone, event.endsAt!)}`;
  }
  const last = addDays(event.endDate!, -1);
  const from = formatDay(event.startDate!, { weekday: 'long', month: 'long', day: 'numeric' });
  return last === event.startDate ? `all day ${from}` : `all day ${from} to ${formatDay(last, { weekday: 'long', month: 'long', day: 'numeric' })}`;
}
