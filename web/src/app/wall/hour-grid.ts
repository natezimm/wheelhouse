import { Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { CalendarStore } from '../core/calendar';
import { hourRange } from '../core/calendar-grid';
import { Clock } from '../core/clock';
import { Day, dayIn, minutesIn } from '../core/days';
import { FamilyStore } from '../core/family';
import { WeatherStore } from '../core/weather';
import { FreeTimes, freeBandsOn } from '../core/free-times';
import { ThemeService } from '../core/theme';
import { AvatarFace } from '../shared/avatar-face';
import { WeatherIcon } from '../shared/weather-icon';
import { GridDrag } from './grid-drag';
import { GridColumn, GridMore, LAYOUTS, PAD, layOutGrid, loadingShapes } from './hour-grid-layout';
import { SeriesChooser } from './series-chooser';

export type { GridColumn } from './hour-grid-layout';

/** A new event on the grid, from tapping an empty half hour: its day and 'HH:mm'. */
export interface GridSlot {
  day: Day;
  time: string;
}

/** A note over the grid: why it is empty. A waiting note is only for a read still going. */
export interface GridNote {
  text: string;
  waiting?: boolean;
  /** A quieter second line, such as what happens next after a failed read. */
  detail?: string;
}

/**
 * The hours of a day as a grid: a gutter of hour labels, then columns where timed events sit by
 * their real start and length, side by side where they overlap, with the now line on today.
 * Week gives it a column per day and Day a column per person. On the wall the hours fit the
 * card; a desktop window scrolls the whole day.
 */
@Component({
  selector: 'app-hour-grid',
  imports: [AvatarFace, WeatherIcon, SeriesChooser],
  host: {
    '[class]': 'layout() + " " + variant()',
    '[class.dragging]': '!!drag.current()?.moving',
    '[style.--hour.px]': 'scale().hour',
    '[style.--pad.px]': 'pad',
    '[style.--gap.px]': 'gap()',
    '[style.--columns]': 'columns().length',
  },
  template: `
    <div class="body" #body [class.scrolls]="scale().scrolls">
      <div class="grid" [style.height.px]="scale().height">
        <div class="hours" aria-hidden="true">
          @for (hour of grid().hours; track hour.hour) {
            <span [style.top.px]="hour.top" [class.covered]="hour.covered">{{ hour.label }}</span>
          }
          @if (grid().now; as now) {
            <span class="now-label" [style.top.px]="now.top">{{ now.label }}</span>
          }
        </div>
        @for (column of grid().columns; track column.key) {
          <div class="column" role="group" [attr.aria-label]="column.name" [class.today]="column.isToday && tintToday()" [class.past]="column.isPast" [class.adds]="canAdd()" (click)="tapped($event, column.source)">
            <!-- The now line runs behind events, so it never strikes through a title; its dot stays in front. -->
            @if (column.isToday && grid().now; as now) {
              <span class="now-line" [style.top.px]="now.top" aria-hidden="true"></span>
            }
            <!-- Free times from an answer in Ask, behind the events, each with a way to start an event there. -->
            @for (band of column.free; track band.key) {
              <div class="free" [style.top.px]="band.top" [style.height.px]="band.height">
                <span class="free-label">{{ band.title }} {{ band.range }}</span>
                @if (band.adds) {
                  <button type="button" class="free-add" [attr.aria-label]="'Add event here, ' + band.label" (click)="$event.stopPropagation(); create.emit({ day: column.source.day, time: band.time })">
                    Add event here
                  </button>
                }
              </div>
            }
            @for (block of column.blocks; track block.key) {
              <button
                type="button"
                class="event"
                [class.short]="block.short"
                [class.narrow]="block.narrow"
                [class.selected]="block.id === selected()"
                [class.calendar-pending]="block.pending"
                [class.movable]="block.movable"
                [class.lifted]="block.id === drag.lifted()"
                [class.soon]="block.soon !== null"
                [class.past]="block.past"
                [attr.aria-busy]="block.pending"
                [style.--member]="block.color"
                [style.top.px]="block.top"
                [style.height.px]="block.height"
                [style.--reach.px]="block.reach"
                [style.--reach-up.px]="block.reachUp"
                [style.--grip-below.px]="block.gripBelow"
                [style.left]="block.left"
                [style.width]="block.width"
                [attr.aria-label]="block.label"
                (click)="inspect.emit(block.id)"
                (pointerdown)="drag.press($event, block.segment, column.source, block.movable)"
              >
                <span class="content">
                  @if (variant() === 'day') {
                    @if (block.short) {
                      <span class="title">{{ block.title }}</span>
                      <span class="time">{{ block.range }}</span>
                    } @else {
                      <span class="title clamp" [style.--lines]="block.lines">{{ block.title }}</span>
                      <span class="time">{{ block.range }}</span>
                      @if (block.place) {
                        <span class="place">{{ block.place }}</span>
                      }
                    }
                  } @else if (block.short) {
                    <span class="time">{{ block.time }}@if (block.weather; as weather) {<app-weather-icon class="wx" [icon]="weather.icon" />}</span>
                    <span class="title" [class.clamp]="block.narrow" [style.--lines]="block.lines">{{ block.title }}</span>
                  } @else {
                    <span class="top">
                      <span class="time">{{ block.time }}@if (block.weather; as weather) {<app-weather-icon class="wx" [icon]="weather.icon" />}</span>
                      <span class="marks" aria-hidden="true">
                        <span class="mark"><app-avatar-face [initial]="block.initial" [avatar]="block.avatar" /></span>
                        @for (other of block.also; track other.id) {
                          <span class="mark also" [style.--member]="other.color"><app-avatar-face [initial]="other.initial" [avatar]="other.avatar" /></span>
                        }
                      </span>
                    </span>
                    <span class="title clamp" [style.--lines]="block.lines">{{ block.title }}</span>
                  }
                </span>
                @if (block.resizable) {
                  <span class="resize" aria-hidden="true" (pointerdown)="drag.press($event, block.segment, column.source, true, 'resize')"></span>
                }
              </button>
            }
            @for (more of column.more; track more.key) {
              <button
                type="button"
                class="more"
                [style.top.px]="more.top"
                [style.height.px]="more.height"
                [style.left]="more.left"
                [style.width]="more.width"
                [style.--reach.px]="more.reach"
                [style.--reach-up.px]="more.reachUp"
                [attr.aria-label]="more.label"
                (click)="moreOpened.emit({ column: column.source, events: more.events })"
              >
                +{{ more.count }}
              </button>
            }
            @if (drag.preview(); as preview) {
              @if (preview.column === column.key) {
                <div class="event preview" [class.short]="preview.short" [style.--member]="preview.color" [style.top.px]="preview.top" [style.height.px]="preview.height" aria-hidden="true">
                  <span class="content">
                    <span class="time">{{ preview.range }}</span>
                    <span class="title">{{ preview.title }}</span>
                  </span>
                </div>
                @if (drag.choosing()) {
                  <app-series-chooser
                    class="chooser"
                    [label]="preview.resizing ? 'Change a repeating event' : 'Move a repeating event'"
                    [ask]="(preview.resizing ? 'Change which events to' : preview.sameDay ? 'Move which events to' : 'Move this event to') + ' ' + preview.when + '?'"
                    [offerAll]="preview.sameDay"
                    [compact]="layout() === 'desktop'"
                    [class.end]="preview.end"
                    [class.above]="preview.above"
                    [style.top.px]="preview.above ? preview.top - 8 : preview.top + preview.height + 8"
                    (chose)="drag.drop($event)"
                    (cancelled)="drag.cancel()"
                  />
                }
              }
            }
            @for (shape of placeholders()[$index]; track $index) {
              <span class="skeleton placeholder" aria-hidden="true" [style.top.px]="shape.top" [style.height.px]="shape.height" [style.width]="shape.width"></span>
            }
            @if (column.isToday && grid().now; as now) {
              <span class="now-dot" [style.top.px]="now.top" aria-hidden="true"></span>
            }
          </div>
        }
      </div>
    </div>
    @if (note(); as note) {
      @if (note.waiting) {
        <p class="sr-only" role="status">{{ note.text }}</p>
      } @else {
        <p class="note" role="status">{{ note.text }}@if (note.detail) {<span class="detail">{{ note.detail }}</span>}</p>
      }
    }
  `,
  styles: `
    :host {
      position: relative;
      display: flex;
      flex-direction: column;
      min-height: 0;
    }

    .body {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    .body.scrolls {
      overflow-y: auto;
      overscroll-behavior: contain;
    }

    .grid {
      position: relative;
      display: grid;
      grid-template-columns: var(--gutter) repeat(var(--columns), minmax(0, 1fr));
    }

    .hours {
      font-variant-numeric: tabular-nums;
      position: relative;
    }

    .hours span {
      position: absolute;
      right: 12px;
      transform: translateY(-50%);
      font-family: var(--font-time);
      font-size: var(--text-sm);
      font-weight: 600;
      color: var(--faint);
      white-space: nowrap;
    }

    :host(.desktop) .hours span {
      right: 10px;
      font-size: var(--text-xs);
    }

    /* An hour label the now label sits on gives way to it. */
    .hours .covered {
      visibility: hidden;
    }

    .hours .now-label {
      right: 8px;
      padding: 1px var(--space-3);
      border: var(--now-label-border);
      border-radius: var(--now-label-radius);
      background: var(--now-label);
      color: var(--on-now);
      font-weight: 700;
      z-index: 1;
    }

    .column {
      position: relative;
      min-width: 0;
      border-left: 1px solid var(--rule);
      background-image: linear-gradient(var(--hour-rule) 1px, transparent 1px);
      background-size: 100% var(--hour);
      background-position: 0 var(--pad);
    }

    .column.today {
      background-color: var(--today-tint);
    }

    .column.past {
      background-color: var(--past-day);
    }

    /* A finished event keeps its words and their contrast, and gives up most of its color. */
    .event.past:not(.selected) {
      filter: var(--past-filter);
    }

    .column.adds {
      cursor: pointer;
    }

    .event,
    .more {
      position: absolute;
      box-sizing: border-box;
      border: 0;
      border-radius: var(--event-radius);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }

    .event {
      -webkit-touch-callout: none;
      user-select: none;
      padding: 0;
      background: var(--member-bg);
      box-shadow: var(--event-outline);
      border: var(--event-border);
      color: var(--event-ink);
    }

    /* On the wall a short event still takes a finger: its hit area reaches into free space below,
       or above when the next event leaves none, and never over another event. */
    .event::after,
    .more::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      top: calc(-1 * var(--reach-up, 0px));
      height: calc(var(--reach, 100%) + var(--reach-up, 0px));
    }

    /* The bottom edge pulls the end: a grip shows where to take it, and its reach takes a finger. */
    .resize {
      position: absolute;
      z-index: 1;
      left: 0;
      right: 0;
      bottom: -6px;
      height: 16px;
      cursor: ns-resize;
      touch-action: none;
    }

    .resize::before {
      content: '';
      position: absolute;
      left: 50%;
      bottom: 8px;
      width: 28px;
      height: 4px;
      margin-left: calc(-1 * var(--space-7));
      border-radius: var(--pill);
      background: var(--member-strong);
      opacity: 0;
      transition: opacity 0.15s;
    }

    :host(.wall) .resize {
      bottom: calc(-1 * var(--grip-below, 0px));
      height: calc(16px + var(--grip-below, 0px));
    }

    /* In the event's bottom padding, below its last line of words. It shows only on the event
       that is open, pointed at or focused, so it never crosses a title at rest. */
    :host(.wall) .resize::before {
      bottom: calc(2px + var(--grip-below, 0px));
      height: 3px;
    }

    .event:hover .resize::before,
    .event:focus-visible .resize::before,
    .event.selected .resize::before,
    .resize:hover::before {
      opacity: 0.8;
    }

    .short .resize::before,
    .narrow .resize::before {
      width: 18px;
      margin-left: calc(-1 * var(--space-5));
    }

    /* A short event's words fill its height, so its grip sits on the bottom edge instead of over them. */
    .short .resize::before {
      bottom: 4px;
      height: 3px;
    }

    :host(.wall) .short .resize::before {
      bottom: calc(var(--grip-below, 0px) - 1px);
    }

    /* Block, not flex, so the title can clamp to the lines that fit. */
    .content {
      display: block;
      height: 100%;
      box-sizing: border-box;
      padding: var(--space-4) var(--space-5) var(--space-3) var(--space-5);
      overflow: hidden;
    }

    .short .content {
      padding: 0 var(--space-5);
      display: flex;
      align-items: center;
      gap: var(--space-3);
      white-space: nowrap;
    }

    .top {
      margin-bottom: var(--space-2);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-3);
    }

    /* An event for two people shows both faces, the second tucked under the first. */
    .marks {
      flex-shrink: 0;
      display: flex;
    }

    .marks > .mark:first-child {
      position: relative;
      z-index: 1;
    }

    .mark.also {
      margin-left: calc(-1 * var(--space-3));
    }

    /* Three side by side leave room for the time and title only; a short one keeps the title. */
    .narrow .mark,
    .narrow.short .time {
      display: none;
    }

    .mark {
      flex-shrink: 0;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      box-sizing: border-box;
      color: var(--on-avatar);
      font-size: var(--text-xs);
      font-weight: 700;
      line-height: 1;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    :host(.desktop) .mark {
      width: 18px;
      height: 18px;
      font-size: var(--text-2xs);
    }

    .time {
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      font-size: var(--text-sm);
      font-weight: 700;
      font-family: var(--font-time);
      color: var(--member-time);
    }

    .title {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .event .title {
      font-size: var(--text-base);
      font-weight: 600;
      line-height: 1.22;
    }

    .short .title {
      font-size: var(--text-md);
    }

    /* A long word that has to break, in a narrow block, breaks where a dictionary says it may. */
    .event .clamp {
      white-space: normal;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: var(--lines);
      overflow-wrap: break-word;
      -webkit-hyphens: auto;
      hyphens: auto;
    }

    /* A short block three abreast has no room for its time on the line, so its title takes the lines it has. */
    .short.narrow .content {
      white-space: normal;
    }

    .short.narrow .title {
      line-height: 1.15;
    }

    :host(.desktop) .event,
    :host(.desktop) .more {
      border-radius: var(--event-radius-small);
    }

    :host(.desktop) .content {
      padding: var(--space-3) var(--space-4);
    }

    :host(.desktop) .top {
      margin-bottom: var(--space-1);
    }

    :host(.desktop) .short .content {
      padding: 0 var(--space-4);
    }

    :host(.desktop) .time {
      font-size: var(--text-xs);
    }

    :host(.desktop) .event .title {
      font-size: var(--text-sm);
    }

    /* A person's column on the Day view is wide: the title leads, then the times and the place. */
    :host(.day) .content {
      padding: var(--space-5) var(--space-7) var(--space-4);
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
    }

    :host(.day) .short .content {
      padding: 0 var(--space-6);
      flex-direction: row;
      justify-content: space-between;
      gap: var(--space-5);
    }

    /* In a narrow person's column a short block keeps its title and drops the times. */
    :host(.day) .event {
      container: day-block / inline-size;
    }

    @container day-block (max-width: 240px) {
      .short .time {
        display: none;
      }
    }

    /* A tablet's Week day leaves an event beside a "+N" too slim for its time and a face: the face gives way. */
    :host(.week.desktop) .event {
      container: week-block / inline-size;
    }

    @container week-block (max-width: 72px) {
      .marks {
        display: none;
      }
    }

    /* Slimmer still, its time takes the smallest type and the block's edges give it room. */
    @container week-block (max-width: 52px) {
      :host(.desktop) .content {
        padding-inline: var(--space-2);
      }

      :host(.desktop) .time {
        font-size: var(--text-2xs);
      }
    }

    /* When a theme's outline leaves less room than the lines were counted for, the title keeps its
       line and the times below it give way. */
    :host(.day) .event .title {
      flex-shrink: 0;
      font-size: var(--text-xl);
      font-weight: 700;
    }

    /* On one line the title gives way to the times, so "12:15 – 1 pm" is never cut. */
    :host(.day) .short .title {
      flex-shrink: 1;
      min-width: 0;
      font-size: var(--text-base);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    :host(.day) .short .time {
      flex-shrink: 0;
    }

    :host(.day) .time {
      font-size: var(--text-md);
      white-space: nowrap;
    }

    /* An outdoor event's weather, when it matters, as a small drawing after its time. */
    .time .wx {
      display: inline-block;
      width: 1.1em;
      height: 1.1em;
      margin-left: var(--space-2);
      vertical-align: -0.2em;
    }

    .place {
      font-size: var(--text-md);
      font-weight: 500;
      color: var(--event-quiet);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    :host(.day.desktop) .content {
      padding: var(--space-3) var(--space-5);
      gap: var(--space-1);
    }

    :host(.day.desktop) .short .content {
      padding: 0 var(--space-5);
    }

    :host(.day.desktop) .event .title {
      font-size: var(--text-md);
    }

    :host(.day.desktop) .time,
    :host(.day.desktop) .place {
      font-size: var(--text-xs);
    }

    /* "+N" reads as a stack of the cards that did not fit. */
    .more {
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: var(--space-3) 0 0;
      background: var(--surface);
      box-shadow: var(--stack-shadow);
      color: var(--ink);
      font-size: var(--text-base);
      font-weight: 700;
      text-align: center;
    }

    /* While an event is dragged it stays faintly where it was, and a lifted copy shows where it lands. */
    .lifted {
      opacity: 0.35;
    }

    :host(.dragging),
    :host(.dragging) .event {
      cursor: grabbing;
      user-select: none;
    }

    .preview {
      left: var(--gap);
      right: var(--gap);
      outline: 2px solid var(--member-strong);
      box-shadow: var(--event-lift), var(--event-outline);
      pointer-events: none;
      z-index: 3;
    }

    .preview .content {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .preview.short .content {
      flex-direction: row;
    }

    .selected {
      outline: 3px solid var(--ink);
      outline-offset: 1px;
      z-index: 1;
    }

    .now-line {
      position: absolute;
      left: 0;
      right: 0;
      height: 2px;
      margin-top: -1px;
      background: var(--now);
      box-shadow: 0 0 0 1px var(--now-edge);
      pointer-events: none;
    }

    /* A free time from Ask: a quiet wash of the accent with a dashed edge, under the events. */
    .free {
      position: absolute;
      left: var(--space-1);
      right: var(--space-1);
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-2);
      padding: var(--space-2) var(--space-3);
      border: 2px dashed color-mix(in srgb, var(--accent) 60%, transparent);
      border-radius: var(--radius-sm);
      background: color-mix(in srgb, var(--accent) 10%, transparent);
      color: var(--ink);
      pointer-events: none;
    }

    .free-label {
      font-size: var(--text-xs);
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .free-add {
      min-height: 44px;
      padding: 0 var(--space-6);
      border: 0;
      border-radius: var(--pill);
      background: var(--primary);
      color: var(--on-primary);
      font: inherit;
      font-size: var(--text-sm);
      font-weight: 700;
      white-space: nowrap;
      cursor: pointer;
      pointer-events: auto;
    }

    .now-dot {
      position: absolute;
      z-index: 2;
      pointer-events: none;
      left: -6px;
      margin-top: calc(-1 * var(--space-3));
      width: 12px;
      height: 12px;
      border-radius: 50%;
      box-sizing: border-box;
      border: var(--now-label-border);
      background: var(--now);
    }

    /* A quiet note over the grid, such as an empty day or one still loading. It stays put as the
       grid scrolls, and taps reach the hours beneath. */
    /* A card like Month's, centered over the days, so an empty or failed grid reads as a message. */
    .note {
      position: absolute;
      top: 96px;
      left: calc(50% + var(--gutter) / 2);
      transform: translateX(-50%);
      max-width: calc(100% - var(--gutter) - 48px);
      box-sizing: border-box;
      margin: 0;
      padding: var(--space-7) var(--space-9);
      border-radius: var(--radius-md);
      background: var(--surface);
      box-shadow: var(--card-shadow);
      text-align: center;
      font-family: var(--font-display);
      font-size: var(--text-4xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      color: var(--muted);
      pointer-events: none;
      z-index: 2;
    }

    :host(.desktop) .note {
      top: 72px;
      font-size: var(--text-2xl);
    }

    .note .detail {
      display: block;
      margin-top: var(--space-2);
      font-family: var(--font-body);
      font-size: var(--text-lg);
      font-weight: 500;
      font-variation-settings: normal;
      color: var(--faint);
    }

    :host(.desktop) .note .detail {
      font-size: var(--text-md);
    }

    /* While the days load, faint event shapes sit where events usually are (styles.css .skeleton). */
    .placeholder {
      position: absolute;
      left: var(--gap);
      border-radius: var(--event-radius);
    }

    /* An event about to start: a ring in its owner's color that breathes, and "In 8 min" for its time. */
    .event.soon {
      box-shadow: 0 0 0 3px var(--member-strong), var(--event-outline);
      animation: soon 2.4s ease-in-out infinite;
    }

    .event.soon .time {
      color: var(--member-time);
      font-weight: 800;
    }

    @keyframes soon {
      50% {
        box-shadow: 0 0 0 6px var(--member-edge), var(--event-outline);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .event.soon {
        animation-duration: 0s;
      }
    }

    /* Only the first column's line starts with a dot; the rest carry it across. */
    :host(.day) .column ~ .column .now-dot {
      display: none;
    }
  `,
})
export class HourGrid {
  private readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);
  private readonly clock = inject(Clock);
  private readonly weather = inject(WeatherStore);
  private readonly freeTimes = inject(FreeTimes);
  private readonly theme = inject(ThemeService);

  readonly columns = input.required<readonly GridColumn[]>();

  /** The wall fits the day's hours on screen; a desktop window scrolls them. */
  readonly layout = input<'wall' | 'desktop'>('wall');

  /** Week blocks lead with the time and owner; Day blocks, in a person's own column, with the title. */
  readonly variant = input<'week' | 'day'>('week');

  /** What is on screen, such as the week's first day: the grid scrolls back to its opening only when it changes. */
  readonly anchor = input.required<string>();

  /** Whether today's column is tinted; Day shows only one day, so it is not. */
  readonly tintToday = input(true);

  /** The event whose details are open, outlined so it can be found on the grid. */
  readonly selected = input<string | null>(null);

  /** Whether tapping an empty half hour starts a new event there. */
  readonly canAdd = input(false);

  /** Said over the grid when it has nothing to show yet, or nothing at all; waiting notes fade in late. */
  readonly note = input<GridNote | null>(null);

  /** An event was tapped to see its details; carries its id. */
  readonly inspect = output<string>();

  /** A "+N" block was tapped. */
  readonly moreOpened = output<GridMore>();

  /** An empty half hour was tapped, to add an event there. */
  readonly create = output<GridSlot>();

  protected readonly pad = PAD;
  protected readonly gap = computed(() => LAYOUTS[this.layout()].gap);

  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  private readonly bodyHeight = signal(0);
  private readonly bodyWidth = signal(0);

  /** Bumped to scroll the grid back to now, as the wall does when it has been left alone. */
  private readonly scrollRequest = signal(0);

  private readonly today = computed(() => {
    const family = this.family.family();
    return family ? dayIn(family.timeZone, this.clock.now()) : null;
  });

  private readonly segments = computed(() => this.columns().flatMap((column) => column.segments));

  /** The hours shown and how tall each is; the wall grows its hours to fit the events on screen. */
  protected readonly scale = computed(() => {
    const layout = LAYOUTS[this.layout()];
    const range = this.layout() === 'desktop' ? { first: 0, last: 24 } : hourRange(this.segments());
    const hours = range.last - range.first;
    const available = this.bodyHeight() - 2 * PAD;
    const fit = available > 0 ? available / hours : layout.fallbackHour;
    const scrolls = this.layout() === 'desktop' || fit < layout.minHour;
    const hour = scrolls ? layout.minHour : fit;
    return { ...range, hour, scrolls, height: hours * hour + 2 * PAD };
  });

  private readonly scrolls = computed(() => this.scale().scrolls);

  /** The event being dragged to another time or day, or to a new end. */
  protected readonly drag = new GridDrag({ columns: this.columns, layout: this.layout, scale: this.scale, body: this.body });

  /** Shapes of events while the days are still loading. */
  protected readonly placeholders = computed(() => {
    const count = this.columns().length;
    return this.note()?.waiting ? loadingShapes(count, this.scale()) : Array.from({ length: count }, () => []);
  });

  protected readonly grid = computed(() => {
    const family = this.family.family();
    return layOutGrid({
      columns: this.columns(),
      size: this.layout(),
      variant: this.variant(),
      scale: this.scale(),
      bodyWidth: this.bodyWidth(),
      zone: family?.timeZone ?? 'UTC',
      members: family?.members ?? [],
      writable: new Set(this.calendar.calendars().filter((c) => c.canWrite).map((c) => c.id)),
      today: this.today(),
      now: this.clock.now(),
      outlined: !this.theme.night() && (this.theme.theme() === 'Groovy' || this.theme.theme() === 'Bold'),
      canAdd: this.canAdd(),
      free: this.freeTimes.slots(),
      noteFor: (event, zone) => this.weather.noteFor(event, zone),
    });
  });

  constructor() {
    // Follow the space the grid has, so the wall's hours fill it.
    effect((onCleanup) => {
      const body = this.body()?.nativeElement;
      if (!body || typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(() => {
        this.bodyHeight.set(body.clientHeight);
        this.bodyWidth.set(body.clientWidth);
      });
      observer.observe(body);
      onCleanup(() => observer.disconnect());
    });

    // Open a scrolling grid near now, or at the first event on another day. Only a new anchor, a
    // change between fitting and scrolling, or a request moves it: refreshes and live updates never do.
    let frame = 0;
    effect(() => {
      this.anchor();
      const scrolls = this.scrolls();
      this.scrollRequest();
      this.freeTimes.turn();
      const body = this.body()?.nativeElement;
      if (!body) {
        return;
      }
      untracked(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          body.scrollTop = scrolls ? this.openingTop(body.clientHeight) : 0;
        });
      });
    });
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(frame);
    });

  }

  /** Scrolls the grid back to the current hour, as when it opens. */
  scrollToNow(): void {
    this.scrollRequest.update((n) => n + 1);
  }

  private openingTop(viewHeight: number): number {
    const family = this.family.family();
    const { first, hour } = this.scale();
    if (!family) {
      return 0;
    }
    const starts = this.segments().map((segment) => segment.start);
    // Always on a whole hour, so its label shows at the top and no event there is cut in half.
    const firstEvent = Math.floor((starts.length ? Math.min(...starts) : 8 * 60) / 60) * 60;
    let minutes: number;
    // Free times from Ask open the grid on the hour before the first of them.
    const free = this.columns().flatMap((column) => freeBandsOn(this.freeTimes.slots(), column.day, family.timeZone));
    if (free.length) {
      minutes = Math.floor(Math.min(...free.map((band) => band.start)) / 60) * 60 - 60;
      return Math.max(0, (minutes - first * 60) * (hour / 60));
    }
    if (this.columns().some((column) => column.day === this.today())) {
      const now = minutesIn(family.timeZone, this.clock.now());
      // Desktop opens on the whole hour before the current one, so what just started shows from its start.
      minutes = Math.floor(now / 60) * 60 - (this.layout() === 'desktop' ? 60 : 0);
      // A tall window that holds both the first event and the next hour opens at the first event, so the
      // morning is not cut off just to show the night below.
      const shown = ((viewHeight - 2 * PAD) / hour) * 60;
      if (firstEvent < minutes && now + 60 <= firstEvent + shown) {
        minutes = firstEvent;
      }
    } else {
      minutes = firstEvent;
    }
    return Math.max(0, (minutes - first * 60) * (hour / 60));
  }

  /** An empty part of a column was tapped: start a new event at that half hour. */
  protected tapped(event: MouseEvent, column: GridColumn): void {
    if (!this.canAdd() || event.target !== event.currentTarget) {
      return;
    }
    const { first, hour } = this.scale();
    const minutes = first * 60 + ((event.offsetY - PAD) / hour) * 60;
    const slot = Math.min(Math.max(Math.floor(minutes / 30) * 30, 0), 23 * 60 + 30);
    this.create.emit({ day: column.day, time: `${String(Math.floor(slot / 60)).padStart(2, '0')}:${String(slot % 60).padStart(2, '0')}` });
  }
}
