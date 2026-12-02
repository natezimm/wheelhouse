import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { CalendarEvent, CalendarStore } from '../core/calendar';
import { CalendarView, VIEWS, periodOf, stepFrom } from '../core/calendar-period';
import { Clock } from '../core/clock';
import { Day, addDays, dayIn, formatDay } from '../core/days';
import { FamilyStore } from '../core/family';
import { SessionStore } from '../core/session';
import { ViewPreferences } from '../core/view-preferences';
import { WeatherStore } from '../core/weather';
import { EventSheet } from '../phone/event-sheet';
import { SignIn } from '../phone/sign-in';
import { CalendarConnection } from '../shared/calendar-connection';
import { CalendarFilter } from '../shared/calendar-filter';
import { CalendarSaveStatus } from '../shared/calendar-save-status';
import { CalendarToolbar } from '../shared/calendar-toolbar';
import { DemoNotice } from '../shared/demo-notice';
import { DemoTour } from '../shared/demo-tour';
import { DemoWelcome, rememberWelcomeSeen, welcomeSeen } from '../shared/demo-welcome';
import { EventDetails } from '../shared/event-details';
import type { AskAddAt } from '../shared/ask-panel';
import { AskPanel } from '../shared/ask-panel';
import { EventSearch, SearchPick } from '../shared/event-search';
import { keepFocus } from '../shared/keep-focus';
import { ShortcutHelp, shortcutOf } from '../shared/shortcut-help';
import { WeatherIcon } from '../shared/weather-icon';
import { DayView } from '../wall/day-view';
import { EventDialog } from '../wall/event-dialog';
import { MonthView } from '../wall/month-view';
import { GridSlot, WeekView } from '../wall/week-view';
import { PhoneDay } from './phone-day';
import { PhoneMonth } from './phone-month';
import { PhoneWeek } from './phone-week';

/** From this width the calendar is laid out for a desktop window rather than a phone. */
export const DESKTOP_QUERY = '(min-width: 768px)';

/**
 * The calendar at <code>/</code>, for phones and desktop browsers alike. Below 768 px: a header,
 * the view switch with a Settings button beside it, and the view. From 768 px: a rail on the left, a
 * toolbar and the calendar in a card. The layout follows the window without changing the
 * route, and keeps the date, filters and any open editor as it does.
 */
@Component({
  selector: 'app-calendar-home',
  imports: [
    AskPanel,
    CalendarConnection,
    CalendarFilter,
    CalendarSaveStatus,
    CalendarToolbar,
    DayView,
    DemoNotice,
    DemoTour,
    DemoWelcome,
    EventDetails,
    EventDialog,
    EventSearch,
    EventSheet,
    MonthView,
    PhoneDay,
    PhoneMonth,
    PhoneWeek,
    ShortcutHelp,
    RouterLink,
    RouterLinkActive,
    SignIn,
    WeatherIcon,
    WeekView,
  ],
  host: { '[class.wide]': 'wide()', '(document:keydown)': 'shortcut($event)' },
  template: `
    @if (wide()) {
      <nav class="rail" aria-label="Sections">
        <span class="mark" aria-hidden="true">W</span>
        <a routerLink="/" routerLinkActive="current" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"></rect><path d="M3.5 10h17M8 3v4M16 3v4"></path></svg>
          Calendar
        </a>
        <button type="button" (click)="searching.set(true)" [attr.aria-pressed]="searching()" title="Search events (/)">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.6-3.6"></path></svg>
          Search
        </button>
        @if (session.canAsk()) {
          <button type="button" (click)="askAbout('')" [attr.aria-pressed]="asking() !== null" title="Ask the calendar (A)">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"></path><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"></path></svg>
            Ask
          </button>
        }
        <a routerLink="/settings">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"></path><circle cx="12" cy="12" r="3"></circle></svg>
          Settings
        </a>
        <app-demo-notice class="demo" [short]="true" />
      </nav>
    }

    <main>
      @if (signingIn()) {
        <app-sign-in [outcome]="signin()" />
      } @else if (wide()) {
        @if (period(); as period) {
          <app-calendar-toolbar [view]="view()" (viewChange)="choose($event)" [period]="period" [canAdd]="canAdd()" (today)="focus.set(null)" (step)="step($event)" (add)="add()">
            <app-calendar-connection status layout="desktop" />
            <div class="extras" extras>
              <app-calendar-filter [avatars]="true" />
              @if (weather.weather(); as today) {
                <span class="weather" [title]="today.description">
                  <app-weather-icon [icon]="today.icon" />{{ today.temperature }}°
                </span>
              }
            </div>
          </app-calendar-toolbar>
        } @else {
          <app-calendar-connection layout="desktop" />
        }
        <section #card class="card" tabindex="-1" aria-label="Calendar">
          @if (shown(); as day) {
            @switch (view()) {
              @case ('day') {
                <app-day-view animate.enter="view-in"
                  [focus]="day"
                  layout="desktop"
                  [selected]="selected()"
                  [canAdd]="canAdd()"
                  (inspect)="selected.set($event)"
                  (create)="addAt($event)"
                />
              }
              @case ('week') {
                <app-week-view animate.enter="view-in"
                  [focus]="day"
                  layout="desktop"
                  [selected]="selected()"
                  [canAdd]="canAdd()"
                  (inspect)="selected.set($event)"
                  (openDay)="openDay($event)"
                  (create)="addAt($event)"
                />
              }
              @case ('month') {
                <app-month-view animate.enter="view-in" [focus]="day" layout="desktop" (opened)="openDay($event)" />
              }
            }
          }
          <app-calendar-save-status class="toast" />
          @if (helping()) {
            <app-shortcut-help animate.enter="overlay-in" animate.leave="overlay-out" [ask]="session.canAsk()" (closed)="helping.set(false)" />
          }
          @if (selected(); as id) {
            <app-event-details animate.enter="overlay-in" animate.leave="overlay-out" [eventId]="id" [copy]="pickedCopy()" layout="desktop" (closed)="selected.set(null)" (edit)="edit($event)" (remove)="edit($event, true)" (duplicate)="duplicate($event)" />
          }
        </section>
        @if (welcoming()) {
          <app-demo-welcome layout="desktop" (closed)="closeWelcome()" (tour)="startTour()" />
        }
      } @else {
        <header>
          <div class="title">
            <span class="subtitle"><app-calendar-connection layout="phone" show="live" /><span class="text">{{ heading().subtitle }}</span></span>
            <h1 [style.--chars]="heading().title.length">{{ heading().title }}</h1>
          </div>
          @if (period(); as period) {
            <!-- The day's week strip already leads back to today. -->
            @if (!period.isCurrent && view() !== 'day') {
              <button type="button" class="today" (click)="focus.set(null)">Today</button>
            }
            <button type="button" class="arrow" [attr.aria-label]="'Previous ' + period.unit" (click)="step(-1)">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>
            </button>
            <button type="button" class="arrow" [attr.aria-label]="'Next ' + period.unit" (click)="step(1)">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>
            </button>
          }
          @if (canAdd()) {
            <button type="button" class="add" aria-label="Add event" (click)="add()">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>
            </button>
          }
        </header>

        <app-calendar-connection layout="phone" show="problems" />

        @if (welcoming()) {
          <app-demo-welcome (closed)="closeWelcome()" (tour)="startTour()" />
        }

        @if (shown(); as day) {
          <div class="switch-bar">
            <div class="view-switch" role="group" aria-label="View">
              @for (option of views; track option.view) {
                <button type="button" [attr.aria-pressed]="view() === option.view" (click)="choose(option.view)">{{ option.label }}</button>
              }
            </div>
            <button type="button" class="round search" aria-label="Search events" title="Search events" (click)="searching.set(true)">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.6-3.6"></path></svg>
            </button>
            <!-- The phone's only other section; Settings leads back here. -->
            <a class="round settings" routerLink="/settings" aria-label="Settings" title="Settings">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"></path><circle cx="12" cy="12" r="3"></circle></svg>
            </a>
          </div>
          @switch (view()) {
            @case ('day') {
              <app-phone-day animate.enter="view-in" [focus]="day" (pick)="focus.set($event)" (inspect)="selected.set($event)" (add)="add()" />
            }
            @case ('week') {
              <app-phone-week animate.enter="view-in" [focus]="day" (inspect)="selected.set($event)" />
            }
            @case ('month') {
              <app-phone-month animate.enter="view-in" [focus]="day" (pick)="focus.set($event)" (openDay)="openDay($event)" (inspect)="selected.set($event)" />
            }
          }
        }

        <app-demo-notice class="demo" />
        <app-calendar-save-status class="toast" />
      }
    </main>

    @if (!wide()) {
      @if (selected(); as id) {
        <app-event-details animate.enter="overlay-in" animate.leave="overlay-out" [eventId]="id" [copy]="pickedCopy()" layout="phone" (closed)="selected.set(null)" (edit)="edit($event)" (remove)="edit($event, true)" (duplicate)="duplicate($event)" />
      }
    }

    @if (searching()) {
      <app-event-search animate.enter="overlay-in" animate.leave="overlay-out" [layout]="wide() ? 'desktop' : 'phone'" [ask]="session.canAsk()" (closed)="searching.set(false)" (picked)="pick($event)" (askInstead)="askAbout($event)" />
    }

    @if (asking(); as question) {
      <!-- Its own small chunk, fetched the first time someone asks, so the calendar loads no slower. -->
      @defer (on immediate) {
        <app-ask-panel
          animate.enter="overlay-in" animate.leave="overlay-out"
          [layout]="wide() ? 'desktop' : 'phone'"
          [question]="question.text"
          (closed)="asking.set(null)"
          (picked)="pick($event)"
          (openDay)="openAnswerDay($event)"
          (addAt)="addFromAnswer($event)"
          (searchInstead)="searchFromAnswer()"
        />
      }
    }

    @if (touring()) {
      <app-demo-tour [layout]="wide() ? 'desktop' : 'phone'" (closed)="touring.set(false)" />
    }

    @if (editing(); as open) {
      @if (open.wide) {
        <app-event-dialog animate.enter="overlay-in" animate.leave="overlay-out" [event]="open.event" [day]="open.day" [at]="open.at" [deleting]="open.deleting" [copy]="open.copy ?? null" [describe]="true" (closed)="editing.set(null)" />
      } @else {
        <app-event-sheet animate.enter="overlay-in overlay-whole" animate.leave="overlay-out overlay-whole" [event]="open.event" [day]="open.day" [at]="open.at" [deleting]="open.deleting" [copy]="open.copy ?? null" (closed)="editing.set(null)" />
      }
    }
  `,
  styles: `
    :host {
      box-sizing: border-box;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
    }

    main {
      flex: 1;
      min-width: 0;
      box-sizing: border-box;
      padding: var(--space-8) var(--space-7) 0;
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
    }

    app-sign-in {
      margin: auto 0;
    }

    /* The phone. */
    header {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }

    .title {
      flex: 1;
      min-width: 0;
      container-type: inline-size;
      display: flex;
      flex-direction: column;
    }

    .subtitle {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-width: 0;
      font-size: var(--text-md);
      font-weight: 600;
      color: var(--muted);
    }

    .subtitle .text {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      /* As large as fits beside the buttons, up to 32 px: a week's dates and a Today button share a narrow phone. */
      font-size: clamp(18px, calc(100cqi / (var(--chars, 8) * var(--title-em))), 32px);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      letter-spacing: -0.02em;
      line-height: 1.15;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    header button {
      flex-shrink: 0;
      height: 44px;
      border: 0;
      border-radius: var(--pill);
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    .arrow {
      width: 44px;
      background: transparent;
    }

    .today {
      padding: 0 var(--space-7);
      border: var(--control-border) !important;
      background: var(--surface);
      box-shadow: var(--control-shadow);
      font: 700 14px var(--font-body);
    }

    .add {
      width: 44px;
      margin-left: var(--space-1);
      border: var(--primary-border) !important;
      background: var(--primary) !important;
      box-shadow: var(--primary-shadow);
      color: var(--on-primary) !important;
    }

    /* The switch stays at the top while a long week or month scrolls under it. */
    .switch-bar {
      position: sticky;
      top: 0;
      z-index: 3;
      margin: calc(-1 * var(--space-4)) calc(-1 * var(--space-7));
      padding: var(--space-4) var(--space-7);
      background: var(--ground);
    }

    .switch-bar {
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    .view-switch {
      flex: 1;
      min-width: 0;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .view-switch button {
      padding: 0 var(--space-4);
    }

    /* Round buttons as tall as the switch, drawn like the header's Today button. */
    .round {
      flex-shrink: 0;
      padding: 0;
      cursor: pointer;
      align-self: stretch;
      width: 52px;
      box-sizing: border-box;
      border: var(--control-border);
      border-radius: var(--pill);
      background: var(--surface);
      box-shadow: var(--control-shadow);
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .subtitle app-calendar-connection {
      flex-shrink: 0;
    }

    .demo {
      align-self: flex-start;
      margin: var(--space-2) 0 var(--space-8);
    }

    main > .toast {
      position: fixed;
      left: 16px;
      right: 16px;
      bottom: 20px;
      z-index: 4;
      display: flex;
      justify-content: center;
    }

    /* A desktop window: rail, toolbar and the calendar in a card that fills the rest. */
    :host(.wide) {
      height: 100vh;
      flex-direction: row;
    }

    :host(.wide) main {
      min-height: 0;
      padding: var(--space-7) var(--space-8) var(--space-8) var(--space-2);
    }

    .rail {
      width: 76px;
      flex-shrink: 0;
      box-sizing: border-box;
      padding: var(--space-8) 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-5);
    }

    .rail .mark {
      width: 40px;
      height: 40px;
      margin-bottom: var(--space-7);
      box-sizing: border-box;
      border: var(--today-num-border);
      border-radius: var(--radius-sm);
      background: var(--today-num);
      color: var(--on-today-num);
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: var(--font-display);
      font-size: var(--text-3xl);
      font-weight: 700;
    }

    .rail a,
    .rail button {
      width: 60px;
      padding: 0;
      border: 0;
      background: none;
      font-family: inherit;
      cursor: pointer;
      height: 56px;
      border-radius: var(--radius-md);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--space-1);
      color: var(--quiet);
      font-size: var(--text-xs);
      font-weight: 600;
      text-decoration: none;
    }

    .rail button[aria-pressed='true'],
    .rail a.current {
      background: var(--segment);
      box-shadow: var(--raised);
      color: var(--on-segment);
      font-weight: 700;
    }

    .rail .demo {
      margin: auto 0 0;
      align-self: center;
    }

    app-calendar-toolbar {
      min-height: 48px;
      flex-shrink: 0;
    }

    .extras {
      display: flex;
      align-items: center;
      gap: var(--space-5);
      margin-right: var(--space-5);
    }

    .weather {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      font-size: var(--text-base);
      font-weight: 600;
      color: var(--notice-ink);
    }

    .weather app-weather-icon {
      width: 24px;
      height: 24px;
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
      border-radius: var(--radius-lg);
      background: var(--surface);
      box-shadow: var(--card-shadow);
    }

    .card app-day-view,
    .card app-week-view,
    .card app-month-view {
      flex: 1;
    }

    .card .toast {
      position: absolute;
      left: 50%;
      bottom: 20px;
      transform: translateX(-50%);
      z-index: 2;
    }

    /* Narrow desktop windows drop the weather before anything else. */
    @media (max-width: 1100px) {
      .weather {
        display: none;
      }
    }
  `,
})
export class CalendarHome {
  protected readonly calendar = inject(CalendarStore);
  protected readonly family = inject(FamilyStore);
  protected readonly session = inject(SessionStore);
  protected readonly weather = inject(WeatherStore);
  private readonly clock = inject(Clock);
  private readonly injector = inject(Injector);
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');
  private readonly preferences = inject(ViewPreferences);

  protected readonly views = VIEWS;

  /** Set by the API when Google sent someone back without signing them in: refused or failed. */
  readonly signin = input<string>();

  /** A reminder tapped on the phone opens its event: ?day=2026-10-12&event=<id>. */
  readonly openingDay = input<string>(undefined, { alias: 'day' });
  readonly openingEvent = input<string>(undefined, { alias: 'event' });

  private readonly media = typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null;

  /** Whether the window is desktop width. It follows resizing; the view does not. */
  protected readonly wide = signal(!!this.media?.matches);

  /** The view: the one this context had last, Day on a phone and Week on a desktop the first time. */
  protected readonly view = signal<CalendarView>(this.preferences.view(this.wide() ? 'desktop' : 'phone'));

  /** A day the view shows; null means around today. */
  protected readonly focus = signal<Day | null>(null);

  /** The event whose details are open, by id: a drawer on a desktop, a sheet on a phone. */
  protected readonly selected = signal<string | null>(null);
  /** An event search found beyond the months the calendar keeps, which details show from search's answer. */
  protected readonly pickedCopy = signal<CalendarEvent | null>(null);

  /** The event being added (no event) or changed, and whether it opened in the desktop editor. */
  protected readonly editing = signal<{ event: CalendarEvent | null; day: Day; wide: boolean; at: string | null; deleting: boolean; copy?: CalendarEvent } | null>(null);

  /** Whether search is open. */
  protected readonly searching = signal(false);

  /** Ask the calendar, while open, with the question it started with (from Search's box, or none). */
  protected readonly asking = signal<{ text: string } | null>(null);

  /** Whether the list of keyboard shortcuts is open. */
  protected readonly helping = signal(false);

  protected readonly canAdd = computed(() => this.calendar.calendars().some((calendar) => calendar.canWrite));

  /** The demo's welcome, until this browser closes it once. */
  private readonly welcomeClosed = signal(welcomeSeen());
  // It steps aside while details, an editor or the shortcuts are open, so it never covers their buttons.
  protected readonly welcoming = computed(
    () => this.session.isDemo() && this.shown() !== null && !this.welcomeClosed() && !this.selected() && !this.editing() && !this.helping() && !this.searching() && !this.asking(),
  );

  protected closeWelcome(): void {
    rememberWelcomeSeen();
    this.welcomeClosed.set(true);
  }

  /** The demo's guided tour, which the welcome offers; it closes the welcome for good. */
  protected readonly touring = signal(false);

  protected startTour(): void {
    this.closeWelcome();
    // Its drag stop needs the hour grid, which a desktop's Month does not have.
    if (this.wide() && this.view() === 'month') this.choose('week');
    this.touring.set(true);
  }

  protected readonly signingIn = computed(() => this.family.state().status === 'private' && !this.session.demoUnavailable());

  private readonly today = computed(() => {
    const family = this.family.family();
    return family ? dayIn(family.timeZone, this.clock.now()) : null;
  });

  /** The day in view, once the family's zone is known. */
  protected readonly shown = computed(() => (this.family.state().status === 'ready' ? (this.focus() ?? this.today()) : null));

  protected readonly period = computed(() => {
    const family = this.family.family();
    const today = this.today();
    const day = this.shown();
    return family && today && day ? periodOf(this.view(), day, today, family.weekStartsOn) : null;
  });

  /** The phone's header: "Today" or the date, with the date and today's weather above it. */
  protected readonly heading = computed(() => {
    const period = this.period();
    const day = this.shown();
    if (!period || !day) {
      return { title: 'Calendar', subtitle: '' };
    }
    const today = this.today();
    const weather = this.weather.weather();
    const current = weather && period.isCurrent ? ` · ${weather.temperature}° ${weather.description.toLowerCase()}` : '';
    if (this.view() === 'day') {
      const title =
        day === today ? 'Today' : day === addDays(today!, 1) ? 'Tomorrow' : day === addDays(today!, -1) ? 'Yesterday' : formatDay(day, { weekday: 'long' });
      return { title, subtitle: `${formatDay(day, { weekday: 'short', month: 'short', day: 'numeric' })}${current}` };
    }
    if (this.view() === 'week') {
      // A week across a year's end keeps both years above its dates, so the dates fit.
      const last = addDays(period.end, -1);
      if (period.start.slice(0, 4) !== last.slice(0, 4)) {
        const short = (d: Day) => formatDay(d, { month: 'short', day: 'numeric' });
        return { title: `${short(period.start)} – ${short(last)}`, subtitle: `${period.start.slice(0, 4)} – ${last.slice(0, 4)}${current}` };
      }
      return { title: period.brief, subtitle: `${period.year}${current}` };
    }
    return { title: period.title, subtitle: `${period.year}${current}` };
  });

  constructor() {
    const follow = (change: MediaQueryListEvent) => this.wide.set(change.matches);
    this.media?.addEventListener('change', follow);
    inject(DestroyRef).onDestroy(() => this.media?.removeEventListener('change', follow));

    const router = inject(Router);
    effect(() => {
      const day = this.openingDay();
      const id = this.openingEvent();
      if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
      untracked(() => {
        // Its day in view, on a phone as Day, with its details open once that day is read, as a
        // search pick does; the address goes back to plain / so a reload shows today.
        this.focus.set(day);
        if (!this.wide()) this.view.set('day');
        if (id) this.selected.set(id);
        void router.navigate([], { queryParams: { day: null, event: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });

    this.family.load();
    effect(() => {
      const state = this.family.state();
      if (state.status === 'ready') {
        this.weather.show(state.family);
      }
    });
  }

  /**
   * A desktop window answers to keys, as a desktop calendar does: T for today, J/K or N/P to step,
   * D, W and M for the views, C for a new event, and, with an event's details open, E to edit it
   * and Delete to delete it. ? lists them. Nothing answers while an editor or the list is open.
   */
  protected shortcut(event: KeyboardEvent): void {
    const action = shortcutOf(event);
    if (!action || !this.wide() || this.signingIn() || this.editing() || this.helping() || this.searching() || this.asking() || this.touring() || !this.period()) {
      return;
    }
    const id = this.selected();
    if (id) {
      const open = this.calendar.allEvents().find((e) => e.id === id);
      const writable = !!open && !open.hidden && !open.pending && !this.calendar.isPending(open.id)
        && !!this.calendar.calendars().find((c) => c.id === open.calendarId)?.canWrite;
      if ((action === 'edit' || action === 'delete') && open && writable) {
        event.preventDefault();
        this.edit(open, action === 'delete');
      }
      return;
    }
    if (action === 'edit' || action === 'delete' || (action === 'create' && !this.canAdd())) {
      return;
    }
    event.preventDefault();
    switch (action) {
      case 'today':
        this.focus.set(null);
        break;
      case 'next':
      case 'previous':
        this.step(action === 'next' ? 1 : -1);
        break;
      case 'day':
      case 'week':
      case 'month':
        this.choose(action);
        break;
      case 'create':
        this.add();
        break;
      case 'search':
        this.searching.set(true);
        break;
      case 'ask':
        if (this.session.canAsk()) this.askAbout('');
        break;
      case 'help':
        this.helping.set(true);
        break;
    }
  }

  /** A view chosen is remembered for the context the window is in now. */
  protected choose(view: CalendarView): void {
    this.view.set(view);
    this.preferences.remember(this.wide() ? 'desktop' : 'phone', view);
  }

  protected step(by: number): void {
    const day = this.shown();
    if (day) {
      this.focus.set(stepFrom(this.view(), day, by));
    }
  }

  /** A day picked in the month or the week opens on its own. */
  protected openDay(day: Day): void {
    this.selected.set(null);
    this.focus.set(day);
    this.choose('day');
    // The heading or "+N" that opened it is gone with the week, so the keyboard carries on in the day.
    keepFocus(this.injector, () => this.card()?.nativeElement);
  }

  /**
   * An event picked in search: its day in view, on a phone as Day, with its details open once
   * that day is read.
   */
  protected pick({ event, cached }: SearchPick): void {
    const family = this.family.family();
    if (!family) return;
    this.pickedCopy.set(cached ? null : event);
    this.searching.set(false);
    this.asking.set(null);
    this.focus.set(event.startDate ?? dayIn(family.timeZone, event.startsAt!));
    if (!this.wide()) this.choose('day');
    this.selected.set(event.id);
  }

  /** Ask instead, from Search with what was typed there, or from the rail or the A key. */
  protected askAbout(text: string): void {
    this.searching.set(false);
    this.asking.set({ text });
  }

  /** "Open Saturday" on an answer: that day in view, on a phone as Day, as a search pick shows it. */
  protected openAnswerDay(day: Day): void {
    this.asking.set(null);
    this.focus.set(day);
    if (!this.wide()) this.choose('day');
  }

  /** "Add event at 1:30 pm" on an answer opens a new event there, unsaved, as tapping the grid does. */
  protected addFromAnswer({ day, time }: AskAddAt): void {
    this.asking.set(null);
    this.editing.set({ event: null, day, wide: this.wide(), at: time, deleting: false });
  }

  /** "Search instead" when Ask could not help. */
  protected searchFromAnswer(): void {
    this.asking.set(null);
    this.searching.set(true);
  }

  /** A new event goes on the day in view, or on today when it is in the week shown, or the week's first day. */
  protected add(): void {
    const period = this.period();
    const day = this.view() !== 'week' ? this.shown() : period?.isCurrent ? this.today() : period?.start;
    if (day) {
      this.editing.set({ event: null, day, wide: this.wide(), at: null, deleting: false });
    }
  }

  /** An empty half hour tapped on the grid starts a new event there. */
  protected addAt(slot: GridSlot): void {
    this.editing.set({ event: null, day: slot.day, wide: this.wide(), at: slot.time, deleting: false });
  }

  /** Edit or Delete in an event's details opens the editor, which asks first before deleting. */
  protected edit(event: CalendarEvent, deleting = false): void {
    const family = this.family.family();
    if (family) {
      this.selected.set(null);
      this.editing.set({ event, day: event.startDate ?? dayIn(family.timeZone, event.startsAt!), wide: this.wide(), at: null, deleting });
    }
  }

  /** Duplicate in an event's details opens a new event like it, in the editor. */
  protected duplicate(event: CalendarEvent): void {
    const family = this.family.family();
    if (family) {
      this.selected.set(null);
      this.editing.set({ event: null, day: event.startDate ?? dayIn(family.timeZone, event.startsAt!), wide: this.wide(), at: null, deleting: false, copy: event });
    }
  }
}
