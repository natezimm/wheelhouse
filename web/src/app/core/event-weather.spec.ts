import { CalendarEvent } from './calendar';
import { weatherNote } from './event-weather';
import { ForecastHour } from './weather';

describe('weather for an outdoor event', () => {
  const zone = 'America/New_York';
  // Saturday, November 7, 2026, 3 to 5 PM in New York.
  const soccer: CalendarEvent = {
    id: 'soccer', calendarId: 'c', memberId: null, title: 'Soccer', location: 'Memorial Park',
    allDay: false, startsAt: '2026-11-07T20:00:00Z', endsAt: '2026-11-07T22:00:00Z', startDate: null, endDate: null, recurring: false,
  };
  const hour = (time: string, temperature: number, rain = 0): ForecastHour => ({ time, temperature, rain });
  const mild = [hour('2026-11-07T14:00', 60), hour('2026-11-07T15:00', 58, 20), hour('2026-11-07T16:00', 55, 30), hour('2026-11-07T17:00', 50)];

  it('says nothing when the weather is mild', () => {
    expect(weatherNote(soccer, mild, 'F', zone)).toBeNull();
  });

  it('gives the highest chance of rain while it runs, from 50%', () => {
    const wet = [...mild.slice(0, 2), hour('2026-11-07T16:00', 55, 70), hour('2026-11-07T17:00', 50, 90)];
    // 5 PM is when it ends, so that hour's 90% does not count.
    expect(weatherNote(soccer, wet, 'F', zone)).toEqual({ text: '70% rain', icon: 'Rain' });
  });

  it('says cold below 40°F or 4°C, and hot above 90°F or 32°C', () => {
    expect(weatherNote(soccer, [hour('2026-11-07T15:00', 41), hour('2026-11-07T16:00', 36)], 'F', zone)).toEqual({ text: 'Cold, 36°', icon: 'Snow' });
    expect(weatherNote(soccer, [hour('2026-11-07T15:00', 3)], 'C', zone)).toEqual({ text: 'Cold, 3°', icon: 'Snow' });
    expect(weatherNote(soccer, [hour('2026-11-07T15:00', 95)], 'F', zone)).toEqual({ text: 'Hot, 95°', icon: 'Sun' });
    expect(weatherNote(soccer, [hour('2026-11-07T15:00', 30)], 'C', zone)).toBeNull();
  });

  it('counts the hour an event starts in, even part way through it', () => {
    const late = { ...soccer, startsAt: '2026-11-07T20:30:00Z', endsAt: '2026-11-07T20:45:00Z' };
    expect(weatherNote(late, [hour('2026-11-07T15:00', 50, 60)], 'F', zone)).toEqual({ text: '60% rain', icon: 'Rain' });
  });

  it('reads an all-day outdoor event’s daytime hours', () => {
    const fair = { ...soccer, allDay: true, startsAt: null, endsAt: null, startDate: '2026-11-07', endDate: '2026-11-08' };
    expect(weatherNote(fair, [hour('2026-11-07T06:00', 30), hour('2026-11-07T12:00', 55, 80)], 'F', zone)).toEqual({ text: '80% rain', icon: 'Rain' });
    expect(weatherNote(fair, [hour('2026-11-07T06:00', 30)], 'F', zone)).toBeNull();
  });

  it('still reads today’s hours for an event that started days or weeks ago', () => {
    const camp = { ...soccer, startsAt: '2026-11-02T14:00:00Z', endsAt: '2026-11-10T22:00:00Z' };
    expect(weatherNote(camp, [hour('2026-11-09T12:00', 50, 90)], 'F', zone)).toEqual({ text: '90% rain', icon: 'Rain' });
    const festival = { ...soccer, allDay: true, startsAt: null, endsAt: null, startDate: '2026-11-01', endDate: '2026-11-16' };
    expect(weatherNote(festival, [hour('2026-11-09T12:00', 50, 90)], 'F', zone)).toEqual({ text: '90% rain', icon: 'Rain' });
    expect(weatherNote(festival, [hour('2026-11-16T12:00', 50, 90)], 'F', zone)).toBeNull();
  });

  it('leaves out an event with no place, Home or an online meeting, a busy-only one, or one past the forecast', () => {
    const wet = [hour('2026-11-07T15:00', 50, 90)];
    expect(weatherNote({ ...soccer, location: null }, wet, 'F', zone)).toBeNull();
    expect(weatherNote({ ...soccer, location: '  ' }, wet, 'F', zone)).toBeNull();
    expect(weatherNote({ ...soccer, location: 'Home' }, wet, 'F', zone)).toBeNull();
    expect(weatherNote({ ...soccer, location: 'https://zoom.us/j/1' }, wet, 'F', zone)).toBeNull();
    expect(weatherNote({ ...soccer, hidden: true }, wet, 'F', zone)).toBeNull();
    expect(weatherNote(soccer, [hour('2026-11-20T15:00', 50, 90)], 'F', zone)).toBeNull();
  });
});
