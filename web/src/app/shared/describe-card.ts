import { Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Subscription } from 'rxjs';
import { AiService, DescribedEvent, aiRefusal } from '../core/ai';
import { DescribePreference } from '../core/describe-preference';
import { Icon } from './icon';

/** What the editor says of each field Describe it guessed, in the order the form shows them. */
const HINTS: Record<string, string> = {
  title: "Couldn't find a title, so it uses your words.",
  day: "Couldn't tell the day for sure. Check it.",
  weekday: "The weekday and the date didn't match. Check the day.",
  time: "Couldn't tell the time, so check when it starts.",
  end: 'Check when it ends.',
  repeat: "Couldn't read how it repeats. Set Repeat yourself.",
  people: "Some names aren't in the family, so they were left out.",
};

/** What the demo offers to try: the Marlowes' own week. */
export const DESCRIBE_EXAMPLES = [
  'Nora soccer every Tuesday 5:15 to 6:15 at Riverside Park until June',
  'Milo dentist next Thursday at 3',
  'Family dinner at Nonna’s Saturday 6 to 8pm',
];

/** The hints for what Describe it guessed, said for people. */
export function describeHints(unclear: readonly string[]): string[] {
  return Object.keys(HINTS).filter((field) => unclear.includes(field)).map((field) => HINTS[field]);
}

/**
 * Describe it, at the top of a new event: a parent's words fill in the form below, unsaved. Nothing
 * is saved until they press Save, so a wrong guess costs a correction, never a wrong event. When the
 * assistant cannot help, the form works as it always does. It starts folded to one quiet line so the
 * form stays the focus; opening or hiding it is remembered on this device (`DescribePreference`).
 */
@Component({
  selector: 'app-describe-card',
  imports: [Icon],
  template: `
    @if (!open()) {
      <button #opener type="button" class="opener" aria-expanded="false" (click)="show()">
        <app-icon name="sparkle" size="sm" />
        <span class="opener-name">Describe it</span>
        <span class="opener-hint">Type it in a sentence</span>
      </button>
    } @else {
      <section id="describe-panel" class="describe card" [class.done]="filled()" aria-labelledby="describe-label">
        <div class="head">
          <label id="describe-label" for="describe-text" class="label">
            <app-icon name="sparkle" size="sm" />
            Describe it
          </label>
          <button type="button" class="hide" aria-expanded="true" aria-controls="describe-panel" aria-label="Hide Describe it" [disabled]="reading()" (click)="hide()">
            Hide
          </button>
        </div>
        <div class="row field">
          <input
            #words
            id="describe-text"
            type="text"
            autocomplete="off"
            enterkeyhint="go"
            maxlength="300"
            placeholder="What, when, who"
            [attr.aria-describedby]="filled() || problem() ? 'describe-status' : 'describe-note describe-status'"
            [value]="text()"
            [readOnly]="reading()"
            [attr.aria-busy]="reading()"
            (input)="text.set($any($event.target).value)"
            (keydown.enter)="$event.preventDefault(); fill()"
          />
          <button type="button" class="button primary" [disabled]="reading() || !text().trim()" (click)="fill()">
            {{ reading() ? 'Reading…' : 'Fill in' }}
          </button>
        </div>
        @if (examples() && !filled() && !reading()) {
          <div class="examples" role="group" aria-label="Try an example">
            @for (example of examples(); track example) {
              <button type="button" class="example" (click)="text.set(example); fill()">{{ example }}</button>
            }
          </div>
        }
        @if (!filled() && !problem()) {
          <p id="describe-note" class="note">What you type is sent to Anthropic to understand it. Nothing is saved until you press Save.</p>
        }
        <div id="describe-status" class="status" aria-live="polite">
          @if (problem(); as problem) {
            <p class="problem">{{ problem }}</p>
          } @else if (filled()) {
            <p>Filled in from your words. Check it, then Save.</p>
            @for (hint of hints(); track hint) {
              <p class="hint">{{ hint }}</p>
            }
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: block; }

    /* Folded: one quiet line that leaves the title and times as the first thing to fill. */
    .opener {
      display: inline-flex;
      align-items: center;
      gap: var(--space-3);
      min-height: 44px;
      max-width: 100%;
      padding: var(--space-2) var(--space-6) var(--space-2) var(--space-5);
      border: var(--control-border);
      border-radius: var(--pill);
      background: color-mix(in srgb, var(--accent) 8%, var(--surface));
      color: var(--ink);
      font: 600 var(--text-md)/1.2 var(--font-body);
      text-align: left;
      cursor: pointer;
    }

    .opener app-icon { color: var(--accent); flex-shrink: 0; }

    .opener-hint {
      color: var(--muted);
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
      margin: calc(-1 * var(--space-3)) 0;
    }

    .hide {
      min-width: 44px;
      min-height: 44px;
      padding: 0 var(--space-4);
      border: 0;
      border-radius: var(--pill);
      background: transparent;
      color: var(--muted);
      font: 600 var(--text-sm)/1 var(--font-body);
      cursor: pointer;
    }

    .describe {
      display: grid;
      gap: var(--space-5);
      padding: var(--space-7);
      border: var(--control-border);
      background: color-mix(in srgb, var(--accent) 8%, var(--surface));
    }

    .label {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      font-size: var(--text-md);
      font-weight: 700;
      color: var(--ink);
    }

    .label app-icon { color: var(--accent); }

    .row {
      flex-direction: row;
      gap: var(--space-4);
    }

    input {
      flex: 1;
      min-width: 0;
    }

    input::placeholder { color: var(--muted); }

    .row .button { flex-shrink: 0; padding: 0 var(--space-7); }

    .examples {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-3);
    }

    .example {
      min-height: 44px;
      padding: var(--space-3) var(--space-6);
      border: var(--control-border);
      border-radius: var(--pill);
      background: var(--surface);
      color: var(--ink);
      font: 500 var(--text-sm)/1.3 var(--font-body);
      text-align: left;
      cursor: pointer;
    }

    /* Stays open while it reads, so its answer never lands in a form the parent has moved on to. */
    .hide:disabled { opacity: 0.45; cursor: default; }

    /* While it reads, the words stay put and keep the keyboard, rather than a disabled box that drops focus. */
    .row input[readonly] { color: var(--muted); }

    .note {
      margin: 0;
      font-size: var(--text-xs);
      color: var(--muted);
    }

    .status:empty { display: none; }

    .status p {
      margin: 0;
      font-size: var(--text-sm);
      color: var(--ink);
    }

    .status p + p { margin-top: var(--space-2); }

    .status .hint { color: var(--muted); }

    .status .problem { color: var(--danger-text); }
  `,
})
export class DescribeCard implements OnDestroy {
  private readonly ai = inject(AiService);
  private readonly preference = inject(DescribePreference);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly opener = viewChild<ElementRef<HTMLButtonElement>>('opener');
  private readonly words = viewChild<ElementRef<HTMLInputElement>>('words');

  /** Whether the words box shows, or only the one line that opens it. */
  protected readonly open = this.preference.open;

  /** A described event, for the editor to fill its form with. */
  readonly described = output<DescribedEvent>();

  /** Examples to try, on the demo only. */
  readonly examples = input<readonly string[] | null>(null);

  protected readonly text = signal('');
  /** Words typed that no event has been filled in from yet. */
  readonly unread = computed(() => this.text().trim() !== '' && !this.filled());
  protected readonly reading = signal(false);
  protected readonly filled = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly hints = signal<string[]>([]);
  private request: Subscription | null = null;

  /** Opens the words box and puts the cursor in it. */
  protected show(): void {
    this.preference.set(true);
    afterNextRender(() => this.words()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Folds it back to one line, keeping what was typed, and hands focus to that line. */
  protected hide(): void {
    this.preference.set(false);
    afterNextRender(() => this.opener()?.nativeElement.focus(), { injector: this.injector });
  }

  protected fill(): void {
    const text = this.text().trim();
    if (!text || this.reading()) {
      return;
    }
    // Fill in turns off and the examples go while it reads: the keyboard waits in the words box
    // instead of falling to the page, and is still there when the form has been filled.
    const words = this.words()?.nativeElement;
    if (words && this.host.nativeElement.contains(words.ownerDocument.activeElement)) {
      words.focus();
    }
    this.reading.set(true);
    this.problem.set(null);
    this.request = this.ai.describe(text).subscribe({
      next: (described) => {
        this.reading.set(false);
        this.filled.set(true);
        this.hints.set(describeHints(described.unclear));
        this.described.emit(described);
      },
      error: (error) => {
        this.reading.set(false);
        this.filled.set(false);
        this.problem.set(aiRefusal(error));
      },
    });
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
  }
}
