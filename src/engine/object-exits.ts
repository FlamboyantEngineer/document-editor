// A way out past a table or code block that ends its part of the body (DOCE-EDITING-2.15).
// Nothing follows such a block for the caret to move to, so ArrowDown from its last row or line,
// and a press in the empty page below it, add an empty paragraph after the block with the caret
// in it, as "Add paragraph after" does. The pages take their presses below content first
// (`pressBelowContent`), and call `addParagraphAfterEnding` there.

import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { type Command, Plugin, PluginKey, Selection, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isCaptionNode } from '../model/schema/caption-content.js';
import { elementOf } from '../utils/is-element.js';
import { isBodyParent } from './block-place.js';
import { isPositionLocked } from './edit-lock.js';

/** A table or code block holding a position, at the end of its part of the body. */
interface EndingObject {
  /** The position after the block, where the paragraph goes. */
  readonly end: number;
  /** The position before the block's caption, when the position is in its body; else null. */
  readonly caption: number | null;
  /** The position before the block's body, when the position is in its caption; else null. */
  readonly body: number | null;
}

const EXIT_TYPES: ReadonlySet<string> = new Set([
  'table_figure',
  'table',
  'code_figure',
  'code_block',
  'linked_code_block',
]);

const isRow = (node: ProseMirrorNode) => node.type.spec.tableRole === 'row';

// The depth of the outermost table or code block holding a position; 0 in none.
function objectDepth($pos: ResolvedPos): number {
  for (let depth = 1; depth <= $pos.depth; depth += 1) {
    if (EXIT_TYPES.has($pos.node(depth).type.name)) return depth;
  }
  return 0;
}

// Whether nothing of the block lies after the position's text block but cells beside it in its
// row, a caption before the body aside.
function isOnLastLine($pos: ResolvedPos, top: number): boolean {
  for (let depth = $pos.depth; depth > top; depth -= 1) {
    const parent = $pos.node(depth - 1);
    if (isRow(parent) || isCaptionNode($pos.node(depth))) continue;
    if ($pos.index(depth - 1) !== parent.childCount - 1) return false;
  }
  return true;
}

/**
 * The table or code block holding a position in its last row or line, when it is the last block
 * of a page's content or of an unpaged section; null anywhere else.
 */
export function endingObjectAt($pos: ResolvedPos): EndingObject | null {
  const depth = objectDepth($pos);
  if (depth === 0 || !$pos.parent.isTextblock) return null;
  const parent = $pos.node(depth - 1);
  if (!isBodyParent(parent) || $pos.index(depth - 1) !== parent.childCount - 1) return null;
  if (!isOnLastLine($pos, depth)) return null;
  const object = $pos.node(depth);
  const first = object.firstChild;
  const captioned = first !== null && isCaptionNode(first) && object.childCount > 1;
  const inCaption = captioned && $pos.depth > depth && isCaptionNode($pos.node(depth + 1));
  const start = $pos.start(depth);
  return {
    end: $pos.after(depth),
    caption: captioned && !inCaption ? start : null,
    body: inCaption && first ? start + first.nodeSize : null,
  };
}

// The top and bottom of a position as drawn; null when the view cannot place it.
function boxAt(view: EditorView, pos: number, side: -1 | 1 = 1) {
  try {
    return view.coordsAtPos(pos, side);
  } catch {
    return null;
  }
}

// Whether the block's other part, its caption or its body, is drawn below the caret, as a
// template that places captions below the block draws a caption: ArrowDown goes there first.
function hasPartBelow(view: EditorView, object: EndingObject): boolean {
  const caret = boxAt(view, view.state.selection.head);
  if (!caret) return true;
  const other = object.caption ?? object.body;
  if (other === null) return false;
  const box = boxAt(view, other + 1);
  return box !== null && box.top >= caret.bottom;
}

/**
 * Adds an empty paragraph, holding the caret, after the table or code block that holds a position
 * in its last row or line and ends its part of the body (`endingObjectAt`); false anywhere else or
 * where the edit lock holds the place after it.
 */
export function addParagraphAfterEnding(pos: number): Command {
  return (state, dispatch) => {
    const object = endingObjectAt(state.doc.resolve(pos));
    const paragraph = state.schema.nodes.paragraph;
    if (!object || !paragraph || isPositionLocked(state, object.end)) return false;
    const $end = state.doc.resolve(object.end);
    if (!$end.parent.canReplaceWith($end.index(), $end.index(), paragraph)) return false;
    if (dispatch) {
      const tr = state.tr.insert(object.end, paragraph.create());
      dispatch(tr.setSelection(TextSelection.create(tr.doc, object.end + 1)).scrollIntoView());
    }
    return true;
  };
}

// Puts the caret at the end of the caption starting at `pos`.
function moveToCaptionEnd(view: EditorView, pos: number): boolean {
  const { state } = view;
  const caption = state.doc.nodeAt(pos);
  if (!caption) return false;
  const end = TextSelection.create(state.doc, pos + caption.nodeSize - 1);
  view.dispatch(state.tr.setSelection(end).scrollIntoView());
  return true;
}

const hasModifier = (event: KeyboardEvent | MouseEvent) =>
  event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;

// ArrowDown on the block's last drawn line.
function leaveByKey(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== 'ArrowDown' || hasModifier(event) || event.isComposing) return false;
  const { selection } = view.state;
  if (!view.editable || !(selection instanceof TextSelection) || !selection.empty) return false;
  const object = endingObjectAt(selection.$head);
  if (!object || !view.endOfTextblock('down')) return false;
  if (hasPartBelow(view, object))
    return object.caption !== null && moveToCaptionEnd(view, object.caption);
  return addParagraphAfterEnding(selection.head)(view.state, view.dispatch);
}

// The page content a press landed on below its last block, in a view that draws the document
// itself, as the web view does: on the content itself, or on its page under it, as on the margin
// under the content, which is as tall as its blocks.
function pressedContent(target: Element, event: MouseEvent): Element | null {
  if (target.hasAttribute('data-pm-page-content')) return target;
  if (!target.hasAttribute('data-pm-page')) return null;
  const content = target.querySelector(':scope > [data-pm-page-content]');
  return content && event.clientY > content.getBoundingClientRect().bottom ? content : null;
}

// A press in the empty space below the block, whose last row or line is its page's last text.
function leaveByPress(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.detail > 1 || hasModifier(event) || !view.editable) return false;
  const target = elementOf(event.target);
  if (!target) return false;
  const content = pressedContent(target, event);
  if (!content || !view.dom.contains(content)) return false;
  const end = view.posAtDOM(content, content.childNodes.length);
  const last = Selection.findFrom(view.state.doc.resolve(end), -1, true);
  if (!last || !addParagraphAfterEnding(last.head)(view.state, view.dispatch)) return false;
  event.preventDefault();
  view.focus();
  return true;
}

/**
 * ArrowDown from the last row or line of a table or code block that ends a page's content or an
 * unpaged section, and a press in the empty space below it, add an empty paragraph after it with
 * the caret inside. Runs before the table keys, which keep the caret in the table there.
 */
export function createObjectExits(): Plugin {
  return new Plugin({
    key: new PluginKey('object-exits'),
    props: { handleKeyDown: leaveByKey, handleDOMEvents: { mousedown: leaveByPress } },
  });
}
