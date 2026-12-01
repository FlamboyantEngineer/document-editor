// Focus back to the document from the chrome around it: the editor's view while it takes focus,
// else, for a reader, the document's scroller, which they move through by keys. A view that takes
// no focus (`view.focus()` on it does nothing) would leave focus on the page's body, where the
// editor's keys never arrive.

import type { EditorView } from 'prosemirror-view';
import { scrollerOf } from '../../utils/scroll-frame.js';

/** Focuses the document a view shows, without scrolling it. */
export function focusDocument(view: EditorView): void {
  if (view.isDestroyed) return;
  if (view.editable || view.dom.hasAttribute('tabindex')) {
    view.focus();
    return;
  }
  // The scroller, while it is a tab stop: the nearest one at or above it is then itself.
  const scroller = scrollerOf(view.dom);
  const stop = scroller?.closest<HTMLElement>('[tabindex]:not([tabindex^="-"])');
  if (stop && stop === scroller) stop.focus({ preventScroll: true });
}
