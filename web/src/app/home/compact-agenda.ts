import { Component, computed, inject, input, output } from '@angular/core';
import { CalendarStore, colorOf, namesOf, peopleOf, showsOn, spanOf } from '../core/calendar';
import { inAllDayLane } from '../core/calendar-grid';
import { Day, dayIn, timeText } from '../core/days';
import { FamilyStore } from '../core/family';
import { AvatarFace } from '../shared/avatar-face';

const SHAPES: readonly (readonly number[])[] = [[100, 72], [86], [100], [64, 100], [92]];

/**
 * A day's events as one tinted row each, for the phone's week and month: the start time (or
 * "All day" in the owner's color), the owner's initial, and the title. Compact enough to scan
 * a week at a glance; the Day view keeps the full cards.
 */
@Component({
  selector: 'app-compact-agenda',
  imports: [AvatarFace],
  template: `
    @if (rows(); as rows) {
      @for (row of rows; track row.id) {
        <button
          type="button"
          [style.--member]="row.color"
          [class.all-day]="row.allDay"
          [class.calendar-pending]="row.pending"
          [attr.aria-busy]="row.pending"
          [attr.aria-label]="row.label"
          (click)="inspect.emit(row.id)"
        >
          <span class="time">{{ row.time }}</span>
          <span class="mark" aria-hidden="true"><app-avatar-face [initial]="row.initial" [avatar]="row.avatar" /></span>
          <span class="title">{{ row.title }}</span>
        </button>
      } @empty {
        <p class="empty">{{ calendar.isSynced(day()) ? 'Nothing planned' : 'Not synced this far' }}</p>
      }
    } @else if (calendar.state().status === 'loading') {
      @for (width of shapes(); track $index) {
        <span class="skeleton shape" aria-hidden="true" [style.width.%]="width"></span>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
    }

    /* While the days load, faint rows where events usually are (styles.css .skeleton). */
    .shape {
      height: 44px;
      border-radius: var(--radius-md);
    }

    button {
      min-height: 44px;
      padding: 0 var(--space-6);
      border: 0;
      border-radius: min(12px, calc(var(--event-radius) + 2px));
      background: var(--member-chip-bg);
      color: var(--ink);
      font: inherit;
      text-align: left;
      display: flex;
      align-items: center;
      gap: var(--space-4);
      cursor: pointer;
    }

    .time {
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      width: 62px;
      white-space: nowrap;
      font-size: var(--text-sm);
      font-weight: 700;
      color: var(--chip-quiet);
    }

    .all-day .time {
      color: var(--member-chip-text);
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
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .title {
      flex: 1;
      min-width: 0;
      font-size: var(--text-base);
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .empty {
      margin: 0;
      padding: var(--space-2) var(--space-2) var(--space-1);
      font-size: var(--text-base);
      color: var(--muted);
    }
  `,
})
export class CompactAgenda {
  protected readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);

  readonly day = input.required<Day>();

  /** An event was tapped to see its details; carries its id. */
  readonly inspect = output<string>();

  /** Widths of the day's loading rows, varied by its date so a week of them does not look striped. */
  protected readonly shapes = computed(() => SHAPES[Number(this.day().slice(8)) % SHAPES.length]);

  /** All-day events first, then timed ones by start. Null while the days are loading or failed. */
  protected readonly rows = computed(() => {
    const family = this.family.family();
    const day = this.day();
    if (!family || this.calendar.state().status !== 'ready') {
      return null;
    }
    const zone = family.timeZone;
    const events = this.calendar.events().filter((event) => showsOn(event, day, zone));
    // A timed event that runs all through this day reads as all-day here, as on the Day agenda.
    const allDay = (event: (typeof events)[number]) => {
      const { first, last } = spanOf(event, zone);
      return inAllDayLane(event) || (first !== day && last !== day);
    };
    const ordered = [...events.filter(allDay), ...events.filter((event) => !allDay(event))];
    return ordered.map((event) => {
      const member = peopleOf(event, family.members)[0];
      const whole = allDay(event);
      const startsToday = !whole && dayIn(zone, event.startsAt!) === day;
      const time = whole ? 'All day' : startsToday ? timeText(zone, event.startsAt!) : 'Until';
      return {
        id: event.id,
        title: event.title,
        color: colorOf(event, family.members),
        initial: member?.initial ?? 'F',
        avatar: member?.avatar ?? null,
        pending: !!event.pending,
        allDay: whole,
        time,
        label: `${event.title}, ${whole ? 'all day' : startsToday ? timeText(zone, event.startsAt!) : `until ${timeText(zone, event.endsAt!)}`}, ${namesOf(event, family.members)}${event.pending ? ', saving' : ''}`,
      };
    });
  });
}
