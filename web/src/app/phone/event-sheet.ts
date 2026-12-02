import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { CalendarEvent, CalendarStore, eventRefusal } from '../core/calendar';
import { Day, dayIn } from '../core/days';
import { EventDraft, copyOf, draftOf, fromDescription, newDraft, onDayOf, peopleChoices, problemWith, requestOf, TITLE_PROBLEM, revise, remindChoices, startAt, togglePerson, writableCalendars } from '../core/event-draft';
import { FamilyStore } from '../core/family';
import { SessionStore } from '../core/session';
import { ModalFocus } from '../shared/modal-focus';
import { AvatarFace } from '../shared/avatar-face';
import { RepeatPicker } from '../shared/repeat-picker';
import { DateField } from '../shared/date-field';
import { TimeWheel } from '../shared/time-wheel';
import { DescribeCard, DESCRIBE_EXAMPLES } from '../shared/describe-card';
import { DescribedEvent } from '../core/ai';
import { Clock } from '../core/clock';

/** The phone's sheet for adding an event, or changing or deleting one, over the calendar. */
@Component({
  selector: 'app-event-sheet',
  imports: [AvatarFace, DateField, DescribeCard, ModalFocus, RepeatPicker, TimeWheel],
  template: `
    @if (draft(); as draft) {
      <section
        class="card"
        appModalFocus
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="heading()"
        (keydown.escape)="!busy() && closed.emit()"
      >
      <form (submit)="$event.preventDefault(); save()">
        <header>
          <div class="titles">
            <h1>{{ heading() }}</h1>
            <span class="saves">{{ savesTo() }}</span>
          </div>
          <button type="button" class="close" aria-label="Close" [disabled]="busy()" (click)="closed.emit()">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>
          </button>
        </header>

        @if (describing()) {
          <app-describe-card [examples]="describeExamples()" (described)="fillFrom($event)" />
        }

        <fieldset [disabled]="busy() || uncertain()">
        <label class="field">
          Title
          <input
            #title
            type="text"
            maxlength="255"
            autocomplete="off"
            [value]="draft.title"
            [attr.aria-invalid]="titleMissing() || null"
            [attr.aria-describedby]="titleMissing() ? 'sheet-title-problem' : null"
            (input)="set({ title: $any($event.target).value })"
          />
          @if (titleMissing()) {
            <span id="sheet-title-problem" class="field-problem">{{ titleProblem }}</span>
          }
        </label>

        <!-- When first, then who and where; the three rarer choices come last. -->
        <div class="pair">
          <div class="field">
            <span aria-hidden="true">{{ draft.allDay ? 'First day' : 'Starts' }}</span>
            <span class="picker" [class.off]="series()">
              <app-date-field
                look="field"
                [day]="draft.startDate"
                [label]="draft.allDay ? 'First day' : 'Starts'"
                [disabled]="series()"
                [weekStartsOn]="weekStartsOn()"
                [today]="today()"
                (dayChange)="setStartDate($event)"
              />
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"></rect><path d="M3.5 10h17M8 3v4M16 3v4"></path></svg>
            </span>
          </div>
          @if (!draft.allDay) {
            <div class="field">
              <span aria-hidden="true">&nbsp;</span>
              <span class="picker">
                <app-time-wheel look="field" [time]="draft.startTime" label="Start time" (timeChange)="setStartTime($event)" />
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path></svg>
              </span>
            </div>
          }
        </div>

        <div class="pair">
          <div class="field">
            <span aria-hidden="true">{{ draft.allDay ? 'Last day' : 'Ends' }}</span>
            <span class="picker" [class.off]="series() && !draft.allDay">
              <app-date-field
                look="field"
                [day]="draft.endDate"
                [label]="draft.allDay ? 'Last day' : 'Ends'"
                [min]="draft.startDate"
                [disabled]="series() && !draft.allDay"
                [weekStartsOn]="weekStartsOn()"
                [today]="today()"
                (dayChange)="set({ endDate: $event })"
              />
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"></rect><path d="M3.5 10h17M8 3v4M16 3v4"></path></svg>
            </span>
          </div>
          @if (!draft.allDay) {
            <div class="field">
              <span aria-hidden="true">&nbsp;</span>
              <span class="picker">
                <app-time-wheel look="field" [time]="draft.endTime" label="End time" (timeChange)="set({ endTime: $event })" />
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path></svg>
              </span>
            </div>
          }
        </div>

        <label class="all-day">
          <input type="checkbox" [checked]="draft.allDay" [disabled]="series()" (change)="set({ allDay: $any($event.target).checked })" />
          All day
        </label>

        @if (!event()?.recurring) {
          <app-repeat-picker [rule]="draft.recurrence" [day]="draft.startDate" (ruleChange)="set({ recurrence: $event })" />
        } @else {
          <label class="field">
            Change
            <select (change)="setScope($any($event.target).value)">
              <option value="this" [selected]="scope() === 'this'">This event</option>
              <option value="following" [selected]="scope() === 'following'">This and following events</option>
              <option value="all" [selected]="scope() === 'all'">All events in the series</option>
            </select>
          </label>
          @if (scope() !== 'this') {
            <app-repeat-picker [allowNever]="false" [rule]="draft.recurrence" [day]="draft.startDate" (ruleChange)="set({ recurrence: $event })" />
          }
        }

        @if (people().length > 1) {
          <div class="field">
            <span id="sheet-who">Who</span>
            <div class="people" role="group" aria-labelledby="sheet-who">
              @for (person of people(); track person.id) {
                <button
                  type="button"
                  class="person"
                  [class.owner]="person.owner"
                  [style.--member]="person.color"
                  [attr.aria-pressed]="person.chosen"
                  [attr.aria-label]="person.owner ? person.name + ', owner of the calendar' : person.name"
                  [disabled]="person.owner"
                  (click)="set({ people: togglePerson(draft, person.id) })"
                >
                  <span class="mark" aria-hidden="true"><app-avatar-face [initial]="person.initial" [avatar]="person.avatar" /></span>{{ person.name }}
                </button>
              }
            </div>
          </div>
        }

        <label class="field">
          Calendar
          <select [disabled]="event()?.recurring && scope() === 'this'" (change)="set({ calendarId: $any($event.target).value })">
            @for (choice of choices(); track choice.id) {
              <option [value]="choice.id" [selected]="choice.id === draft.calendarId">{{ choice.label }}</option>
            }
          </select>
        </label>

        <label class="field">
          Location
          <input type="text" maxlength="255" autocomplete="off" [value]="draft.location" (input)="set({ location: $any($event.target).value })" />
        </label>

        <label class="field">
          Notes
          <textarea rows="3" maxlength="8192" [value]="draft.notes" (input)="set({ notes: $any($event.target).value })"></textarea>
        </label>

        @if (!isDisplay()) {
          <label class="all-day">
            <input type="checkbox" [checked]="draft.isPrivate" (change)="set({ isPrivate: $any($event.target).checked })" />
            <span>Private <small>Wall displays show only that it's busy</small></span>
          </label>
        }

        <label class="all-day">
          <input type="checkbox" [checked]="draft.countdown" (change)="set({ countdown: $any($event.target).checked })" />
          <span>Count down <small>The wall and phones show the days left</small></span>
        </label>

        @if (!draft.allDay) {
          <label class="field">
            Remind phones
            <select (change)="set({ remind: +$any($event.target).value })">
              @for (choice of remindChoices(draft.remind); track choice.minutes) {
                <option [value]="choice.minutes" [selected]="choice.minutes === draft.remind">{{ choice.label }}</option>
              }
            </select>
          </label>
        }

        </fieldset>
        @if (series()) {
          <p class="note">Every event in the series keeps its own day.</p>
        }

        @if (message(); as message) {
          <p class="message" role="alert">{{ message }}</p>
        }

        <div class="actions">
          <button type="submit" class="button primary" [disabled]="busy()">{{ uncertain() ? 'Check save' : 'Save' }}</button>
          <button type="button" class="button" [disabled]="busy()" (click)="closed.emit()">Cancel</button>
        </div>

        @if (event()) {
          @if (confirmingDelete()) {
            <div class="actions">
              <button type="button" class="button danger" [disabled]="busy()" (click)="remove()">{{ series() ? 'Delete all events' : following() ? 'Delete this and later events' : 'Delete event' }}</button>
              <button type="button" class="button" (click)="confirmingDelete.set(false)">Keep it</button>
            </div>
          } @else {
            <button type="button" class="button quiet-danger" [disabled]="busy()" (click)="askDelete()">Delete event</button>
          }
        }
      </form>
      </section>
    }
  `,
  styles: `
    fieldset { display: grid; gap: var(--space-7); min-width: 0; padding: 0; margin: 0; border: 0; }
    /* The form lays its fields out in the card, which holds the dialog role a form cannot take. */
    form { display: contents; }
    :host {
      position: fixed;
      inset: 0;
      z-index: 10;
      /* The whole screen rises over the calendar (styles.css, Motion). */
      --panel-motion: motion-page;
      overflow-y: auto;
      box-sizing: border-box;
      padding: var(--space-9) var(--space-8);
      background: var(--ground);
    }

    header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: var(--space-6);
    }

    .titles {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      min-width: 0;
    }

    /* The same round close button as the event details sheet. */
    .close {
      flex-shrink: 0;
      width: 44px;
      height: 44px;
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
      font-size: var(--text-4xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
    }

    .saves {
      font-size: var(--text-sm);
      color: var(--muted);
    }

    /*
     * Dates and times read like the rest of the app ("Tue, Nov 3", "4:00 pm"), and a tap anywhere on
     * the field opens the same month calendar or time wheels as the wall's editor; nothing is typed.
     */
    .picker {
      position: relative;
      box-sizing: border-box;
      height: 48px;
      display: flex;
      align-items: center;
      gap: var(--space-4);
      padding: 0 var(--space-6);
      border: 1px solid var(--line);
      border-radius: var(--radius-sm);
      background: var(--surface);
      color: var(--ink);
      font: 400 16px var(--font-body);
    }

    .picker svg {
      flex-shrink: 0;
      color: var(--muted);
    }

    .picker:focus-within {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }

    .picker.off {
      background: var(--field);
      color: var(--muted);
    }

    .pair {
      display: grid;
      grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
      gap: var(--space-5);
    }

    .all-day {
      min-height: 44px;
      display: flex;
      align-items: center;
      gap: var(--space-5);
      font-size: var(--text-lg);
      font-weight: 600;
    }

    .all-day small {
      display: block;
      font-size: var(--text-sm);
      font-weight: 400;
      color: var(--muted);
    }

    .all-day:has(input:disabled) {
      opacity: 0.45;
    }

    .all-day input {
      width: 22px;
      height: 22px;
      margin: 0;
      accent-color: var(--ink);
    }

    .note,
    .message {
      margin: 0;
      font-size: var(--text-md);
    }

    .note {
      color: var(--muted);
    }

    .field-problem {
      font-size: var(--text-md);
      font-weight: 600;
      color: var(--danger-text);
    }

    input[aria-invalid='true'] {
      border-color: var(--danger-text);
    }

    .message {
      padding: var(--space-5) var(--space-6);
      border-radius: var(--radius-sm);
      background: color-mix(in srgb, var(--warn) 14%, var(--surface));
      font-weight: 600;
    }

    .people {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-4);
    }

    .person {
      min-height: 44px;
      padding: 0 var(--space-7) 0 var(--space-3);
      border: 1px solid var(--line);
      border-radius: var(--pill);
      background: var(--surface);
      color: var(--ink);
      font: 600 15px var(--font-body);
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    .person[aria-pressed='true'] {
      border: 2px solid var(--ink);
      background: var(--member-chip-bg);
    }

    .person:disabled:not(.owner) {
      opacity: 0.45;
    }

    .mark {
      flex-shrink: 0;
      width: 30px;
      height: 30px;
      box-sizing: border-box;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      color: var(--on-avatar);
      font-size: var(--text-sm);
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .actions {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--space-5);
    }
  `,
})
export class EventSheet {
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

  readonly closed = output<void>();

  protected readonly choices = computed(() => writableCalendars(this.calendar.calendars(), this.family.members()));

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
    return first ? newDraft(this.day(), first.id, family.timeZone, new Date(), this.at()) : null;
  });

  protected readonly people = computed(() => {
    const draft = this.draft();
    return draft ? peopleChoices(draft, this.calendar.calendars(), this.family.members()) : [];
  });
  protected readonly togglePerson = togglePerson;
  protected readonly remindChoices = remindChoices;
  /** A display shows private events only as busy, so it cannot make one. */
  protected readonly isDisplay = this.session.isDisplay;

  /** Describe it belongs to a new event only, never an edit or a copy. */
  protected readonly describing = computed(() => !this.event() && !this.copy() && this.session.canDescribe());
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
  /** Save was tried with no title: the title field says so, scrolled into view and focused. */
  protected readonly titleMissing = signal(false);
  protected readonly titleProblem = TITLE_PROBLEM;
  private readonly titleInput = viewChild<ElementRef<HTMLInputElement>>('title');

  protected readonly weekStartsOn = computed(() => this.family.family()?.weekStartsOn ?? 'Monday');
  protected readonly today = computed(() => {
    const family = this.family.family();
    return family ? dayIn(family.timeZone, this.clock.now()) : null;
  });

  /** A new start keeps the event's length, as on the wall. */
  protected setStartTime(time: string): void {
    const draft = this.draft();
    if (draft) {
      const moved = startAt(draft, time);
      this.set({ startTime: moved.startTime, endDate: moved.endDate, endTime: moved.endTime });
    }
  }

  protected set(change: Partial<EventDraft>): void {
    if (this.busy() || this.uncertain()) return;
    const draft = this.draft();
    if (draft) {
      this.edits.set(revise(draft, { ...draft, ...change }, this.following()));
      this.message.set(null);
      this.titleMissing.set(false);
    }
  }

  /** Asks before deleting; a problem with an earlier save no longer applies. */
  protected askDelete(): void {
    this.message.set(null);
    this.titleMissing.set(false);
    this.confirmingDelete.set(true);
  }

  /** All events of a series keep their own days and share a calendar; see the wall's dialog. */
  protected setScope(scope: 'this' | 'following' | 'all'): void {
    const draft = this.draft();
    const event = this.event();
    const family = this.family.family();
    if (!draft || !event || !family) {
      return;
    }
    const original = draftOf(event, family.timeZone);
    this.scope.set(scope);
    this.set(scope === 'all' ? onDayOf(draft, original)
      : scope === 'this' ? { calendarId: original.calendarId, recurrence: original.recurrence } : {});
  }

  /** A new first day moves the last day with it, so the event keeps its length. */
  protected setStartDate(startDate: Day): void {
    const draft = this.draft();
    if (draft && startDate) {
      const length = Date.parse(draft.endDate) - Date.parse(draft.startDate);
      const endDate = new Date(Date.parse(startDate) + length).toISOString().slice(0, 10);
      this.set({ startDate, endDate });
    }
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
      // Said beside the title, which has scrolled out of sight by the time Save is in reach.
      this.titleMissing.set(true);
      const title = this.titleInput()?.nativeElement;
      title?.focus({ preventScroll: true });
      title?.scrollIntoView?.({ block: 'center' });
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
    const family = this.family.family();
    if (refusal.changed && family) {
      this.edits.set(draftOf(refusal.changed, family.timeZone));
    }
    this.message.set(refusal.message);
  }
}

