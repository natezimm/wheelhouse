import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, InjectionToken, inject } from '@angular/core';
import { timeout } from 'rxjs';
import { CalendarHealth } from './calendar-health';
import { Clock } from './clock';
import { FamilyStore } from './family';
import { ServerHealth } from './server-health';

/** How often the wall asks the server which release it runs, and whether to reload. */
export const KEEPER_EVERY_MS = 5 * 60_000;

/** A calendar stale this long, while the server answers, means the page itself is stuck. */
export const STUCK_AFTER_MS = 10 * 60_000;

/** A wall open this long reloads once in the small hours, to start the day on a fresh page. */
export const DAILY_AFTER_MS = 20 * 60 * 60_000;

/** The family's hour, 3 am, when an open wall reloads for the day. */
export const DAILY_HOUR = 3;

/** Never reload again within this long, so a fault that survives a reload cannot loop. */
export const RELOAD_GAP_MS = 15 * 60_000;

const RELOADED_AT = 'wheelhouse.wall.reloadedAt';

export type ReloadReason = 'release' | 'stuck' | 'daily';

/** Reloads the page. A token, so the tests can watch it rather than lose their page. */
export const WALL_RELOAD = new InjectionToken<(reason: ReloadReason) => void>('Wall reload', {
  providedIn: 'root',
  factory: () => {
    const window = inject(DOCUMENT).defaultView;
    return () => window?.location.reload();
  },
});

/**
 * Keeps a wall that nobody reloads current. A kiosk loads the page once and may keep it for
 * months, so it reloads by itself: when the server runs a newer release than the page came from,
 * when the calendar has stopped updating though the server answers, and once a day at 3 am. It
 * reloads only right after the server answered, so a reload never trades a stale calendar for the
 * browser's own error page, and only while the wall is quiet (nobody mid-edit), never twice
 * within a quarter of an hour. Provided by the wall itself, so it stops when the wall is left,
 * and never reloads another screen, such as a phone's open editor.
 */
@Injectable()
export class WallKeeper {
  private readonly http = inject(HttpClient);
  private readonly health = inject(CalendarHealth);
  private readonly clock = inject(Clock);
  private readonly family = inject(FamilyStore);
  private readonly server = inject(ServerHealth);
  private readonly reload = inject(WALL_RELOAD);
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage ?? null;
  private readonly destroyRef = inject(DestroyRef);
  private readonly loadedAt = this.clock.now().getTime();
  private loadedVersion: string | null | undefined;
  private timer?: ReturnType<typeof setInterval>;
  private quiet: () => boolean = () => true;

  /** Starts checking. <code>quiet</code> says whether a reload now would lose nothing. */
  start(quiet: () => boolean): void {
    this.quiet = quiet;
    if (this.timer) return;
    // The first check waits: the page's own health check, as it starts, already says which release it came from.
    this.timer = setInterval(() => this.check(), KEEPER_EVERY_MS);
    this.destroyRef.onDestroy(() => clearInterval(this.timer));
  }

  /** Asks the server, then reloads if there is a reason to and nothing would be lost. */
  check(): void {
    this.http
      .get<{ version?: string | null }>('/health')
      .pipe(timeout(10_000))
      .subscribe({
        next: (answer) => {
          const version = answer?.version ?? null;
          if (this.loadedVersion === undefined) this.loadedVersion = this.server.version() === undefined ? version : this.server.version();
          const reason = this.reason(version);
          if (reason) this.reloadIfQuiet(reason);
        },
        // The server did not answer: keep the page, which at least shows the last calendar.
        error: () => {},
      });
  }

  private reason(version: string | null): ReloadReason | null {
    const now = this.clock.now();
    if (version !== this.loadedVersion) return 'release';
    const stale = this.health.stale();
    if (stale && now.getTime() - stale.getTime() > STUCK_AFTER_MS) return 'stuck';
    const zone = this.family.family()?.timeZone;
    if (zone && now.getTime() - this.loadedAt > DAILY_AFTER_MS && hourIn(zone, now) === DAILY_HOUR) return 'daily';
    return null;
  }

  private reloadIfQuiet(reason: ReloadReason): void {
    if (!this.quiet()) return;
    const now = this.clock.now().getTime();
    const last = Number(this.storage?.getItem(RELOADED_AT) ?? 0);
    if (now - last < RELOAD_GAP_MS) return;
    this.storage?.setItem(RELOADED_AT, String(now));
    this.reload(reason);
  }
}

function hourIn(timeZone: string, at: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(at));
}
