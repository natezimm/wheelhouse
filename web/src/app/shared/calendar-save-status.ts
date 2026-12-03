import { Component, inject } from '@angular/core';
import { CalendarStore } from '../core/calendar';

/** Save feedback belongs to both layouts, including when the editor has been left behind. */
@Component({
  selector: 'app-calendar-save-status',
  template: `
    @if (calendar.pending().length) {
      <div class="saving" role="status" aria-live="polite">
        @if (uncertain()) {
          <span>A calendar save needs checking.</span>
          <button type="button" (click)="check()">Check save</button>
        } @else {
          <span>Saving calendar…</span>
        }
      </div>
    } @else if (calendar.saveFailure(); as failure) {
      <div class="saving" role="alert">
        <span>{{ failure }}</span>
        <button type="button" (click)="calendar.dismissFailure()">Dismiss</button>
      </div>
    } @else if (calendar.undoable(); as change) {
      <div class="saving" role="status" aria-live="polite">
        <span>{{ change.label }}</span>
        <button type="button" [disabled]="!change.ready" (click)="undo()">Undo</button>
      </div>
    }
  `,
  styles: `
    /* A toast over the bottom of the calendar; each layout places it. */
    :host {
      display: block;
      pointer-events: none;
    }
    .saving {
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: var(--space-7);
      min-height: 44px;
      box-sizing: border-box;
      padding: var(--space-2) var(--space-2) var(--space-2) var(--space-8);
      color: var(--on-ink);
      background: var(--ink);
      border-radius: var(--radius-lg);
      box-shadow: var(--toast-shadow);
      font-size: var(--text-md);
      font-weight: 600;
    }
    .saving:not(:has(button)) {
      padding-right: var(--space-8);
    }
    button {
      min-height: 44px;
      min-width: 44px;
      padding: 0 var(--space-7);
      border: 0;
      border-radius: 50%;
      background: var(--surface);
      color: var(--ink);
      font: 700 var(--text-md) var(--font-body);
      cursor: pointer;
    }
    button:disabled {
      opacity: 0.6;
      cursor: default;
    }
    :host-context(app-wall-shell) .saving {
      min-height: 64px;
      padding-left: var(--space-9);
      border-radius: var(--pill);
      font-size: var(--text-xl);
    }
    :host-context(app-wall-shell) .saving:not(:has(button)) {
      padding-right: var(--space-9);
    }
    :host-context(app-wall-shell) button {
      min-height: 56px;
      min-width: 56px;
      padding: 0 var(--space-9);
      border-radius: 50%;
      font-size: var(--text-xl);
    }
  `,
})
export class CalendarSaveStatus {
  protected readonly calendar = inject(CalendarStore);
  protected uncertain(): boolean {
    return this.calendar.pending().some((op) => op.status === 'uncertain');
  }
  protected undo(): void {
    this.calendar.undo().subscribe({ error: () => {} });
  }
  protected check(): void {
    for (const op of this.calendar.pending().filter((op) => op.status === 'uncertain')) {
      this.calendar.retry(op.id).subscribe({ error: () => {} });
    }
  }
}
