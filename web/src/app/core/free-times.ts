import { Injectable, computed, inject, signal } from '@angular/core';
import { AskSlot } from './ai';
import { CalendarStore } from './calendar';
import { Day, dayIn, minutesIn } from './days';

/** One free time's part of a day, in minutes from the day's midnight in the family's zone. */
export interface FreeBand {
  start: number;
  end: number;
  /** The free time's start on the editors' clock ("13:30"), for a new event there. */
  time: string;
  /** The people it is free for; none for everyone. */
  memberIds: readonly string[];
}

/**
 * The free times an answer from Ask shows on the hour grid, until "Done" clears them. Only the
 * answer's own slots, which the server worked out from the calendar, ever get here. Once the calendar
 * moves past the answer's change number they may no longer be free, so the grid stops drawing them
 * (`slots` turns empty) and `stale` says so until they are cleared.
 */
@Injectable({ providedIn: 'root' })
export class FreeTimes {
  private readonly calendar = inject(CalendarStore);
  private readonly shown = signal<readonly AskSlot[]>([]);
  private readonly asOf = signal<number | null>(null);

  /** True while free times are held from an answer the calendar has changed since. */
  readonly stale = computed(() => {
    const asOf = this.asOf();
    const now = this.calendar.changeNumber();
    return this.shown().length > 0 && asOf !== null && now !== null && now > asOf;
  });
  /** The free times to draw: none once they are stale. */
  readonly slots = computed(() => (this.stale() ? [] : this.shown()));
  /** How many free times the answer had, stale or not. */
  readonly held = computed(() => this.shown().length);
  /** Changes each time free times are shown or cleared, never when they go stale, so a grid scrolls only then. */
  readonly turn = signal(0);

  show(slots: readonly AskSlot[], changeNumber: number): void {
    this.asOf.set(changeNumber);
    this.shown.set([...slots]);
    this.turn.update((n) => n + 1);
  }

  clear(): void {
    if (!this.shown().length) return;
    this.shown.set([]);
    this.asOf.set(null);
    this.turn.update((n) => n + 1);
  }
}

/**
 * The parts of the free times that fall on a day: from a slot's start (or the day's start, when it
 * began the day before) to its end (or midnight, when it runs into the next day).
 */
export function freeBandsOn(slots: readonly AskSlot[], day: Day, timeZone: string): FreeBand[] {
  const bands: FreeBand[] = [];
  for (const slot of slots) {
    const first = dayIn(timeZone, slot.start);
    const last = dayIn(timeZone, slot.end);
    if (day < first || day > last) continue;
    const start = day === first ? minutesIn(timeZone, slot.start) : 0;
    const end = day === last ? minutesIn(timeZone, slot.end) : 24 * 60;
    if (end <= start) continue;
    bands.push({ start, end, time: clockOf(start), memberIds: slot.memberIds ?? [] });
  }
  return bands.sort((a, b) => a.start - b.start);
}

function clockOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
