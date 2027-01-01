import { DOCUMENT, DestroyRef, effect, inject, untracked } from '@angular/core';

/** Marks the history entry an open editor stands on, among what the router keeps in the state. */
const HELD = 'wheelhouseEditor';

/**
 * Lets the browser's Back, which on a phone is a swipe from the edge, close what is open instead
 * of leaving Wheelhouse. While <code>isOpen</code>, the page stands on a history entry of its own
 * with the same address, so Back only takes that entry away; then <code>close</code> runs. If it
 * is still open after that, such as an editor asking whether to discard what was typed, it gets
 * an entry again. Closed any other way, the entry is taken away, so the next Back goes where it
 * would have. Call it from a constructor.
 */
export function closeOnBack(isOpen: () => boolean, close: () => void): void {
  const window = inject(DOCUMENT).defaultView;
  if (!window) return;
  // A page reloaded with an editor open comes back without it, still on the entry it stood on.
  let held = !!window.history.state?.[HELD];
  /** Our own Back is on its way: the popstate it causes is not the person's. */
  let returning = false;

  const hold = () => {
    window.history.pushState({ ...window.history.state, [HELD]: true }, '');
    held = true;
  };
  const popped = () => {
    if (returning) {
      returning = false;
      if (isOpen()) hold();
      return;
    }
    if (!held) return;
    held = false;
    close();
    if (isOpen()) hold();
  };

  effect(() => {
    const open = isOpen();
    untracked(() => {
      if (open && !held && !returning) {
        hold();
      } else if (!open && held) {
        held = false;
        // Something else moved on meanwhile, such as a link: the entry on top is not ours to take.
        if (window.history.state?.[HELD]) {
          returning = true;
          window.history.back();
        }
      }
    });
  });
  window.addEventListener('popstate', popped);
  inject(DestroyRef).onDestroy(() => window.removeEventListener('popstate', popped));
}
