// Keeps the active margin card in view sideways: where the stage is narrower than the pages and
// their margin, opening or activating a card, or resizing the stage while one is active, scrolls
// the stage along its inline axis just enough to show the card, never up or down.

import type { Key } from '@flamboyantengineer/ui-components/core';
import { useEffect } from 'react';
import { inlineScroller, shownEdges } from './inline-scroller.js';

/** Only the owning margin's card, even when another editor shows the same thread. */
export function findCard(layer: HTMLElement, key: string): HTMLElement | null {
  return layer.querySelector<HTMLElement>(`[data-card-key="${CSS.escape(key)}"]`);
}

/**
 * Scrolls the element's inline scroller sideways just enough to show it, its start first when it
 * is wider than the scroller.
 */
function revealInline(element: HTMLElement): void {
  const scroller = inlineScroller(element);
  if (!scroller) return;
  const outer = shownEdges(scroller);
  const inner = element.getBoundingClientRect();
  if (inner.left < outer.left) scroller.scrollLeft -= outer.left - inner.left;
  else if (inner.right > outer.right) {
    scroller.scrollLeft += Math.min(inner.right - outer.right, inner.left - outer.left);
  }
}

/**
 * Shows the active card sideways once it is drawn and whenever its stage is resized. A card can be
 * active before it is drawn: the caret a press puts in its text makes it active, and the click
 * that ends the press opens it.
 */
export function useRevealActiveCard(
  layer: HTMLElement | null,
  { active, drawn }: { active: Key | null; drawn: boolean },
): void {
  useEffect(() => {
    // The offer to comment on a selection follows the selection: it never scrolls the stage.
    if (!layer || !drawn || active === null || active === 'draft') return undefined;
    const reveal = () => {
      const card = findCard(layer, String(active));
      if (card) revealInline(card);
    };
    reveal();
    const scroller = inlineScroller(layer);
    const Observer = layer.ownerDocument.defaultView?.ResizeObserver;
    if (!scroller || !Observer) return undefined;
    const observer = new Observer(reveal);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [layer, active, drawn]);
}
