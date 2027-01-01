import { Component, ElementRef, afterNextRender, computed, input, output, viewChild } from '@angular/core';

/**
 * Asks before an editor throws away what was typed. It is the browser's own modal dialog, which
 * covers the editor from the top layer, holds the keyboard, and hands it back to the field that had
 * it when the person keeps editing.
 */
@Component({
  selector: 'app-discard-prompt',
  template: `
    <dialog #dialog role="alertdialog" aria-labelledby="discard-question" [class.wall]="layout() === 'wall'" (keydown)="$event.stopPropagation()" (cancel)="$event.preventDefault(); dismiss()" (close)="closed()">
      <p id="discard-question">{{ question() }}</p>
      <div class="choices">
        <button type="button" class="button" (click)="confirm()">Discard</button>
        <button type="button" class="button primary" autofocus (click)="dismiss()">Keep editing</button>
      </div>
    </dialog>
  `,
  styles: `
    dialog {
      box-sizing: border-box;
      width: min(400px, calc(100vw - 2 * var(--space-8)));
      padding: var(--space-9);
      border: var(--card-border);
      border-radius: var(--card-radius);
      background: var(--surface);
      box-shadow: var(--dialog-shadow);
      color: var(--ink);
    }

    dialog::backdrop {
      background: var(--scrim-strong);
    }

    p {
      margin: 0 0 var(--space-8);
      font-size: var(--text-xl);
      font-weight: 700;
    }

    .choices {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--space-5);
    }

    .wall {
      width: 560px;
    }

    .wall p {
      font-size: var(--text-3xl);
    }

    .wall .button {
      min-height: 64px;
      font-size: var(--text-xl);
    }
  `,
})
export class DiscardPrompt {
  /** Whether it would throw away a new event, or changes to one there is. */
  readonly isNew = input(false);
  readonly layout = input<'phone' | 'wall'>('phone');

  readonly keep = output<void>();
  readonly discard = output<void>();

  protected readonly question = computed(() => (this.isNew() ? 'Discard this event?' : 'Discard your changes?'));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private discarding = false;

  constructor() {
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      if (dialog.showModal) dialog.showModal();
      else dialog.setAttribute('open', '');
    });
  }

  /** Keep editing, by its button, Escape or Back on Android. The dialog gives the field its focus back as it closes. */
  protected dismiss(): void {
    this.dialog().nativeElement.close?.();
    this.keep.emit();
  }

  protected confirm(): void {
    this.discarding = true;
    this.discard.emit();
    // The editor fades out for a moment; the question goes at once.
    this.dialog().nativeElement.close?.();
  }

  /** The browser may close the dialog without asking first. */
  protected closed(): void {
    if (!this.discarding) this.keep.emit();
  }
}
