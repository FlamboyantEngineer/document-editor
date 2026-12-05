// What of the document the reader sees: the page in view, which the status bar reports (D17), and
// the elements on screen with their rects, which the editor feeds to the host. Both are measured
// against the part of the window the document's scrolling ancestors leave visible, so they hold
// whether the editor scrolls the document itself or the page does.

import type { EditorView } from 'prosemirror-view';

// The view's element, which is all of the view these measures read.
type ViewDom = Pick<EditorView, 'dom'>;
import { useEffect, useRef, useState } from 'react';
import { DATA_ID_ATTR } from '../../model/schema/dom-attributes.js';

/** An element of the document on screen, by its element id. */
export interface VisibleElement {
  readonly elementId: string;
  /** Its boxes in the window, one for each page it shows on, top to bottom. */
  readonly rects: readonly DOMRectReadOnly[];
  /** The page each box is on, counted through the document from 0, in the order of `rects`. */
  readonly pages: readonly number[];
}

/**
 * A page on screen: its sheet and the box its content takes, in the window, so a host can draw in
 * its margins beside the content. The web layout shows the document as one page, the view itself.
 */
export interface VisiblePage {
  /** The page, counted through the document from 0. */
  readonly page: number;
  readonly sheet: DOMRectReadOnly;
  readonly content: DOMRectReadOnly;
}

/** What the reader sees of the document. */
interface DocumentViewport {
  /** The page taking up most of the visible document, from 1; null before it is laid out. */
  readonly page: number | null;
  /** The pages on screen, from 1, in order. */
  readonly pages: readonly number[];
}

// The marks that carry element ids; the feed reports the elements, not the marked text.
const ELEMENTS = `[${DATA_ID_ATTR}]:not(mark, ins, del)`;
const NO_PAGES: DocumentViewport = { page: null, pages: [] };

interface Band {
  readonly top: number;
  readonly bottom: number;
}

// Whether an element clips what it holds to its own box.
function isClipping(owner: Window, element: Element): boolean {
  const { overflowX, overflowY } = owner.getComputedStyle(element);
  return overflowY !== 'visible' || overflowX !== 'visible';
}

// The window's height the document's scrolling ancestors leave visible.
function visibleBand(view: ViewDom): Band {
  const { ownerDocument } = view.dom;
  const owner = ownerDocument.defaultView;
  let top = 0;
  let bottom = owner?.innerHeight ?? 0;
  for (let at = view.dom.parentElement; at && at !== ownerDocument.body; at = at.parentElement) {
    if (!owner || !isClipping(owner, at)) continue;
    const rect = at.getBoundingClientRect();
    top = Math.max(top, rect.top);
    bottom = Math.min(bottom, rect.bottom);
  }
  return { top, bottom };
}

// The document's pages, or the document as one page while it shows none, as in the web layout.
function pagesOf(view: ViewDom): readonly Element[] {
  const pages = view.dom.querySelectorAll('.pm-page');
  return pages.length > 0 ? [...pages] : [view.dom];
}

// The index of the first page reaching below the band's top, found by halving since the pages run
// down the document in order.
function firstBelow(pages: readonly Element[], top: number): number {
  let low = 0;
  let high = pages.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((pages[middle]?.getBoundingClientRect().bottom ?? 0) > top) high = middle;
    else low = middle + 1;
  }
  return low;
}

// The pages crossing the band, by index, each with how much of it it takes.
function pagesInBand(pages: readonly Element[], band: Band) {
  const shown: { index: number; height: number }[] = [];
  for (let index = firstBelow(pages, band.top); index < pages.length; index += 1) {
    const rect = pages[index]?.getBoundingClientRect();
    if (!rect || rect.top >= band.bottom) break;
    const height = Math.min(rect.bottom, band.bottom) - Math.max(rect.top, band.top);
    if (height > 0) shown.push({ index, height });
  }
  return shown;
}

/** The page in view and the pages on screen, as the window shows the view now. */
export function measureViewport(view: ViewDom): DocumentViewport {
  if (!view.dom.querySelector('.pm-page')) return NO_PAGES;
  const shown = pagesInBand(pagesOf(view), visibleBand(view));
  if (shown.length === 0) return NO_PAGES;
  const most = shown.reduce((best, entry) => (entry.height > best.height ? entry : best));
  return { page: most.index + 1, pages: shown.map((entry) => entry.index + 1) };
}

/** The elements with an element id on screen, in document order, nested ones included. */
export function measureVisibleElements(view: ViewDom): readonly VisibleElement[] {
  const band = visibleBand(view);
  const pages = pagesOf(view);
  const found = new Map<string, { rects: DOMRectReadOnly[]; pages: number[] }>();
  for (const { index } of pagesInBand(pages, band)) {
    for (const element of pages[index]?.querySelectorAll(ELEMENTS) ?? []) {
      const rect = element.getBoundingClientRect();
      if (rect.bottom <= band.top || rect.top >= band.bottom || rect.height === 0) continue;
      const id = element.getAttribute(DATA_ID_ATTR) ?? '';
      const entry = found.get(id) ?? { rects: [], pages: [] };
      entry.rects.push(rect);
      entry.pages.push(index);
      found.set(id, entry);
    }
  }
  return [...found].map(([elementId, { rects, pages: on }]) => ({ elementId, rects, pages: on }));
}

/** The pages on screen, in order, each with its sheet and its content's box in the window. */
export function measureVisiblePages(view: ViewDom): readonly VisiblePage[] {
  const pages = pagesOf(view);
  return pagesInBand(pages, visibleBand(view)).flatMap(({ index }) => {
    const sheet = pages[index];
    if (!sheet) return [];
    const content = sheet === view.dom ? sheet : sheet.querySelector('.pm-page-content');
    const box = sheet.getBoundingClientRect();
    return [{ page: index, sheet: box, content: content?.getBoundingClientRect() ?? box }];
  });
}

/**
 * Calls `measure` once a frame while anything scrolls, the window resizes or the view's elements
 * change, as when its pages are laid out again.
 */
export function useViewportFrames(view: ViewDom | null, measure: () => void) {
  const latest = useRef(measure);
  useEffect(() => {
    latest.current = measure;
  }, [measure]);
  useEffect(() => {
    const owner = view?.dom.ownerDocument.defaultView;
    if (!view || !owner) return undefined;
    let frame = 0;
    const schedule = () => {
      if (frame === 0) {
        frame = owner.requestAnimationFrame(() => {
          frame = 0;
          latest.current();
        });
      }
    };
    schedule();
    const changes = new owner.MutationObserver(schedule);
    changes.observe(view.dom, { childList: true, subtree: true });
    owner.document.addEventListener('scroll', schedule, { capture: true, passive: true });
    owner.addEventListener('resize', schedule);
    return () => {
      changes.disconnect();
      owner.cancelAnimationFrame(frame);
      owner.document.removeEventListener('scroll', schedule, { capture: true });
      owner.removeEventListener('resize', schedule);
    };
  }, [view, latest]);
}

/** The page the page status reports and the pages it reports it among. */
interface PagesInView {
  readonly page: number;
  readonly pages: number;
}

const samePages = (a: PagesInView | null, b: PagesInView | null) =>
  a === b || (a !== null && b !== null && a.page === b.page && a.pages === b.pages);

/**
 * The page and the pages `place` gives for the page in view, measured at most once a frame as the
 * reader scrolls, the window resizes or the pages are laid out again (which leaves the state as it
 * was), and placed again, without reading the pages' boxes, in the frame after `follow` calls the
 * function it is given, so no state the editor takes pays for it in the key's own task. The caller
 * draws again only when one of them changed.
 */
export function usePagesInView(
  view: ViewDom | null,
  place: (inView: number | null) => PagesInView | null,
  follow?: (schedule: () => void) => () => void,
): PagesInView | null {
  const [shown, setShown] = useState(() => (view ? place(null) : null));
  // Compared with the last value set rather than in an updater, which commits even when it keeps
  // the state it had.
  const last = useRef(shown);
  const inView = useRef<number | null>(null);
  const show = useRef((next: PagesInView | null) => {
    if (samePages(next, last.current)) return;
    last.current = next;
    setShown(next);
  });
  useViewportFrames(view, () => {
    if (!view) return;
    inView.current = measureViewport(view).page;
    show.current(place(inView.current));
  });
  useEffect(() => {
    const owner = view?.dom.ownerDocument.defaultView;
    if (!view || !owner || !follow) return undefined;
    let frame = 0;
    const stop = follow(() => {
      if (frame !== 0) return;
      frame = owner.requestAnimationFrame(() => {
        frame = 0;
        show.current(place(inView.current));
      });
    });
    return () => {
      stop();
      owner.cancelAnimationFrame(frame);
    };
  }, [view, place, follow]);
  return view ? shown : null;
}

/**
 * Tells `onChange` the elements on screen each time the set of them changes, as the reader scrolls
 * or the document changes or is laid out again.
 */
export function useVisibleElementsFeed(
  view: ViewDom | null,
  onChange: ((elements: readonly VisibleElement[]) => void) | undefined,
) {
  const last = useRef<string | null>(null);
  useViewportFrames(onChange ? view : null, () => {
    if (!view || !onChange) return;
    const elements = measureVisibleElements(view);
    const ids = elements.map((element) => element.elementId).join('\n');
    if (ids === last.current) return;
    last.current = ids;
    onChange(elements);
  });
}
