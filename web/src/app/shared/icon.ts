import { Component, input } from '@angular/core';

/** Every icon the app draws, so each screen uses the same drawing for the same idea. */
export const ICON_NAMES = [
  'alert',
  'backspace',
  'bell',
  'calendar',
  'calendar-empty',
  'car',
  'chevron-left',
  'chevron-right',
  'chevron-up',
  'clock',
  'close',
  'expand',
  'hourglass',
  'keyboard',
  'lock',
  'minus',
  'notes',
  'place',
  'plus',
  'refresh',
  'repeat',
  'search',
  'settings',
  'shift',
  'sparkle',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export type IconSize = 'sm' | 'md' | 'lg' | 'xl';

/**
 * One line icon, drawn on a 24-unit grid in the text's color with round ends and the theme's
 * stroke (`--icon-stroke`). Its size is one of the icon scale's steps (`--icon-sm` to `--icon-xl`),
 * or whatever width and height the host is given. It is decoration: the control it sits in
 * carries the name a screen reader reads.
 */
@Component({
  selector: 'app-icon',
  host: { '[class]': 'size()', 'aria-hidden': 'true' },
  template: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" focusable="false">
      @switch (name()) {
        @case ('alert') {
          <circle cx="12" cy="12" r="9"></circle>
          <path d="M12 8v5M12 16.5v.01"></path>
        }
        @case ('backspace') {
          <path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"></path>
          <path d="M12 9l6 6M18 9l-6 6"></path>
        }
        @case ('bell') {
          <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"></path>
        }
        @case ('calendar') {
          <rect x="4" y="5" width="16" height="15" rx="2.5"></rect>
          <path d="M4 10h16M8.5 3v4M15.5 3v4"></path>
        }
        @case ('calendar-empty') {
          <rect x="4" y="5" width="16" height="15" rx="2.5"></rect>
          <path d="M4 10h16M8.5 3v4M15.5 3v4M9.5 15h5"></path>
        }
        @case ('chevron-left') {
          <path d="M15 6l-6 6 6 6"></path>
        }
        @case ('chevron-right') {
          <path d="M9 6l6 6-6 6"></path>
        }
        @case ('chevron-up') {
          <path d="M6 15l6-6 6 6"></path>
        }
        @case ('clock') {
          <circle cx="12" cy="12" r="8.5"></circle>
          <path d="M12 7.5V12l3 2"></path>
        }
        @case ('close') {
          <path d="M6 6l12 12M18 6L6 18"></path>
        }
        @case ('expand') {
          <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"></path>
        }
        @case ('hourglass') {
          <path d="M7 3h10M7 21h10M8 3c0 4 8 5 8 9s-8 5-8 9M16 3c0 4-8 5-8 9s8 5 8 9"></path>
        }
        @case ('keyboard') {
          <rect x="2.5" y="6" width="19" height="12" rx="2"></rect>
          <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"></path>
        }
        @case ('lock') {
          <rect x="5" y="10.5" width="14" height="10" rx="2"></rect>
          <path d="M8.5 10.5v-3a3.5 3.5 0 0 1 7 0v3"></path>
        }
        @case ('minus') {
          <path d="M5 12h14"></path>
        }
        @case ('notes') {
          <path d="M5 4h14v16H5zM8.5 9h7M8.5 13h7M8.5 17h4"></path>
        }
        @case ('car') {
          <path d="M4 16v-4l2.2-5.2A1.5 1.5 0 0 1 7.6 6h8.8a1.5 1.5 0 0 1 1.4.8L20 12v4z"></path>
          <path d="M4 12h16"></path>
          <circle cx="7.5" cy="17.5" r="1.5"></circle>
          <circle cx="16.5" cy="17.5" r="1.5"></circle>
        }
        @case ('place') {
          <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"></path>
          <circle cx="12" cy="9.5" r="2.5"></circle>
        }
        @case ('plus') {
          <path d="M12 5v14M5 12h14"></path>
        }
        @case ('refresh') {
          <path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4"></path>
        }
        @case ('repeat') {
          <path d="M17 2l3 3-3 3M3 11V9a4 4 0 0 1 4-4h13M7 22l-3-3 3-3M21 13v2a4 4 0 0 1-4 4H4"></path>
        }
        @case ('search') {
          <circle cx="11" cy="11" r="7"></circle>
          <path d="M20 20l-3.6-3.6"></path>
        }
        @case ('settings') {
          <path
            d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
          ></path>
          <circle cx="12" cy="12" r="3"></circle>
        }
        @case ('shift') {
          <path d="M12 3.5l8 8.5h-4.5v8h-7v-8H4z"></path>
        }
        @case ('sparkle') {
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"></path>
          <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"></path>
        }
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex-shrink: 0;
      width: var(--icon-md);
      height: var(--icon-md);
    }

    :host(.sm) {
      width: var(--icon-sm);
      height: var(--icon-sm);
    }

    :host(.lg) {
      width: var(--icon-lg);
      height: var(--icon-lg);
    }

    :host(.xl) {
      width: var(--icon-xl);
      height: var(--icon-xl);
    }

    svg {
      width: 100%;
      height: 100%;
      stroke-width: var(--icon-stroke);
    }
  `,
})
export class Icon {
  readonly name = input.required<IconName>();
  readonly size = input<IconSize>('md');
}
