import { Injectable, signal } from '@angular/core';
import { AskSlot } from './ai';
import { Day, dayIn, minutesIn } from './days';

/** One free time's part of a day, in minutes from the day's midnight in the family's zone. */
export interface FreeBand {
  start: number;
  end: number;
  /** The free time's start on the editors' clock ("13:30"), for a new event there. */
  time: string;
}

/**
 * The free times an answer from Ask shows on the hour grid, until "Done" clears them. Only the
 * answer's own slots, which the server worked out from the calendar, ever get here.
 */
@Injectable({ providedIn: 'root' })
export class FreeTimes {
  private readonly shown = signal<readonly AskSlot[]>([]);
  readonly slots = this.shown.asReadonly();

  show(slots: readonly AskSlot[]): void {
    this.shown.set([...slots]);
  }

  clear(): void {
    if (this.shown().length) this.shown.set([]);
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
    bands.push({ start, end, time: clockOf(start) });
  }
  return bands.sort((a, b) => a.start - b.start);
}

function clockOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
