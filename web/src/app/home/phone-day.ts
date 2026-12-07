import { Component, ElementRef, computed, effect, inject, input, output, viewChild } from '@angular/core';
import { CalendarStore, daysOf } from '../core/calendar';
import { Clock } from '../core/clock';
import { Day, addDays, dayIn, formatDay, startOfWeek } from '../core/days';
import { FamilyStore } from '../core/family';
import { CalendarFilter } from '../shared/calendar-filter';
import { AgendaList } from './agenda-list';
import { CountdownStrip } from '../shared/countdown-strip';
import { slideOnChange } from '../shared/slide-on';

/** The phone's day: a strip of the week to move around it, the people, then the day's agenda. */
@Component({
  selector: 'app-phone-day',
  imports: [AgendaList, CalendarFilter, CountdownStrip],
  template: `
    @if (strip(); as strip) {
      <div class="strip" role="group" aria-label="Days this week">
        @for (cell of strip; track cell.day) {
          <button type="button" [attr.aria-pressed]="cell.day === focus()" [class.is-today]="cell.isToday" [attr.aria-label]="cell.label" (click)="pick.emit(cell.day)">
            <span class="dow">{{ cell.dow }}</span>
            <span class="num">{{ cell.num }}</span>
            <span class="dot" [class.busy]="cell.busy" aria-hidden="true"></span>
          </button>
        }
      </div>
    }
    <!-- People and countdowns share one row, so the day's events start higher. -->
    <div class="people">
      <app-calendar-filter class="compact" [avatars]="true" />
      <app-countdown-strip layout="phone" />
    </div>
    <section #agenda [attr.aria-label]="name()">
      <app-agenda-list [day]="focus()" (inspect)="inspect.emit($event)" (add)="add.emit()" />
    </section>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
    }

    .people {
      display: flex;
      align-items: center;
      gap: var(--space-5);
      min-width: 0;
    }

    /* A big family's avatars scroll, leaving the countdowns room when there are any. */
    .people app-calendar-filter {
      flex: 0 1 auto;
      min-width: 0;
    }

    .people:has(app-countdown-strip li) app-calendar-filter {
      max-width: calc(100% - 120px);
    }

    .people app-countdown-strip {
      flex: 1;
      min-width: 0;
    }

    .strip {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: var(--space-1);
    }

    .strip button {
      min-height: 64px;
      padding: var(--space-3) 0;
      box-sizing: border-box;
      border: 0;
      border-radius: var(--radius-md);
      background: transparent;
      color: var(--ink);
      font: inherit;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-1);
      cursor: pointer;
    }

    .dow {
      font-size: var(--text-xs);
      font-weight: 700;
      color: var(--faint);
    }

    .num {
      font-variant-numeric: tabular-nums;
      font-family: var(--font-display);
      font-size: var(--text-xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
    }

    .is-today .dow,
    .is-today .num {
      color: var(--now-text);
    }

    .strip button[aria-pressed='true'] {
      border: var(--today-num-border);
      background: var(--today-num);
      color: var(--on-today-num);
    }

    .strip button[aria-pressed='true'] .dow,
    .strip button[aria-pressed='true'] .num {
      color: var(--on-today-num);
    }

    .dot {
      width: 5px;
      height: 5px;
      border-radius: var(--radius-xs);
    }

    .dot.busy {
      background: var(--faint);
    }

    [aria-pressed='true'] .dot.busy {
      background: var(--on-today-num);
    }

    section {
      padding-bottom: var(--space-7);
    }
  `,
})
export class PhoneDay {
  private readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);

  readonly focus = input.required<Day>();
  readonly pick = output<Day>();
  readonly inspect = output<string>();
  readonly add = output<void>();

  protected readonly name = computed(() => formatDay(this.focus(), { weekday: 'long', month: 'long', day: 'numeric' }));

  private readonly start = computed(() => {
    const family = this.family.family();
    return family ? startOfWeek(this.focus(), family.weekStartsOn) : null;
  });

  private readonly lastDayToday = computed(() => {
    const family = this.family.family();
    const start = this.start();
    return !!family && !!start && this.focus() === addDays(start, 6) && this.focus() === dayIn(family.timeZone, this.clock.now());
  });

  protected readonly strip = computed(() => {
    const family = this.family.family();
    const start = this.start();
    if (!family || !start) {
      return null;
    }
    const today = dayIn(family.timeZone, this.clock.now());
    const week = { from: start, to: addDays(start, 7) };
    const busy = new Set(this.calendar.events().flatMap((event) => daysOf(event, family.timeZone, week)));
    return Array.from({ length: 7 }, (_, i) => {
      const day = addDays(start, i);
      return {
        day,
        dow: formatDay(day, { weekday: 'narrow' }),
        num: Number(day.slice(8)),
        label: formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' }),
        isToday: day === today,
        busy: busy.has(day),
      };
    });
  });

  private readonly agenda = viewChild<ElementRef<HTMLElement>>('agenda');

  constructor() {
    // Another day's list slides in from the side of the day picked; the week's strip stays put.
    slideOnChange(() => this.focus(), () => this.agenda()?.nativeElement);
    // The whole week, so the strip can mark busy days and moving within it needs no read. On the
    // week's last day, today, the day after it too, so a finished evening can still look at tomorrow.
    effect(() => {
      const start = this.start();
      if (start) {
        this.calendar.show(start, addDays(start, this.lastDayToday() ? 8 : 7));
      }
    });
  }
}
