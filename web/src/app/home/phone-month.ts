import { Component, ElementRef, computed, effect, inject, input, output, viewChild } from '@angular/core';
import { CalendarStore, FAMILY, FAMILY_COLOR, daysOf, ownersOf } from '../core/calendar';
import { Clock } from '../core/clock';
import { Day, addDays, addMonths, dayIn, formatDay, startOfMonth, startOfWeek } from '../core/days';
import { FamilyStore } from '../core/family';
import { CalendarFilter } from '../shared/calendar-filter';
import { CompactAgenda } from './compact-agenda';
import { slideOnChange } from '../shared/slide-on';

/** The phone's month: a dot for each person busy on a day, and the chosen day's agenda below. */
@Component({
  selector: 'app-phone-month',
  imports: [CompactAgenda, CalendarFilter],
  template: `
    @if (calendar.state().status === 'loading') {
      <p class="sr-only" role="status">Loading the month…</p>
    }
    <app-calendar-filter class="compact" />
    @if (month(); as month) {
      <section #month class="month" [attr.aria-label]="month.title">
        <div class="dows" aria-hidden="true">
          @for (dow of month.dows; track $index) {
            <span>{{ dow }}</span>
          }
        </div>
        <div class="grid">
          @for (cell of month.cells; track cell.day) {
            <button
              type="button"
              [class.outside]="!cell.inMonth"
              [class.is-today]="cell.isToday"
              [attr.aria-pressed]="cell.day === focus()"
              [attr.aria-label]="cell.label"
              (click)="pick.emit(cell.day)"
            >
              <span class="num">{{ cell.num }}</span>
              <span class="dots" aria-hidden="true">
                @for (color of cell.colors; track $index) {
                  <span [style.--member]="color"></span>
                }
              </span>
            </button>
          }
        </div>
      </section>

      <section class="agenda" aria-labelledby="agenda">
        <div class="heading">
          <h2 id="agenda">{{ month.heading }}</h2>
          <button type="button" class="open" (click)="openDay.emit(focus())">Open day</button>
        </div>
        <app-compact-agenda [day]="focus()" (inspect)="inspect.emit($event)" />
      </section>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
    }

    .month {
      padding: var(--space-6) var(--space-5);
      border: var(--card-border);
      border-radius: var(--radius-lg);
      background: var(--surface);
      box-shadow: var(--card-shadow-small);
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
    }

    .dows,
    .grid {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
    }

    .dows span {
      text-align: center;
      font-size: var(--text-xs);
      font-weight: 700;
      letter-spacing: 0.06em;
      line-height: 18px;
      color: var(--faint);
    }

    .grid {
      row-gap: var(--space-1);
    }

    .grid button {
      height: 48px;
      padding: 0;
      border: 0;
      background: none;
      color: var(--ink);
      font: 600 var(--text-base) var(--font-body);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-2);
      cursor: pointer;
    }

    .num {
      font-variant-numeric: tabular-nums;
      box-sizing: border-box;
      width: 32px;
      height: 32px;
      border-radius: var(--today-num-radius);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .outside {
      color: var(--faint);
      font-weight: 400;
    }

    .grid button[aria-pressed='true'] .num {
      box-shadow: inset 0 0 0 2px var(--ink);
    }

    .is-today .num {
      border: var(--today-num-border);
      background: var(--today-num);
      color: var(--on-today-num);
    }

    .dots {
      display: flex;
      gap: var(--space-2);
      height: 5px;
    }

    .dots span {
      width: 5px;
      height: 5px;
      border-radius: var(--radius-xs);
      background: var(--member-text);
    }

    .agenda {
      padding-bottom: var(--space-7);
    }

    .agenda {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .heading {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
      padding: 0 var(--space-1);
    }

    /* Wraps rather than cutting the date off on a narrow phone. */
    h2 {
      min-width: 0;
      margin: 0;
      font-size: var(--text-lg);
      font-weight: 700;
      line-height: 1.3;
    }

    .open {
      flex-shrink: 0;
      min-height: 44px;
      padding: 0 var(--space-1) 0 var(--space-6);
      border: 0;
      background: none;
      color: var(--accent);
      font: 700 var(--text-base) var(--font-body);
      cursor: pointer;
    }
  `,
})
export class PhoneMonth {
  protected readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);

  readonly focus = input.required<Day>();
  readonly pick = output<Day>();
  readonly openDay = output<Day>();
  readonly inspect = output<string>();

  /** The weeks the month covers, whole, from the family's first day of the week. */
  private readonly grid = computed(() => {
    const family = this.family.family();
    if (!family) {
      return null;
    }
    const first = startOfMonth(this.focus());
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
    const today = dayIn(family.timeZone, this.clock.now());

    const ownersByDay = new Map<Day, Set<string>>();
    for (const event of this.calendar.events()) {
      const days = daysOf(event, family.timeZone, { from: start, to: end });
      for (const day of days) {
        const owners = ownersByDay.get(day) ?? new Set<string>();
        ownersOf(event, family.members).forEach((owner) => owners.add(owner));
        ownersByDay.set(day, owners);
      }
    }
    // Dots keep the same order on every day: the members' own order, then the family's.
    const owners = [
      ...family.members.map((member) => ({ owner: member.id, color: member.color })),
      { owner: FAMILY, color: FAMILY_COLOR },
    ];

    const cells = [];
    for (let day = start; day < end; day = addDays(day, 1)) {
      cells.push({
        day,
        num: Number(day.slice(8)),
        inMonth: day.slice(0, 7) === first.slice(0, 7),
        isToday: day === today,
        label: formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' }),
        // At most three dots fit under a date.
        colors: owners
          .filter(({ owner }) => ownersByDay.get(day)?.has(owner))
          .map(({ color }) => color)
          .slice(0, 3),
      });
    }

    const named = formatDay(this.focus(), { weekday: 'long', month: 'long', day: 'numeric' });
    return {
      title: formatDay(first, { month: 'long', year: 'numeric' }),
      dows: cells.slice(0, 7).map((cell) => formatDay(cell.day, { weekday: 'narrow' })),
      cells,
      heading: this.focus() === today ? `Today · ${named}` : named,
    };
  });

  private readonly monthElement = viewChild<ElementRef<HTMLElement>>('month');

  constructor() {
    // A later or earlier month slides in from that side.
    slideOnChange(() => this.focus().slice(0, 7), () => this.monthElement()?.nativeElement);
    effect(() => {
      const grid = this.grid();
      if (grid) {
        this.calendar.show(grid.start, grid.end);
      }
    });
  }
}
