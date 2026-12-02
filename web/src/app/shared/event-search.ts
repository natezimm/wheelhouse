import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { timeout } from 'rxjs';
import { CalendarEvent, colorOf, namesOf, spanOf, timeRange } from '../core/calendar';
import { Clock } from '../core/clock';
import { Day, dayIn, formatDay } from '../core/days';
import { FamilyStore } from '../core/family';
import { ModalFocus } from './modal-focus';

/** How long typing pauses before the search goes out. */
export const SEARCH_WAIT_MS = 250;

/** What the API answers: up to 30 events, one per series, upcoming first, and how many series matched. */
export interface SearchResponse {
  events: CalendarEvent[];
  total: number;
  /** Events found in Google beyond the months the calendar keeps, which can be shown but not changed. */
  notCached?: string[];
  /** False when Google could not be searched beyond those months. */
  complete?: boolean;
}

/** An event picked from the results, and whether the calendar keeps it (so it can be changed). */
export interface SearchPick {
  event: CalendarEvent;
  cached: boolean;
}

/** One found event as a row: its day and time, title, place and people. */
interface Found {
  event: CalendarEvent;
  cached: boolean;
  day: string;
  when: string;
  title: string;
  location: string | null;
  who: string;
  color: string;
  repeats: boolean;
}

type SearchState =
  | { status: 'idle' }
  | { status: 'searching'; q: string }
  | { status: 'done'; q: string; found: SearchResponse }
  | { status: 'failed'; q: string };

/**
 * Finds the family's events by title or place, from the phone's view switch, the desktop rail or
 * the / key: a sheet on the phone, a panel over a desktop window. Each repeating event shows once,
 * at its next time. Picking one opens its day with its details.
 */
@Component({
  selector: 'app-event-search',
  imports: [ModalFocus],
  host: { '[class]': 'layout()', '(keydown.escape)': 'closed.emit()' },
  template: `
    <button type="button" class="scrim" tabindex="-1" aria-label="Close search" (click)="closed.emit()"></button>
    <section class="panel" appModalFocus tabindex="-1" role="dialog" aria-modal="true" aria-label="Search events">
      <div class="top">
        <label class="box">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.6-3.6"></path></svg>
          <span class="visually-hidden">Search events</span>
          <input #box type="search" placeholder="Search events" autocomplete="off" enterkeyhint="search" maxlength="100" [value]="query()" (input)="type($any($event.target).value)" />
        </label>
        <button type="button" class="close" aria-label="Close" (click)="closed.emit()">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>
        </button>
      </div>

      @if (ask()) {
        <button type="button" class="ask-instead" (click)="askInstead.emit(query().trim())">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"></path><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"></path></svg>
          Ask instead
          <span class="ask-hint">“When are we all free Saturday?”</span>
        </button>
      }

      <p class="status" [class.lead]="advice()" role="status">{{ status() }}</p>
      @if (advice(); as advice) {
        <p class="advice">{{ advice }}</p>
      }

      @for (group of groups(); track group.name) {
        <h2>{{ group.name }}</h2>
        <ul>
          @for (row of group.rows; track row.event.id) {
            <li>
              <button type="button" class="row" [style.--member]="row.color" (click)="picked.emit({ event: row.event, cached: row.cached })">
                <span class="when"><span class="day">{{ row.day }}</span><span class="time">{{ row.when }}</span></span>
                <span class="what">
                  <span class="title">{{ row.title }}</span>
                  <span class="detail">{{ row.who }}@if (row.location) { · {{ row.location }}}@if (row.repeats) { · Repeats}</span>
                </span>
              </button>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    :host {
      position: fixed;
      inset: 0;
      z-index: 30;
      display: flex;
      justify-content: center;
      align-items: flex-start;
    }

    .scrim {
      position: absolute;
      inset: 0;
      width: 100%;
      border: 0;
      background: var(--scrim);
      cursor: pointer;
    }

    .panel {
      position: relative;
      width: 600px;
      max-width: calc(100% - 32px);
      max-height: 76vh;
      margin-top: 10vh;
      box-sizing: border-box;
      padding: var(--space-7) var(--space-7) var(--space-8);
      border-radius: var(--card-radius);
      background: var(--surface);
      box-shadow: var(--drawer-shadow);
      color: var(--ink);
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      overflow-y: auto;
      outline: none;
    }

    /* On a phone the search takes the whole screen, so the keyboard leaves room for results. */
    :host(.phone) {
      --panel-motion: motion-page;
    }

    :host(.phone) .panel {
      width: 100%;
      max-width: none;
      height: 100%;
      max-height: none;
      margin: 0;
      padding: var(--space-7) var(--space-7) var(--space-9);
      border-radius: 0;
      background: var(--ground);
    }

    .top {
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    .box {
      flex: 1;
      min-width: 0;
      height: 48px;
      padding: 0 var(--space-7);
      box-sizing: border-box;
      border: var(--control-border);
      border-radius: var(--pill);
      background: var(--field);
      color: var(--muted);
      display: flex;
      align-items: center;
      gap: var(--space-5);
    }

    :host(.phone) .box {
      background: var(--surface);
    }

    input {
      flex: 1;
      min-width: 0;
      height: 100%;
      border: 0;
      background: transparent;
      color: var(--ink);
      font: 600 17px var(--font-body);
      outline: none;
    }

    .box:focus-within {
      box-shadow: 0 0 0 2px var(--accent);
    }

    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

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

    /* Ask: a question about the calendar rather than words to find. */
    .ask-instead {
      align-self: flex-start;
      max-width: 100%;
      min-height: 44px;
      padding: var(--space-3) var(--space-7);
      box-sizing: border-box;
      border: var(--control-border);
      border-radius: var(--pill);
      background: color-mix(in srgb, var(--accent) 8%, var(--surface));
      color: var(--ink);
      display: flex;
      align-items: center;
      gap: var(--space-3);
      font: 700 14px var(--font-body);
      cursor: pointer;
    }

    .ask-instead svg {
      flex-shrink: 0;
      color: var(--accent);
    }

    .ask-hint {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
      color: var(--muted);
    }

    .status {
      margin: var(--space-2) var(--space-3);
      font-size: var(--text-md);
      font-weight: 600;
      color: var(--muted);
    }

    .status:empty {
      display: none;
    }

    /* Before a search and after one that found nothing, the words are all there is: they lead, with what to try under them. */
    .status.lead {
      margin-top: var(--space-7);
      font-size: var(--text-xl);
      font-weight: 700;
      color: var(--ink);
    }

    .advice {
      margin: 0 var(--space-3);
      max-width: 44ch;
      font-size: var(--text-base);
      line-height: 1.4;
      color: var(--muted);
    }

    h2 {
      margin: var(--space-4) var(--space-3) 0;
      font: 700 13px var(--font-body);
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--muted);
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
    }

    .row {
      width: 100%;
      min-height: 56px;
      padding: var(--space-4) var(--space-7) var(--space-4) var(--space-6);
      box-sizing: border-box;
      border: 0;
      border-left: 5px solid var(--member-strong);
      border-radius: var(--event-radius-small);
      background: var(--member-bg);
      color: var(--event-ink);
      display: flex;
      align-items: center;
      gap: var(--space-7);
      text-align: left;
      font: inherit;
      cursor: pointer;
    }

    .when {
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      width: 92px;
      display: flex;
      flex-direction: column;
      font-size: var(--text-sm);
      font-weight: 700;
    }

    .time {
      font-variant-numeric: tabular-nums;
      color: var(--member-time);
      font-family: var(--font-time);
    }

    /* A long time ("10:30 am – 12:15 pm") stays on one line: the column is as wide as the widest
       time in its list, and every title in the list still starts on the same line. */
    @supports (grid-template-columns: subgrid) {
      ul {
        display: grid;
        grid-template-columns: minmax(92px, max-content) minmax(0, 1fr);
        column-gap: var(--space-7);
      }

      li,
      .row {
        grid-column: 1 / -1;
        display: grid;
        grid-template-columns: subgrid;
      }

      .when {
        width: auto;
        white-space: nowrap;
      }
    }

    .what {
      min-width: 0;
      display: flex;
      flex-direction: column;
    }

    .title {
      font-size: var(--text-lg);
      font-weight: 700;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .detail {
      font-size: var(--text-sm);
      color: var(--event-quiet);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
})
export class EventSearch {
  private readonly http = inject(HttpClient);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);

  readonly layout = input<'desktop' | 'phone'>('desktop');
  /** Whether Ask the calendar is offered, as "Ask instead" under the box. */
  readonly ask = input(false);
  readonly closed = output<void>();
  /** Ask instead, with what was typed so far. */
  readonly askInstead = output<string>();
  /** An event picked from the results. */
  readonly picked = output<SearchPick>();

  protected readonly query = signal('');
  private readonly state = signal<SearchState>({ status: 'idle' });
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  private wait?: ReturnType<typeof setTimeout>;
  private asked = 0;

  private readonly today = computed(() => {
    const zone = this.family.family()?.timeZone;
    return zone ? dayIn(zone, this.clock.now()) : null;
  });

  constructor() {
    afterNextRender(() => this.box()?.nativeElement.focus());
    inject(DestroyRef).onDestroy(() => clearTimeout(this.wait));
  }

  protected type(value: string): void {
    this.query.set(value);
    clearTimeout(this.wait);
    const q = value.trim();
    if (!q) {
      this.asked++;
      this.state.set({ status: 'idle' });
      return;
    }
    this.wait = setTimeout(() => this.search(q), SEARCH_WAIT_MS);
  }

  private search(q: string): void {
    const today = this.today();
    if (!today) return;
    const ask = ++this.asked;
    this.state.set({ status: 'searching', q });
    this.http
      .get<SearchResponse>('/api/calendar/search', { params: { q, from: today } })
      .pipe(timeout(15_000))
      .subscribe({
        next: (found) => ask === this.asked && this.state.set({ status: 'done', q, found }),
        error: () => ask === this.asked && this.state.set({ status: 'failed', q }),
      });
  }

  protected readonly status = computed(() => {
    const state = this.state();
    switch (state.status) {
      case 'idle':
        return 'Search every event by title or place.';
      case 'searching':
        return 'Searching…';
      case 'failed':
        return 'Could not search just now. Check the connection and try again.';
      case 'done': {
        const { events, total, complete } = state.found;
        const partly = complete === false ? 'Some events more than three months back or a year ahead could not be searched.' : '';
        if (!events.length) return `No events match “${state.q}”. ${partly}`.trim();
        return total > events.length ? `The first ${events.length} of ${total}. Type more to narrow it down.` : partly;
      }
    }
  });

  /** What to try, said under the status before a search and after one that found nothing. */
  protected readonly advice = computed(() => {
    const state = this.state();
    if (state.status === 'idle') return 'Events that are over are found too. Picking one opens its day.';
    if (state.status === 'done' && !state.found.events.length) return 'Search looks at titles and places. Try fewer letters or another word.';
    return null;
  });

  /** Upcoming events, then earlier ones, as the API orders them. */
  protected readonly groups = computed(() => {
    const state = this.state();
    const family = this.family.family();
    const today = this.today();
    if (state.status !== 'done' || !family || !today) return [];
    const zone = family.timeZone;
    const notCached = new Set(state.found.notCached ?? []);
    const rows = state.found.events.map((event) => {
      const { first, last } = spanOf(event, zone);
      return { upcoming: last >= today, row: this.rowOf(event, !notCached.has(event.id), first, zone, today) };
    });
    return [
      { name: 'Coming up', rows: rows.filter((r) => r.upcoming).map((r) => r.row) },
      { name: 'Earlier', rows: rows.filter((r) => !r.upcoming).map((r) => r.row) },
    ].filter((group) => group.rows.length);
  });

  private rowOf(event: CalendarEvent, cached: boolean, first: Day, zone: string, today: Day): Found {
    const members = this.family.members();
    const sameYear = first.slice(0, 4) === today.slice(0, 4);
    return {
      event,
      cached,
      day: first === today ? 'Today' : formatDay(first, sameYear ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }),
      when: event.allDay ? 'All day' : timeRange(event, zone),
      title: event.title,
      location: event.location,
      who: namesOf(event, members),
      color: colorOf(event, members),
      repeats: event.recurring,
    };
  }
}
