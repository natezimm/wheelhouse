import { Component, ElementRef, computed, effect, inject, input, output, viewChild } from '@angular/core';
import { CalendarEvent, CalendarStore, FAMILY_COLOR, colorOf, namesOf, peopleOf, spanOf, timeRange } from '../core/calendar';
import { formatDay, timeIn, timeText } from '../core/days';
import { FamilyStore } from '../core/family';
import { remindText } from '../core/event-draft';
import { notesText } from '../core/notes';
import { describeRule } from '../core/repeat-rule';
import { ModalFocus } from './modal-focus';
import { AvatarFace } from './avatar-face';
import { Icon } from './icon';
import { WeatherIcon } from './weather-icon';
import { WeatherStore } from '../core/weather';
import { TravelStore, leaveByText } from '../core/travel';

/**
 * What an event is, before anyone changes it: whose it is, when, where, whether it repeats and
 * which calendar holds it, then Edit and Delete. A drawer from the right over the calendar on
 * the wall and a desktop, a sheet from the bottom on a phone. An event from a calendar that
 * cannot be changed shows the same details and says why it has no Edit.
 */
@Component({
  selector: 'app-event-details',
  imports: [Icon, AvatarFace, ModalFocus, WeatherIcon],
  host: { '[class]': 'layout()', '(keydown.escape)': 'closed.emit()' },
  template: `
    @if (shown(); as event) {
      <button type="button" class="scrim" tabindex="-1" aria-label="Close details" (click)="closed.emit()"></button>
      <section class="panel" appModalFocus tabindex="-1" role="dialog" aria-modal="true" [attr.aria-label]="event.title" [style.--member]="event.color">
        @if (layout() === 'phone') {
          <span class="grip" aria-hidden="true"></span>
        }
        <div class="owner">
          <span class="who">
            <span class="faces" aria-hidden="true">
              @for (face of event.faces; track face.key) {
                <span class="mark" [style.--member]="face.color"><app-avatar-face [initial]="face.initial" [avatar]="face.avatar" /></span>
              }
            </span>
            {{ event.who }}
          </span>
          <button #close type="button" class="close" aria-label="Close" (click)="closed.emit()">
            <app-icon name="close" size="lg" />
          </button>
        </div>
        <div class="hero">
          <span class="day">{{ event.day }}</span>
          <h2>{{ event.title }}</h2>
          <span class="when">{{ event.when }}</span>
        </div>
        <ul class="facts">
          @if (event.location) {
            <li>
              <app-icon name="place" size="lg" />
              <span>{{ event.location }}</span>
            </li>
          }
          @if (event.weather; as weather) {
            <li class="weather">
              <app-weather-icon [icon]="weather.icon" />
              <span>{{ weather.text }}</span>
            </li>
          }
          @if (event.travel; as travel) {
            <li class="travel">
              <app-icon name="car" size="lg" />
              <span>{{ travel }}</span>
            </li>
          }
          <li>
            <app-icon name="repeat" size="lg" />
            <span>{{ event.repeats }}</span>
          </li>
          <!-- A calendar named for the person already at the top would only say their name twice. -->
          @if (event.calendar !== event.who) {
            <li>
              <app-icon name="calendar" size="lg" />
              <span>{{ event.calendar }}</span>
            </li>
          }
          @if (event.private) {
            <li>
              <app-icon name="lock" size="lg" />
              <span>{{ event.hidden ? 'Private event' : 'Private · wall displays show it as busy' }}</span>
            </li>
          }
          @if (event.countdown) {
            <li>
              <app-icon name="hourglass" size="lg" />
              <span>Counted down on the wall</span>
            </li>
          }
          @if (event.reminder) {
            <li>
              <app-icon name="bell" size="lg" />
              <span>{{ event.reminder }}</span>
            </li>
          }
          @if (event.notes) {
            <li class="notes">
              <app-icon name="notes" size="lg" />
              <span>{{ event.notes }}</span>
            </li>
          }
        </ul>
        <div class="actions">
          @if (event.hidden) {
            <p class="note">Only a parent can see or change a private event, from their phone.</p>
          } @else {
            @if (event.faraway) {
              <p class="note">Wheelhouse keeps three months back and a year ahead, so change this event in Google Calendar.</p>
            } @else if (!event.canWrite) {
              <p class="note">This event comes from the {{ event.calendar }} calendar, which Wheelhouse can show but not change.</p>
            } @else if (event.saving) {
              <p class="note" role="status">{{ event.saving }}</p>
            }
            @if (event.canWrite || canAdd()) {
              <div class="buttons">
                @if (event.canWrite) {
                  <button type="button" class="edit" [disabled]="event.busy" (click)="edit.emit(event.source)">Edit event</button>
                }
                <!-- A copy goes in a calendar that takes new events, so even a read-only event can be copied. -->
                @if (canAdd()) {
                  <button type="button" class="duplicate" [class.alone]="!event.canWrite" (click)="duplicate.emit(event.source)">Duplicate</button>
                }
                @if (event.canWrite) {
                  <button type="button" class="delete" [disabled]="event.busy" (click)="remove.emit(event.source)">Delete</button>
                }
              </div>
            }
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      z-index: 3;
      /* Its panel slides in from the right edge, or up from the bottom on a phone (styles.css, Motion). */
      --panel-motion: motion-drawer;
    }

    :host(.phone) {
      position: fixed;
      z-index: 20;
      --panel-motion: motion-sheet;
    }

    .scrim {
      position: absolute;
      inset: 0;
      width: 100%;
      border: 0;
      background: var(--scrim);
      cursor: pointer;
    }

    :host(.phone) .scrim {
      background: var(--scrim-strong);
    }

    .panel {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 560px;
      max-width: 100%;
      box-sizing: border-box;
      padding: var(--space-9) var(--space-10) var(--space-10);
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: var(--space-9);
      background: var(--surface);
      box-shadow: var(--drawer-shadow);
    }

    :host(.desktop) .panel {
      width: 420px;
      padding: var(--space-8) var(--space-9) var(--space-9);
      gap: var(--space-8);
    }

    :host(.phone) .panel {
      top: auto;
      left: 0;
      width: auto;
      max-height: calc(100% - 48px);
      padding: var(--space-5) var(--space-8) calc(var(--space-10) + env(safe-area-inset-bottom));
      gap: var(--space-7);
      border-radius: var(--radius-xl) var(--radius-xl) 0 0;
      box-shadow: var(--sheet-shadow);
    }

    .grip {
      align-self: center;
      width: 40px;
      height: 5px;
      border-radius: var(--radius-xs);
      background: var(--line);
    }

    .owner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-6);
    }

    .who {
      display: flex;
      align-items: center;
      gap: var(--space-6);
      font-size: var(--text-xl);
      font-weight: 700;
    }

    .faces {
      display: flex;
    }

    /* Each face overlaps the one before it a little, so several people read as one group. */
    .faces .mark + .mark {
      margin-left: calc(-1 * var(--space-4));
    }

    .mark {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      box-sizing: border-box;
      color: var(--on-avatar);
      font-size: var(--text-xl);
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .close {
      flex-shrink: 0;
      width: 56px;
      height: 56px;
      border: 0;
      border-radius: 50%;
      background: var(--soft);
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    .hero {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding: var(--space-9) var(--space-9) var(--space-9);
      border: var(--chip-border);
      border-radius: var(--radius-lg);
      background: var(--member-chip-bg);
    }

    .day {
      font-size: var(--text-lg);
      font-weight: 700;
      color: var(--member-chip-text);
    }

    h2 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-6xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      line-height: 1.1;
      letter-spacing: -0.01em;
      overflow-wrap: anywhere;
    }

    .when {
      font-variant-numeric: tabular-nums;
      font-size: var(--text-2xl);
      font-weight: 600;
    }

    .facts {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: var(--space-8);
      font-size: var(--text-xl);
    }

    .facts li {
      display: flex;
      align-items: flex-start;
      gap: var(--space-7);
      overflow-wrap: anywhere;
    }

    /* Notes keep their line breaks, and a long note scrolls with the panel. */
    .notes span {
      white-space: pre-line;
      line-height: 1.45;
    }

    .facts app-icon {
      flex-shrink: 0;
      margin-top: 1px;
      color: var(--muted);
    }

    /* Weather that matters for an outdoor event, drawn as the forecast is. */
    .facts app-weather-icon {
      flex-shrink: 0;
      display: block;
      width: var(--icon-lg);
      height: var(--icon-lg);
      margin-top: 1px;
    }

    .weather span {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    .actions {
      margin-top: auto;
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
    }

    .buttons {
      display: flex;
      gap: var(--space-6);
    }

    .buttons button {
      height: 64px;
      border-radius: var(--pill);
      font: 700 var(--text-2xl) var(--font-body);
      cursor: pointer;
    }

    .buttons button:disabled {
      cursor: default;
      opacity: 0.55;
    }

    .edit {
      flex: 1;
      border: var(--primary-border);
      background: var(--primary);
      box-shadow: var(--primary-shadow);
      color: var(--on-primary);
    }

    .duplicate {
      padding: 0 var(--space-9);
      border: var(--control-border);
      background: var(--surface);
      box-shadow: var(--control-shadow);
      color: var(--ink);
    }

    .duplicate.alone {
      flex: 1;
    }

    .delete {
      padding: 0 var(--space-10);
      border: 1px solid var(--danger-line);
      background: var(--surface);
      color: var(--danger-text);
    }

    .note {
      margin: 0;
      padding: var(--space-8) var(--space-8);
      border-radius: var(--radius-md);
      background: var(--ground);
      color: var(--notice-ink);
      font-size: var(--text-xl);
      line-height: 1.4;
    }

    /* A desktop window and a phone use their own smaller sizes; the controls stay finger-sized. */
    :host(.desktop) .close,
    :host(.phone) .close {
      width: 44px;
      height: 44px;
      border-radius: 50%;
    }

    :host(.desktop) .who,
    :host(.phone) .who {
      gap: var(--space-5);
      font-size: var(--text-lg);
    }

    :host(.desktop) .mark,
    :host(.phone) .mark {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      font-size: var(--text-base);
    }

    :host(.desktop) .hero,
    :host(.phone) .hero {
      gap: var(--space-3);
      padding: var(--space-7) var(--space-8) var(--space-8);
      border-radius: var(--radius-md);
    }

    :host(.desktop) .day,
    :host(.phone) .day {
      font-size: var(--text-md);
    }

    :host(.desktop) h2,
    :host(.phone) h2 {
      font-size: var(--text-5xl);
    }

    :host(.desktop) .when,
    :host(.phone) .when {
      font-size: var(--text-xl);
    }

    :host(.desktop) .facts,
    :host(.phone) .facts {
      gap: var(--space-7);
      font-size: var(--text-lg);
    }

    :host(.desktop) .facts li,
    :host(.phone) .facts li {
      gap: var(--space-6);
    }

    :host(.desktop) .buttons button,
    :host(.phone) .buttons button {
      height: 52px;
      font-size: var(--text-xl);
    }

    :host(.desktop) .duplicate,
    :host(.phone) .duplicate,
    :host(.desktop) .delete,
    :host(.phone) .delete {
      padding: 0 var(--space-9);
    }

    :host(.desktop) .note,
    :host(.phone) .note {
      padding: var(--space-7) var(--space-7);
      border-radius: var(--radius-md);
      font-size: var(--text-base);
    }
  `,
})
export class EventDetails {
  private readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly forecast = inject(WeatherStore);
  private readonly travel = inject(TravelStore);

  /** The event to show, by id; it follows the calendar as the event changes. */
  readonly eventId = input.required<string>();

  /**
   * The event as search found it, for one beyond the months the calendar keeps: shown when the
   * calendar has no event by that id, and never changed from here.
   */
  readonly copy = input<CalendarEvent | null>(null);

  /** A drawer on the wall and a desktop, a sheet on a phone. */
  readonly layout = input<'wall' | 'desktop' | 'phone'>('wall');

  readonly closed = output<void>();
  readonly edit = output<CalendarEvent>();
  readonly remove = output<CalendarEvent>();
  readonly duplicate = output<CalendarEvent>();

  /** Whether the family has a calendar that takes new events, for Duplicate. */
  protected readonly canAdd = computed(() => this.calendar.calendars().some((calendar) => calendar.canWrite));

  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>('close');

  protected readonly shown = computed(() => {
    const family = this.family.family();
    const kept = this.calendar.allEvents().find((e) => e.id === this.eventId());
    const copy = this.copy();
    const event = kept ?? (copy?.id === this.eventId() ? copy : undefined);
    if (!family || !event) {
      return null;
    }
    const zone = family.timeZone;
    const member = peopleOf(event, family.members)[0];
    const source = this.calendar.calendars().find((c) => c.id === event.calendarId);
    const operation = this.calendar
      .pending()
      .find((op) => op.id === event.creationId || op.original?.id === event.id || op.originals.some((e) => e.id === event.id));
    const busy = !!event.pending || this.calendar.isPending(event.id);
    return {
      source: event,
      title: event.title,
      color: colorOf(event, family.members),
      who: namesOf(event, family.members),
      faces: member
        ? peopleOf(event, family.members).map((m) => ({ key: m.id, color: m.color, initial: m.initial, avatar: m.avatar ?? null }))
        : [{ key: 'family', color: FAMILY_COLOR, initial: 'F', avatar: null }],
      location: event.location,
      weather: this.forecast.noteFor(event, zone),
      travel: this.travelLine(event, zone),
      repeats: event.recurring ? describeRule(event.recurrence, zone) : 'Does not repeat',
      notes: notesText(event.description),
      calendar: source?.name ?? 'Unknown',
      canWrite: !!kept && !!source?.canWrite,
      faraway: !kept,
      private: !!event.private,
      countdown: !!event.countdown,
      // Only a time of the event's own is worth a line; the usual one is each phone's.
      reminder: event.allDay || event.hidden || !event.remind ? null : event.remind < 0 ? 'No phone reminder' : `Phones reminded ${remindText(event.remind)} before`,
      hidden: !!event.hidden,
      busy,
      saving: !busy ? null : operation?.status === 'uncertain' ? 'This change may not have saved. Check it from the save notice.' : 'Saving this change…',
      ...whenOf(event, zone),
    };
  });

  /** "Leave by 2:35 pm · about 25 min drive" for an event with a place still to come, once known. */
  private travelLine(event: CalendarEvent, zone: string): string | null {
    const travel = this.travel.forEvent(event);
    return travel ? `${leaveByText(travel, zone)} · about ${travel.minutes} min drive` : null;
  }

  constructor() {
    // An event that is gone (deleted here or in Google, or the calendar was reset because the
    // family signed out) has nothing left to show. Only a read in flight is worth waiting for.
    let seen = false;
    effect(() => {
      const shown = this.shown();
      if (shown && !seen) {
        seen = true;
        queueMicrotask(() => this.closeButton()?.nativeElement.focus());
      }
      if (!shown && seen && this.calendar.state().status !== 'loading') {
        this.closed.emit();
      }
    });
  }
}

/** The day line and the time line of the details' tinted block. */
function whenOf(event: CalendarEvent, zone: string): { day: string; when: string } {
  const long = { weekday: 'long', month: 'long', day: 'numeric' } as const;
  const brief = { weekday: 'short', month: 'short', day: 'numeric' } as const;
  if (event.allDay) {
    const { last } = spanOf(event, zone);
    const count = (Date.parse(last) - Date.parse(event.startDate!)) / 86_400_000 + 1;
    return last === event.startDate
      ? { day: formatDay(event.startDate!, long), when: 'All day' }
      : { day: `${formatDay(event.startDate!, brief)} – ${formatDay(last, brief)}`, when: `All day · ${count} days` };
  }
  const { first, last } = spanOf(event, zone);
  if (first === last) {
    return { day: formatDay(first, long), when: timeRange(event, zone) };
  }
  return {
    day: `${formatDay(first, brief)} – ${formatDay(last, brief)}`,
    when: `${formatDay(first, { weekday: 'short' })} ${timeText(zone, event.startsAt!)} – ${formatDay(last, { weekday: 'short' })} ${timeText(zone, event.endsAt!)}`,
  };
}
