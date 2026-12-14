import { CalendarEvent, spanOf } from './calendar';
import { Day, dayIn, minutesIn } from './days';
import { isSomewhereToGo } from './places';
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
 * from the forecast's hours while it runs, or null. An event counts as outdoor when it has a place
 * to go to (not Home, a link or an online meeting: `isSomewhereToGo`);
 * a busy-only event, one with no forecast for its hours, or mild weather gets no note, so most
 * events show nothing.
 */
export function weatherNote(event: CalendarEvent, hours: readonly ForecastHour[], unit: 'F' | 'C', timeZone: string): WeatherNote | null {
  if (!isSomewhereToGo(event.location) || event.hidden || !hours.length) return null;
  const during = hours.filter(event.allDay ? inDaytimeOf(event, timeZone) : inHoursOf(event, timeZone));
  if (!during.length) return null;

  const rain = Math.max(...during.map((hour) => hour.rain));
  if (rain >= RAIN_FROM) return { text: `${rain}% rain`, icon: 'Rain' };
  const coldest = Math.min(...during.map((hour) => hour.temperature));
  if (coldest < COLD_BELOW[unit]) return { text: `Cold, ${coldest}°`, icon: 'Snow' };
  const hottest = Math.max(...during.map((hour) => hour.temperature));
  if (hottest > HOT_ABOVE[unit]) return { text: `Hot, ${hottest}°`, icon: 'Sun' };
  return null;
}

/**
 * Whether a forecast hour ("2026-12-06T15:00", on the family's clock) falls while a timed event runs:
 * from the hour it starts through the hour before it ends, and a zero-length event still has its hour.
 * The forecast itself bounds what is matched, so an event that started days ago still gets today's hours.
 */
function inHoursOf(event: CalendarEvent, timeZone: string): (hour: ForecastHour) => boolean {
  const start = new Date(event.startsAt!).getTime();
  const last = Math.max(start, new Date(event.endsAt!).getTime() - 1);
  const from = hourKey(start, timeZone);
  const to = hourKey(last, timeZone);
  // Keys of one shape compare as text in time order.
  return (hour) => hour.time >= from && hour.time <= to;
}

/** Whether a forecast hour is in the daytime of a day an all-day event covers. */
function inDaytimeOf(event: CalendarEvent, timeZone: string): (hour: ForecastHour) => boolean {
  const { first, last } = spanOf(event, timeZone);
  return (hour) => {
    const day = hour.time.slice(0, 10);
    const at = Number(hour.time.slice(11, 13));
    return day >= first && day <= last && at >= DAYTIME.from && at < DAYTIME.to;
  };
}

function hourKey(instant: number, timeZone: string): string {
  return keyOf(dayIn(timeZone, new Date(instant)), Math.floor(minutesIn(timeZone, new Date(instant)) / 60));
}

function keyOf(day: Day, hour: number): string {
  return `${day}T${String(hour).padStart(2, '0')}:00`;
}
