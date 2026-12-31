import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { CalendarEvent, CalendarStore, eventRefusal } from '../core/calendar';
import { Day, dayIn, formatDay } from '../core/days';
import {
  EventDraft,
  STEP_MINUTES,
  copyOf,
  fromDescription,
  draftOf,
  endAt,
  moveDays,
  moveEnd,
  moveLastDay,
  moveStart,
  newDraft,
  onDayOf,
  problemWith,
  TITLE_PROBLEM,
  requestOf,
  revise,
  startAt,
  remindChoices,
  toggleWho,
  UsualEvent,
  usualEvents,
  fromUsual,
  WhoChoice,
  whoChoices,
  writableCalendars,
} from '../core/event-draft';
import { FamilyStore } from '../core/family';
import { SessionStore } from '../core/session';
import { ModalFocus } from '../shared/modal-focus';
import { AvatarFace } from '../shared/avatar-face';
import { RepeatPicker } from '../shared/repeat-picker';
import { DateField } from '../shared/date-field';
import { TimeWheel } from '../shared/time-wheel';
import { DescribeCard, DESCRIBE_EXAMPLES } from '../shared/describe-card';
import { DiscardPrompt } from '../shared/discard-prompt';
import { DescribedEvent } from '../core/ai';
import { Clock } from '../core/clock';
import { Icon } from '../shared/icon';
import { TouchKeyboard } from '../shared/touch-keyboard';

/**
 * The wall's dialog for adding an event, or changing or deleting one, which a desktop window uses
 * too. Everything works by touch and nothing is typed but words: days and times move with steppers,
 * and tapping one opens a month calendar for the day or wheels for the time, as a phone's pickers do.
 */
@Component({
  selector: 'app-event-dialog',
  imports: [Icon, AvatarFace, DateField, DescribeCard, DiscardPrompt, ModalFocus, RepeatPicker, TimeWheel, TouchKeyboard],
  template: `
    <div class="scrim" aria-hidden="true" (click)="requestClose()"></div>
    @if (draft(); as draft) {
      <section
        class="panel"
        appModalFocus
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="heading()"
        (keydown.escape)="requestClose()"
      >
      <form (submit)="$event.preventDefault(); save()" (focusin)="focused($event)" (focusout)="unfocused($event)">
        <div class="top">
          <h1>{{ heading() }}</h1>
          <span class="saves"><span class="dot" aria-hidden="true"></span>{{ savesTo() }}</span>
          <button type="button" class="close" aria-label="Close" [disabled]="busy()" (click)="requestClose()">
            <app-icon name="close" size="lg" />
          </button>
        </div>

        @if (describing()) {
          <app-describe-card class="describe" [examples]="describeExamples()" (described)="fillFrom($event)" />
        }

        <div class="fields">
          <fieldset class="field" [disabled]="busy() || uncertain()">
            <label for="event-title">TITLE</label>
            <input
              #title
              id="event-title"
              type="text"
              class="title"
              autocomplete="off"
              maxlength="255"
              [value]="draft.title"
              [attr.inputmode]="wall() ? 'none' : null"
              [attr.aria-invalid]="titleMissing() || null"
              [attr.aria-describedby]="titleMissing() ? 'event-title-problem' : null"
              (input)="set({ title: $any($event.target).value })"
            />
            @if (titleMissing()) {
              <p id="event-title-problem" class="field-problem">{{ titleProblem }}</p>
            }
            @if (usual().length) {
              <div class="usual" role="group" aria-label="Start from a usual event">
                @for (item of usual(); track item.title) {
                  <button type="button" class="chip usual-chip" [attr.aria-pressed]="item.title === draft.title" (click)="startFrom(item)">{{ item.title }}</button>
                }
              </div>
            }
          </fieldset>

          <fieldset class="field" [disabled]="busy() || uncertain()">
            <span id="event-when">WHEN</span>
            <div class="when" role="group" aria-labelledby="event-when">
              <div class="stepper date">
                <button type="button" [attr.aria-label]="draft.allDay ? 'First day earlier' : 'A day earlier'" [disabled]="series()" (click)="adjust(moveDays, -1)">
                  <app-icon name="chevron-left" size="lg" />
                </button>
                <app-date-field
                  [day]="draft.startDate"
                  [label]="draft.allDay ? 'First day' : 'Day'"
                  [disabled]="series()"
                  [weekStartsOn]="weekStartsOn()"
                  [today]="today()"
                  (dayChange)="adjust(moveDays, daysFrom(draft.startDate, $event))"
                />
                <button type="button" [attr.aria-label]="draft.allDay ? 'First day later' : 'A day later'" [disabled]="series()" (click)="adjust(moveDays, 1)">
                  <app-icon name="chevron-right" size="lg" />
                </button>
              </div>
              @if (draft.allDay) {
                <div class="stepper date">
                  <button type="button" aria-label="Last day earlier" (click)="adjust(moveLastDay, -1)">
                    <app-icon name="chevron-left" size="lg" />
                  </button>
                  <app-date-field
                    [day]="draft.endDate"
                    label="Last day"
                    [text]="draft.endDate === draft.startDate ? 'One day' : 'to ' + dayLabel(draft.endDate)"
                    [min]="draft.startDate"
                    [weekStartsOn]="weekStartsOn()"
                    [today]="today()"
                    (dayChange)="adjust(moveLastDay, daysFrom(draft.endDate, $event))"
                  />
                  <button type="button" aria-label="Last day later" (click)="adjust(moveLastDay, 1)">
                    <app-icon name="chevron-right" size="lg" />
                  </button>
                </div>
              } @else {
                <div class="stepper">
                  <button type="button" aria-label="Start earlier" (click)="adjust(moveStart, -step)">
                    <app-icon name="minus" size="lg" />
                  </button>
                  <app-time-wheel [time]="draft.startTime" label="Start time" (timeChange)="setTime('start', $event)" />
                  <button type="button" aria-label="Start later" (click)="adjust(moveStart, step)">
                    <app-icon name="plus" size="lg" />
                  </button>
                </div>
                <div class="stepper">
                  <button type="button" aria-label="End earlier" (click)="adjust(moveEnd, -step)">
                    <app-icon name="minus" size="lg" />
                  </button>
                  <app-time-wheel
                    [time]="draft.endTime"
                    [label]="draft.endDate !== draft.startDate ? 'End time, ' + dayLabel(draft.endDate) : 'End time'"
                    [note]="draft.endDate !== draft.startDate ? shortDay(draft.endDate) : null"
                    (timeChange)="setTime('end', $event)"
                  />
                  <button type="button" aria-label="End later" (click)="adjust(moveEnd, step)">
                    <app-icon name="plus" size="lg" />
                  </button>
                </div>
              }
            </div>
          </fieldset>

          <fieldset class="field" [disabled]="busy() || uncertain()">
            <span id="event-who">WHO</span>
            <div class="calendars" role="group" aria-labelledby="event-who">
              @for (choice of who(); track choice.key) {
                <button
                  type="button"
                  class="chip"
                  [class.owner]="choice.owner"
                  [style.--member]="choice.color"
                  [attr.aria-pressed]="choice.chosen"
                  [attr.aria-label]="whoLabel(choice)"
                  [disabled]="fixedCalendar() && (choice.kind === 'calendar' || choice.owner)"
                  (click)="chooseWho(choice)"
                >
                  <span class="mark" aria-hidden="true"><app-avatar-face [initial]="choice.initial" [avatar]="choice.avatar" /></span>{{ choice.label }}
                </button>
              }
            </div>
          </fieldset>

          <fieldset class="field" [disabled]="busy() || uncertain()">
            @if (!event()?.recurring) {
              <span id="event-repeat">REPEAT</span>
              <app-repeat-picker layout="wall" [rule]="draft.recurrence" [day]="draft.startDate" (ruleChange)="set({ recurrence: $event })" />
            } @else {
              <span id="event-repeat">CHANGE</span>
              <div class="segments" role="group" aria-labelledby="event-repeat">
                <button type="button" [attr.aria-pressed]="scope() === 'this'" (click)="setScope('this')">This event</button>
                <button type="button" [attr.aria-pressed]="scope() === 'following'" (click)="setScope('following')">This and following</button>
                <button type="button" [attr.aria-pressed]="scope() === 'all'" (click)="setScope('all')">All events</button>
              </div>
              @if (scope() !== 'this') {
                <app-repeat-picker layout="wall" [allowNever]="false" [rule]="draft.recurrence" [day]="draft.startDate" (ruleChange)="set({ recurrence: $event })" />
              }
            }
            <div class="toggles">
              <label class="all-day">
                <input type="checkbox" [checked]="draft.allDay" [disabled]="series()" (change)="set({ allDay: $any($event.target).checked })" />
                All day
              </label>
              @if (!isDisplay()) {
                <label class="all-day">
                  <input type="checkbox" [checked]="draft.isPrivate" (change)="set({ isPrivate: $any($event.target).checked })" />
                  Private
                </label>
              }
              <label class="all-day">
                <input type="checkbox" [checked]="draft.countdown" (change)="set({ countdown: $any($event.target).checked })" />
                Count down
              </label>
            </div>
          </fieldset>

          @if (!draft.allDay) {
            <fieldset class="field" [disabled]="busy() || uncertain()">
              <span id="event-remind">REMIND PHONES</span>
              <div class="segments" role="group" aria-labelledby="event-remind">
                @for (choice of remindChoices(draft.remind, true); track choice.minutes) {
                  <button type="button" [attr.aria-pressed]="choice.minutes === draft.remind" [attr.aria-label]="choice.label" (click)="set({ remind: choice.minutes })">{{ choice.short }}</button>
                }
              </div>
            </fieldset>
          }

          <fieldset class="field" [disabled]="busy() || uncertain()">
            <label for="event-location">LOCATION</label>
            <input
              id="event-location"
              type="text"
              autocomplete="off"
              maxlength="255"
              [value]="draft.location"
              [attr.inputmode]="wall() ? 'none' : null"
              (input)="set({ location: $any($event.target).value })"
            />
          </fieldset>

          <fieldset class="field" [disabled]="busy() || uncertain()">
            <label for="event-notes">NOTES</label>
            <textarea id="event-notes" rows="3" maxlength="8192" [attr.inputmode]="wall() ? 'none' : null" [value]="draft.notes" (input)="set({ notes: $any($event.target).value })"></textarea>
          </fieldset>
        </div>

        <div class="footer">
          @if (message(); as message) {
            <p class="message" role="alert">{{ message }}</p>
          }
          <div class="actions">
            @if (confirmingDelete()) {
              <span class="confirm">{{ series() ? 'Delete every event in this series?' : following() ? 'Delete this and every later event?' : 'Delete this event?' }}</span>
              <button type="button" class="ghost" (click)="confirmingDelete.set(false)">Keep it</button>
              <button type="button" class="danger" [disabled]="busy()" (click)="remove()">{{ series() ? 'Delete all events' : following() ? 'Delete these events' : 'Delete event' }}</button>
            } @else {
              @if (event()) {
                <button type="button" class="quiet-danger" [disabled]="busy()" (click)="askDelete()">Delete</button>
              }
              <button type="button" class="ghost" [disabled]="busy()" (click)="requestClose()">Cancel</button>
              <button type="submit" class="primary" [disabled]="busy()">{{ uncertain() ? 'Check save' : event() ? 'Save changes' : 'Save event' }}</button>
            }
          </div>
        </div>
      </form>
      @if (typing(); as field) {
        @defer (on immediate) {
          <app-touch-keyboard class="keyboard" [target]="field" (done)="stopTyping()" />
        }
      }
      @if (asking()) {
        <app-discard-prompt [isNew]="!event()" layout="wall" (keep)="asking.set(false)" (discard)="closed.emit()" />
      }
      </section>
    }
  `,
  styles: `
    fieldset { min-width: 0; padding: 0; margin: 0; border: 0; }
    :host {
      position: fixed;
      inset: 0;
      z-index: 10;
    }

    .scrim {
      position: absolute;
      inset: 0;
      background: var(--scrim-strong);
    }

    /* The form lays its fields out in the dialog's panel, which holds the dialog role a form cannot take. */
    form {
      display: contents;
    }

    /* Near the top, so the on-screen keyboard leaves the fields in view. */
    .panel {
      position: absolute;
      left: 50%;
      top: 44px;
      width: 1400px;
      max-width: calc(100% - 72px);
      max-height: calc(100% - 88px);
      /* The fields scroll inside it; the title row and the footer with Save stay in view. */
      overflow: hidden;
      transform: translateX(-50%);
      box-sizing: border-box;
      margin: 0;
      padding: var(--space-10);
      border: var(--card-border);
      border-radius: var(--card-radius);
      background: var(--surface);
      box-shadow: var(--dialog-shadow);
      display: flex;
      flex-direction: column;
      gap: var(--space-9);
    }

    .top {
      display: flex;
      align-items: center;
      gap: var(--space-8);
    }

    /* Above the fields, which scroll beneath it. */
    .describe { flex-shrink: 0; }

    .top .saves {
      margin-left: auto;
    }

    /* The same round close button as the event details drawer. */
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

    .close:disabled {
      opacity: 0.45;
      cursor: default;
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-5xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
    }

    .saves {
      display: flex;
      align-items: center;
      gap: var(--space-4);
      font-size: var(--text-lg);
      color: var(--muted);
    }

    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--ok);
    }

    .fields {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
      gap: var(--space-9) var(--space-11);
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      /* Room for the controls' focus rings, which the scrolling would otherwise clip. */
      margin: calc(-1 * var(--space-3));
      padding: var(--space-3);
    }

    /* Under the fields, never scrolled away: a problem with the save, then Delete, Cancel and Save. */
    .footer {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: var(--space-7);
    }

    .field-problem {
      margin: 0;
      font-size: var(--text-xl);
      font-weight: 600;
      color: var(--danger-text);
    }

    input[aria-invalid='true'] {
      border-color: var(--danger-text);
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }

    .field > label,
    .field > span {
      font-size: var(--text-md);
      font-weight: 700;
      letter-spacing: 0.08em;
      color: var(--muted);
    }

    textarea {
      box-sizing: border-box;
      min-height: 112px;
      padding: var(--space-7) var(--space-8);
      border: 1px solid var(--line);
      border-radius: var(--radius-md);
      background: var(--field);
      color: var(--ink);
      font: 400 var(--text-2xl)/1.4 var(--font-body);
      resize: vertical;
    }

    input[type='text'] {
      height: 64px;
      box-sizing: border-box;
      padding: 0 var(--space-8);
      border: 1px solid var(--line);
      border-radius: var(--radius-md);
      background: var(--field);
      color: var(--ink);
      font: 400 var(--text-2xl) var(--font-body);
    }

    input.title {
      border: 2px solid var(--ink);
      background: var(--surface);
      font-size: var(--text-4xl);
      font-weight: 600;
    }

    .when,
    .calendars {
      display: flex;
      gap: var(--space-5);
    }

    .usual {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-4);
    }

    /* The on-screen keyboard is the dialog's last row, under Save, while the fields scroll above it. */
    .keyboard {
      flex-shrink: 0;
      margin: calc(-1 * var(--space-4)) calc(-1 * var(--space-10)) calc(-1 * var(--space-10));
      border-radius: 0 0 var(--card-radius) var(--card-radius);
    }

    /* A long calendar name takes the room it needs, and the chips wrap onto another row. */
    .calendars {
      flex-wrap: wrap;
    }

    .stepper {
      flex: 1;
      min-width: 0;
      height: 64px;
      box-sizing: border-box;
      border: 1px solid var(--line);
      border-radius: var(--radius-md);
      background: var(--field);
      display: flex;
      align-items: center;
    }

    .stepper.date {
      flex: 1.25;
    }

    .stepper button {
      flex-shrink: 0;
      width: 56px;
      height: 62px;
      border: 0;
      background: none;
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    /* A desktop window's narrower dialog gives the days and times the room the wall's wide buttons take. */
    .when {
      container-type: inline-size;
      flex-wrap: wrap;
    }

    @container (max-width: 680px) {
      .stepper button {
        width: 44px;
      }
    }

    /* A tablet's narrower dialog puts the day on a row of its own, above the two times. */
    @container (max-width: 600px) {
      .stepper.date {
        flex: 1 1 100%;
      }
    }

    .chip {
      flex: 1 1 auto;
      min-width: 0;
      max-width: 100%;
      height: 64px;
      white-space: nowrap;
      padding: 0 var(--space-7);
      border: 1px solid var(--line);
      border-radius: var(--pill);
      background: var(--surface);
      color: var(--ink);
      font: 600 var(--text-xl) var(--font-body);
      display: flex;
      align-items: center;
      gap: var(--space-5);
      cursor: pointer;
    }

    .chip[aria-pressed='true'] {
      border: 2px solid var(--ink);
      background: var(--member-chip-bg);
    }

    .chip:disabled {
      opacity: 0.45;
      cursor: default;
    }

    /* A chosen chip that cannot change here (one event of a series keeps its calendar) still reads as chosen. */
    .chip[aria-pressed='true']:disabled {
      opacity: 1;
    }

    /* The calendar's owner: the event lives in their calendar. */
    .chip.owner .mark {
      box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px var(--member-strong);
    }

    .usual-chip {
      flex: 0 1 auto;
      height: 56px;
      font-size: var(--text-lg);
    }

    .usual-chip[aria-pressed='true'] {
      background: var(--soft);
    }

    .mark {
      flex-shrink: 0;
      width: 34px;
      height: 34px;
      box-sizing: border-box;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      color: var(--on-avatar);
      font-size: var(--text-base);
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .field > .segments {
      flex: none;
    }

    .toggles {
      display: flex;
      gap: var(--space-10);
    }

    .all-day {
      display: flex;
      align-items: center;
      gap: var(--space-5);
      min-height: 56px;
      font-size: var(--text-xl);
      font-weight: 600;
      cursor: pointer;
    }

    .all-day input {
      width: 28px;
      height: 28px;
      margin: 0;
      accent-color: var(--ink);
    }

    .stepper button:disabled,
    .all-day:has(input:disabled) {
      opacity: 0.35;
      cursor: default;
    }

    .segments {
      flex: 1;
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
      padding: var(--space-2);
      border: var(--track-border);
      border-radius: var(--radius-md);
      background: var(--track);
    }

    .segments button {
      height: 56px;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--quiet);
      font: 600 var(--text-xl) var(--font-body);
      cursor: pointer;
    }

    .segments button[aria-pressed='true'] {
      background: var(--segment);
      box-shadow: var(--raised);
      color: var(--on-segment);
      font-weight: 700;
    }

    .actions {
      display: flex;
      align-items: flex-end;
      justify-content: flex-end;
      gap: var(--space-6);
    }

    .actions button {
      height: 64px;
      padding: 0 var(--space-10);
      border-radius: var(--pill);
      font: 600 var(--text-2xl) var(--font-body);
      cursor: pointer;
    }

    .actions button:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .ghost {
      border: var(--control-border);
      background: var(--surface);
      box-shadow: var(--control-shadow);
      color: var(--ink);
    }

    .primary {
      padding: 0 var(--space-12);
      border: var(--primary-border);
      background: var(--primary);
      box-shadow: var(--primary-shadow);
      color: var(--on-primary);
      font-weight: 700;
    }

    .danger {
      border: 0;
      background: var(--danger);
      color: var(--on-danger);
      font-weight: 700;
    }

    .quiet-danger {
      margin-right: auto;
      border: 0;
      background: none;
      color: var(--danger-text);
    }

    .confirm {
      margin-right: auto;
      align-self: center;
      font-size: var(--text-2xl);
      font-weight: 600;
    }

    .message {
      margin: 0;
      padding: var(--space-7) var(--space-8);
      border-radius: var(--radius-md);
      background: color-mix(in srgb, var(--warn) 14%, var(--surface));
      font-size: var(--text-xl);
      font-weight: 600;
    }
  `,
})
export class EventDialog {
  private readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly session = inject(SessionStore);
  private readonly clock = inject(Clock);

  /** The event to change, or null to add one. */
  readonly event = input<CalendarEvent | null>(null);
  /** The version of the event on screen once a refusal showed someone else's; until then the one opened. */
  private readonly seen = signal<string | null>(null);

  /** The day a new event goes on. */
  readonly day = input.required<Day>();

  /** The time a new event starts, as 'HH:mm', when one was picked on the grid. */
  readonly at = input<string | null>(null);

  /** Opens straight to asking whether to delete the event, as Delete in its details does. */
  readonly deleting = input(false);

  /** An event to start a new one from, as Duplicate in its details does. */
  readonly copy = input<CalendarEvent | null>(null);

  /** Offers Describe it for a new event: on a desktop window, never on the wall, which has no keyboard. */
  readonly describe = input(false);

  /** On the wall: nothing takes the keyboard at the start, and an on-screen keyboard types the words. */
  readonly wall = input(false);

  readonly closed = output<void>();

  protected readonly step = STEP_MINUTES;
  protected readonly moveDays = moveDays;
  protected readonly moveLastDay = moveLastDay;
  protected readonly moveStart = moveStart;
  protected readonly moveEnd = moveEnd;

  private readonly titleInput = viewChild<ElementRef<HTMLInputElement>>('title');

  protected readonly choices = computed(() => writableCalendars(this.calendar.calendars(), this.family.members()));

  /** What the dialog holds; null until the family is known. Set from the event or the day when it opens. */
  private readonly edits = signal<EventDraft | null>(null);

  protected readonly draft = computed(() => {
    const edits = this.edits();
    if (edits) {
      return edits;
    }
    const family = this.family.family();
    const event = this.event();
    const first = this.choices()[0];
    if (!family) {
      return null;
    }
    if (event) {
      return draftOf(event, family.timeZone);
    }
    const copy = this.copy();
    if (copy && first) {
      const id = this.choices().some((choice) => choice.id === copy.calendarId) ? copy.calendarId : first.id;
      const calendar = this.calendar.calendars().find((c) => c.id === id) ?? { id, memberId: null };
      return copyOf(copy, calendar, family.timeZone);
    }
    // A new event starts for the whole family, so the first person tapped in Who takes it to their calendar.
    const shared = this.calendar.calendars().find((c) => c.canWrite && c.memberId === null && this.choices().some((choice) => choice.id === c.id));
    return first ? newDraft(this.day(), shared?.id ?? first.id, family.timeZone, new Date(), this.at()) : null;
  });

  protected readonly weekStartsOn = computed(() => this.family.family()?.weekStartsOn ?? 'Monday');
  protected readonly today = computed(() => {
    const family = this.family.family();
    return family ? dayIn(family.timeZone, this.clock.now()) : null;
  });

  /** The Who row: people and the family's calendars, which choose the event's calendar and names together. */
  protected readonly who = computed(() => {
    const draft = this.draft();
    return draft ? whoChoices(draft, this.calendar.calendars(), this.family.members()) : [];
  });

  /** One event of a series stays in its series' calendar, so only the people it names can change. */
  protected readonly fixedCalendar = computed(() => !!this.event()?.recurring && this.scope() === 'this');

  protected chooseWho(choice: WhoChoice): void {
    const draft = this.draft();
    if (draft) {
      this.set(toggleWho(draft, choice, this.calendar.calendars(), this.fixedCalendar()));
    }
  }

  protected whoLabel(choice: WhoChoice): string {
    return choice.owner ? `${choice.label}, in their calendar` : choice.kind === 'calendar' ? `${choice.label}, for everyone` : choice.label;
  }

  /** Titles the family uses often, to start a new event from with one tap. */
  protected readonly usual = computed<UsualEvent[]>(() => {
    if (this.event() || this.copy()) return [];
    const writable = new Set(this.choices().map((choice) => choice.id));
    return usualEvents(this.calendar.events(), writable);
  });

  /** Fills a new event with a usual one's title, place, people and length. */
  protected startFrom(usual: UsualEvent): void {
    const draft = this.draft();
    if (draft) {
      this.change(fromUsual(draft, usual));
    }
  }

  /** On the wall, the text field the on-screen keyboard types into while one has focus. */
  protected readonly typing = signal<HTMLInputElement | HTMLTextAreaElement | null>(null);

  protected focused(event: FocusEvent): void {
    const field = event.target;
    if (this.wall() && (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type === 'text'))) {
      this.typing.set(field);
      // Above the keyboard, which takes the bottom of the screen.
      setTimeout(() => field.closest('.field')?.scrollIntoView?.({ block: 'nearest' }));
    }
  }

  protected unfocused(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (!(next instanceof HTMLTextAreaElement || (next instanceof HTMLInputElement && next.type === 'text'))) {
      this.typing.set(null);
    }
  }

  protected stopTyping(): void {
    this.typing()?.blur();
    this.typing.set(null);
  }
  protected readonly remindChoices = remindChoices;
  /** A display shows private events only as busy, so it cannot make one. */
  protected readonly isDisplay = this.session.isDisplay;

  /** Describe it belongs to a new event only, never an edit or a copy. */
  protected readonly describing = computed(() => !this.event() && !this.copy() && this.describe() && this.session.canDescribe());
  protected readonly describeExamples = computed(() => (this.session.isDemo() ? DESCRIBE_EXAMPLES : null));

  /** Fills the form with what Describe it read, unsaved; Save sends it as any new event. */
  protected fillFrom(described: DescribedEvent): void {
    const draft = this.draft();
    const family = this.family.family();
    const first = this.choices()[0];
    if (!draft || !family || !first || this.busy() || this.uncertain()) return;
    const writable = this.calendar.calendars().filter((c) => this.choices().some((choice) => choice.id === c.id));
    this.edits.set(fromDescription(described, draft, writable, first.id, family.timeZone));
    this.message.set(null);
    this.titleMissing.set(false);
  }

  protected readonly heading = computed(() => (this.event() ? 'Edit event' : 'New event'));
  protected readonly savesTo = computed(() => (this.session.isDemo() ? 'Saves to the demo calendar' : 'Saves to Google Calendar'));

  /** Which events of a series a change goes to: this one, it and every later one, or all of them. */
  protected readonly scope = signal<'this' | 'following' | 'all'>('this');
  protected readonly series = computed(() => !!this.event()?.recurring && this.scope() === 'all');
  protected readonly following = computed(() => !!this.event()?.recurring && this.scope() === 'following');

  private readonly operationId = crypto.randomUUID();
  protected readonly uncertain = computed(() => this.calendar.isUncertain(this.operationId));
  protected readonly busy = signal(false);
  protected readonly confirmingDelete = linkedSignal(() => this.deleting());
  protected readonly message = signal<string | null>(null);
  /** Save was tried with no title: the title field says so and takes the keyboard. */
  protected readonly titleMissing = signal(false);
  protected readonly titleProblem = TITLE_PROBLEM;

  /** Whether closing it would lose something: a change, or a save still going or to check. */
  readonly holdsWork = computed(() => this.edits() !== null || this.busy() || this.uncertain());

  /** The question whether to discard what was typed is open. */
  protected readonly asking = signal(false);
  private readonly describeCard = viewChild(DescribeCard);

  /**
   * Closes the editor, asking first when that would lose something typed. One with a save going
   * stays, and one whose save needs checking closes, as the save notice keeps offering the check.
   */
  requestClose(): void {
    if (this.busy()) return;
    if (!this.uncertain() && (this.edits() !== null || this.describeCard()?.unread())) {
      this.asking.set(true);
      return;
    }
    this.closed.emit();
  }

  /** Takes back the question nobody answered, keeping the draft. It stands over everything, the glance included. */
  withdrawQuestion(): void {
    this.asking.set(false);
  }

  ngAfterViewInit(): void {
    if (!this.event() && !this.wall()) {
      this.titleInput()?.nativeElement.focus();
    }
  }

  protected set(change: Partial<EventDraft>): void {
    const draft = this.draft();
    if (draft) {
      this.change({ ...draft, ...change });
    }
  }

  /** Moves a day or time from the dialog's current state, so quick taps add up. */
  protected adjust(move: (draft: EventDraft, by: number) => EventDraft, by: number): void {
    const draft = this.draft();
    if (draft) {
      this.change(move(draft, by));
    }
  }

  /** Starts or ends the event at a time picked on the wheels. */
  protected setTime(which: 'start' | 'end', time: string): void {
    const draft = this.draft();
    if (draft) {
      this.change(which === 'start' ? startAt(draft, time) : endAt(draft, time));
    }
  }

  /** How many days <code>to</code> is after <code>from</code>, for moving by a day picked on the calendar. */
  protected daysFrom(from: Day, to: Day): number {
    return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  }

  /**
   * Every event of a series stays on its own day and in one calendar, so choosing all of them
   * puts the day back, and choosing one again puts its calendar and rule back. Events from this
   * one on become a series of their own, so they can move and take a new calendar or rule.
   */
  protected setScope(scope: 'this' | 'following' | 'all'): void {
    const draft = this.draft();
    const event = this.event();
    const family = this.family.family();
    if (!draft || !event || !family) {
      return;
    }
    const original = draftOf(event, family.timeZone);
    this.scope.set(scope);
    this.change(scope === 'all' ? onDayOf(draft, original)
      : scope === 'this' ? { ...draft, calendarId: original.calendarId, recurrence: original.recurrence } : draft);
  }

  private change(draft: EventDraft): void {
    if (this.busy() || this.uncertain()) return;
    const before = this.draft();
    this.edits.set(before ? revise(before, draft, this.following()) : draft);
    this.message.set(null);
    this.titleMissing.set(false);
  }

  /** Asks before deleting; a problem with an earlier save no longer applies. */
  protected askDelete(): void {
    this.message.set(null);
    this.titleMissing.set(false);
    this.confirmingDelete.set(true);
  }

  protected dayLabel(day: Day): string {
    return formatDay(day, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  protected shortDay(day: Day): string {
    return formatDay(day, { weekday: 'short' });
  }

  protected save(): void {
    if (this.uncertain() && !this.busy()) {
      this.busy.set(true);
      this.calendar.retry(this.operationId).subscribe({ next: () => this.closed.emit(), error: (error: HttpErrorResponse) => this.refused(error) });
      return;
    }
    const draft = this.draft();
    if (!draft || this.busy()) {
      return;
    }
    const problem = problemWith(draft);
    if (problem === TITLE_PROBLEM) {
      // Said beside the field it is about, which may be scrolled out of sight, and focused.
      this.titleMissing.set(true);
      const title = this.titleInput()?.nativeElement;
      title?.focus({ preventScroll: true });
      // The whole field, so its label is in sight too, not only the box.
      title?.closest('.field')?.scrollIntoView?.({ block: 'start' });
      return;
    }
    if (problem) {
      this.message.set(problem);
      return;
    }
    const event = this.event();
    const request = { ...requestOf(draft), ...(event ? { version: this.seen() ?? event.version } : {}) };
    this.edits.set(draft);
    this.busy.set(true);
    (event ? this.calendar.update(event.id, request, this.following() ? 'following' : this.series(), this.operationId) : this.calendar.add(request, this.operationId)).subscribe({
      next: () => this.closed.emit(),
      error: (error: HttpErrorResponse) => this.refused(error),
    });
  }

  protected remove(): void {
    const event = this.event();
    if (!event || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.calendar.remove(event.id, this.following() ? 'following' : this.series(), this.operationId, this.seen() ?? event.version).subscribe({
      next: () => this.closed.emit(),
      error: (error: HttpErrorResponse) => this.refused(error),
    });
  }

  private refused(error: HttpErrorResponse): void {
    this.busy.set(false);
    this.confirmingDelete.set(false);
    const refusal = eventRefusal(error);
    if (refusal.changed) {
      // Saving again is a decision made with their version in front of them.
      this.seen.set(refusal.changed.version ?? null);
    }
    if (refusal.changed) {
      // Show Google's version, so whoever is at the wall decides again with it in front of them.
      const family = this.family.family();
      if (family) {
        this.edits.set(draftOf(refusal.changed, family.timeZone));
      }
    }
    this.message.set(refusal.message);
  }
}

