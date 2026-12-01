import { DOCUMENT, ElementRef, Injector, afterNextRender, effect, inject, untracked } from '@angular/core';

/**
 * Slides an element in from the side the calendar moved towards when the period it shows changes:
 * a later week comes in from the right, an earlier one from the left. The key is the period's first
 * day (or month) as an ISO string, so later sorts after earlier. Its timing is the motion tokens' in
 * styles.css; someone who asks for less motion sees it fade instead.
 *
 * Call it in a component's constructor; it slides the component itself unless `target` names another
 * element. The target is found once the new period has rendered, since a view can draw it afresh.
 */
export function slideOnChange(key: () => string | null | undefined, target?: () => HTMLElement | null | undefined): void {
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const view = inject(DOCUMENT).defaultView;
  const injector = inject(Injector);
  let last: string | null = null;
  effect(() => {
    const now = key() ?? null;
    const before = last;
    last = now;
    if (!before || !now || before === now || !view) {
      return;
    }
    untracked(() =>
      afterNextRender(
        () => {
          const element = target ? target() : host;
          if (!element?.animate) {
            return;
          }
          const tokens = view.getComputedStyle(element);
          const duration = milliseconds(tokens.getPropertyValue('--motion-slow')) || 420;
          const easing = tokens.getPropertyValue('--ease-enter').trim() || 'ease-out';
          const still = view.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          const from = still ? '0 0' : `${now > before ? 28 : -28}px 0`;
          element.animate([{ opacity: 0, translate: from }, { opacity: 1, translate: '0 0' }], { duration, easing });
        },
        { injector },
      ),
    );
  });
}

/** A CSS time as milliseconds: a computed custom property can come back as "420ms" or as "0.42s". */
function milliseconds(time: string): number {
  const value = parseFloat(time);
  return time.trim().endsWith('ms') ? value : value * 1000;
}
