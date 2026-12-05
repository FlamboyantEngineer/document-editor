// The reader's place in the document stays where it is (DOCE-EDITOR-6.35). A zoom step scales the
// pages around the line in the middle of the view, so the text there stays there; the chrome
// above the document growing or shrinking, as the find bar opening, moves the area that scrolls
// the document and not the text in it; and while the reader has not scrolled sideways, pages
// wider than the view show the page in view centred, or from its left edge where it is wider.

import type { EditorView } from 'prosemirror-view';

// The view's element, which is all of the view the place reads.
type ViewDom = Pick<EditorView, 'dom'>;
import { useEffect, useLayoutEffect, useRef } from 'react';
import { scrollerOf } from '../../utils/scroll-frame.js';

interface Place {
  /** The view the place is in. */
  view: ViewDom;
  /** The zoom the place was read at, as a factor. */
  zoom: number;
  /** The scroller's offsets, as the last scroll left them. */
  top: number;
  left: number;
  /** The document's top left within the scrolled area, at that zoom. */
  contentTop: number;
  contentLeft: number;
  /** The scroller's top on screen. */
  frameTop: number;
  /** The sideways offset that centres the pages, while the reader has not moved from it. */
  centredLeft: number | null;
}

// The area that scrolls the document, when it is the editor's own rather than the host's page.
function ownScroller(view: ViewDom): Element | null {
  const scroller = scrollerOf(view.dom);
  return scroller && scroller !== view.dom.ownerDocument.scrollingElement ? scroller : null;
}

// Reads the place as it is now, at a zoom, keeping whether the pages are centred.
function readPlace(
  scroller: Element,
  { view, zoom, centredLeft }: Pick<Place, 'view' | 'zoom' | 'centredLeft'>,
): Place {
  const frame = scroller.getBoundingClientRect();
  const content = view.dom.getBoundingClientRect();
  const { scrollTop: top, scrollLeft: left } = scroller;
  return {
    view,
    zoom,
    top,
    left,
    contentTop: content.top - frame.top + top,
    contentLeft: content.left - frame.left + left,
    frameTop: frame.top,
    centredLeft,
  };
}

// The page at the middle of the view, found by halves among the pages in order; else the first.
function pageInView(view: ViewDom, middle: number): Element | null {
  const pages = view.dom.querySelectorAll(':scope > .pm-page, :scope > .pm-section > .pm-page');
  let low = 0;
  let high = pages.length - 1;
  while (low < high) {
    const at = Math.ceil((low + high) / 2);
    if ((pages[at]?.getBoundingClientRect().top ?? 0) <= middle) low = at;
    else high = at - 1;
  }
  return pages[low] ?? null;
}

// Centres the page in view, or shows it from its left edge where it is wider than the view;
// returns the offset left, or the one kept where nothing is wider than the view.
function centrePages(view: ViewDom, scroller: Element): number {
  if (scroller.scrollWidth <= scroller.clientWidth) return scroller.scrollLeft;
  const frame = scroller.getBoundingClientRect();
  const page = pageInView(view, frame.top + scroller.clientHeight / 2);
  if (!page) return scroller.scrollLeft;
  const box = page.getBoundingClientRect();
  const pageLeft = box.left - frame.left + scroller.scrollLeft;
  const spare = scroller.clientWidth - box.width;
  scroller.scrollLeft = spare >= 0 ? pageLeft - spare / 2 : pageLeft;
  return scroller.scrollLeft;
}

interface Scale {
  /** Where the document starts in the scrolled area. */
  start: number;
  zoom: number;
}

// Scales an offset around the middle of the view, a size long, from one zoom to another.
function scaled({ offset, size }: { offset: number; size: number }, from: Scale, to: Scale) {
  const middle = (offset + size / 2 - from.start) / from.zoom;
  return to.start + middle * to.zoom - size / 2;
}

// Puts the place back after a zoom step: the text in the middle of the view stays there, and the
// pages stay centred while they were.
function keepPlaceOnZoom(scroller: Element, before: Place, zoom: number): Place {
  const { view } = before;
  const after = readPlace(scroller, { view, zoom, centredLeft: before.centredLeft });
  scroller.scrollTop = scaled(
    { offset: before.top, size: scroller.clientHeight },
    { start: before.contentTop, zoom: before.zoom },
    { start: after.contentTop, zoom },
  );
  if (before.centredLeft !== null) {
    return readPlace(scroller, { view, zoom, centredLeft: centrePages(view, scroller) });
  }
  scroller.scrollLeft = scaled(
    { offset: before.left, size: scroller.clientWidth },
    { start: before.contentLeft, zoom: before.zoom },
    { start: after.contentLeft, zoom },
  );
  return readPlace(scroller, { view, zoom, centredLeft: null });
}

// Follows the scroller: its offsets as they change, and whether the reader moved sideways.
function onScrolled(place: Place, scroller: Element) {
  place.top = scroller.scrollTop;
  place.left = scroller.scrollLeft;
  if (place.centredLeft !== null && Math.abs(place.left - place.centredLeft) > 1) {
    place.centredLeft = null;
  }
}

// After the scroller or the document changed size: the text kept still on screen when the
// scroller moved, unless it shows the document's top, and the pages centred again while the reader has not moved sideways.
function onResized(scroller: Element, place: Place): Place {
  const moved = scroller.getBoundingClientRect().top - place.frameTop;
  // At the document's top the area keeps showing it, as the document opens with the chrome
  // still settling.
  if (moved !== 0 && scroller.scrollTop > 0) scroller.scrollTop += moved;
  const centred = place.centredLeft === null ? null : centrePages(place.view, scroller);
  return readPlace(scroller, { ...place, centredLeft: centred });
}

/**
 * Keeps the reader's place in the document (DOCE-EDITOR-6.35) in the editor's own scroller: as
 * the zoom changes, as the chrome above the document grows or shrinks and, while the reader has
 * not scrolled sideways, the page in view centred.
 */
export function useDocumentPlace(view: ViewDom | null, zoom: number) {
  const place = useRef<Place | null>(null);
  useLayoutEffect(() => {
    const scroller = view ? ownScroller(view) : null;
    if (!view || !scroller) return;
    const before = place.current;
    if (!before || before.view !== view)
      place.current = readPlace(scroller, { view, zoom, centredLeft: 0 });
    else if (before.zoom !== zoom) place.current = keepPlaceOnZoom(scroller, before, zoom);
  }, [view, zoom]);
  useEffect(() => {
    const scroller = view ? ownScroller(view) : null;
    if (!view || !scroller) return undefined;
    const scrolled = () => {
      if (place.current?.view === view) onScrolled(place.current, scroller);
    };
    const Observer = view.dom.ownerDocument.defaultView?.ResizeObserver;
    const observer = Observer
      ? new Observer(() => {
          if (place.current?.view === view) place.current = onResized(scroller, place.current);
        })
      : null;
    observer?.observe(scroller);
    observer?.observe(view.dom);
    scroller.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      observer?.disconnect();
      scroller.removeEventListener('scroll', scrolled);
    };
  }, [view]);
}
