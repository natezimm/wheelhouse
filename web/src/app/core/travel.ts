import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal, untracked } from '@angular/core';
import { CalendarEvent } from './calendar';
import { isSomewhereToGo } from './places';
import { SessionStore } from './session';
import { timeText } from './days';

/** When to leave for an event: the drive's minutes and the instant to set off. */
export interface Travel {
  minutes: number;
  leaveBy: string;
}

/** An answer is asked for again after this, as traffic changes. */
export const TRAVEL_FRESH_MS = 15 * 60_000;

/** A failed ask waits this long before the next. */
export const TRAVEL_RETRY_MS = 2 * 60_000;

/** Only events this close are asked about; the API says nothing further out. */
const LOOKS_AHEAD_MS = 7 * 24 * 60 * 60_000;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Known {
  /** The event's start and place when asked, so a moved event is asked again. */
  key: string;
  travel: Travel | null;
  at: number;
}

/**
 * When to leave for events with a place, asked of `GET /api/travel/{id}` one event at a time as a
 * screen shows it, and kept for a quarter of an hour. Nothing is asked while the instance has
 * travel times off (as `/api/session` says), and a failure, or an event that has gone (404),
 * simply shows nothing.
 */
@Injectable({ providedIn: 'root' })
export class TravelStore {
  private readonly http = inject(HttpClient);
  private readonly known = signal<ReadonlyMap<string, Known>>(new Map());
  private readonly session = inject(SessionStore);
  private readonly asking = new Set<string>();

  /** When to leave for the event, once known; null when there is nothing to say. Asks for it as needed. */
  forEvent(event: CalendarEvent, now: number = Date.now()): Travel | null {
    // A pending edit's start and place are not the server's yet, so its answer would be for the old event.
    if (!this.session.hasTravel() || event.pending || event.allDay || event.hidden || !isSomewhereToGo(event.location) || !event.startsAt || !GUID.test(event.id)) {
      return null;
    }
    const start = Date.parse(event.startsAt);
    if (start <= now || start - now > LOOKS_AHEAD_MS) {
      return null;
    }
    const key = `${event.startsAt}|${event.location}`;
    const known = this.known().get(event.id);
    const fresh = known?.key === key && now - known.at < (known.travel ? TRAVEL_FRESH_MS : TRAVEL_RETRY_MS);
    if (!fresh && !this.asking.has(event.id)) {
      this.asking.add(event.id);
      // A screen asks from a computed, which may not change state; the answer arrives as a change of its own.
      queueMicrotask(() => untracked(() => this.ask(event.id, key)));
    }
    return known?.key === key ? known.travel : null;
  }

  private ask(id: string, key: string): void {
    this.http.get<Travel | null>(`/api/travel/${id}`).subscribe({
      next: (travel) => this.keep(id, key, typeof travel?.minutes === 'number' && travel.leaveBy ? travel : null),
      // A failure, or an event gone since the screen read it (404), shows nothing and is asked again later.
      error: () => this.keep(id, key, null),
    });
  }

  private keep(id: string, key: string, travel: Travel | null): void {
    this.asking.delete(id);
    this.known.update((known) => new Map(known).set(id, { key, travel, at: Date.now() }));
  }
}

/** "Leave by 2:35 pm" on the family's clock. */
export function leaveByText(travel: Travel, timeZone: string): string {
  return `Leave by ${timeText(timeZone, travel.leaveBy)}`;
}
