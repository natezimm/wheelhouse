import { Component, computed, input, output, signal } from '@angular/core';
import { Icon } from './icon';

type Field = HTMLInputElement | HTMLTextAreaElement;

const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const SYMBOLS = ['1234567890', "-/:;()&@'\"", '.,?!#+='];

/**
 * A keyboard drawn on the screen, for the wall, which has none. It types into the field that has
 * focus without taking focus itself: each key acts on the press, the field keeps its caret, and
 * every change goes through the field's own input event, so the form sees typing as from a real
 * keyboard. It capitalizes the start of a field and of a sentence.
 */
@Component({
  selector: 'app-touch-keyboard',
  imports: [Icon],
  host: {
    role: 'group',
    'aria-label': 'On-screen keyboard',
    // A press on a key never moves focus out of the field being typed in.
    '(pointerdown)': '$event.preventDefault()',
    '(mousedown)': '$event.preventDefault()',
  },
  template: `
    @for (row of rows(); track $index; let last = $last) {
      <div class="row">
        @if (last) {
          @if (symbols()) {
            <button type="button" class="key wide" tabindex="-1" (click)="symbols.set(false)">ABC</button>
          } @else {
            <button type="button" class="key wide" tabindex="-1" aria-label="Shift" [attr.aria-pressed]="upper()" (click)="shift.set(!upper())">
              <app-icon name="shift" size="lg" />
            </button>
          }
        }
        @for (key of row; track key) {
          <button type="button" class="key" tabindex="-1" (click)="type(key)">{{ key }}</button>
        }
        @if (last) {
          <button type="button" class="key wide" tabindex="-1" aria-label="Delete" (click)="erase()">
            <app-icon name="backspace" size="lg" />
          </button>
        }
      </div>
    }
    <div class="row">
      @if (!symbols()) {
        <button type="button" class="key wide" tabindex="-1" aria-label="Numbers and symbols" (click)="symbols.set(true)">123</button>
      }
      <button type="button" class="key space" tabindex="-1" (click)="type(' ')">space</button>
      @if (multiline()) {
        <button type="button" class="key wide" tabindex="-1" (click)="newLine()">return</button>
      }
      <button type="button" class="key wide done" tabindex="-1" (click)="done.emit()">Done</button>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding: var(--space-6);
      border-top: 1px solid var(--rule);
      background: var(--ground);
      user-select: none;
      -webkit-user-select: none;
      touch-action: manipulation;
    }

    .row {
      display: flex;
      justify-content: center;
      gap: var(--space-4);
    }

    .key {
      flex: 0 1 96px;
      min-width: 56px;
      height: 64px;
      border: var(--control-border);
      border-radius: var(--radius-md);
      background: var(--surface);
      box-shadow: var(--control-shadow);
      color: var(--ink);
      font: 600 var(--text-3xl) var(--font-body);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    .key.wide {
      flex-basis: 144px;
      font-size: var(--text-xl);
    }

    .key.space {
      flex: 0 1 560px;
      font-size: var(--text-xl);
      color: var(--muted);
    }

    .key[aria-pressed='true'],
    .key.done {
      background: var(--primary);
      color: var(--on-primary);
      border-color: var(--primary-border);
    }
  `,
})
export class TouchKeyboard {
  /** The field the keys type into; nothing happens while there is none. */
  readonly target = input<Field | null>(null);

  /** Done was pressed: the person has finished typing. */
  readonly done = output<void>();

  protected readonly symbols = signal(false);
  /** Shift as pressed, or null to follow the field: on at its start and after a sentence ends. */
  protected readonly shift = signal<boolean | null>(null);
  /** Bumped on every key, so whether the next letter is a capital is worked out again. */
  private readonly typed = signal(0);

  protected readonly upper = computed(() => {
    this.typed();
    const pressed = this.shift();
    if (pressed !== null) return pressed;
    const field = this.target();
    if (!field) return false;
    const before = field.value.slice(0, field.selectionStart ?? field.value.length);
    return before.trim() === '' || /[.!?]\s+$/.test(before) || /\n\s*$/.test(before);
  });

  /** Notes take more than one line; a title or a place takes one. */
  protected readonly multiline = computed(() => this.target() instanceof HTMLTextAreaElement);

  protected readonly rows = computed(() =>
    (this.symbols() ? SYMBOLS : LETTERS).map((row) => [...row].map((key) => (this.upper() && !this.symbols() ? key.toUpperCase() : key))),
  );

  protected type(text: string): void {
    const field = this.target();
    if (!field || field.disabled || field.readOnly) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    if (field.maxLength >= 0 && field.value.length - (end - start) + text.length > field.maxLength) return;
    field.setRangeText(text, start, end, 'end');
    this.changed(field);
    // A capital is for one letter.
    if (this.shift() !== null && text.trim()) this.shift.set(null);
  }

  protected newLine(): void {
    this.type('\n');
  }

  protected erase(): void {
    const field = this.target();
    if (!field || field.disabled || field.readOnly) return;
    const end = field.selectionEnd ?? field.value.length;
    const start = field.selectionStart === end ? lastCharacter(field.value, end) : (field.selectionStart ?? end);
    if (start === end) return;
    field.setRangeText('', start, end, 'end');
    this.changed(field);
  }

  private changed(field: Field): void {
    field.dispatchEvent(new Event('input', { bubbles: true }));
    this.typed.update((n) => n + 1);
  }
}

/** Where the last character before <code>end</code> starts, a whole emoji or accented letter included. */
function lastCharacter(text: string, end: number): number {
  if (end <= 0) return 0;
  if (typeof Intl.Segmenter !== 'function') return end - 1;
  let start = end - 1;
  for (const { index } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.slice(0, end))) start = index;
  return start;
}
