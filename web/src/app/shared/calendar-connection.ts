import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CalendarStore } from '../core/calendar';
import { CalendarHealth, sinceText } from '../core/calendar-health';
import { Clock } from '../core/clock';
import { CalendarLive } from '../core/calendar-live';
import { formatDay, timeIn, timeText } from '../core/days';
import { FamilyStore } from '../core/family';
import { SessionStore } from '../core/session';
import { StatusLine } from './status-line';
import { Icon } from './icon';

/**
 * Whether the calendar is up to date, shared by every layout. A small Live dot while the
 * subscription is up; otherwise a pill that says what is wrong, what time the screen shows,
 * and one way to fix it. A snapshot that has stopped updating without a failure says so too, so a
 * wall nobody reloads never shows old events as live. Google needing reconnection, and the server
 * falling behind Google, are notices of their own. Before there is a
 * subscription, the server-health line takes the same place.
 */
@Component({
  selector: 'app-calendar-connection',
  imports: [Icon, RouterLink, StatusLine],
  host: { '[class]': 'layout()' },
  template: `
    @if (show() === 'live') {
      @if (live.available() && live.state() !== 'connecting' && !offline() && !calendar.refreshFailed()) {
        <span class="state" role="status" aria-live="polite"
          ><span class="dot" aria-hidden="true"></span><span class="sr-only">{{ live.recovering() ? 'Refreshing' : 'Live' }}</span></span
        >
      }
    } @else if (calendar.state().status === 'unavailable') {
      <div class="pill failed">
        <span role="alert">Can't load the calendar</span>
        <button type="button" (click)="calendar.refresh()">Try again</button>
      </div>
    } @else if (live.available()) {
      @if (calendar.refreshFailed()) {
        <div class="pill failed" aria-label="Calendar connection">
          <span class="failure" role="alert">Couldn't refresh{{ showing() }}</span>
          <button type="button" [disabled]="live.recovering()" [attr.aria-busy]="live.recovering()" (click)="live.resync()">
            {{ live.recovering() ? 'Resyncing…' : 'Try again' }}
          </button>
        </div>
      } @else if (live.state() === 'connecting') {
        <!-- The first connection is not a problem yet: say so quietly, without a pill or a button. -->
        @if (show() === 'all') {
          <span class="state connecting" role="status" aria-live="polite"><span class="dot" aria-hidden="true"></span>Connecting…</span>
        }
      } @else if (offline()) {
        <div class="pill reconnecting" aria-label="Calendar connection">
          <app-icon name="refresh" />
          <span class="state" role="status" aria-live="polite">{{ offlineLabel() }}</span>
          <button type="button" [disabled]="live.recovering()" [attr.aria-busy]="live.recovering()" (click)="live.resync()">
            {{ live.recovering() ? 'Resyncing…' : 'Resync now' }}
          </button>
        </div>
      } @else if (staleText(); as stale) {
        <!-- Reads have stopped landing though none failed: say what time the screen shows. -->
        <div class="pill reconnecting stale" aria-label="Calendar connection">
          <app-icon name="alert" />
          <span class="state" role="status" aria-live="polite">{{ stale }}</span>
          <button type="button" [disabled]="live.recovering()" [attr.aria-busy]="live.recovering()" (click)="live.resync()">
            {{ live.recovering() ? 'Resyncing…' : 'Resync now' }}
          </button>
        </div>
      } @else if (show() === 'all') {
        <div class="live" aria-label="Calendar connection">
          <span class="state" role="status" aria-live="polite"><span class="dot" aria-hidden="true"></span><span class="word">{{ live.recovering() ? 'Refreshing' : 'Live' }}</span></span>
          <button
            type="button"
            class="quiet"
            [disabled]="live.recovering()"
            [attr.aria-busy]="live.recovering()"
            [attr.aria-label]="live.recovering() ? 'Resyncing…' : 'Resync now'"
            title="Resync now"
            (click)="live.resync()"
          >
            <app-icon name="refresh" />
          </button>
        </div>
      }
    } @else {
      <app-status-line />
    }
    @if (calendar.needsReconnect() && show() !== 'live') {
      <p class="pill notice reconnect" role="alert">
        <app-icon name="alert" />
        <span>
          @if (layout() === 'wall') {
            Google Calendar needs reconnecting.@if (!problem()) { A parent can fix it in Settings on their phone.}
          } @else if (layout() === 'desktop' && problem()) {
            Google Calendar needs reconnecting.
          } @else if (session.canSignOut()) {
            Google Calendar needs reconnecting. <a routerLink="/settings/calendars">Reconnect in Settings</a>
          } @else {
            Google Calendar needs reconnecting. A parent can fix it in Settings.
          }
        </span>
      </p>
    }
    @if (googleBehindText(); as behind) {
      @if (show() !== 'live' && !calendar.needsReconnect()) {
        <p class="pill notice behind" role="status">
          <app-icon name="alert" />
          <span>{{ behind }}</span>
        </p>
      }
    }
    @if (syncedRange(); as range) {
      @if (show() !== 'live') {
        <p class="pill notice synced" role="status">
          <app-icon name="calendar" />
          <span>{{ range }}</span>
        </p>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-5);
      min-width: 0;
    }

    .live {
      display: flex;
      align-items: center;
      gap: var(--space-1);
    }

    .state {
      display: flex;
      align-items: center;
      gap: var(--space-4);
      color: var(--muted);
      font-size: var(--text-md);
      font-weight: 600;
      white-space: nowrap;
    }

    .dot {
      box-sizing: border-box;
      width: 8px;
      height: 8px;
      border: var(--live-border);
      border-radius: 50%;
      background: var(--live);
    }

    /* A narrow desktop toolbar keeps the dot and lets the word go, still read aloud. */
    @media (max-width: 1240px) {
      :host(.desktop) .word {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
    }

    .connecting .dot {
      background: var(--line);
    }

    button {
      flex-shrink: 0;
      min-height: 36px;
      padding: 0 var(--space-7);
      border: 0;
      border-radius: var(--radius-lg);
      color: var(--on-ink);
      font: 700 var(--text-md) var(--font-body);
      cursor: pointer;
    }

    button:disabled {
      cursor: wait;
      opacity: 0.65;
    }

    button.quiet {
      width: 44px;
      height: 44px;
      padding: 0;
      background: transparent;
      color: var(--muted);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .pill {
      margin: 0;
      min-height: 44px;
      box-sizing: border-box;
      padding: var(--space-2) var(--space-2) var(--space-2) var(--space-7);
      border-radius: var(--pill);
      display: flex;
      align-items: center;
      gap: var(--space-5);
      font-size: var(--text-md);
      font-weight: 600;
    }

    .pill .state {
      color: inherit;
    }

    .reconnecting {
      background: var(--reconnecting);
      color: var(--reconnecting-ink);
    }

    .reconnecting button {
      background: var(--reconnecting-ink);
    }

    .failed {
      background: var(--failed);
      color: var(--failed-ink);
    }

    .failed button {
      background: var(--failed-ink);
    }

    .notice {
      padding-right: var(--space-7);
      background: var(--notice);
      color: var(--notice-ink);
    }

    .notice app-icon {
      flex-shrink: 0;
    }

    a {
      color: inherit;
      font-weight: 700;
    }

    /* On the wall and a desktop everything stays on the toolbar's one line. */
    :host(.wall),
    :host(.desktop) {
      flex-wrap: nowrap;
    }

    :host(.wall) .pill,
    :host(.desktop) .pill {
      flex-shrink: 0;
      white-space: nowrap;
    }

    :host(.wall) .notice,
    :host(.desktop) .notice {
      flex-shrink: 1;
      min-width: 0;
    }

    :host(.wall) .notice > span,
    :host(.desktop) .notice > span {
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* The phone shows problems as full-width banners above the view switch. */
    :host(.phone) {
      flex-direction: column;
      align-items: stretch;
      gap: var(--space-4);
    }

    :host(.phone):empty {
      display: none;
    }

    :host(.phone) .pill {
      justify-content: space-between;
      border-radius: var(--radius-md);
    }

    :host(.phone) .notice {
      justify-content: flex-start;
    }

    /* On a narrow phone the words wrap rather than push the button off the screen. */
    :host(.phone) .pill .state,
    :host(.phone) .failure {
      flex: 1;
      min-width: 0;
      white-space: normal;
    }

    :host(.phone) button {
      min-height: 44px;
    }

    :host(.phone) a {
      display: inline-block;
      min-height: 44px;
      align-content: center;
    }

    /* The wall: everything is read from across the room, and every control takes a finger. */
    :host(.wall) .state {
      font-size: var(--text-xl);
    }

    :host(.wall) .dot {
      width: 12px;
      height: 12px;
    }

    :host(.wall) .pill {
      min-height: 64px;
      padding: var(--space-2) var(--space-2) var(--space-2) var(--space-9);
      border-radius: var(--pill);
      gap: var(--space-7);
      font-size: var(--text-xl);
    }

    :host(.wall) .notice {
      min-height: 56px;
      padding-right: var(--space-9);
    }

    :host(.wall) button {
      min-height: 56px;
      padding: 0 var(--space-9);
      border-radius: var(--pill);
      font-size: var(--text-lg);
    }

    :host(.wall) button.quiet {
      width: 56px;
      height: 56px;
      padding: 0;
    }
  `,
})
export class CalendarConnection {
  /** Which layout it sits in: a banner on the phone, a pill in the desktop toolbar, larger on the wall. */
  readonly layout = input<'phone' | 'desktop' | 'wall'>('phone');

  /** Everything; only problems, for the phone's banners; or only the Live dot, for the phone's header. */
  readonly show = input<'all' | 'problems' | 'live'>('all');

  protected readonly calendar = inject(CalendarStore);
  protected readonly live = inject(CalendarLive);
  protected readonly session = inject(SessionStore);
  private readonly family = inject(FamilyStore);
  private readonly health = inject(CalendarHealth);
  private readonly clock = inject(Clock);

  /** "Not updated since 4:32 pm" once reads have stopped landing; null while they land. */
  protected readonly staleText = computed(() => {
    const at = this.health.stale();
    const family = this.family.family();
    return at && family ? `Not updated since ${sinceText(family.timeZone, at, this.clock.now())}` : null;
  });

  /** "Google last synced 2:05 pm" once the server has fallen behind Google. */
  protected readonly googleBehindText = computed(() => {
    const at = this.health.googleBehind();
    const family = this.family.family();
    return at && family ? `Google last synced ${sinceText(family.timeZone, at, this.clock.now())}` : null;
  });

  /** Lost the subscription it had, or never got one after the first try; connecting the first time is not a problem. */
  protected readonly offline = computed(() => this.live.state() === 'reconnecting');

  /** Whether a connection problem already takes room, so the Google notice keeps to its first sentence. */
  protected readonly problem = computed(
    () =>
      this.calendar.state().status === 'unavailable' ||
      (this.live.available() && (this.offline() || this.calendar.refreshFailed() || !!this.staleText())),
  );

  /** " · showing 4:32 pm": when the calendar on screen was read, in the family's time. */
  protected readonly showing = computed(() => {
    const at = this.calendar.shownAt();
    const family = this.family.family();
    return at && family ? ` · showing ${timeText(family.timeZone, at)}` : '';
  });

  /** "Synced through Nov 30, 2027" when the days on screen reach past the days the server keeps. */
  protected readonly syncedRange = computed(() => {
    const kept = this.calendar.outsideSync();
    if (!kept) return null;
    const format = { month: 'short', day: 'numeric', year: 'numeric' } as const;
    return kept.last ? `Synced through ${formatDay(kept.last, format)}` : `Synced from ${formatDay(kept.first!, format)}`;
  });

  protected readonly offlineLabel = computed(() => `Reconnecting${this.showing()}`);
}
