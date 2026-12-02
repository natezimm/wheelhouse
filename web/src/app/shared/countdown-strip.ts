import { Component, computed, inject, input } from '@angular/core';
import { FAMILY_COLOR } from '../core/calendar';
import { CountdownStore } from '../core/countdowns';
import { FamilyStore } from '../core/family';
import { ScrollFade } from './scroll-fade';

/**
 * The events the family counts down to, each a chip in its owner's color with the days left:
 * in the wall's toolbar, and above the phone's day. Nothing shows until an event is marked.
 */
@Component({
  selector: 'app-countdown-strip',
  imports: [ScrollFade],
  host: { '[class]': 'layout()' },
  template: `
    @if (chips().length) {
      <!-- The phone's row scrolls sideways, so a keyboard can take it to scroll. -->
      <ul appScrollFade aria-label="Counting down to" [attr.tabindex]="layout() === 'phone' ? 0 : null">
        @for (chip of chips(); track chip.id) {
          <li [style.--member]="chip.color" [attr.aria-label]="chip.title + ', ' + (chip.days <= 0 ? 'today' : chip.days === 1 ? 'tomorrow' : 'in ' + chip.left)">
            <span class="left">{{ chip.left }}</span>
            <span class="title">{{ chip.title }}</span>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }

    /* On the wall a chip that does not fit wraps onto a hidden second row, so chips show whole
       rather than squeezed to a sliver beside the next one. */
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-4);
      min-width: 0;
      height: 44px;
      overflow: hidden;
    }

    li {
      min-width: 0;
      max-width: 100%;
      height: 44px;
      padding: 0 var(--space-7) 0 var(--space-3);
      box-sizing: border-box;
      border-radius: var(--pill);
      background: var(--member-chip-bg);
      color: var(--ink);
      display: flex;
      align-items: center;
      gap: var(--space-5);
      font-size: var(--text-lg);
    }

    .left {
      flex-shrink: 0;
      height: 32px;
      padding: 0 var(--space-6);
      border-radius: var(--pill);
      background: var(--member-strong);
      color: var(--on-avatar);
      font-weight: 800;
      display: flex;
      align-items: center;
      white-space: nowrap;
    }

    .title {
      min-width: 0;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    :host(.phone) ul {
      flex-wrap: nowrap;
      height: auto;
      overflow-x: auto;
      scrollbar-width: none;
    }

    :host(.phone) li {
      flex-shrink: 0;
      height: 36px;
      max-width: 75%;
      font-size: var(--text-md);
    }

    :host(.phone) .left {
      height: 26px;
      padding: 0 var(--space-5);
    }
  `,
})
export class CountdownStrip {
  readonly layout = input<'wall' | 'phone'>('wall');

  private readonly countdowns = inject(CountdownStore);
  private readonly family = inject(FamilyStore);

  protected readonly chips = computed(() => {
    const members = this.family.family()?.members ?? [];
    return this.countdowns.countdowns().map((c) => ({
      ...c,
      color: members.find((m) => m.id === c.memberId)?.color ?? FAMILY_COLOR,
    }));
  });
}
