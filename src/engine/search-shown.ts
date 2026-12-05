// What of a search's document the reader sees, and the search plugin's view, which moves the drawn
// range (`drawnOf`) to it as the document scrolls (DOCE-SEARCH-1.8).

import type { PluginKey, PluginView } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type Marking, marksAll } from './search-drawn.js';
import type { DocumentRange } from './search-matches.js';

// The attributes of a page's element and of its content's.
const PAGE_ATTR = 'data-pm-page';
const CONTENT_ATTR = 'data-pm-page-content';

// The height of the window the view's clipping ancestors leave visible.
function visibleBand(view: EditorView) {
  const owner = view.dom.ownerDocument.defaultView;
  let top = 0;
  let bottom = owner?.innerHeight ?? 0;
  for (let at = view.dom.parentElement; owner && at && at !== owner.document.body;) {
    const { overflowX, overflowY } = owner.getComputedStyle(at);
    if (overflowX !== 'visible' || overflowY !== 'visible') {
      const rect = at.getBoundingClientRect();
      top = Math.max(top, rect.top);
      bottom = Math.min(bottom, rect.bottom);
    }
    at = at.parentElement;
  }
  const rect = view.dom.getBoundingClientRect();
  return { top: Math.max(top, rect.top), bottom: Math.min(bottom, rect.bottom), rect };
}

// The document position nearest a height of the view, looking a little further in when the point
// holds none, as between two pages.
function posNear(view: EditorView, { left, top }: { left: number; top: number }, step: number) {
  for (let tries = 0; tries < 8; tries += 1) {
    const found = view.posAtCoords({ left, top: top + tries * step });
    if (found) return found.pos;
  }
  return null;
}

// The index of the first of some elements running down the view whose bottom is below `top`.
function firstBelow(elements: readonly Element[], top: number): number {
  let low = 0;
  let high = elements.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((elements[middle]?.getBoundingClientRect().bottom ?? 0) <= top) low = middle + 1;
    else high = middle;
  }
  return low;
}

// The blocks of the pages from one to another, by index: the first and the last block they hold.
function blocksOf(pages: readonly Element[], first: number, last: number) {
  const contents = pages.slice(first, last + 1).flatMap((page) => {
    const content = page.querySelector(`[${CONTENT_ATTR}]`);
    return content?.firstElementChild ? [content] : [];
  });
  const start = contents[0]?.firstElementChild;
  const end = contents.at(-1)?.lastElementChild;
  return start && end ? { start, end } : null;
}

// The positions of the pages crossing the visible band, from the start of the first block they
// hold to the end of the last; null when the view shows no pages. Pages are read by their
// elements, not by points, since what is drawn over a page's text need not be the view's.
function pagesShown(view: EditorView, band: { top: number; bottom: number }) {
  const pages = [...view.dom.querySelectorAll(`[${PAGE_ATTR}]`)];
  if (pages.length < 2) return null;
  const first = firstBelow(pages, band.top);
  let last = first;
  while ((pages[last + 1]?.getBoundingClientRect().top ?? Infinity) < band.bottom) last += 1;
  const blocks = blocksOf(pages, first, last);
  if (!blocks) return null;
  const { start, end } = blocks;
  return { from: view.posAtDOM(start, 0), to: view.posAtDOM(end, end.childNodes.length) };
}

/** The part of the document the reader sees in the view; null when it shows none. */
function shownRange(view: EditorView): DocumentRange | null {
  const { top, bottom, rect } = visibleBand(view);
  if (bottom - top < 1 || rect.width < 1) return null;
  const pages = pagesShown(view, { top, bottom });
  if (pages && pages.from <= pages.to) return pages;
  const left = rect.left + rect.width / 2;
  const step = Math.max((bottom - top) / 16, 1);
  const from = posNear(view, { left, top: top + 1 }, step);
  const to = posNear(view, { left, top: bottom - 1 }, -step);
  if (from === null || to === null) return null;
  return { from: Math.min(from, to), to: Math.max(from, to) };
}

/** The drawn range for what the reader sees: it and as much again either side of it. */
function drawnAround(shown: DocumentRange, size: number): DocumentRange {
  const span = Math.max(shown.to - shown.from, 1);
  return { from: Math.max(0, shown.from - span), to: Math.min(size, shown.to + span) };
}

/** What a search's view reads of its state and how it moves the drawn range. */
interface DrawnSearch<State extends Marking & { readonly query: string }> {
  readonly key: PluginKey<State>;
  readonly meta: (drawn: DocumentRange) => object;
}

/**
 * The search plugin's view: while more matches are found than are all marked, it moves the drawn
 * range to what the reader sees each time the document scrolls out of it, once a frame at most.
 */
export function followShown<State extends Marking & { readonly query: string }>(
  view: EditorView,
  { key, meta }: DrawnSearch<State>,
): PluginView {
  const owner = view.dom.ownerDocument.defaultView;
  let frame = 0;
  const measure = () => {
    frame = 0;
    const search = key.getState(view.state);
    if (view.isDestroyed || !search || marksAll(search)) return;
    const shown = shownRange(view);
    const { drawn } = search;
    if (!shown || (drawn && shown.from >= drawn.from && shown.to <= drawn.to)) return;
    const next = drawnAround(shown, view.state.doc.content.size);
    view.dispatch(view.state.tr.setMeta(key, meta(next)).setMeta('addToHistory', false));
  };
  const schedule = () => {
    if (frame === 0 && owner) frame = owner.requestAnimationFrame(measure);
  };
  owner?.document.addEventListener('scroll', schedule, { capture: true, passive: true });
  owner?.addEventListener('resize', schedule);
  return {
    update(next, previous) {
      const search = key.getState(next.state);
      const before = key.getState(previous);
      if (search && !marksAll(search) && (!search.drawn || search.query !== before?.query)) {
        schedule();
      }
    },
    destroy() {
      if (frame !== 0) owner?.cancelAnimationFrame(frame);
      owner?.document.removeEventListener('scroll', schedule, { capture: true });
      owner?.removeEventListener('resize', schedule);
    },
  };
}
