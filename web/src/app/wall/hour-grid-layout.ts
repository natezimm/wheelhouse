import { CalendarEvent, FAMILY_COLOR, namesOf, peopleOf, timeRange } from '../core/calendar';
import { TimedSegment, arrange, hourLabel } from '../core/calendar-grid';
import { Day, clockText, formatDay, minutesIn, timeIn } from '../core/days';
import { clockLabel } from '../core/event-draft';
import { Member } from '../core/family';
import { FreeTimes, freeBandsOn } from '../core/free-times';
import { WeatherStore } from '../core/weather';

/** How many minutes before its start an event shows as about to start. */
export const SOON_MINUTES = 10;

/** Whole minutes until a timed event starts, rounded up, while that is within SOON_MINUTES; otherwise null. */
export function soonIn(event: CalendarEvent, continuesBefore: boolean, now: Date): number | null {
  if (event.allDay || continuesBefore || !event.startsAt) return null;
  const minutes = Math.ceil((Date.parse(event.startsAt) - now.getTime()) / 60_000);
  return minutes >= 1 && minutes <= SOON_MINUTES ? minutes : null;
}

/** How far the wall's resize grip reaches below an event into free space, making it 56 px with its 16 px inside. */
const GRIP_BELOW = 40;

/** Room above the first hour line and below the last, so their labels are not cut off. */
export const PAD = 10;

/** How each layout draws the grid. */
export const LAYOUTS = {
  /** The wall fits the day's hours without scrolling unless that would make an hour shorter than this. */
  wall: { gap: 4, minHour: 36, fallbackHour: 50, shortBelow: 50, minBlock: 22, lineHeight: 18, titleTop: 32, reach: 56, dayLine: 21, dayTime: 20 },
  /** A desktop window always scrolls the whole day at a fixed height. */
  desktop: { gap: 3, minHour: 48, fallbackHour: 48, shortBelow: 42, minBlock: 18, lineHeight: 16, titleTop: 25, reach: 0, dayLine: 18, dayTime: 17 },
};

/** The widest hour-label gutter, and how wide a Week day must be to put three events side by side. */
const GUTTER = 76;
const THREE_LANES = 165;
/** A Week day narrower than this (a tablet, a small window) shows one event across: two would each be under 56 px. */
const TWO_LANES = 112;
/** How wide the "+N" beside that one event is, gaps included: a 30 px target, and the event keeps the rest. */
const STACK = 36;
const WALL_TOUCH = 56;
/** On the wall an event narrower than this cuts its title to a word or two, so a fourth folds into "+N" first. */
const WALL_READABLE = 120;

/** One column of the grid: a day of the week, or one person's part of a day. */
export interface GridColumn {
  key: string;
  day: Day;
  /** Read aloud for the column, such as "Thursday, October 22" or "Clara". */
  name: string;
  segments: readonly TimedSegment[];
}

/** Events that did not fit side by side in a column, from a "+N" block. */
export interface GridMore {
  column: GridColumn;
  events: CalendarEvent[];
}

/** The hours the grid shows, and how tall each is in pixels. */
export interface GridScale {
  first: number;
  last: number;
  hour: number;
}

/** A loading shape: where it sits in its column and how wide it is. */
interface Placeholder {
  top: number;
  height: number;
  width: string;
}

/** Start and length in minutes of each column's loading shapes, repeating every four columns. */
const PLACEHOLDERS: readonly (readonly (readonly [number, number])[])[] = [
  [[540, 60], [750, 45], [930, 90]],
  [[480, 45], [660, 90], [1020, 60]],
  [[600, 75], [840, 60]],
  [[510, 90], [780, 45], [960, 60]],
];

/**
 * Faint event shapes per column while the days are still loading, at made-up but believable
 * times through the working day, varied from column to column so the grid does not look striped.
 */
export function loadingShapes(count: number, scale: GridScale): Placeholder[][] {
  const { first, last, hour } = scale;
  const y = (minutes: number) => PAD + (minutes - first * 60) * (hour / 60);
  return Array.from({ length: count }, (_, column) =>
    PLACEHOLDERS[column % PLACEHOLDERS.length]
      .filter(([start, length]) => start >= first * 60 && start + length <= last * 60)
      .map(([start, length], i) => ({
        top: y(start) + 1,
        height: length * (hour / 60) - 2,
        width: `calc(${i % 2 ? 72 : 100}% - 2 * var(--gap))`,
      })),
  );
}

/** What the grid draws from: its inputs, the space it has, and the stores' current values. */
export interface GridContents {
  columns: readonly GridColumn[];
  size: keyof typeof LAYOUTS;
  variant: 'week' | 'day';
  scale: GridScale;
  /** The grid's width in pixels, 0 until it is measured. */
  bodyWidth: number;
  zone: string;
  members: readonly Member[];
  /** The ids of the calendars whose events can be changed. */
  writable: ReadonlySet<string>;
  today: Day | null;
  now: Date;
  /** Whether the theme draws an outline around its events. */
  outlined: boolean;
  canAdd: boolean;
  /** Free times from an answer in Ask. */
  free: ReturnType<FreeTimes['slots']>;
  noteFor: WeatherStore['noteFor'];
}

/** Places everything the grid draws: its hour labels, the now line, and each column's events, "+N" blocks and free times. */
export function layOutGrid({ columns, size, variant, scale, bodyWidth, zone, members, writable, today, now, outlined, canAdd, free, noteFor }: GridContents) {
  const layout = LAYOUTS[size];
  const { first, last, hour } = scale;
  const perMinute = hour / 60;
  const y = (minutes: number) => PAD + (minutes - first * 60) * perMinute;
  // A title's last line stays clear of the block's bottom edge, and of the outline Groovy and Bold draw.
  const titleBottom = outlined ? 7 : 2;

  const nowMinutes = minutesIn(zone, now);
  const showsNow = columns.some((column) => column.day === today) && nowMinutes >= first * 60 && nowMinutes <= last * 60;

  // A Week day is narrow: past two side by side the rest fold into "+N", so titles stay readable.
  // A day wide enough for three short titles (the wall, a wide desktop window) takes three.
  // On the wall each of the three must still carry a title readable across the room, gaps included.
  const dayWidth = (bodyWidth - GUTTER) / Math.max(1, columns.length);
  const threeLanes = layout.reach ? 3 * (WALL_READABLE + 2 * layout.gap) : THREE_LANES;
  // A day too narrow for two readable titles keeps one, with the others behind a slim "+N" beside it.
  const alone = variant === 'week' && !layout.reach && bodyWidth > 0 && dayWidth < TWO_LANES;
  const weekLanes = variant === 'week' ? (alone ? 1 : dayWidth >= threeLanes ? 3 : 2) : 3;

  // Where an overlap folds to one event and a "+N", the event keeps most of the day and the stack
  // is slim: a 30 px target on a tablet, a 56 px finger on the wall.
  const stack = layout.reach ? WALL_TOUCH + 2 * layout.gap : STACK;
  const slim = alone || (variant === 'week' && !!layout.reach);
  const across = (lane: number, lanes: number, folded: boolean) =>
    slim && folded && lanes === 2
      ? {
          left: lane ? `calc(100% - ${stack - layout.gap}px)` : `${layout.gap}px`,
          width: lane ? `${stack - 2 * layout.gap}px` : `calc(100% - ${stack + 2 * layout.gap}px)`,
        }
      : {
          left: `calc(${(lane * 100) / lanes}% + ${layout.gap}px)`,
          width: `calc(${100 / lanes}% - ${2 * layout.gap}px)`,
        };
  const reach = (height: number, room: number) => (layout.reach ? Math.max(height, Math.min(layout.reach, height + room * perMinute)) : null);
  // With no room below (the next event starts as this one ends) the finger's target grows upward instead, into
  // free time above, leaving the event up there the most it could want below itself.
  const reachUp = (height: number, room: number, before: number) => {
    const short = layout.reach - (reach(height, room) ?? layout.reach);
    return short > 0 ? Math.max(0, Math.min(short, before * perMinute - (layout.reach - layout.minBlock))) : null;
  };
  // On the wall the grip that pulls the end takes a finger in the free space below the event, never over the next one.
  const gripBelow = (room: number) => (layout.reach ? Math.min(GRIP_BELOW, Math.max(0, room * perMinute - layout.gap)) : null);

  // A free time offers to add once, in the first column it is drawn in.
  const offered = new Set<string>();
  const freeFor = (ids: readonly string[]) => members.filter((m) => ids.includes(m.id)).map((m) => m.displayName).join(', ');

  return {
    hours: Array.from({ length: last - first + 1 }, (_, i) => ({
      hour: first + i,
      label: hourLabel(first + i),
      top: y((first + i) * 60),
      covered: showsNow && Math.abs(y((first + i) * 60) - y(nowMinutes)) < 16,
    })),
    now: showsNow ? { top: y(nowMinutes), label: timeIn(zone, now).replace(/\s?[AP]M$/, '') } : null,
    columns: columns.map((column) => {
      const { placed, more } = arrange(column.segments, weekLanes);
      const weekday = formatDay(column.day, { weekday: 'long' });
      return {
        key: column.key,
        name: column.name,
        source: column,
        isToday: column.day === today,
        free: freeBandsOn(free, column.day, zone)
          .filter((band) => band.end > first * 60 && band.start < last * 60)
          // A free time Ask found for some people shows on Day only in their columns, never as everyone's.
          .filter((band) => variant !== 'day' || !band.memberIds.length || band.memberIds.includes(column.key))
          .map((band) => {
            const start = Math.max(band.start, first * 60);
            const end = Math.min(band.end, last * 60);
            const range = freeRange(band.start, band.end);
            const who = freeFor(band.memberIds);
            const once = `${column.day}@${band.start}@${band.memberIds.join(',')}`;
            const adds = !offered.has(once) && canAdd;
            offered.add(once);
            return {
              key: `${column.key}@free${band.start}@${band.memberIds.join(',')}`,
              top: y(start),
              height: (end - start) * perMinute,
              time: band.time,
              range,
              // On Week the band names whose free time it is, as the answer card did.
              title: who ? `${who} free` : 'Free',
              label: `${who ? who + ' ' : ''}free ${weekday} ${range}`,
              adds,
            };
          }),
        // Days already gone fade back, so what is still to come reads first.
        isPast: !!today && column.day < today,
        blocks: placed.map((segment) => {
          const event = segment.event;
          // On Day an event shared by several people shows in each one's column, in that person's color.
          const people = peopleOf(event, members);
          const member = (variant === 'day' ? people.find((m) => m.id === column.key) : undefined) ?? people[0];
          const who = namesOf(event, members);
          const readOnly = !writable.has(event.calendarId) || !!event.hidden;
          const height = Math.max((segment.end - segment.start) * perMinute - 3, layout.minBlock);
          const short = height < layout.shortBelow;
          // A Day block names its place only when the title, times and place all have a line.
          const placed = variant === 'day' && event.location && height >= 18 + layout.dayTime + 2 * layout.dayLine;
          // Weather that matters for an outdoor event follows its place on Day, and is a small drawing beside the time on Week.
          const weather = noteFor(event, zone);
          const place = placed ? [event.location, weather?.text].filter(Boolean).join(' · ') : null;
          const soon = soonIn(event, segment.continuesBefore, now);
          return {
            ...across(segment.lane, segment.lanes, segment.folded),
            id: event.id,
            key: `${event.id}@${column.key}`,
            segment,
            // An event is picked up by the part on the day it starts; one still saving waits.
            movable: !readOnly && !event.pending && !segment.continuesBefore,
            // Its end is pulled from its bottom edge, on the day it both starts and ends.
            resizable: !readOnly && !event.pending && !segment.continuesBefore && !segment.continuesAfter,
            title: event.title,
            color: member?.color ?? FAMILY_COLOR,
            initial: member?.initial ?? 'F',
            avatar: member?.avatar ?? null,
            also: people.filter((m) => m !== member).slice(0, 1).map((m) => ({ id: m.id, color: m.color, initial: m.initial, avatar: m.avatar ?? null })),
            pending: !!event.pending,
            top: y(segment.start) + 1,
            height,
            short,
            narrow: segment.lanes >= 3,
            reach: reach(height, segment.room),
            reachUp: reachUp(height, segment.room, segment.before),
            gripBelow: gripBelow(segment.room),
            lines:
              variant === 'day'
                ? Math.max(1, Math.floor((height - 18 - layout.dayTime - (place ? layout.dayLine : 0)) / layout.dayLine))
                : short
                  ? Math.max(1, Math.floor((height - 4) / layout.lineHeight))
                  : Math.max(1, Math.floor((height - layout.titleTop - titleBottom) / layout.lineHeight)),
            soon,
            weather: variant === 'week' ? weather : null,
            past: !event.pending && Date.parse(event.endsAt!) <= now.getTime(),
            time: soon !== null ? `In ${soon} min` : segment.continuesBefore ? `Until ${shortTime(timeIn(zone, event.endsAt!))}` : shortTime(timeIn(zone, event.startsAt!)),
            range: soon !== null ? `In ${soon} min · ${timeRange(event, zone)}` : timeRange(event, zone),
            place,
            label: `${event.title}, ${weekday} ${timeRange(event, zone)}${soon !== null ? `, starts in ${soon} ${soon === 1 ? 'minute' : 'minutes'}` : ''}, ${who}${weather ? `, ${weather.text}` : ''}${readOnly ? ', read only' : ''}${event.pending ? ', saving' : ''}`,
          };
        }),
        more: more.map((block) => {
          const height = Math.max((block.end - block.start) * perMinute - 3, layout.minBlock);
          return {
            ...across(block.lane, block.lanes, true),
            key: `${column.key}@${block.start}`,
            count: block.events.length,
            events: block.events,
            top: y(block.start) + 1,
            height,
            reach: reach(height, block.room),
            reachUp: reachUp(height, block.room, block.before),
            label:
              variant === 'day'
                ? `${block.events.length} more events for ${column.name} from ${timeIn(zone, block.events[0].startsAt!)}`
                : `${block.events.length} more events from ${timeIn(zone, block.events[0].startsAt!)}, open ${weekday}`,
          };
        }),
      };
    }),
  };
}

/** "1:30 – 4 pm", as the screens write a time range, from minutes since midnight. */
function freeRange(start: number, end: number): string {
  const from = clockText(clockLabel(clock(start)).toUpperCase());
  const to = clockText(clockLabel(clock(end % (24 * 60))).toUpperCase());
  return from.slice(-2) === to.slice(-2) ? `${from.slice(0, -3)} – ${to}` : `${from} – ${to}`;
}

/** Minutes since midnight as 'HH:mm'. */
export function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** "3:15 PM" as "3:15 pm", and "3:00 PM" as "3 pm", as every screen writes times. */
function shortTime(time: string): string {
  return clockText(time);
}
