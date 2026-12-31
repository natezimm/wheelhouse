import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { CalendarEvent, CalendarStore } from '../core/calendar';
import { CalendarView, periodOf, stepFrom } from '../core/calendar-period';
import { Clock } from '../core/clock';
import { Day, dayIn, formatDay, timeIn } from '../core/days';
import { FamilyStore } from '../core/family';
import { SessionStore } from '../core/session';
import { inNightHours } from '../core/theme';
import { ViewPreferences } from '../core/view-preferences';
import { WeatherStore } from '../core/weather';
import { CalendarConnection } from '../shared/calendar-connection';
import { CalendarFilter } from '../shared/calendar-filter';
import { CalendarSaveStatus } from '../shared/calendar-save-status';
import { CalendarToolbar } from '../shared/calendar-toolbar';
import { CountdownStrip } from '../shared/countdown-strip';
import { DemoNotice } from '../shared/demo-notice';
import { EventDetails } from '../shared/event-details';
import { keepFocus } from '../shared/keep-focus';
import { DayView } from './day-view';
import { EventDialog } from './event-dialog';
import { MonthView } from './month-view';
import { PairingScreen } from './pairing-screen';
import { WallGlance } from './wall-glance';
import { WallKeeper } from '../core/wall-keeper';
import { WallWeather } from './wall-weather';
import { GridSlot, WeekView } from './week-view';
import { Icon } from '../shared/icon';

/** How long the wall stays on another day, week or month after the last touch before it comes back to now. */
export const RETURN_AFTER_MS = 2 * 60_000;

/** How long the wall stays on the calendar after the last touch before it shows today at a glance. */
export const GLANCE_AFTER_MS = 10 * 60_000;

/**
 * How long a half-typed event waits under the glance after the last touch before the wall lets it go. Someone called
 * away from the wall finds it where they left it, and one nobody comes back to does not stop the wall from
 * reloading for a new release.
 */
export const DRAFT_KEPT_MS = 60 * 60_000;

/** How often the wall checks in: it picks up changes from the phones, and the server sees it is still there. */
export const CHECK_IN_EVERY_MS = 5 * 60_000;

/**
 * The wall display: the time, date and family, a chip per person to filter the calendar and
 * today's weather; a toolbar with how up to date the calendar is; then the calendar by day,
 * week or month filling the rest. Sized for 1920 × 1080. A display that is not signed in to a
 * family shows a pairing code instead.
 */
@Component({
  providers: [WallKeeper],
  selector: 'app-wall-shell',
  imports: [Icon, 
    CalendarConnection,
    CalendarFilter,
    CalendarSaveStatus,
    CalendarToolbar,
    CountdownStrip,
    DayView,
    DemoNotice,
    EventDetails,
    EventDialog,
    MonthView,
    PairingScreen,
    WallGlance,
    WallWeather,
    WeekView,
  ],
  template: `
    @if (showPairing()) {
      <app-pairing-screen [cancellable]="pairingChosen()" (paired)="paired()" (cancelled)="backFromPairing()" />
    } @else {
      <header>
        <div class="now">
          @if (now(); as now) {
            <button type="button" class="clock" aria-label="Show today at a glance" (click)="glance()">{{ now.time }}<span class="meridiem">{{ now.meridiem }}</span><app-icon name="expand" size="lg" class="cue" /></button>
            <span class="date">
              <span class="weekday">{{ now.weekday }}</span>
              <span class="detail">{{ now.date }}@if (family.family(); as f) { · {{ f.name }}}</span>
            </span>
          }
        </div>
        <app-calendar-filter [solo]="true" />
        <div class="end">
          <app-wall-weather />
          @if (session.isDemo()) {
            <!-- On the demo the wall starts with a copy of its own; pairing joins the phone's copy. -->
            <div class="demo">
              <span>Demo family</span>
              <button #pair type="button" (click)="pairingChosen.set(true)">Pair with a phone</button>
            </div>
          } @else {
            <app-demo-notice />
          }
        </div>
      </header>
      <!-- Drawn only by a theme that has one: Groovy's three stripes. -->
      <div class="band" aria-hidden="true"><span></span><span></span><span></span></div>

      <main>
      @if (period(); as period) {
        <app-calendar-toolbar
          layout="wall"
          [view]="view()"
          (viewChange)="choose($event)"
          [period]="period"
          [canAdd]="canAdd()"
          (today)="focus.set(null)"
          (step)="step($event)"
          (add)="addEvent()"
        >
          <app-calendar-connection status layout="wall" />
          <app-countdown-strip extras layout="wall" />
        </app-calendar-toolbar>
      } @else {
        <app-calendar-connection layout="wall" />
      }

      <section #card class="card" tabindex="-1" aria-label="Calendar">
        @if (family.state().status === 'ready') {
          @switch (view()) {
            @case ('day') {
              <app-day-view animate.enter="view-in"
                [focus]="focus()"
                layout="wall"
                [selected]="selected()"
                [canAdd]="canAdd()"
                (inspect)="selected.set($event)"
                (create)="addAt($event)"
              />
            }
            @case ('week') {
              <app-week-view animate.enter="view-in" [rolling]="true"
                [focus]="focus()"
                layout="wall"
                [selected]="selected()"
                [canAdd]="canAdd()"
                (inspect)="selected.set($event)"
                (openDay)="openDay($event)"
                (create)="addAt($event)"
              />
            }
            @case ('month') {
              <app-month-view animate.enter="view-in" [focus]="focus()" (opened)="openDay($event)" />
            }
          }
        }
        <app-calendar-save-status class="toast" />
        @if (selected(); as id) {
          <app-event-details animate.enter="overlay-in" animate.leave="overlay-out" [eventId]="id" layout="wall" (closed)="selected.set(null)" (edit)="editEvent($event)" (remove)="editEvent($event, true)" (duplicate)="duplicate($event)" />
        }
      </section>
      </main>

      @if (editing(); as open) {
        <app-event-dialog animate.enter="overlay-in" animate.leave="overlay-out" [event]="open.event" [day]="open.day" [at]="open.at" [deleting]="open.deleting" [copy]="open.copy ?? null" [wall]="true" (closed)="editing.set(null)" />
      }
      @if (glancing()) {
        <app-wall-glance animate.leave="overlay-out overlay-whole" [dim]="night()" (woken)="wake()" />
      }
    }
  `,
  host: { '(pointerdown)': 'touched()', '(keydown)': 'touched()' },
  styles: `
    /* The toolbar and the calendar are the page's main part, laid out as the shell's own children. */
    main {
      display: contents;
    }

    :host {
      box-sizing: border-box;
      height: 100vh;
      padding: var(--space-9) var(--space-10) var(--space-9);
      display: flex;
      flex-direction: column;
      gap: var(--space-7);
    }

    header {
      height: 72px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: var(--space-10);
    }

    .now {
      min-width: 430px;
      display: flex;
      align-items: center;
      gap: var(--space-8);
    }

    .clock {
      font-variant-numeric: tabular-nums;
      min-height: 56px;
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      cursor: pointer;
      font-family: var(--font-display);
      font-size: var(--text-7xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      letter-spacing: -0.03em;
      line-height: 1;
      white-space: nowrap;
    }

    /* Two arrows opening outward: the clock is a button, and opens today at a glance. */
    .cue {
      margin-left: var(--space-5);
      color: var(--faint);
      vertical-align: 0.5em;
    }

    .meridiem {
      margin-left: var(--space-3);
      font-size: var(--text-4xl);
      font-weight: 500;
      letter-spacing: 0;
      color: var(--muted);
    }

    .date {
      padding-left: var(--space-8);
      border-left: var(--control-border);
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .weekday {
      font-family: var(--font-display);
      font-size: var(--text-4xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      line-height: 1.1;
    }

    .detail {
      font-size: var(--text-xl);
      font-weight: 500;
      color: var(--muted);
      white-space: nowrap;
    }

    app-calendar-filter {
      flex: 1;
      min-width: 0;
      justify-content: center;
    }

    .end {
      min-width: 330px;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: var(--space-8);
    }

    .demo {
      display: flex;
      align-items: center;
      gap: var(--space-6);
      padding: 0 0 0 var(--space-8);
      border: var(--track-border);
      border-radius: var(--pill);
      background: var(--track);
      color: var(--muted);
      font-size: var(--text-base);
      font-weight: 600;
      white-space: nowrap;
    }

    .demo button {
      min-height: 56px;
      padding: 0 var(--space-9);
      border: 0;
      border-radius: var(--pill);
      background: var(--segment);
      box-shadow: var(--raised);
      color: var(--on-segment);
      font: 700 var(--text-lg) var(--font-body);
      cursor: pointer;
    }

    app-calendar-toolbar {
      height: 64px;
      flex-shrink: 0;
    }

    /* Countdowns give way, ending their titles early, before the controls or a connection problem do. */
    app-countdown-strip {
      flex: 0 1000 auto;
      min-width: 0;
      max-width: 44%;
      margin-right: var(--space-4);
    }

    /* The calendar fills its card edge to edge, unlike the forms' cards. */
    .card {
      position: relative;
      flex: 1;
      min-height: 0;
      padding: 0;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      border: var(--card-border);
      border-radius: var(--card-radius);
      background: var(--surface);
      box-shadow: var(--card-shadow);
    }

    .band {
      flex-shrink: 0;
      margin-top: calc(-1 * var(--space-2));
      display: var(--band-display);
      flex-direction: column;
      gap: var(--space-2);
    }

    .band span {
      height: 5px;
      border-radius: var(--radius-xs);
      background: var(--band-1);
    }

    .band span:nth-child(2) {
      background: var(--band-2);
    }

    .band span:nth-child(3) {
      background: var(--band-3);
    }

    app-day-view,
    app-week-view,
    app-month-view {
      flex: 1;
    }

    /* Save feedback floats over the bottom of the calendar instead of taking a footer. */
    .toast {
      position: absolute;
      left: 50%;
      bottom: 24px;
      transform: translateX(-50%);
      z-index: 2;
    }
  `,
})
export class WallShell {
  protected readonly clock = inject(Clock);
  protected readonly family = inject(FamilyStore);
  protected readonly calendar = inject(CalendarStore);
  protected readonly session = inject(SessionStore);
  private readonly weather = inject(WeatherStore);
  private readonly preferences = inject(ViewPreferences);
  private readonly keeper = inject(WallKeeper);

  /** Which view is on screen, the one the wall had last, and a day it shows; null means around today. */
  protected readonly view = signal<CalendarView>(this.preferences.view('wall'));
  protected readonly focus = signal<Day | null>(null);

  /** The event whose details are open, by id. */
  protected readonly selected = signal<string | null>(null);

  /** The event being added (no event) or changed in the dialog, or null when it is closed. */
  protected readonly editing = signal<{ event: CalendarEvent | null; day: Day; at: string | null; deleting: boolean; copy?: CalendarEvent } | null>(null);
  private readonly dialog = viewChild(EventDialog);
  private readonly week = viewChild(WeekView);
  private readonly dayView = viewChild(DayView);
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');
  private readonly pairButton = viewChild<ElementRef<HTMLElement>>('pair');
  private readonly injector = inject(Injector);

  /** Whether any calendar takes new events; a family with none has nothing to add to. */
  protected readonly canAdd = computed(() => this.calendar.calendars().some((calendar) => calendar.canWrite));

  /** A demo visitor asked to pair this wall with their phone. */
  protected readonly pairingChosen = signal(false);

  protected readonly showPairing = computed(
    () => this.pairingChosen() || (this.family.state().status === 'private' && !this.session.demoUnavailable()),
  );

  private readonly today = computed(() => {
    const family = this.family.family();
    return family ? dayIn(family.timeZone, this.clock.now()) : null;
  });

  /** The time and date in the family's zone, not the display's. */
  protected readonly now = computed(() => {
    const family = this.family.family();
    const today = this.today();
    if (!family || !today) {
      return null;
    }
    const [time, meridiem] = timeIn(family.timeZone, this.clock.now()).split(/\s/);
    return {
      time,
      meridiem: meridiem.toLowerCase(),
      weekday: formatDay(today, { weekday: 'long' }),
      date: formatDay(today, { month: 'long', day: 'numeric' }),
    };
  });

  protected readonly period = computed(() => {
    const family = this.family.family();
    const today = this.today();
    return family && today ? periodOf(this.view(), this.focus() ?? today, today, family.weekStartsOn, true) : null;
  });

  /** Whether today at a glance covers the calendar. */
  protected readonly glancing = signal(false);

  /** The family's night hours, when the glance turns dark and dim. */
  protected readonly night = computed(() => {
    const family = this.family.family();
    return !!family && inNightHours(family, this.clock.now());
  });

  constructor() {
    this.family.load();
    this.touched();
    // A reload loses nothing while the glance shows with no draft waiting under it, or while nothing is open or still saving.
    this.keeper.start(
      () => this.calendar.pending().length === 0 && !this.draftHeld() && (this.glancing() || (!this.editing() && !this.selected() && !this.pairingChosen())),
    );
    const timer = setInterval(() => {
      this.family.refresh();
      this.weather.refresh();
    }, CHECK_IN_EVERY_MS);
    // A tablet added to its home screen from here opens the wall, full screen, not the phone screens.
    const manifest = inject(DOCUMENT).querySelector('link[rel=manifest]');
    const usual = manifest?.getAttribute('href');
    manifest?.setAttribute('href', 'wall.webmanifest');
    inject(DestroyRef).onDestroy(() => {
      if (usual) manifest?.setAttribute('href', usual);
      clearInterval(timer);
      clearTimeout(this.idle);
      clearTimeout(this.resting);
      clearTimeout(this.lettingGo);
    });
  }

  private idle?: ReturnType<typeof setTimeout>;
  private resting?: ReturnType<typeof setTimeout>;
  private lettingGo?: ReturnType<typeof setTimeout>;

  /**
   * Any touch or key restarts the wait before the wall comes back to now, so nobody leaves it on next
   * month, and the longer wait before it shows today at a glance.
   */
  protected touched(): void {
    clearTimeout(this.idle);
    clearTimeout(this.resting);
    clearTimeout(this.lettingGo);
    this.idle = setTimeout(() => this.returnToNow(), RETURN_AFTER_MS);
    this.resting = setTimeout(() => this.rest(), GLANCE_AFTER_MS);
    this.lettingGo = setTimeout(() => this.letGo(), DRAFT_KEPT_MS);
  }

  /** Whether the open editor holds something typed, or a save still going or to check. */
  private draftHeld(): boolean {
    return !!this.editing() && !!this.dialog()?.holdsWork();
  }

  /**
   * Left alone long enough: today at a glance, over an editor that holds work, which a touch brings
   * back. A save that could not be confirmed is checked again now and each time this comes round,
   * since nobody is there to press Check save.
   */
  private rest(): void {
    this.checkSaves();
    if (!this.glancing()) this.glance();
    if (this.calendar.pending().length > 0) {
      this.resting = setTimeout(() => this.rest(), GLANCE_AFTER_MS);
    }
  }

  private checkSaves(): void {
    // The editor checks its own save, so it closes once that is confirmed.
    this.dialog()?.recheck();
    for (const op of this.calendar.pending().filter((op) => op.status === 'uncertain')) {
      this.calendar.retry(op.id).subscribe({ error: () => {} });
    }
  }

  /** Nobody came back to the half-typed event: close it, unless its save is still going or to check. */
  private letGo(): void {
    if (this.calendar.pending().length > 0) {
      this.lettingGo = setTimeout(() => this.letGo(), GLANCE_AFTER_MS);
      return;
    }
    this.editing.set(null);
  }

  /** Shows today at a glance now, over the calendar brought back to now. */
  protected glance(): void {
    if (this.family.state().status !== 'ready') return;
    this.returnToNow();
    this.glancing.set(true);
  }

  /** A touch on the glance brings the calendar back. */
  protected wake(): void {
    this.glancing.set(false);
    this.touched();
    // An editor that waited under the glance takes the keyboard back.
    if (this.editing()) {
      // After the glance has handed focus back to what opened the editor, which is behind it.
      afterNextRender(() => queueMicrotask(() => this.dialog()?.panel()?.nativeElement.focus({ preventScroll: true })), { injector: this.injector });
    }
  }

  /**
   * Keeps the view but shows the current day, week or month again, scrolled to now, for
   * everyone, with any details closed. An editor closes only if nothing in it has changed and no save is still
   * going, so a half-typed event is never lost.
   */
  private returnToNow(): void {
    this.focus.set(null);
    this.calendar.showAll();
    this.selected.set(null);
    this.dialog()?.closePickers();
    this.week()?.scrollToNow();
    this.dayView()?.scrollToNow();
    if (this.editing() && !this.dialog()?.holdsWork() && this.calendar.pending().length === 0) {
      this.editing.set(null);
    }
  }

  protected choose(view: CalendarView): void {
    this.view.set(view);
    this.preferences.remember('wall', view);
  }

  protected step(by: number): void {
    const today = this.today();
    if (today) {
      this.focus.set(stepFrom(this.view(), this.focus() ?? today, by));
    }
  }

  /** A new event goes on the day on screen in the day view, otherwise on today. */
  protected addEvent(): void {
    const today = this.today();
    if (today) {
      this.editing.set({ event: null, day: (this.view() === 'day' && this.focus()) || today, at: null, deleting: false });
    }
  }

  /** An empty half hour tapped on the grid starts a new event there. */
  protected addAt(slot: GridSlot): void {
    this.editing.set({ event: null, day: slot.day, at: slot.time, deleting: false });
  }

  /** Edit or Delete in an event's details opens the editor, which asks first before deleting. */
  protected editEvent(event: CalendarEvent, deleting = false): void {
    this.selected.set(null);
    this.editing.set({ event, day: event.startDate ?? dayIn(this.family.family()!.timeZone, event.startsAt!), at: null, deleting });
  }

  /** Duplicate in an event's details opens a new event like it, in the editor. */
  protected duplicate(event: CalendarEvent): void {
    this.selected.set(null);
    this.editing.set({ event: null, day: event.startDate ?? dayIn(this.family.family()!.timeZone, event.startsAt!), at: null, deleting: false, copy: event });
  }

  /** A day tapped in the month or the week opens on its own. */
  protected openDay(day: Day): void {
    this.selected.set(null);
    this.focus.set(day);
    this.choose('day');
    // The heading or "+N" that opened it is gone with the week, so the keyboard carries on in the day.
    keepFocus(this.injector, () => this.card()?.nativeElement);
  }

  /** Back from the pairing screen to the family, with the keyboard back on the button that opened it. */
  protected backFromPairing(): void {
    this.pairingChosen.set(false);
    keepFocus(this.injector, () => this.pairButton()?.nativeElement);
  }

  /** Signed in now: show the family the display was paired with. */
  protected paired(): void {
    this.pairingChosen.set(false);
    this.family.load();
  }
}
