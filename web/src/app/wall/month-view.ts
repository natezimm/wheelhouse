import { Component, ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { CalendarStore, colorOf, daysOf, peopleOf } from '../core/calendar';
import { compactTime, endsBefore, monthWeek } from '../core/calendar-grid';
import { Clock } from '../core/clock';
import { Day, addDays, addMonths, dayIn, formatDay, startOfMonth, startOfWeek, timeIn } from '../core/days';
import { FamilyStore } from '../core/family';
import { AvatarFace } from '../shared/avatar-face';
import { slideOnChange } from '../shared/slide-on';

/** How each layout sizes a week's row: the date, a row of bars, and a line of a day's events. */
const LAYOUTS = {
  wall: { head: 44, bar: 32, line: 26, more: 20, foot: 6, fallbackLines: 4 },
  desktop: { head: 34, bar: 26, line: 22, more: 17, foot: 4, fallbackLines: 4 },
};

/**
 * The month filling the card, in as many week rows as it needs. All-day and long events are
 * bars across their days; timed events are a line each with the owner's dot, a short time and
 * the title, as many as fit, then "+N more". Each day is one button that opens it in Day, so
 * every target is a whole day, however busy. Used by the wall and by a desktop window.
 */
@Component({
  selector: 'app-month-view',
  imports: [AvatarFace],
  host: { '[class]': 'layout()' },
  template: `
    @if (month(); as month) {
      <div class="dows" aria-hidden="true">
        @for (dow of month.dows; track $index) {
          <span>{{ dow }}</span>
        }
      </div>
      <div class="weeks" #weeks [style.--weeks]="month.weeks.length">
        @for (week of month.weeks; track week.start) {
          <div class="week" [style.grid-template-rows]="week.rows">
            @for (cell of week.cells; track cell.day) {
              <button
                type="button"
                class="cell"
                [style.grid-column]="cell.column"
                [class.outside]="!cell.inMonth"
                [class.is-today]="cell.isToday"
                [class.past]="cell.isPast"
                [attr.aria-label]="cell.label"
                (click)="opened.emit(cell.day)"
              ></button>
              <span class="num" [style.grid-column]="cell.column" [class.outside]="!cell.inMonth" [class.is-today]="cell.isToday" [class.past]="cell.isPast" aria-hidden="true">{{ cell.num }}</span>
              <span class="lines" [attr.data-day]="cell.day" [style.grid-column]="cell.column" [style.grid-row]="cell.row" aria-hidden="true">
                @for (line of cell.lines; track line.key) {
                  <span class="line" [style.--member]="line.color" [class.calendar-pending]="line.pending" [class.past]="line.past">
                    <span class="dot"></span>
                    <span class="time">{{ line.time }}</span>
                    <span class="title">{{ line.title }}</span>
                  </span>
                }
                @if (cell.more > 0) {
                  <span class="more">+{{ cell.more }} more</span>
                }
                @if (loading() && cell.inMonth) {
                  @for (width of shapes[cell.num % shapes.length]; track $index) {
                    <span class="skeleton shape" [style.width.%]="width"></span>
                  }
                }
              </span>
            }
            @for (bar of week.bars; track bar.key) {
              <span
                class="bar"
                aria-hidden="true"
                [style.grid-column]="bar.column"
                [style.grid-row]="bar.row"
                [style.--member]="bar.color"
                [class.before]="bar.before"
                [class.after]="bar.after"
                [class.calendar-pending]="bar.pending"
                [class.past]="bar.past"
              >
                <span class="mark"><app-avatar-face [initial]="bar.initial" [avatar]="bar.avatar" /></span>
                <span class="title">{{ bar.title }}</span>
              </span>
            }
          </div>
        }
      </div>
      @if (note(); as note) {
        @if (note.waiting) {
          <p class="sr-only" role="status">{{ note.text }}</p>
        } @else {
          <p class="note" role="status">{{ note.text }}@if (note.detail) {<span class="detail">{{ note.detail }}</span>}</p>
        }
      }
    }
  `,
  styles: `
    :host {
      position: relative;
      display: flex;
      flex-direction: column;
      min-height: 0;
      --head: 44px;
      --bar: 32px;
      --line: 26px;
      --more: 20px;
    }

    :host(.desktop) {
      --head: 34px;
      --bar: 26px;
      --line: 22px;
      --more: 17px;
    }

    .dows {
      flex-shrink: 0;
      height: 44px;
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      border-bottom: var(--head-rule);
    }

    :host(.desktop) .dows {
      height: 36px;
    }

    .dows span {
      display: flex;
      align-items: center;
      padding: 0 var(--space-7);
      font-size: var(--text-md);
      font-weight: 700;
      letter-spacing: 0.08em;
      color: var(--faint);
    }

    :host(.desktop) .dows span {
      padding: 0 var(--space-6);
      font-size: var(--text-xs);
    }

    /* While the month loads, or when it could not, empty days would read as an empty month. */
    .note {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      margin: 0;
      padding: var(--space-7) var(--space-9);
      border-radius: var(--radius-md);
      background: var(--surface);
      box-shadow: var(--card-shadow);
      font-family: var(--font-display);
      font-size: var(--text-4xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      color: var(--muted);
      white-space: nowrap;
      pointer-events: none;
      z-index: 2;
    }

    :host(.desktop) .note {
      font-size: var(--text-2xl);
    }

    .note .detail {
      display: block;
      margin-top: var(--space-2);
      font-family: var(--font-body);
      font-size: var(--text-lg);
      font-weight: 500;
      font-variation-settings: normal;
      color: var(--faint);
    }

    :host(.desktop) .note .detail {
      font-size: var(--text-md);
    }

    /* While the month loads, faint event lines in its days (styles.css .skeleton). */
    .shape {
      flex-shrink: 0;
      height: calc(var(--line) - 10px);
      margin: var(--space-2) 0;
      border-radius: var(--pill);
    }

    .weeks {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-rows: repeat(var(--weeks), minmax(0, 1fr));
    }

    .week {
      position: relative;
      min-height: 0;
      overflow: hidden;
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      border-bottom: 1px solid var(--rule);
    }

    .week:last-child {
      border-bottom: 0;
    }

    /* The day's button lies under everything else in its column, which lets taps through to it. */
    .cell {
      grid-row: 1 / -1;
      margin: 0;
      padding: 0;
      border: 0;
      background: var(--surface);
      cursor: pointer;
    }

    .cell:not(:nth-child(1)) {
      border-left: 1px solid var(--rule);
    }

    .cell.outside {
      background: var(--month-outside);
    }

    /* Days already gone step back, so the month reads from today on. */
    /* Days outside the month keep their own ground, so their faint numbers stay readable. */
    .cell.past:not(.outside) {
      background-image: linear-gradient(var(--past-day), var(--past-day));
    }

    .num.past:not(.outside) {
      color: var(--muted);
    }

    .line.past,
    .bar.past {
      filter: var(--past-filter);
    }

    .cell.is-today {
      background: var(--today-tint);
    }

    .num,
    .lines,
    .bar {
      pointer-events: none;
    }

    .num {
      font-variant-numeric: tabular-nums;
      grid-row: 1;
      align-self: center;
      justify-self: start;
      margin-left: var(--space-5);
      padding-left: var(--space-3);
      font-family: var(--font-display);
      font-size: var(--text-2xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
    }

    :host(.desktop) .num {
      margin-left: var(--space-3);
      font-size: var(--text-lg);
    }

    .num.outside {
      color: var(--faint);
    }

    .num.is-today {
      box-sizing: border-box;
      width: 36px;
      height: 36px;
      padding: 0;
      border: var(--today-num-border);
      border-radius: var(--today-num-radius);
      background: var(--today-num);
      color: var(--on-today-num);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    :host(.desktop) .num.is-today {
      width: 28px;
      height: 28px;
    }

    .lines {
      min-width: 0;
      min-height: 0;
      padding: var(--space-2) var(--space-5) 0 var(--space-6);
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      overflow: hidden;
    }

    :host(.desktop) .lines {
      padding: var(--space-1) var(--space-4) 0 var(--space-5);
    }

    .line {
      flex-shrink: 0;
      min-width: 0;
      height: calc(var(--line) - 2px);
      display: flex;
      align-items: center;
      gap: var(--space-4);
      font-size: var(--text-base);
      white-space: nowrap;
    }

    :host(.desktop) .line {
      gap: var(--space-3);
      font-size: var(--text-sm);
    }

    .dot {
      flex-shrink: 0;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--member-text);
    }

    :host(.desktop) .dot {
      width: 7px;
      height: 7px;
    }

    .time {
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      font-weight: 700;
      color: var(--quiet);
    }

    .title {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .line .title {
      font-weight: 600;
    }

    /* "+N more" takes a shorter line than an event, so a day keeps one more event when it can. */
    .more {
      flex-shrink: 0;
      height: calc(var(--more) - 2px);
      display: flex;
      align-items: center;
      padding-left: var(--space-7);
      font-size: var(--text-md);
      font-weight: 700;
      color: var(--notice-ink);
    }

    :host(.desktop) .more {
      padding-left: var(--space-6);
      font-size: var(--text-xs);
    }

    .bar {
      min-width: 0;
      height: calc(var(--bar) - 4px);
      margin: 0 var(--space-3);
      box-sizing: border-box;
      padding: 0 var(--space-5) 0 var(--space-2);
      border-radius: var(--event-radius-small);
      background: var(--member-bg);
      box-shadow: var(--bar-outline);
      border: var(--event-border);
      color: var(--event-ink);
      display: flex;
      align-items: center;
      gap: var(--space-4);
      font-size: var(--text-base);
      font-weight: 600;
    }

    :host(.desktop) .bar {
      margin: 0 var(--space-2);
      padding: 0 var(--space-4) 0 var(--space-2);
      gap: var(--space-3);
      font-size: var(--text-sm);
    }

    /* A bar that runs on into the week before or after is squared off on that side. */
    /* It keeps its margin, so it never runs into the card's rounded edge. */
    .bar.before {
      border-top-left-radius: 0;
      border-bottom-left-radius: 0;
    }

    .bar.after {
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }

    .mark {
      flex-shrink: 0;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      box-sizing: border-box;
      color: var(--on-avatar);
      font-size: var(--text-2xs);
      font-weight: 700;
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
  `,
})
export class MonthView {
  protected readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);

  /** The current minute, so what has finished updates as the minute turns rather than every second. */
  private readonly minute = computed(() => Math.floor(this.clock.now().getTime() / 60_000));

  /** A day in the month to show; null shows this month. */
  readonly focus = input<Day | null>(null);

  /** The wall's rows are taller and its type larger than a desktop window's. */
  readonly layout = input<'wall' | 'desktop'>('wall');

  /** A day was tapped. */
  readonly opened = output<Day>();

  /** Said over the days while the month loads or when it could not. */
  /** True while the month's read is still going, when its days show faint lines instead of events. */
  protected readonly loading = computed(() => this.note()?.waiting === true);

  /** Widths of a day's loading lines, by its date, so the month looks lived in rather than striped. */
  protected readonly shapes: readonly (readonly number[])[] = [[], [78], [64, 86], [90], [], [70, 52], [84], []];

  protected readonly note = computed(() => {
    const status = this.calendar.state().status;
    return status === 'loading' ? { text: 'Loading the month…', waiting: true } : status === 'unavailable' ? { text: "Couldn't load the month", waiting: false, detail: 'Trying again on its own' } : null;
  });

  private readonly weeksElement = viewChild<ElementRef<HTMLElement>>('weeks');
  private readonly height = signal(0);

  private readonly today = computed(() => {
    const family = this.family.family();
    return family ? dayIn(family.timeZone, this.clock.now()) : null;
  });

  /** The month's first day, and the whole weeks that show it. */
  private readonly grid = computed(() => {
    const family = this.family.family();
    const day = this.focus() ?? this.today();
    if (!family || !day) {
      return null;
    }
    const first = startOfMonth(day);
    const start = startOfWeek(first, family.weekStartsOn);
    const next = addMonths(first, 1);
    let end = start;
    while (end < next) {
      end = addDays(end, 7);
    }
    return { family, first, start, end };
  });

  protected readonly month = computed(() => {
    const grid = this.grid();
    if (!grid) {
      return null;
    }
    const { family, first, start, end } = grid;
    const zone = family.timeZone;
    const layout = LAYOUTS[this.layout()];
    const events = this.calendar.events();
    const weekCount = Math.round((Date.parse(end) - Date.parse(start)) / (7 * 86_400_000));

    // How many lines fit in a row under its bars, from the height the weeks have on screen.
    const rowHeight = this.height() / weekCount;
    const space = (lanes: number) => rowHeight - layout.head - lanes * layout.bar - layout.foot;
    const room = (lanes: number) => (rowHeight > 0 ? Math.floor(space(lanes) / layout.line) : layout.fallbackLines - lanes);
    const roomBesideMore = (lanes: number) =>
      rowHeight > 0 ? Math.floor((space(lanes) - layout.more) / layout.line) : layout.fallbackLines - lanes - 1;

    // Every event a day holds, for the day's name read aloud.
    const counts = new Map<Day, number>();
    for (const event of events) {
      for (const day of daysOf(event, zone, { from: start, to: end })) {
        counts.set(day, (counts.get(day) ?? 0) + 1);
      }
    }
    const now = new Date(this.minute() * 60_000);
    const describe = (event: (typeof events)[number]) => {
      const member = peopleOf(event, family.members)[0];
      return {
        title: event.title,
        color: colorOf(event, family.members),
        initial: member?.initial ?? 'F',
        avatar: member?.avatar ?? null,
        pending: !!event.pending,
        past: !event.pending && endsBefore(event, this.today(), zone, now),
      };
    };

    const weeks = [];
    for (let weekStart = start; weekStart < end; weekStart = addDays(weekStart, 7)) {
      const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
      const row = monthWeek(events, days, zone, room, 2, roomBesideMore);
      weeks.push({
        start: weekStart,
        rows: `var(--head)${' var(--bar)'.repeat(row.lanes)} minmax(0, 1fr)`,
        bars: row.bars.map((bar) => ({
          ...describe(bar.event),
          key: `${bar.event.id}@${weekStart}`,
          column: `${bar.first + 1} / span ${bar.span}`,
          row: `${bar.lane + 2}`,
          before: bar.continuesBefore,
          after: bar.continuesAfter,
        })),
        cells: row.days.map((cell, i) => {
          const count = counts.get(cell.day) ?? 0;
          return {
            day: cell.day,
            column: `${i + 1}`,
            row: `${cell.lanes + 2} / -1`,
            num: Number(cell.day.slice(8)),
            inMonth: cell.day.slice(0, 7) === first.slice(0, 7),
            isToday: cell.day === this.today(),
            isPast: cell.day < (this.today() ?? ''),
            label: `${formatDay(cell.day, { weekday: 'long', month: 'long', day: 'numeric' })}, ${count === 0 ? 'no events' : count === 1 ? '1 event' : `${count} events`}`,
            lines: cell.segments.map((segment) => ({
              ...describe(segment.event),
              key: segment.event.id,
              time: segment.continuesBefore ? `→${compactTime(timeIn(zone, segment.event.endsAt!))}` : compactTime(timeIn(zone, segment.event.startsAt!)),
            })),
            more: cell.more,
          };
        }),
      });
    }

    return {
      dows: weeks[0].cells.map((cell) => formatDay(cell.day, { weekday: 'short' }).toUpperCase()),
      weeks,
    };
  });

  constructor() {
    // A later or earlier month slides in from that side.
    slideOnChange(() => this.focus()?.slice(0, 7), () => this.weeksElement()?.nativeElement);
    effect(() => {
      const grid = this.grid();
      if (grid) {
        this.calendar.show(grid.start, grid.end);
      }
    });

    // Follow the height the weeks have, so each day shows as many lines as fit.
    effect((onCleanup) => {
      const weeks = this.weeksElement()?.nativeElement;
      if (!weeks || typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(() => this.height.set(weeks.clientHeight));
      observer.observe(weeks);
      onCleanup(() => observer.disconnect());
    });
  }
}
