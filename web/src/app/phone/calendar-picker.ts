import { Component, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FAMILY_COLOR } from '../core/calendar';
import { FamilyStore, refusalMessage } from '../core/family';
import { CalendarChoice, GoogleStore } from '../core/google';
import { Icon } from '../shared/icon';

/**
 * Phone-only: which of the shared account's calendars the family shows, and whose each one is,
 * which decides the color its events take. Opened from Settings.
 */
@Component({
  selector: 'app-calendar-picker',
  imports: [Icon, RouterLink],
  template: `
    <header>
      <a class="back" routerLink="/settings" aria-label="Back to Settings">
        <app-icon name="chevron-left" />
      </a>
      <h1>Calendars</h1>
    </header>

    @switch (google.calendars().status) {
      @case ('ready') {
        <p class="hint">Tick the calendars to show. Each one's events take the color of the person it belongs to.</p>
        <ul class="card rows">
          @for (row of rows(); track row.googleCalendarId; let i = $index) {
            <li>
              <label class="show">
                <input type="checkbox" [checked]="row.shown" (change)="setShown(i, $any($event.target).checked)" />
                <span class="dot" [style.background]="row.color ?? 'var(--line)'" aria-hidden="true"></span>
                <span class="name">{{ row.name }}</span>
              </label>
              @if (row.shown) {
                <label class="whose">
                  <span class="sr-only">Whose is {{ row.name }}</span>
                  <select [value]="row.memberId ?? ''" (change)="setOwner(i, $any($event.target).value)">
                    @for (member of family.members(); track member.id) {
                      <option [value]="member.id" [selected]="row.memberId === member.id">{{ member.displayName }}</option>
                    }
                    <option value="" [selected]="row.memberId === null">Whole family</option>
                  </select>
                  <span class="swatch" [style.background]="colorOf(row)" aria-hidden="true"></span>
                </label>
              }
            </li>
          } @empty {
            <li class="none">The account has no calendars yet. Make one per person in Google Calendar, then come back.</li>
          }
        </ul>
        <!-- Holidays are a calendar like any other: Google keeps one per country, read-only. -->
        <p class="hint holidays">
          For holidays, add one of Google's holidays calendars to this account in Google Calendar (Other calendars, then Browse calendars of interest), then tick it here.
        </p>
        <button class="button primary" type="button" [disabled]="saving()" (click)="save()">Save calendars</button>
        <p class="message" role="alert">{{ message() }}</p>
      }
      @case ('reconnect') {
        <p class="notice">Google stopped accepting the connection. <a routerLink="/settings">Connect again in Settings</a>.</p>
      }
      @case ('unavailable') {
        <p class="notice">Could not load the calendars. Try again in a moment.</p>
      }
    }
  `,
  styles: `
    :host {
      box-sizing: border-box;
      min-height: 100vh;
      padding: var(--space-8) var(--space-8) var(--space-9);
      display: flex;
      flex-direction: column;
      gap: var(--space-7);
      max-width: 720px;
      margin: 0 auto;
    }

    header {
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-5xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      letter-spacing: -0.02em;
    }

    .back {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .hint {
      margin: 0;
      font-size: var(--text-md);
      color: var(--muted);
    }

    .rows {
      margin: 0;
      padding: var(--space-1) var(--space-7);
      list-style: none;
      gap: 0;
    }

    .rows li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-5);
      padding: var(--space-2) 0;
    }

    .rows li + li {
      border-top: 1px solid var(--hairline);
    }

    .show {
      flex: 1 1 160px;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: var(--space-5);
      min-height: 44px;
      cursor: pointer;
    }

    .show input {
      width: 22px;
      height: 22px;
      margin: 0;
      accent-color: var(--ink);
    }

    .dot {
      flex-shrink: 0;
      width: 10px;
      height: 10px;
      border-radius: 50%;
    }

    .name {
      font-size: var(--text-lg);
      font-weight: 600;
      overflow-wrap: anywhere;
    }

    .whose {
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    .whose select {
      min-height: 44px;
      padding: 0 var(--space-11) 0 var(--space-5);
      border: 1px solid var(--line);
      border-radius: var(--radius-sm);
      background-color: var(--surface);
      color: var(--ink);
      font: 600 var(--text-md) var(--font-body);
    }

    .swatch {
      width: 18px;
      height: 18px;
      border-radius: 50%;
    }

    .none {
      padding: var(--space-7) 0;
      font-size: var(--text-md);
      color: var(--muted);
    }

    .message {
      margin: 0;
      min-height: 20px;
      font-size: var(--text-md);
      color: var(--warn);
    }

    .notice {
      margin: auto 0;
      text-align: center;
      font-family: var(--font-display);
      font-size: var(--text-2xl);
      color: var(--muted);
    }
  `,
})
export class CalendarPicker {
  protected readonly google = inject(GoogleStore);
  protected readonly family = inject(FamilyStore);
  private readonly router = inject(Router);

  /** The choices as edited here, saved together. */
  protected readonly rows = signal<CalendarChoice[]>([]);
  protected readonly saving = signal(false);
  protected readonly message = signal('');

  constructor() {
    if (this.family.state().status === 'loading') {
      this.family.load();
    }
    this.google.loadChoices();

    effect(() => {
      const state = this.google.calendars();
      if (state.status === 'ready') {
        this.rows.set(state.calendars.map((calendar) => ({ ...calendar })));
      }
    });
  }

  protected setShown(index: number, shown: boolean): void {
    this.rows.update((rows) => rows.map((row, i) => (i === index ? { ...row, shown } : row)));
  }

  protected setOwner(index: number, memberId: string): void {
    this.rows.update((rows) => rows.map((row, i) => (i === index ? { ...row, memberId: memberId || null } : row)));
  }

  /** The color the calendar's events will take: its person's, or the family's. */
  protected colorOf(row: CalendarChoice): string {
    return this.family.members().find((member) => member.id === row.memberId)?.color ?? FAMILY_COLOR;
  }

  protected save(): void {
    const chosen = this.rows()
      .filter((row) => row.shown)
      .map(({ googleCalendarId, memberId }) => ({ googleCalendarId, memberId }));
    this.saving.set(true);
    this.message.set('');
    this.google.saveChoices(chosen).subscribe({
      next: () => void this.router.navigateByUrl('/calendar'),
      error: (error: unknown) => {
        this.saving.set(false);
        this.message.set(refusalMessage(error, 'Could not save the calendars. Try again in a moment.'));
      },
    });
  }
}
