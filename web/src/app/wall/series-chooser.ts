import { Component, input, output } from '@angular/core';

/**
 * The question a dropped or stretched repeating event asks on the hour grid: this event, every
 * event of its series (only when the day is unchanged, since a whole series keeps each event's own
 * day), or neither. Placed by the grid beside the preview, on the side and edge that fit.
 */
@Component({
  selector: 'app-series-chooser',
  host: {
    role: 'dialog',
    '[attr.aria-label]': 'label()',
    '[class.compact]': 'compact()',
    '(pointerdown)': '$event.stopPropagation()',
  },
  template: `
    <span class="ask">{{ ask() }}</span>
    <button type="button" (click)="chose.emit(false)">This event</button>
    @if (offerAll()) {
      <button type="button" (click)="chose.emit(true)">All events</button>
    }
    <button type="button" class="cancel" (click)="cancelled.emit()">Cancel</button>
  `,
  styles: `
    :host {
      position: absolute;
      left: var(--gap);
      z-index: 4;
      width: max-content;
      max-width: 300px;
      box-sizing: border-box;
      padding: var(--space-6);
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      background: var(--surface);
      border: var(--card-border);
      border-radius: var(--card-radius);
      box-shadow: var(--dialog-shadow);
      color: var(--ink);
    }

    :host(.end) {
      left: auto;
      right: var(--gap);
    }

    :host(.above) {
      transform: translateY(-100%);
    }

    .ask {
      font-size: var(--text-base);
      font-weight: 600;
      line-height: 1.3;
    }

    button {
      min-height: 56px;
      padding: 0 var(--space-8);
      border: 0;
      border-radius: var(--pill);
      background: var(--primary);
      color: var(--on-primary);
      font: 700 var(--text-lg) var(--font-body);
      cursor: pointer;
    }

    .cancel {
      background: var(--soft);
      color: var(--ink);
    }

    /* A desktop window's smaller type and 44 px targets. */
    :host(.compact) {
      padding: var(--space-5);
    }

    :host(.compact) .ask {
      font-size: var(--text-sm);
    }

    :host(.compact) button {
      min-height: 44px;
      font-size: var(--text-md);
    }
  `,
})
export class SeriesChooser {
  readonly label = input.required<string>();
  readonly ask = input.required<string>();
  /** Whether All events is offered: only when the event keeps its day. */
  readonly offerAll = input(false);
  /** A desktop window's sizes rather than the wall's. */
  readonly compact = input(false);

  /** True for every event of the series, false for this one. */
  readonly chose = output<boolean>();
  readonly cancelled = output<void>();
}
