import { DestroyRef, ElementRef, Injector, Signal, afterNextRender, computed, inject, signal } from '@angular/core';
import { CalendarEvent, CalendarStore, colorOf } from '../core/calendar';
import { TimedSegment } from '../core/calendar-grid';
import { Day, clockText, formatDay } from '../core/days';
import { STEP_MINUTES, clockLabel, movedTo, requestOf, resizedTo } from '../core/event-draft';
import { FamilyStore } from '../core/family';
import { GridColumn, GridScale, LAYOUTS, PAD, clock } from './hour-grid-layout';

/** How far a mouse or pen moves before a press becomes a drag, and a finger before a long press gives way to scrolling. */
const DRAG_SLOP = 6;
const TOUCH_SLOP = 10;

/** A finger holds an event this long to pick it up, so a tap still opens it and a swipe still scrolls. */
const LONG_PRESS = 350;

/** How close to the top or bottom of a scrolling grid a dragged event scrolls it, and how fast. */
const EDGE = 48;
const EDGE_SPEED = 14;

/**
 * An event being dragged to another time or day, or by its bottom edge to a new end: where it was
 * picked up and where it would land.
 */
interface Drag {
  event: CalendarEvent;
  /** Moving keeps the length; resizing keeps the start and changes the end. */
  mode: 'move' | 'resize';
  pointerId: number;
  touch: boolean;
  /** Where the press began, and where the pointer is now, in the window. */
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  /** Minutes between the event's start (its end, for a resize) and the point it was picked up by. */
  grab: number;
  /** The column and minute of the day it started in. */
  fromColumn: string;
  fromDay: Day;
  fromStart: number;
  /** Whether the press has become a drag; until then it may still be a tap. */
  moving: boolean;
  column: string;
  day: Day;
  start: number;
  /** The minute of the day it ends at, and where a resize would end it. */
  fromEnd: number;
  end: number;
}

/** What a drag needs to know of the grid it is on. */
interface DragSurface {
  columns: Signal<readonly GridColumn[]>;
  layout: Signal<keyof typeof LAYOUTS>;
  scale: Signal<GridScale & { scrolls: boolean; height: number }>;
  /** The part of the grid that scrolls. */
  body: Signal<ElementRef<HTMLElement> | undefined>;
}

/**
 * Dragging an event on the hour grid to another time or day, or by its bottom edge to a new end.
 * The grid makes one in a field, so it injects what the grid can and lets go when the grid is destroyed.
 */
export class GridDrag {
  private readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** The event being dragged, from the press that may become a drag until it is dropped. */
  readonly current = signal<Drag | null>(null);

  /** A repeating event was dropped somewhere new, and asks whether the move is for it alone or its series. */
  readonly choosing = signal(false);

  /** The event left faintly in place while it is dragged. */
  readonly lifted = computed(() => (this.current()?.moving ? this.current()!.event.id : null));

  /** Where a dragged event would land, drawn over the grid with its new times. */
  readonly preview = computed(() => {
    const drag = this.current();
    if (!drag?.moving) {
      return null;
    }
    const layout = LAYOUTS[this.grid.layout()];
    const { first, hour, height: gridHeight } = this.grid.scale();
    const perMinute = hour / 60;
    const resizing = drag.mode === 'resize';
    const length = resizing ? drag.end - drag.start : (Date.parse(drag.event.endsAt!) - Date.parse(drag.event.startsAt!)) / 60_000;
    const top = PAD + (drag.start - first * 60) * perMinute + 1;
    const height = Math.max(length * perMinute - 3, layout.minBlock);
    const draft = this.draftFor(drag);
    const range = `${clockText(clockLabel(draft.startTime))} – ${clockText(clockLabel(draft.endTime))}`;
    const columns = this.grid.columns();
    const index = columns.findIndex((column) => column.key === drag.column);
    return {
      column: drag.column,
      top,
      height,
      short: height < layout.shortBelow,
      title: drag.event.title,
      color: colorOf(drag.event, this.family.family()?.members ?? []),
      range,
      when: resizing ? `end at ${clockText(clockLabel(draft.endTime))}` : `${drag.day === drag.fromDay ? '' : formatDay(drag.day, { weekday: 'long' }) + ' '}${clockText(clockLabel(draft.startTime))}`,
      resizing,
      sameDay: drag.day === drag.fromDay,
      // The question opens toward the room it has: leftward from the last columns, upward near the bottom.
      end: columns.length > 2 && index >= columns.length - 2,
      above: top + height + 260 > gridHeight,
    };
  });

  private readonly zone = computed(() => this.family.family()?.timeZone ?? 'UTC');

  /** Listeners for the press in progress, removed when it ends. */
  private release: (() => void) | null = null;
  private longPress = 0;
  private edgeFrame = 0;
  /** Set when a drag ends, so the click that follows the release does not open the event or start a new one. */
  private swallowClick = false;

  constructor(private readonly grid: DragSurface) {
    const host = this.host.nativeElement;
    // Once a finger has picked an event up, its moves drag the event instead of scrolling the grid.
    host.addEventListener('touchmove', (event) => this.current()?.moving && event.preventDefault(), { passive: false });
    host.addEventListener('contextmenu', (event) => this.current() && event.preventDefault());
    host.addEventListener(
      'click',
      (event) => {
        if (this.swallowClick) {
          this.swallowClick = false;
          event.stopPropagation();
          event.preventDefault();
        }
      },
      true,
    );
    inject(DestroyRef).onDestroy(() => this.cancel());
  }

  /**
   * A press on an event: a mouse or pen that moves drags it, and a finger picks it up by holding
   * still for a moment. A press that never becomes a drag stays a tap and opens the event.
   */
  press(event: PointerEvent, segment: TimedSegment, column: GridColumn, movable: boolean, mode: Drag['mode'] = 'move'): void {
    if (mode === 'resize') {
      // The edge is inside the event: the event itself must not also pick it up to move.
      event.stopPropagation();
    }
    if (this.choosing()) {
      this.cancel();
    }
    if (!movable || this.current() || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    const minute = this.minuteAt(event.clientY);
    if (minute === null) {
      return;
    }
    this.swallowClick = false;
    const touch = event.pointerType === 'touch';
    this.current.set({
      event: segment.event,
      mode,
      pointerId: event.pointerId,
      touch,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      grab: minute - (mode === 'resize' ? segment.end : segment.start),
      fromColumn: column.key,
      fromDay: column.day,
      fromStart: segment.start,
      moving: false,
      column: column.key,
      day: column.day,
      start: segment.start,
      fromEnd: segment.end,
      end: segment.end,
    });
    if (touch) {
      this.longPress = window.setTimeout(() => this.pickUp(), LONG_PRESS);
    }
    const move = (e: PointerEvent) => e.pointerId === event.pointerId && this.moved(e.clientX, e.clientY);
    const up = (e: PointerEvent) => e.pointerId === event.pointerId && this.released();
    const cancel = (e: PointerEvent) => e.pointerId === event.pointerId && this.cancel();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && this.cancel();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    this.release = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
  }

  /** Puts down a dragged repeating event: for it alone, or for every event of its series at the same time of day. */
  drop(series: boolean): void {
    const drag = this.current();
    this.stop();
    if (!drag) {
      return;
    }
    const draft = this.draftFor(drag);
    // The calendar shows the move at once and says if it could not be saved, putting the event back.
    // It names the version that was picked up, so a change made elsewhere meanwhile is shown, not overwritten.
    this.calendar.update(drag.event.id, { ...requestOf(draft), version: drag.event.version }, series).subscribe({ error: () => undefined });
  }

  /** The event as a drag would leave it: moved, keeping its length, or with its new end. */
  private draftFor(drag: Drag) {
    return drag.mode === 'resize'
      ? resizedTo(drag.event, drag.end, this.zone())
      : movedTo(drag.event, drag.day, clock(drag.start), this.zone());
  }

  /** Lets go of a drag, or of a question about one, leaving the event where it was. */
  cancel(): void {
    if (this.current()?.moving && !this.choosing()) {
      // Let go mid-drag, the release that follows lands somewhere on the grid without adding an event there.
      this.swallowNextClick();
    }
    this.stop();
  }

  /** Swallows the click that follows the pointer's next release. */
  private swallowNextClick(): void {
    this.swallowClick = true;
    window.addEventListener('pointerup', () => setTimeout(() => (this.swallowClick = false)), { once: true });
  }

  private stop(): void {
    clearTimeout(this.longPress);
    cancelAnimationFrame(this.edgeFrame);
    this.release?.();
    this.release = null;
    this.current.set(null);
    this.choosing.set(false);
  }

  /** A held finger picks the event up. */
  private pickUp(): void {
    const drag = this.current();
    if (!drag || drag.moving) {
      return;
    }
    navigator.vibrate?.(10);
    this.current.set({ ...drag, moving: true });
    this.follow(drag.lastX, drag.lastY);
  }

  private moved(x: number, y: number): void {
    const drag = this.current();
    if (!drag || this.choosing()) {
      return;
    }
    if (!drag.moving) {
      const far = Math.hypot(x - drag.x, y - drag.y);
      if (drag.touch) {
        // A finger that moves before the long press is scrolling or swiping, not dragging.
        if (far > TOUCH_SLOP) {
          this.stop();
        } else {
          this.current.set({ ...drag, lastX: x, lastY: y });
        }
        return;
      }
      if (far < DRAG_SLOP) {
        return;
      }
      this.current.set({ ...drag, moving: true });
    }
    this.follow(x, y);
  }

  /** Puts the preview under the pointer: the column it is over and its start, snapped to the editor's steps. */
  private follow(x: number, y: number): void {
    const drag = this.current();
    const minute = this.minuteAt(y);
    if (!drag || minute === null) {
      return;
    }
    const { first, last } = this.grid.scale();
    if (drag.mode === 'resize') {
      // The end follows the pointer, wherever on the grip it was taken, at least a step after the start.
      const end = Math.round((minute - drag.grab) / STEP_MINUTES) * STEP_MINUTES;
      this.current.set({ ...drag, lastX: x, lastY: y, end: Math.min(Math.max(end, drag.start + STEP_MINUTES), Math.min(last * 60, 24 * 60)) });
      this.scrollAtEdge();
      return;
    }
    const columns = this.grid.columns();
    const elements = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('.column'));
    let index = elements.findIndex((element) => x < element.getBoundingClientRect().right);
    index = index < 0 ? elements.length - 1 : index;
    const over = columns[index];
    // A Day view's columns are people, not days: an event moves in time there, and stays with its person.
    const column = !over || over.day === drag.fromDay ? { key: drag.fromColumn, day: drag.fromDay } : over;
    const snapped = Math.round((minute - drag.grab) / STEP_MINUTES) * STEP_MINUTES;
    const start = Math.min(Math.max(snapped, first * 60), Math.min(last * 60, 24 * 60) - STEP_MINUTES);
    this.current.set({ ...drag, lastX: x, lastY: y, column: column.key, day: column.day, start });
    this.scrollAtEdge();
  }

  private released(): void {
    const drag = this.current();
    if (!drag?.moving) {
      this.stop();
      return;
    }
    this.swallowClick = true;
    setTimeout(() => (this.swallowClick = false));
    clearTimeout(this.longPress);
    cancelAnimationFrame(this.edgeFrame);
    if (drag.day === drag.fromDay && drag.start === drag.fromStart && drag.end === drag.fromEnd) {
      this.stop();
    } else if (drag.event.recurring) {
      // Keep the preview where it was dropped while the question is open.
      this.release?.();
      const key = (e: KeyboardEvent) => e.key === 'Escape' && this.cancel();
      // A tap elsewhere only puts the question away; it does not also open or add an event.
      const away = () => {
        this.swallowNextClick();
        this.cancel();
      };
      window.addEventListener('keydown', key);
      window.addEventListener('pointerdown', away);
      this.release = () => {
        window.removeEventListener('keydown', key);
        window.removeEventListener('pointerdown', away);
      };
      this.choosing.set(true);
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.chooser button')?.focus(), { injector: this.injector });
    } else {
      this.drop(false);
    }
  }

  /** Near the top or bottom of a scrolling grid, a dragged event scrolls it to reach earlier or later hours. */
  private scrollAtEdge(): void {
    cancelAnimationFrame(this.edgeFrame);
    const body = this.grid.body()?.nativeElement;
    const drag = this.current();
    if (!body || !drag?.moving || !this.grid.scale().scrolls) {
      return;
    }
    const rect = body.getBoundingClientRect();
    const speed = drag.lastY < rect.top + EDGE ? -EDGE_SPEED : drag.lastY > rect.bottom - EDGE ? EDGE_SPEED : 0;
    if (!speed) {
      return;
    }
    this.edgeFrame = requestAnimationFrame(() => {
      const before = body.scrollTop;
      body.scrollTop += speed;
      if (body.scrollTop !== before) {
        this.follow(drag.lastX, drag.lastY);
      }
    });
  }

  /** The minute of the day at a point in the window, on the grid's clock. */
  private minuteAt(clientY: number): number | null {
    const grid = this.host.nativeElement.querySelector('.grid');
    if (!grid) {
      return null;
    }
    const { first, hour } = this.grid.scale();
    return first * 60 + ((clientY - grid.getBoundingClientRect().top - PAD) / hour) * 60;
  }
}
