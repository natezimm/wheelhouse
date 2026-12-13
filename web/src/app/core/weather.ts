import { HttpClient } from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import type { CalendarEvent } from './calendar';
import { WeatherNote, weatherNote } from './event-weather';
import { Family } from './family';

export type WeatherIcon = 'Sun' | 'Moon' | 'PartlyCloudy' | 'Cloud' | 'Fog' | 'Rain' | 'Snow' | 'Storm';

/** One day of the forecast, by the family's day. */
/**
 * How old a forecast may get before a screen reads it again: the API keeps one for half an hour, so a
 * phone or desktop window left open, or brought back after hours away, never shows yesterday's.
 */
export const WEATHER_FRESH_MS = 30 * 60_000;

/** How often an open screen checks whether its forecast is still fresh. */
export const WEATHER_CHECK_MS = 5 * 60_000;

export interface ForecastDay {
  date: string;
  description: string;
  icon: WeatherIcon;
  high: number;
  low: number;
}

/** One hour of the forecast: its start on the family's clock ("2026-12-06T15:00"), temperature and chance of rain. */
export interface ForecastHour {
  time: string;
  temperature: number;
  rain: number;
}

/** Today's weather where the family lives, in its own units, and the coming week's forecast, today first. */
export interface Weather {
  temperature: number;
  description: string;
  icon: WeatherIcon;
  high: number;
  low: number;
  unit: 'F' | 'C';
  days?: ForecastDay[];
  hours?: ForecastHour[];
}

/**
 * Today's weather, for the wall's header and the phone's Today screen. There is none until a
 * parent sets where the family lives, and none while the forecast cannot be reached, so the
 * screens simply leave it out. A forecast older than half an hour is read again whenever the screen
 * is shown, comes back online or every few minutes while it stays open.
 */
@Injectable({ providedIn: 'root' })
export class WeatherStore {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly current = signal<Weather | null>(null);
  private shown: string | null = null;
  /** When the shown place's forecast was last asked for, by Date.now(). */
  private askedAt = 0;

  readonly weather = this.current.asReadonly();

  constructor() {
    // Every screen, not only the wall's check-in: a phone brought back from the background, a tab
    // shown again, coming back online or simply staying open reads a stale forecast again.
    const freshen = () => {
      if (this.document.visibilityState !== 'hidden') this.refreshIfStale();
    };
    const timer = setInterval(freshen, WEATHER_CHECK_MS);
    this.document.addEventListener('visibilitychange', freshen);
    this.document.defaultView?.addEventListener('online', freshen);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.document.removeEventListener('visibilitychange', freshen);
      this.document.defaultView?.removeEventListener('online', freshen);
    });
  }

  /** Reads the forecast again when it is older than {@link WEATHER_FRESH_MS}. */
  refreshIfStale(now: number = Date.now()): void {
    if (this.shown !== null && now - this.askedAt >= WEATHER_FRESH_MS) {
      this.fetch(this.shown);
    }
  }

  /** The forecast for a day of the coming week, if there is one. */
  forecastFor(day: string): ForecastDay | undefined {
    return this.current()?.days?.find((d) => d.date === day);
  }

  /** "70% rain", "Cold, 34°" or "Hot, 95°" for an outdoor event when the weather matters, or null. */
  noteFor(event: CalendarEvent, timeZone: string): WeatherNote | null {
    const weather = this.current();
    return weather?.hours ? weatherNote(event, weather.hours, weather.unit, timeZone) : null;
  }

  /** Shows the weather for the family's place and units. Asking again for the same place does nothing. */
  show(family: Family): void {
    const place =
      family.latitude === null || family.longitude === null
        ? null
        : `${family.latitude},${family.longitude},${family.units},${family.timeZone}`;
    if (place === this.shown) {
      return;
    }
    this.shown = place;
    this.current.set(null);
    if (place !== null) {
      this.fetch(place);
    }
  }

  /** Fetches the weather again. A failed attempt keeps what is shown. */
  refresh(): void {
    if (this.shown !== null) {
      this.fetch(this.shown);
    }
  }

  private fetch(place: string): void {
    this.askedAt = Date.now();
    // No content means the family has no place, an error that the forecast is out of reach.
    this.http.get<Weather | null>('/api/weather').subscribe({
      next: (weather) => {
        if (this.shown === place) {
          this.current.set(weather);
        }
      },
      error: () => {},
    });
  }
}
