import { CalendarEvent, spanOf } from './calendar';
import { Day, addDays, dayIn, minutesIn } from './days';
import type { ForecastHour, WeatherIcon } from './weather';

/** What an outdoor event says about its weather, with a drawing to go beside it. */
export interface WeatherNote {
  text: string;
  icon: WeatherIcon;
}

/** A chance of rain from which an outdoor event says so. */
export const RAIN_FROM = 50;

/** Colder than this, or hotter than that, an outdoor event says so, by the family's units. */
export const COLD_BELOW = { F: 40, C: 4 } as const;
export const HOT_ABOVE = { F: 90, C: 32 } as const;

/** The hours of an all-day outdoor event that count: the daytime, when people are out. */
const DAYTIME = { from: 8, to: 20 };

/**
 * A short note when the weather matters for an outdoor event: "70% rain", "Cold, 34°" or "Hot, 95°",
 * from the forecast's hours while it runs, or null. An event counts as outdoor when it has a place;
 * a busy-only event, one with no forecast for its hours, or mild weather gets no note, so most
 * events show nothing.
 */
export function weatherNote(event: CalendarEvent, hours: readonly ForecastHour[], unit: 'F' | 'C', timeZone: string): WeatherNote | null {
  if (!event.location?.trim() || event.hidden || !hours.length) return null;
  const wanted = event.allDay ? daytimeOf(event, timeZone) : hoursOf(event, timeZone);
  const during = hours.filter((hour) => wanted.has(hour.time));
  if (!during.length) return null;

  const rain = Math.max(...during.map((hour) => hour.rain));
  if (rain >= RAIN_FROM) return { text: `${rain}% rain`, icon: 'Rain' };
  const coldest = Math.min(...during.map((hour) => hour.temperature));
  if (coldest < COLD_BELOW[unit]) return { text: `Cold, ${coldest}°`, icon: 'Snow' };
  const hottest = Math.max(...during.map((hour) => hour.temperature));
  if (hottest > HOT_ABOVE[unit]) return { text: `Hot, ${hottest}°`, icon: 'Sun' };
  return null;
}

/** The forecast hours ("2026-12-06T15:00") a timed event touches, from the hour it starts to before it ends. */
function hoursOf(event: CalendarEvent, timeZone: string): Set<string> {
  const keys = new Set<string>();
  const end = new Date(event.endsAt!).getTime();
  // Step an hour at a time from the start's whole hour; a zero-length event still has its hour.
  let at = new Date(event.startsAt!).getTime();
  at -= (minutesIn(timeZone, new Date(at)) % 60) * 60_000;
  do {
    keys.add(keyOf(dayIn(timeZone, new Date(at)), Math.floor(minutesIn(timeZone, new Date(at)) / 60)));
    at += 3_600_000;
  } while (at < end && keys.size < 48);
  return keys;
}

/** The daytime hours of each day an all-day event covers, at most a week of them. */
function daytimeOf(event: CalendarEvent, timeZone: string): Set<string> {
  const keys = new Set<string>();
  const { first, last } = spanOf(event, timeZone);
  for (let day = first, n = 0; day <= last && n < 7; day = addDays(day, 1), n++) {
    for (let hour = DAYTIME.from; hour < DAYTIME.to; hour++) keys.add(keyOf(day, hour));
  }
  return keys;
}

function keyOf(day: Day, hour: number): string {
  return `${day}T${String(hour).padStart(2, '0')}:00`;
}
