import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { marlowes } from '../testing/marlowes';
import { WEATHER_CHECK_MS, WEATHER_FRESH_MS, Weather, WeatherStore } from './weather';

const sunny: Weather = { temperature: 61, description: 'Sunny', icon: 'Sun', high: 64, low: 48, unit: 'F' };
const rain: Weather = { ...sunny, temperature: 52, description: 'Rain', icon: 'Rain' };

describe('WeatherStore', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T14:00:00Z'));
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => vi.useRealTimers());

  const placed = { ...marlowes, latitude: 40.71, longitude: -74.01 };

  it('reads a forecast once per place, and again only once it is half an hour old', () => {
    const store = TestBed.inject(WeatherStore);
    store.show(placed);
    http.expectOne('/api/weather').flush(sunny);
    expect(store.weather()).toEqual(sunny);

    store.show(placed);
    vi.advanceTimersByTime(WEATHER_FRESH_MS - WEATHER_CHECK_MS);
    http.expectNone('/api/weather');

    vi.advanceTimersByTime(WEATHER_CHECK_MS);
    http.expectOne('/api/weather').flush(rain);
    expect(store.weather()).toEqual(rain);
  });

  it('reads a stale forecast again when the screen is shown again, and keeps the old one if that fails', () => {
    const store = TestBed.inject(WeatherStore);
    store.show(placed);
    http.expectOne('/api/weather').flush(sunny);

    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectOne('/api/weather').flush(null, { status: 503, statusText: 'Unavailable' });
    expect(store.weather()).toEqual(sunny);
  });

  it('asks nothing while the family has no place', () => {
    const store = TestBed.inject(WeatherStore);
    store.show(marlowes);
    vi.advanceTimersByTime(2 * WEATHER_FRESH_MS);
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectNone('/api/weather');
  });
});
