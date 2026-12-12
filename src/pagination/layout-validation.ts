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

// Convert the distance from the sheet edge to CSS pixels before adding the unscaled insets.
function reach(page: HTMLElement, scale: number | undefined): PageReach {
  const style = page.ownerDocument.defaultView?.getComputedStyle(page);
  const box = page.getBoundingClientRect();
  const zoom = scale ?? (page.offsetHeight > 0 ? box.height / page.offsetHeight : 1);
  const inset = px(style?.paddingBottom) + px(style?.borderBottomWidth);
  let lowest = Number.NEGATIVE_INFINITY;
  let blocks = 0;
  for (const region of page.children) {
    lowest = Math.max(lowest, bottomOf(region));
    if (!region.classList.contains('pm-page-content')) continue;
    blocks = region.childElementCount;
    const last = region.lastElementChild;
    if (last) lowest = Math.max(lowest, bottomOf(last));
  }
  return { by: (lowest - box.bottom) / (zoom > 0 ? zoom : 1) + inset, blocks };
}

/**
 * The pages a view of a paged document drew taller than they are, beyond a pixel. A page holding a
 * single block is left out: a block taller than a page and not split overflows by design.
 */
export function findPageOverflow(
  view: EditorView,
  { scale, pages }: { scale?: number | undefined; pages?: PageFilter | undefined } = {},
): PageOverflow[] {
  const found: PageOverflow[] = [];
  listPageElements(view).forEach((page, index) => {
    if (!page || (pages && !pages(index))) return;
    const { by, blocks } = reach(page, scale);
    if (blocks > 1 && by > 1) found.push({ index, by });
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
// of itself above and below its line; none of what is drawn beside the lines. The hard break that
// ends a line drawn moved in is not moved with it: it is read where that line is drawn.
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
        // An atom's box without width, such as the empty widget that ends a line after an inline
        // node, draws nothing on a row; a hard break's always counts.
        if (atom) boxes.push(...[...child.getClientRects()].filter((box) => box.width > 0));
        else if (child.tagName === 'BR') boxes.push(...breakBoxes(child, moved, rtl));
        else visit(child);
      }
    }
  };
  visit(element);
  return boxes;
}

// A hard break's boxes, moved by `moved` unless the break is moved itself.
function breakBoxes(element: Element, moved: number, rtl: boolean): Box[] {
  const rects = [...element.getClientRects()];
  if (moved === 0 || movedIn(element, rtl) !== 0) return rects;
  return rects.map(({ left, right, top, bottom, width, height }) => ({
    left: left + moved,
    right: right + moved,
    top,
    bottom,
    width,
    height,
  }));
}

// How far a box starts back and drops before the reader takes it for a new row, and how far two
// boxes may meet or overlap and still be apart, in pixels.
const ROW_SLACK = 1.5;
const ROW_DROP = 2;
const ROW_TOUCH = 0.5;
// How far below a block's top, in lines, its content's first row starts when what the block
// generates before it fills its first line, and the line height `normal` stands for, in ems.
const LEAD_DROP = 0.75;
const NORMAL_LINE_HEIGHT = 1.2;

interface Row {
  readonly top: number;
  readonly bottom: number;
}

// A box's start and end along the line, the start edge first.
interface LineEdges {
  readonly startOf: (rect: Box) => number;
  readonly endOf: (rect: Box) => number;
}

// Whether a box starts the next row after `last`, drawn on `row`: it goes back towards the line's
// start edge and down, or drops at the same start edge after a box wider than the slack or
// without width (an empty line's line feed or break, as rows overlap where the line height is
// below the font's box, as code's is), or
// drops and starts before `last` ends, as two boxes on one row never overlap along it (a short
// line aligned to the end whose one glyph lies under the last glyph of the line before it, when
// the glyphs are taller than the lines); or it lies wholly below the row, unless it starts further
// on than `last` ends and touches the row, as a subscript after a superscript can.
function startsRow(rect: Box, { last, row }: { last: Box; row: Row }, edges: LineEdges) {
  const { startOf, endOf } = edges;
  const shift = startOf(rect) - startOf(last);
  const drops = rect.top > last.top + ROW_DROP;
  const sameStart =
    Math.abs(shift) <= ROW_TOUCH && (last.width > ROW_SLACK || last.width === 0) && drops;
  const inside = startOf(rect) < endOf(last) - ROW_SLACK && drops;
  const back = (shift < -ROW_SLACK || sameStart || inside) && rect.top > row.top + ROW_DROP;
  const below =
    rect.top >= row.bottom - ROW_TOUCH &&
    (startOf(rect) <= endOf(last) + ROW_TOUCH || rect.top >= row.bottom + ROW_DROP);
  return back || below;
}

// The rows an element's content is drawn on, read from its boxes in content order (`startsRow`).
// A superscript followed by a subscript, or an inline atom taller than its text, stays on its row.
// What the block generates before its content alone on its first line makes a row too.
function drawnLineCount(element: Element): number {
  const view = element.ownerDocument.defaultView;
  const rtl = view?.getComputedStyle(element).direction === 'rtl';
  const edges: LineEdges = {
    startOf: (rect) => (rtl ? -rect.right : rect.left),
    endOf: (rect) => (rtl ? -rect.left : rect.right),
  };
  let rows = 0;
  let row: Row = { top: 0, bottom: 0 };
  let firstRow: Row | null = null;
  let last: Box | null = null;
  for (const rect of contentBoxes(element, rtl)) {
    if (rect.height === 0) continue;
    if (last === null || startsRow(rect, { last, row }, edges)) {
      if (rows === 1) firstRow = row;
      rows += 1;
      row = { top: rect.top, bottom: rect.bottom };
    } else {
      row = { top: Math.min(row.top, rect.top), bottom: Math.max(row.bottom, rect.bottom) };
    }
    last = rect;
  }
  if (rows === 1) firstRow = row;
  return Math.max(1, rows) + (firstRow && leadsAlone(element, firstRow) ? 1 : 0);
}

// Whether what a block generates before its content, such as a heading's number, which no box of
// its content holds, stands alone on the block's first line: the content's first row starts more
// than three quarters of a line below the block's top, where no line's own boxes start, a lowered
// subscript's either.
function leadsAlone(element: Element, firstRow: Row): boolean {
  const view = element.ownerDocument.defaultView;
  const before = view?.getComputedStyle(element, '::before');
  if (!view || !before || ['none', 'normal', ''].includes(before.content)) return false;
  if (!before.display.startsWith('inline')) return false;
  const style = view.getComputedStyle(element);
  // The styles' lengths are the block's own, drawn scaled by the page's zoom.
  const box = element.getBoundingClientRect();
  const scale =
    isHTMLElement(element) && element.offsetHeight > 0 ? box.height / element.offsetHeight : 1;
  const top = box.top + (px(style.borderTopWidth) + px(style.paddingTop)) * scale;
  // A line's height, or the browser's usual one for its font where it is `normal`.
  const lineHeight = style.lineHeight.endsWith('px')
    ? px(style.lineHeight)
    : px(style.fontSize) * NORMAL_LINE_HEIGHT;
  return firstRow.top - top > lineHeight * LEAD_DROP * scale;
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
