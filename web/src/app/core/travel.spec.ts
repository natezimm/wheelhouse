import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { timed } from '../testing/calendar';
import { SessionStore } from './session';
import { TravelStore, leaveByText } from './travel';

const ID = '7d9f8a2e-1b3c-4d5e-8f60-112233445566';
const now = Date.parse('2026-10-12T14:00:00Z');
const soccer = { ...timed('Soccer', 'm3', '2026-10-12T20:00:00Z', '2026-10-12T21:30:00Z', 'Memorial Park Field 2'), id: ID };

describe('TravelStore', () => {
  let http: HttpTestingController;
  let travel: TravelStore;

  let travelOn = true;

  beforeEach(() => {
    travelOn = true;
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: SessionStore, useValue: { hasTravel: () => travelOn } }],
    });
    http = TestBed.inject(HttpTestingController);
    travel = TestBed.inject(TravelStore);
  });

  afterEach(() => http.verify());

  const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve));

  it('asks once per event and keeps the answer', async () => {
    expect(travel.forEvent(soccer, now)).toBeNull();
    expect(travel.forEvent(soccer, now)).toBeNull();
    await settle();
    http.expectOne(`/api/travel/${ID}`).flush({ minutes: 25, leaveBy: '2026-10-12T19:35:00Z' });

    expect(travel.forEvent(soccer, now)).toEqual({ minutes: 25, leaveBy: '2026-10-12T19:35:00Z' });
    await settle();
    http.expectNone(`/api/travel/${ID}`);
    expect(leaveByText(travel.forEvent(soccer, now)!, 'America/New_York')).toBe('Leave by 3:35 pm');
  });

  it('asks nothing about an event with no place, Home, an online meeting, a past one, or one still being created', async () => {
    travel.forEvent({ ...soccer, location: null }, now);
    travel.forEvent({ ...soccer, location: 'Home' }, now);
    travel.forEvent({ ...soccer, location: 'Zoom' }, now);
    travel.forEvent(soccer, Date.parse('2026-10-12T20:30:00Z'));
    travel.forEvent({ ...soccer, id: 'temp-1' }, now);
    await settle();
    http.expectNone(() => true);
  });

  it('asks nothing while an edit to the event is still saving, then asks for the saved event', async () => {
    const moved = { ...soccer, startsAt: '2026-10-12T22:00:00Z', endsAt: '2026-10-12T23:30:00Z' };
    expect(travel.forEvent({ ...moved, pending: true }, now)).toBeNull();
    await settle();
    http.expectNone(() => true);

    travel.forEvent(moved, now);
    await settle();
    http.expectOne(`/api/travel/${ID}`).flush({ minutes: 25, leaveBy: '2026-10-12T21:35:00Z' });
    expect(travel.forEvent(moved, now)?.leaveBy).toBe('2026-10-12T21:35:00Z');
  });

  it('asks nothing while the instance has travel times off', async () => {
    travelOn = false;
    expect(travel.forEvent(soccer, now)).toBeNull();
    await settle();
    http.expectNone(() => true);
  });

  it('keeps asking about other events after one has gone', async () => {
    travel.forEvent(soccer, now);
    await settle();
    http.expectOne(`/api/travel/${ID}`).flush(null, { status: 404, statusText: 'Not Found' });
    expect(travel.forEvent(soccer, now)).toBeNull();

    const other = '0a1b2c3d-4e5f-4a6b-9c7d-8e9fa0b1c2d3';
    travel.forEvent({ ...soccer, id: other }, now);
    await settle();
    http.expectOne(`/api/travel/${other}`).flush({ minutes: 12, leaveBy: '2026-10-12T19:45:00Z' });
    expect(travel.forEvent({ ...soccer, id: other }, now)?.minutes).toBe(12);
  });
});
