// A switch between the pages and the web layout keeps the reader's place (DOCE-EDITOR-6.35): the
// first block that starts in view stays at the same height in the document's area once the new
// layout settles, rather than the area's scroll offset, which lands elsewhere in a layout of other
// heights. The place is read as the reader stops scrolling and as they press the layout switch,
// while the old layout still shows. A writer who switched by pointer from the document goes on in
// the document (DOCE-EDITOR-6.37): focus returns there, not to the switch's button.

import type { EditorView } from 'prosemirror-view';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { DATA_ID_ATTR, SPLIT_PART_INDEX_ATTR } from '../../model/schema/dom-attributes.js';
import type { LayoutState } from '../../pagination/index.js';
import { focusDocument } from '../../utils/document-focus.js';
import { isElement } from '../../utils/is-element.js';
import { scrollerOf } from '../../utils/scroll-frame.js';
import type { DocumentLayout } from './use-document-layout.js';

/** A block of the document, by its element id, and its top's distance from the area's top. */
interface Anchor {
  readonly id: string;
  readonly offset: number;
}

// The blocks with an element id that no other block holds: in document order, top to bottom.
const BLOCKS = `[${DATA_ID_ATTR}]:not([${DATA_ID_ATTR}] *):not(mark, ins, del)`;
const SWITCH = '.de-document-editor__layout-toggle';
// How long after the last scroll the place is read.
const SETTLE_MS = 150;

// The area that scrolls the document, when it is the editor's own rather than the host's page.
function ownScroller(view: EditorView): Element | null {
  const scroller = scrollerOf(view.dom);
  return scroller && scroller !== view.dom.ownerDocument.scrollingElement ? scroller : null;
}

// The index of the first block reaching below `top`, found by halves as the blocks run down.
function firstBelow(blocks: NodeListOf<Element>, top: number): number {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((blocks[middle]?.getBoundingClientRect().bottom ?? 0) > top) high = middle;
    else low = middle + 1;
  }
  return low;
}

// Whether a block's box is where it starts: not a later part of a block the pages split.
const starts = (block: Element) => (Number(block.getAttribute(SPLIT_PART_INDEX_ATTR)) || 0) === 0;

/**
 * The reader's place: the first block that starts in the area, else the block across its top, at
 * its start's distance from the area's top; null before any.
 */
function readAnchor(view: EditorView, scroller: Element): Anchor | null {
  const blocks = view.dom.querySelectorAll(BLOCKS);
  const { top, bottom } = scroller.getBoundingClientRect();
  let across: Element | null = null;
  for (let index = firstBelow(blocks, top); index < blocks.length; index += 1) {
    const block = blocks.item(index);
    const box = block.getBoundingClientRect();
    const id = block.getAttribute(DATA_ID_ATTR);
    if (box.top >= bottom) break;
    if (id && box.top >= top && starts(block)) return { id, offset: box.top - top };
    across ??= block;
  }
  const id = across?.getAttribute(DATA_ID_ATTR);
  const first = id ? firstPart(view, id) : null;
  return id && first ? { id, offset: first.getBoundingClientRect().top - top } : null;
}

// A block's first part, where it starts, by its element id.
const firstPart = (view: EditorView, id: string) =>
  view.dom.querySelector(`[${DATA_ID_ATTR}="${CSS.escape(id)}"]`);

/** Scrolls the area so the anchor's block starts where it did; false when the block is not shown. */
function restoreAnchor(view: EditorView, scroller: Element, anchor: Anchor): boolean {
  const block = firstPart(view, anchor.id);
  if (!block) return false;
  const now = block.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollTop += now - anchor.offset;
  return true;
}

/** The pages a switch to them waits for, until they settle. */
interface Settling {
  whenSettled(): Promise<LayoutState>;
}

/** The place as last read, and what a switch of layout puts back. */
interface PlaceState {
  anchor: Anchor | null;
  /** Whether focus went from the document to the layout switch. */
  fromDocument: boolean;
  /** The view the place was read in. */
  view: EditorView | null;
  /** The place and focus a switch of layout keeps, until the new layout shows. */
  pending: Kept | null;
}

/** The place, focus and view a switch of layout keeps. */
interface Kept {
  readonly anchor: Anchor | null;
  readonly fromDocument: boolean;
  readonly view: EditorView | null;
}

// Reads the place as the reader stops scrolling and as they press the layout switch, and notes
// whether that press took focus from the document.
function useAnchorReading(
  root: RefObject<HTMLElement | null>,
  view: EditorView | null,
  placeRef: RefObject<PlaceState>,
) {
  useEffect(() => {
    const element = root.current;
    const scroller = view ? ownScroller(view) : null;
    const window = element?.ownerDocument.defaultView;
    if (!element || !view || !scroller || !window) return undefined;
    let timer = 0;
    const read = () => {
      window.clearTimeout(timer);
      if (view.isDestroyed) return;
      placeRef.current.anchor = readAnchor(view, scroller);
      placeRef.current.view = view;
    };
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, SETTLE_MS);
    };
    const onPress = (event: Event) => {
      if (isElement(event.target) && event.target.closest(SWITCH)) read();
    };
    const onFocusIn = ({ target, relatedTarget }: FocusEvent) => {
      if (!isElement(target) || !target.closest(SWITCH)) placeRef.current.fromDocument = false;
      else if (isElement(relatedTarget) && view.dom.contains(relatedTarget)) {
        placeRef.current.fromDocument = true;
      }
    };
    if (!placeRef.current.pending) read();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    element.addEventListener('pointerdown', onPress, true);
    element.addEventListener('keydown', onPress, true);
    element.addEventListener('focusin', onFocusIn);
    return () => {
      window.clearTimeout(timer);
      scroller.removeEventListener('scroll', onScroll);
      element.removeEventListener('pointerdown', onPress, true);
      element.removeEventListener('keydown', onPress, true);
      element.removeEventListener('focusin', onFocusIn);
    };
  }, [root, view, placeRef]);
}

// Whether a view is the one a switch of layout made, shown in the editor's own scroller.
const isNewView = (view: EditorView, kept: Kept) =>
  view !== kept.view && view.dom.isConnected && ownScroller(view) !== null;

// Puts a kept place back in a view once its layout settles; focus goes back to the document first.
function putBack(view: EditorView, kept: Kept, pages: Settling | null | undefined) {
  if (kept.fromDocument) focusDocument(view);
  const { anchor } = kept;
  if (!anchor) return;
  void (pages?.whenSettled() ?? Promise.resolve()).then(() => {
    const scroller = ownScroller(view);
    if (scroller && !view.isDestroyed) restoreAnchor(view, scroller, anchor);
  });
}

/** The layout the editor shows, and its pages while it shows them. */
interface LayoutShown {
  readonly root: RefObject<HTMLElement | null>;
  readonly layout: DocumentLayout;
  readonly pages: Settling | null | undefined;
}

/**
 * Keeps the reader's place across a switch between the pages and the web layout, and returns
 * focus to the document when the writer switched from it (DOCE-EDITOR-6.35, 6.37).
 */
export function useLayoutPlace(view: EditorView | null, { root, layout, pages }: LayoutShown) {
  const place = useRef<PlaceState>({
    anchor: null,
    fromDocument: false,
    view: null,
    pending: null,
  });
  const shown = useRef(layout);
  // Before the effects of the new layout read its place.
  useLayoutEffect(() => {
    if (shown.current === layout) return;
    shown.current = layout;
    const state = place.current;
    state.pending = { anchor: state.anchor, fromDocument: state.fromDocument, view: state.view };
  }, [layout]);
  useEffect(() => {
    const state = place.current;
    const kept = state.pending;
    if (!kept || !view || !isNewView(view, kept) || (layout === 'page' && !pages)) return;
    state.pending = null;
    state.fromDocument = false;
    putBack(view, kept, pages);
  }, [view, layout, pages]);
  useAnchorReading(root, view, place);
}
