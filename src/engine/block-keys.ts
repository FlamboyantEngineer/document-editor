// Enter, Backspace and Delete beside blocks that are not text: a paragraph after a selected block,
// and an empty paragraph removed when no join takes it away.

import { createParagraphNear } from 'prosemirror-commands';
import {
  type ContentMatch,
  Fragment,
  type Node as ProseMirrorNode,
  type NodeType,
  Slice,
} from 'prosemirror-model';
import { type Command, NodeSelection, Selection, TextSelection } from 'prosemirror-state';
import { replaceInPlace } from './delete-in-place.js';

/** Shift+Enter breaks the line at the selection and keeps the current text block. */
export const insertHardBreak: Command = (state, dispatch) => {
  const br = state.schema.nodes.hard_break;
  const { $from } = state.selection;
  if (
    !br ||
    !$from.parent.isTextblock ||
    !$from.parent.canReplaceWith($from.index(), $from.index(), br)
  )
    return false;
  if (dispatch) {
    const line = br.create();
    const crossing = replaceInPlace(state, new Slice(Fragment.from(line), 0, 0));
    dispatch(crossing ?? state.tr.replaceSelectionWith(line).scrollIntoView());
  }
  return true;
};

// The first text block a place takes, as ProseMirror's own Enter picks one.
function textblockAt(match: ContentMatch): NodeType | null {
  for (let index = 0; index < match.edgeCount; index += 1) {
    const { type } = match.edge(index);
    if (type.isTextblock && !type.hasRequiredAttrs()) return type;
  }
  return null;
}

/**
 * Enter over a selected block, such as a figure or a page break, adds a paragraph after it with
 * the caret inside, wherever the block stands; at a gap cursor the paragraph goes at the gap.
 */
export const addParagraphNear: Command = (state, dispatch, view) => {
  const { selection } = state;
  if (!(selection instanceof NodeSelection) || selection.node.isInline)
    return createParagraphNear(state, dispatch, view);
  const { $to } = selection;
  const paragraph = textblockAt($to.parent.contentMatchAt($to.index()))?.createAndFill();
  if (!paragraph) return false;
  if (dispatch) {
    const tr = state.tr.insert($to.pos, paragraph);
    tr.setSelection(TextSelection.create(tr.doc, $to.pos + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/**
 * Backspace (-1) or Delete (1) in an empty paragraph with a block on the other side removes the
 * paragraph and puts the caret at that block's near edge. Backspace leaves an empty paragraph
 * with a block before it to the join, which ends the caret there; this takes the first block of
 * a section's content, which nothing joins.
 */
export const deleteEmptyParagraph =
  (side: -1 | 1): Command =>
  (state, dispatch) => {
    const { $from, empty } = state.selection;
    const block = $from.parent;
    if (!empty || block.type.name !== 'paragraph' || block.content.size > 0) return false;
    if ($from.depth === 0) return false;
    const parent = $from.node(-1);
    const index = $from.index(-1);
    if (side < 0 && index > 0) return false;
    if (index + 1 >= parent.childCount || !parent.canReplace(index, index + 1)) return false;
    if (dispatch) {
      const from = $from.before();
      const tr = state.tr.delete(from, $from.after());
      tr.setSelection(Selection.near(tr.doc.resolve(from), 1));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };

// The objects Backspace or Delete selects before deleting, beside the atoms: a figure and a table
// with their captions, and a template block, which holds what its markup rendered.
const CAPTIONED_OBJECTS = new Set(['figure', 'table_figure', 'dynamic_template']);

// Whether a block beside a text block is an object Backspace or Delete selects before deleting: an
// atom, such as an equation, a figure, or a table with its caption.
const isObjectBlock = (node: ProseMirrorNode) =>
  !node.isTextblock &&
  !node.isInline &&
  NodeSelection.isSelectable(node) &&
  (node.isAtom || CAPTIONED_OBJECTS.has(node.type.name));

/**
 * At the edge of a text block beside an object, Backspace (-1) or Delete (1) selects the object
 * first; a second press deletes it (DOCE-EDITING-2.7).
 */
export const selectAtom =
  (side: -1 | 1): Command =>
  (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || !$from.parent.isTextblock) return false;
    const offset = side < 0 ? 0 : $from.parent.content.size;
    if ($from.parentOffset !== offset || $from.depth === 0) return false;
    const pos = side < 0 ? $from.before() : $from.after();
    const $edge = state.doc.resolve(pos);
    const neighbour = side < 0 ? $edge.nodeBefore : $edge.nodeAfter;
    if (!neighbour || !isObjectBlock(neighbour)) return false;
    const at = side < 0 ? pos - neighbour.nodeSize : pos;
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, at)).scrollIntoView());
    return true;
  };

// The inline nodes that hold more than they show, so Backspace or Delete selects one before
// deleting it: a footnote marker, whose note goes with it.
const MARKERS = new Set(['footnote_reference']);

/**
 * Backspace (-1) right after a footnote marker, or Delete (1) right before one, selects the marker;
 * the next press deletes it and its note (DOCE-EDITING-2.7).
 */
export const selectMarker =
  (side: -1 | 1): Command =>
  (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty) return false;
    const marker = side < 0 ? $from.nodeBefore : $from.nodeAfter;
    if (!marker || !MARKERS.has(marker.type.name)) return false;
    const at = side < 0 ? $from.pos - marker.nodeSize : $from.pos;
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, at)).scrollIntoView());
    return true;
  };

/**
 * Enter on a second empty line at the end of a code block leaves it: the two empty lines go and a
 * paragraph follows the code, with the caret in it.
 */
export const leaveCodeBlock: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const code = $from.parent;
  if (!empty || code.type.name !== 'code_block' || $from.parentOffset !== code.content.size)
    return false;
  if (!code.textContent.endsWith('\n\n') || $from.depth < 2) return false;
  const holder = $from.node(-1);
  const container = $from.node(-2);
  const index = $from.index(-2);
  const paragraph = state.schema.nodes.paragraph;
  if (holder.type.name !== 'code_figure' || !paragraph) return false;
  if (!container.canReplaceWith(index + 1, index + 1, paragraph)) return false;
  if (dispatch) {
    const after = $from.after(-1);
    const tr = state.tr.insert(after, paragraph.create());
    tr.delete($from.pos - 2, $from.pos);
    tr.setSelection(TextSelection.create(tr.doc, after - 2 + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};
