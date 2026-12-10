// Checks the pages as a view drew them: a page whose content, footnotes or footer reach below its
// own bottom overflows, which is counted for reports. The count never feeds the layout: every size
// comes from the layout engine, so laying out again would give the same pages.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isElement, isHTMLElement } from '../utils/is-element.js';
import { scrollerOf } from '../utils/scroll-frame.js';
import { keepCaretInPlace } from './caret.js';
import { forcedLinesKey } from './forced-lines.js';
import { getPageMetrics, isPaginationTransaction } from './layout-marks.js';
import { listPageElements } from './page-geometry.js';

/** A page drawn taller than it is. */
export interface PageOverflow {
  /** Its index among the document's pages, from 0. */
  readonly index: number;
  /** How far, in unscaled CSS pixels, what it holds reaches below its content box. */
  readonly by: number;
}

function px(value: string | undefined): number {
  const number = Number.parseFloat(value ?? '');
  return Number.isFinite(number) ? number : 0;
}

// The bottom of an element on screen; an element drawn without a box, such as an empty region
// hidden by its styles, reaches nowhere, rather than to the top of the viewport.
function bottomOf(element: Element): number {
  return element.getClientRects().length
    ? element.getBoundingClientRect().bottom
    : Number.NEGATIVE_INFINITY;
}

/** How far a page's content reaches below its content box, and how many blocks its content holds. */
interface PageReach {
  readonly by: number;
  readonly blocks: number;
}

// How far a page's regions and content blocks reach below its content box, on screen.
function reach(page: HTMLElement): PageReach {
  const style = page.ownerDocument.defaultView?.getComputedStyle(page);
  const bottom =
    page.getBoundingClientRect().bottom - px(style?.paddingBottom) - px(style?.borderBottomWidth);
  let lowest = Number.NEGATIVE_INFINITY;
  let blocks = 0;
  for (const region of page.children) {
    lowest = Math.max(lowest, bottomOf(region));
    if (!region.classList.contains('pm-page-content')) continue;
    blocks = region.childElementCount;
    const last = region.lastElementChild;
    if (last) lowest = Math.max(lowest, bottomOf(last));
  }
  return { by: lowest - bottom, blocks };
}

/**
 * The pages a view of a paged document drew taller than they are, beyond a pixel. A page holding a
 * single block is left out: a block taller than a page and not split overflows by design.
 */
export function findPageOverflow(
  view: EditorView,
  { scale = 1, pages }: { scale?: number | undefined; pages?: PageFilter | undefined } = {},
): PageOverflow[] {
  const ratio = scale > 0 ? scale : 1;
  const found: PageOverflow[] = [];
  listPageElements(view).forEach((page, index) => {
    if (!page || (pages && !pages(index))) return;
    const { by, blocks } = reach(page);
    if (blocks > 1 && by / ratio > 1) found.push({ index, by: by / ratio });
  });
  return found;
}

/** Which pages to read, by index; every page without one. */
type PageFilter = (index: number) => boolean;

// The pages drawn on the layout engine's lines when only those near the screen are
// (DOCE-PAGINATION-11.6): a page farther away keeps the browser's lines, which are not the ones it
// was laid out with, and reading it would lay it out. Until the pages near the screen are known,
// as at the first layout, those whose own box is within half a screen of the view's frame: reading
// what a page holds lays the page out, which a page far from the screen otherwise skips.
function drawnOnly(view: EditorView): PageFilter | undefined {
  const forced = forcedLinesKey.getState(view.state);
  if (!forced) return undefined;
  const drawn = forced.drawn;
  if (drawn) return (index) => drawn.has(index) || index === forced.caret;
  return nearFrame(view, forced.caret);
}

// The pages whose own box is within half a screen of the view's frame, and the caret's page.
function nearFrame(view: EditorView, caret: number): PageFilter {
  const scroller = scrollerOf(view.dom);
  const window = view.dom.ownerDocument.defaultView;
  const frame =
    !scroller || scroller === view.dom.ownerDocument.scrollingElement
      ? { top: 0, bottom: window?.innerHeight ?? 0 }
      : scroller.getBoundingClientRect();
  const margin = (frame.bottom - frame.top) / 2;
  const pages = listPageElements(view);
  return (index) => {
    if (index === caret) return true;
    const box = pages[index]?.getBoundingClientRect();
    return Boolean(box && box.bottom >= frame.top - margin && box.top <= frame.bottom + margin);
  };
}

/** What a projection does once its view draws a layout. */
export interface DrawChecks {
  /** The caret back where it was on screen (`keepCaretInPlace`), and the drawn pages checked. */
  drawn(view: EditorView, caret: number | null): void;
}

/**
 * Checks each layout the editor draws: puts the caret back where it was on screen and, when
 * `overflow` says so, counts the pages drawn taller than they are. It never asks for another layout.
 */
export function checkDraws(options: {
  readonly scale?: (() => number) | undefined;
  readonly overflow?: (() => boolean) | undefined;
  readonly count: (pages: number) => void;
}): DrawChecks {
  return {
    drawn(view, caret) {
      keepCaretInPlace(view, caret);
      if (!options.overflow?.()) return;
      const overflow = findPageOverflow(view, { scale: options.scale?.(), pages: drawnOnly(view) });
      options.count(overflow.length);
    },
  };
}

/**
 * Has the view that renders a projection check the pages each layout draws, a layout that left
 * them as they were too (DOCE-PAGINATION-5.9), with the caret put back where it was on screen
 * before the layout (`caretBefore`, DOCE-PAGINATION-5.8). A change drawn between layouts is not
 * checked: reading every page's box on each keystroke would lay the document out each time.
 */
export function checkDrawnPages(
  draws: () => DrawChecks,
  caretBefore: (doc: ProseMirrorNode) => number | null,
): Plugin {
  const key = new PluginKey<number>('drawn-pages');
  const check = (view: EditorView) => {
    const caret = caretBefore(view.state.doc);
    if (getPageMetrics(view.state)) draws().drawn(view, caret);
  };
  return new Plugin({
    key,
    // The layouts the view took, so a layout that left the pages as they were is checked too.
    state: {
      init: () => 0,
      apply: (tr, layouts) => (isPaginationTransaction(tr) ? layouts + 1 : layouts),
    },
    view(view) {
      check(view);
      return {
        update(updated, previous) {
          if (key.getState(updated.state) !== key.getState(previous)) check(updated);
        },
      };
    },
  });
}

/** A forced block the browser drew on other lines than the layout engine computed. */
export interface WrappedBlock {
  /** Its element id, or empty. */
  readonly elementId: string;
  /** The lines the engine computed for it, and those the browser drew. */
  readonly computed: number;
  readonly drawn: number;
}

// Whether an element the writer cannot edit is drawn beside the lines rather than on one, as a
// box of its own: linked code's caption line, a code block's gutter.
const besideLines = (element: HTMLElement) =>
  !(element.ownerDocument.defaultView?.getComputedStyle(element).display ?? 'inline').startsWith(
    'inline',
  );

// A drawn box's edges, in pixels.
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

// How far a line holding a tab is drawn moved in (`de-forced-lines__shifted`, DOCE-PAGINATION-11.2)
// at an element, towards the line's end edge, as a distance along the page from left to right.
function movedIn(element: Element | null, rtl: boolean): number {
  const shifted = element?.closest('.de-forced-lines__shifted');
  if (!isHTMLElement(shifted)) return 0;
  const by = Number.parseFloat(shifted.style.getPropertyValue('--de-line-indent')) || 0;
  return rtl ? -by : by;
}

// The boxes an element's content is drawn in: its text's, each hard break's, so a line that holds
// only a break counts, and each inline atom's own box, as an atom such as typeset math draws parts
// of itself above and below its line; none of what is drawn beside the lines. A box without width
// that ends a line drawn moved in, such as its hard break, is not moved with it: it is read where
// that line is drawn.
function contentBoxes(element: Element, rtl: boolean): Box[] {
  const boxes: Box[] = [];
  const range = element.ownerDocument.createRange();
  let moved = 0;
  const visit = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        range.selectNodeContents(child);
        boxes.push(...range.getClientRects());
        moved = movedIn(child.parentElement, rtl);
      } else if (isElement(child)) {
        const atom = isHTMLElement(child) && child.contentEditable === 'false';
        if (atom && besideLines(child)) continue;
        if (atom || child.tagName === 'BR') boxes.push(...boxesOf(child, moved, rtl));
        else visit(child);
      }
    }
  };
  visit(element);
  return boxes;
}

// An atom's or a hard break's boxes, those without width moved by `moved` unless they are moved
// themselves.
function boxesOf(element: Element, moved: number, rtl: boolean): Box[] {
  const rects = [...element.getClientRects()];
  if (moved === 0 || movedIn(element, rtl) !== 0) return rects;
  return rects.map((rect) => {
    if (rect.width > 0) return rect;
    const { top, bottom, width, height } = rect;
    return { left: rect.left + moved, right: rect.right + moved, top, bottom, width, height };
  });
}

// How far a box starts back and drops before the reader takes it for a new row, and how far two
// boxes may meet or overlap and still be apart, in pixels.
const ROW_SLACK = 1.5;
const ROW_DROP = 2;
const ROW_TOUCH = 0.5;

// A box without width is an empty line's line feed or break, drawn where its line starts: what
// drops below it at that edge is on the next row, though rows overlap where the line height is
// below the font's box, as code's is.
const isLowerAtSameStart = (last: Box | null, rect: Box, shift: number) =>
  last !== null &&
  Math.abs(shift) <= ROW_TOUCH &&
  (last.width > ROW_SLACK || last.width === 0) &&
  rect.top > last.top + ROW_DROP;

// The rows an element's content is drawn on, read from its boxes in content order: a row starts
// where a box goes back towards the line's start edge and down, or lies wholly below the row, as
// the next line's first box does. After a short row, the next can descend at the same start edge.
// A superscript followed by a subscript, or an inline atom taller than its text, stays on its row.
function drawnLineCount(element: Element): number {
  const view = element.ownerDocument.defaultView;
  const rtl = view?.getComputedStyle(element).direction === 'rtl';
  // A box's start and end along the line, the start edge first.
  const startOf = (rect: Box) => (rtl ? -rect.right : rect.left);
  const endOf = (rect: Box) => (rtl ? -rect.left : rect.right);
  let rows = 0;
  let row = { top: 0, bottom: 0 };
  let last: Box | null = null;
  for (const rect of contentBoxes(element, rtl)) {
    if (rect.height === 0) continue;
    const shift = last ? startOf(rect) - startOf(last) : 0;
    const back =
      (shift < -ROW_SLACK || isLowerAtSameStart(last, rect, shift)) &&
      rect.top > row.top + ROW_DROP;
    // Wholly below the row: the next line, unless it starts further on than the box before it
    // ends and touches the row, as a subscript after a superscript can.
    const below =
      last !== null &&
      rect.top >= row.bottom - ROW_TOUCH &&
      (startOf(rect) <= endOf(last) + ROW_TOUCH || rect.top >= row.bottom + ROW_DROP);
    if (last === null || back || below) {
      rows += 1;
      row = { top: rect.top, bottom: rect.bottom };
    } else {
      row = { top: Math.min(row.top, rect.top), bottom: Math.max(row.bottom, rect.bottom) };
    }
    last = rect;
  }
  return Math.max(1, rows);
}

/**
 * The guard on forced lines (DOCE-PAGINATION-11.4): each block drawn on the layout engine's lines
 * (`de-forced-lines`) whose drawn lines differ in number from the computed ones, as when the
 * browser wrapped a line by itself. It reads every forced block's boxes, so it is for tests and
 * development, not for every layout.
 */
export function findWrappedLines(root: ParentNode): WrappedBlock[] {
  const found: WrappedBlock[] = [];
  for (const block of root.querySelectorAll<HTMLElement>('.de-forced-lines')) {
    const computed = Number(block.dataset.lines);
    const drawn = drawnLineCount(block);
    if (computed !== drawn) found.push({ elementId: block.dataset.id ?? '', computed, drawn });
  }
  return found;
}
