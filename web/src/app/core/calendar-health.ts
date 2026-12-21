import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, InjectionToken, Signal, computed, inject, signal } from '@angular/core';
import { CalendarStore } from './calendar';
import { CalendarLive } from './calendar-live';
import { Clock } from './clock';
import { dayIn, timeText } from './days';
import { FamilyStore } from './family';

/** The calendar is read every 30 seconds, so a snapshot this old means reads have stopped landing. */
export const STALE_AFTER_MS = 3 * 60_000;

/** The server syncs Google every 2 minutes and /health calls 10 minutes behind; the wall says so a little later. */
export const GOOGLE_BEHIND_MS = 15 * 60_000;

/** Whether the browser thinks it has a network, as a signal that follows the online and offline events. */
export const BROWSER_ONLINE = new InjectionToken<Signal<boolean>>('Browser online', {
  providedIn: 'root',
  factory: () => {
    const window = inject(DOCUMENT).defaultView;
    const online = signal(window?.navigator.onLine ?? true);
    const update = () => online.set(window?.navigator.onLine ?? true);
    window?.addEventListener('online', update);
    window?.addEventListener('offline', update);
    inject(DestroyRef).onDestroy(() => {
      window?.removeEventListener('online', update);
      window?.removeEventListener('offline', update);
    });
    return online.asReadonly();
  },
});

export type CalendarProblemKind = 'unavailable' | 'offline' | 'failed' | 'stale' | 'reconnect' | 'google-behind';

/** The one thing most wrong with the calendar on screen, in a line to read across a room. */
export interface CalendarProblem {
  kind: CalendarProblemKind;
  text: string;
}

/** "4:32 pm" today, or "Fri 4:32 pm" for an earlier day, in the family's zone. */
export function sinceText(timeZone: string, at: Date, now: Date): string {
  const time = timeText(timeZone, at);
  if (dayIn(timeZone, at) === dayIn(timeZone, now)) return time;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(at);
  return `${weekday} ${time}`;
}

/**
 * Whether the calendar on a screen can be trusted, for the wall above all, which nobody reloads:
 * offline, a refresh that failed, a snapshot that has stopped updating though nothing says it
 * failed, Google needing a parent, or the server fallen behind Google. Each layout's connection
 * control shows its own part of this; the glance, which hides those controls, shows the worst.
 */
@Injectable({ providedIn: 'root' })
export class CalendarHealth {
  private readonly calendar = inject(CalendarStore);
  private readonly live = inject(CalendarLive);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);
  private readonly online = inject(BROWSER_ONLINE);

  /** Offline by the browser's own account, or the live connection lost. */
  readonly offline = computed(() => !this.online() || this.live.state() === 'reconnecting');

  /**
   * When the snapshot on screen was read, once that is longer ago than reads should allow, while
   * none is under way: a wall whose reads stopped landing without failing. Null while fresh.
   */
  readonly stale = computed(() => {
    const at = this.calendar.shownAt();
    if (!at || !this.live.available() || this.calendar.refreshing()) return null;
    return this.clock.now().getTime() - at.getTime() > STALE_AFTER_MS ? at : null;
  });

  /** When the server last caught up with Google, once that is too long ago. Null while it keeps up, or without Google. */
  readonly googleBehind = computed(() => {
    const at = this.calendar.googleSyncedAt();
    if (!at) return null;
    return this.clock.now().getTime() - at.getTime() > GOOGLE_BEHIND_MS ? at : null;
  });

  /** The worst problem, or null when the calendar is live and up to date. */
  readonly problem = computed<CalendarProblem | null>(() => {
    const zone = this.family.family()?.timeZone;
    const now = this.clock.now();
    const since = (at: Date | null) => (at && zone ? sinceText(zone, at, now) : null);
    const showing = since(this.calendar.shownAt());
    const showingText = showing ? ` · showing ${showing}` : '';
    if (this.calendar.state().status === 'unavailable') return { kind: 'unavailable', text: "Can't load the calendar" };
    if (!this.online()) return { kind: 'offline', text: `Offline${showingText}` };
    if (this.live.available() && this.offline()) return { kind: 'offline', text: `Reconnecting${showingText}` };
    if (this.calendar.refreshFailed()) return { kind: 'failed', text: `Couldn't refresh${showingText}` };
    const stale = since(this.stale());
    if (stale) return { kind: 'stale', text: `Not updated since ${stale}` };
    if (this.calendar.needsReconnect()) return { kind: 'reconnect', text: 'Google Calendar needs reconnecting' };
    const behind = since(this.googleBehind());
    if (behind) return { kind: 'google-behind', text: `Google last synced ${behind}` };
    return null;
  });
}
