import { Component, computed, inject, input } from '@angular/core';
import { CalendarStore, FAMILY, FAMILY_COLOR } from '../core/calendar';
import { FamilyStore } from '../core/family';
import { AvatarFace } from './avatar-face';
import { ScrollFade } from './scroll-fade';

/**
 * A chip per person, plus one for the whole family's calendar, that shows or hides their
 * events. Sized for the wall; add the <code>compact</code> class for the phone, or set
 * <code>avatars</code> for the desktop toolbar. With <code>solo</code>, as on the wall, the first
 * tap on a chip shows only that person's week, more taps add or take away people, taking away
 * the last one shown shows everyone again, and an Everyone chip appears while any are hidden.
 */
@Component({
  selector: 'app-calendar-filter',
  imports: [AvatarFace],
  hostDirectives: [ScrollFade],
  template: `
    @for (chip of chips(); track chip.owner) {
      <button
        type="button"
        [attr.aria-pressed]="!calendar.hidden().has(chip.owner)"
        [style.--member]="chip.color"
        [attr.aria-label]="avatars() ? chip.name : null"
        [attr.title]="avatars() ? chip.name : null"
        (click)="pick(chip.owner)"
      >
        <span class="mark" [class.art]="!!chip.avatar" aria-hidden="true"
          ><app-avatar-face [initial]="chip.initial" [avatar]="chip.avatar" [muted]="calendar.hidden().has(chip.owner)"
        /></span>
        @if (!avatars()) {
          {{ chip.name }}
        }
      </button>
    }
    @if (solo() && calendar.hidden().size) {
      <button type="button" class="everyone" (click)="calendar.showAll()">Everyone</button>
    }
  `,
  host: { role: 'group', 'aria-label': 'Show calendars for', '[class.avatars]': 'avatars()' },
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-5);
    }

    button {
      display: flex;
      align-items: center;
      gap: var(--space-5);
      height: 56px;
      box-sizing: border-box;
      padding: 0 var(--space-8) 0 var(--space-5);
      border: var(--chip-border);
      border-radius: var(--pill);
      background: var(--member-chip-bg);
      color: var(--ink);
      font: 600 var(--text-xl) var(--font-body);
      white-space: nowrap;
      cursor: pointer;
    }

    .mark {
      flex-shrink: 0;
      width: 38px;
      height: 38px;
      border-radius: 50%;
      background: var(--member-strong);
      border: var(--avatar-border);
      box-sizing: border-box;
      color: var(--on-avatar);
      font-size: var(--text-xl);
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    /* A hidden person's chip goes plain, with their color as an outline. */
    button[aria-pressed='false'] {
      border-color: var(--line);
      background: transparent;
      box-shadow: inset 0 0 0 2px var(--line);
      color: var(--muted);
    }

    button[aria-pressed='false'] .mark {
      background: transparent;
      border: 0;
      box-shadow: inset 0 0 0 2px var(--member-text);
      color: var(--member-text);
    }

    /* A hidden member's picture fades to grey inside their ring. */
    button[aria-pressed='false'] .mark.art {
      padding: var(--space-2);
    }

    /* Brings back everyone after the wall was narrowed to one person or a few. */
    .everyone {
      padding: 0 var(--space-9);
      border: var(--control-border);
      background: var(--surface);
      box-shadow: var(--control-shadow);
      font-weight: 700;
    }

    /* The phone: one row that scrolls sideways. */
    :host(.compact) {
      flex-wrap: nowrap;
      gap: var(--space-3);
      overflow-x: auto;
      scrollbar-width: none;
    }

    :host(.compact) button {
      flex-shrink: 0;
      height: 44px;
      gap: var(--space-4);
      padding: 0 var(--space-7) 0 var(--space-4);
      border-radius: var(--pill);
      font-size: var(--text-base);
    }

    :host(.compact) .mark {
      width: 28px;
      height: 28px;
      font-size: var(--text-sm);
    }

    /* The desktop toolbar: just the avatars, each named for screen readers and on hover. */
    :host(.avatars) {
      flex-wrap: nowrap;
      gap: var(--space-1);
    }

    :host(.avatars) button {
      width: 44px;
      height: 44px;
      padding: 0;
      justify-content: center;
      border: 0;
      background: transparent;
    }

    :host(.avatars) .mark {
      width: 34px;
      height: 34px;
      font-size: var(--text-base);
    }

    :host(.avatars) button[aria-pressed='false'] {
      box-shadow: none;
    }
  `,
})
export class CalendarFilter {
  /** Initials only, for a narrow toolbar. */
  readonly avatars = input(false);
  /** A first tap shows just that person, rather than hiding them. */
  readonly solo = input(false);
  protected readonly calendar = inject(CalendarStore);
  private readonly family = inject(FamilyStore);

  protected readonly chips = computed(() => [
    ...this.family.members().map((member) => ({
      owner: member.id,
      name: member.displayName,
      initial: member.initial,
      avatar: member.avatar ?? null,
      color: member.color,
    })),
    ...(this.calendar.hasFamilyCalendar() ? [{ owner: FAMILY, name: 'Family', initial: 'F', avatar: null, color: FAMILY_COLOR }] : []),
  ]);

  protected pick(owner: string): void {
    const hidden = this.calendar.hidden();
    const owners = this.chips().map((chip) => chip.owner);
    if (!this.solo()) {
      this.calendar.toggle(owner);
    } else if (hidden.size === 0) {
      this.calendar.showOnly(owner, owners);
    } else if (!hidden.has(owner) && owners.every((o) => o === owner || hidden.has(o))) {
      this.calendar.showAll();
    } else {
      this.calendar.toggle(owner);
    }
  }
}
