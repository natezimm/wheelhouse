import { Component, inject, input } from '@angular/core';
import { SessionStore } from '../core/session';

/** Tells visitors to the public demo that nothing here is real or kept, or that it could not start and is trying again. */
@Component({
  selector: 'app-demo-notice',
  template: `
    @if (session.isDemo()) {
      @if (short()) {
        <span title="Your own copy of a fictional family, cleared after a day">Demo</span>
      } @else {
        <span class="quiet">Demo · your own fictional family, cleared after a day</span>
      }
    } @else if (session.demoUnavailable() === 'busy') {
      <span>Too many new demo visits from your network. Please try again later.</span>
    } @else if (session.demoUnavailable() === 'failed') {
      <span>The demo could not start yet. Trying again…</span>
    }
  `,
  styles: `
    span {
      display: inline-block;
      padding: var(--space-2) var(--space-6);
      border-radius: var(--pill);
      background: var(--ink);
      color: var(--on-ink);
      font-size: var(--text-md);
      font-weight: 600;
    }

    /* The phone's line under the calendar: a note, not a warning, so it does not compete with events. */
    .quiet {
      padding: var(--space-3) var(--space-7);
      background: var(--notice);
      color: var(--notice-ink);
      font-size: var(--text-sm);
      font-weight: 500;
    }
  `,
})
export class DemoNotice {
  /** Just "Demo", for the desktop rail. */
  readonly short = input(false);
  protected readonly session = inject(SessionStore);
}
