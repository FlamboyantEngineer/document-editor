// Taking the reader to a place in the document: a range of positions (`scrollRangeIntoView`), the
// one way every caret move, match and reveal is brought into view, scrolling only the area that
// scrolls the document; an element by its id, or a range of its text, at the top of the view,
// smoothly, without moving the selection unless asked. And the address of the selection, an
// element id with offsets in its text, which a host keeps to come back to.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isElement } from '../utils/is-element.js';
import {
  type RevealAlign,
  revealBox,
  type RevealBoxOptions,
  scrollerOf,
  type WindowBox,
} from '../utils/scroll-frame.js';
import { isString } from '../utils/value-guards.js';
import { type EditAddress, textOf, textRange, wholeElement } from './automation-address.js';

/** How `revealElement` takes the reader to an element. */
export interface RevealOptions {
  /** Where the element comes to rest in the view. Defaults to `start`. */
  readonly align?: RevealAlign | undefined;
  /** Defaults to `smooth`. */
  readonly behavior?: ScrollBehavior | undefined;
  /** Puts the caret at the element's start too. Defaults to false. */
  readonly select?: boolean | undefined;
}

// A box with every side at 0 is one the view could not place, as in a document not shown.
const isPlaced = (box: WindowBox) =>
  box.top !== 0 || box.bottom !== 0 || box.left !== 0 || box.right !== 0;

// The box a range takes in the window: from its start's line to its end's, and across at its
// start; null when the view cannot place it.
function rangeBox(view: EditorView, from: number, to: number): WindowBox | null {
  try {
    const start = view.coordsAtPos(from, 1);
    const end = to === from ? start : view.coordsAtPos(to, -1);
    const box = {
      top: Math.min(start.top, end.top),
      bottom: Math.max(start.bottom, end.bottom),
      left: start.left,
      right: Math.max(start.left, start.right),
    };
    return isPlaced(box) ? box : null;
  } catch {
    return null;
  }
}

/**
 * Brings a range of the document into view, by default as little as shows it: scrolls the area
 * that scrolls the document and nothing around it, vertically, clear of what floats over it (its
 * scroll padding), and sideways only when the range's start is outside the width shown; whether
 * the document has focus or not. False when the view cannot place the range.
 */
export function scrollRangeIntoView(
  view: EditorView,
  { from, to = from }: { readonly from: number; readonly to?: number | undefined },
  options: RevealBoxOptions = {},
): boolean {
  const box = rangeBox(view, from, to);
  const scroller = scrollerOf(view.dom);
  if (!box || !scroller) return false;
  revealBox(scroller, box, options);
  return true;
}

// The box of a node's drawing: its element's, or its start's line when it draws no element.
function nodeBox(view: EditorView, pos: number): WindowBox | null {
  const dom = view.nodeDOM(pos);
  if (isElement(dom)) {
    const box = dom.getBoundingClientRect();
    if (isPlaced(box)) return box;
  }
  return rangeBox(view, pos + 1, pos + 1);
}

// Moves the reader to a box at the top of the view, or where the options say.
function revealAt(view: EditorView, box: WindowBox | null, options: RevealOptions) {
  const scroller = scrollerOf(view.dom);
  if (!box || !scroller) return;
  revealBox(scroller, box, {
    align: options.align ?? 'start',
    behavior: options.behavior ?? 'smooth',
    always: true,
  });
}

/** Scrolls an element into view by its id; false when the document has no such element. */
export function revealElement(view: EditorView, id: string, options: RevealOptions = {}): boolean {
  const found = wholeElement(view.state.doc, id);
  if (!found) return false;
  revealAt(view, nodeBox(view, found.pos), options);
  if (options.select) {
    const selection = TextSelection.near(view.state.doc.resolve(found.pos + 1));
    view.dispatch(view.state.tr.setSelection(selection));
    view.focus();
  }
  return true;
}

const idOf = (node: ProseMirrorNode) =>
  isString(node.attrs.dataId) && node.attrs.dataId ? node.attrs.dataId : null;

/**
 * The selection's address: the text block holding it, by element id, with the selection's
 * offsets in its text; for a selection across blocks, the nearest element holding both, without
 * offsets; null when no element with an id holds it.
 */
export function getSelectionAddress(state: EditorState): EditAddress | null {
  const { $from, $to, from, to } = state.selection;
  const block = $from.parent;
  const id = idOf(block);
  if ($from.sameParent($to) && block.isTextblock && id) {
    const { offsetAt } = textOf({ node: block, pos: $from.before() });
    return { elementId: id, from: offsetAt(from), to: offsetAt(to) };
  }
  for (let depth = $from.sharedDepth(to); depth > 0; depth -= 1) {
    const shared = idOf($from.node(depth));
    if (shared) return { elementId: shared };
  }
  return null;
}

/**
 * Scrolls a range of an element's text into view by its address (`getSelectionAddress`), selecting
 * it when asked; false when the document has no such element or text range.
 */
export function revealRange(
  view: EditorView,
  address: EditAddress,
  options: RevealOptions = {},
): boolean {
  const found = wholeElement(view.state.doc, address.elementId);
  if (!found) return false;
  const range = found.node.isTextblock
    ? textRange(found, address)
    : { from: found.pos, to: found.pos + found.node.nodeSize };
  if (!range) return false;
  revealAt(
    view,
    found.node.isTextblock ? rangeBox(view, range.from, range.to) : nodeBox(view, found.pos),
    options,
  );
  if (options.select) {
    const selection = TextSelection.between(
      view.state.doc.resolve(range.from),
      view.state.doc.resolve(range.to),
    );
    view.dispatch(view.state.tr.setSelection(selection));
    view.focus();
  }
  return true;
}
