// Inserting a code block after its empty caption, from the text selected or where a new block goes.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, type EditorState, TextSelection } from 'prosemirror-state';
import { createCodeFigure } from '../model/schema/caption-content.js';
import { placeBlockAt } from './block-place.js';
import { isBodySelection } from './body-selection.js';
import { findNewBlockRange } from './tables.js';

// Text in one ordinary block range or in the selected page bodies, in reading order.
function selectedCode(state: EditorState): string | null {
  if (isBodySelection(state.selection))
    return state.selection.ranges
      .map(({ $from: { parent } }) => parent.textBetween(0, parent.content.size, '\n', ' '))
      .join('\n');
  const { $from, $to, empty } = state.selection;
  if (empty || !$from.parent.isTextblock || !$to.parent.isTextblock) return null;
  return $from.node($from.depth - 1) === $to.node($to.depth - 1)
    ? state.doc.textBetween($from.pos, $to.pos, '\n', ' ')
    : null;
}

// Puts a code block in place of the blocks selected, or where a new block goes; where it starts.
function placeCode(state: EditorState, figure: ProseMirrorNode, selected: boolean) {
  const { from, to } = state.selection;
  if (isBodySelection(state.selection))
    return { tr: state.tr.replaceSelectionWith(figure, false), at: from };
  const tr = selected ? state.tr.delete(from, to) : state.tr;
  if (selected) return { tr, at: placeBlockAt(tr, tr.mapping.map(from), figure) };
  const range = findNewBlockRange(state);
  if (range) tr.replaceWith(range.from, range.to, figure);
  return { tr, at: range?.from ?? null };
}

/**
 * Inserts a code block after its empty caption: holding exactly the text selected, line by line,
 * which leaves the text it came from, or empty where a new block goes, with the caret at the end of
 * its code.
 */
export function insertCodeBlock(language = 'plaintext'): Command {
  return (state, dispatch) => {
    const text = selectedCode(state);
    const code = state.schema.nodes.code_block?.create(
      { language },
      text ? state.schema.text(text) : null,
    );
    const figure = code && createCodeFigure(state.schema, code);
    if (!figure) return false;
    const { tr, at } = placeCode(state, figure, text !== null);
    if (at === null) return false;
    if (dispatch) {
      // Inside the code block, after the caption: the holder, its caption, then the code's start.
      const inside = at + 1 + (figure.firstChild?.nodeSize ?? 0) + 1;
      tr.setSelection(TextSelection.create(tr.doc, inside + (text?.length ?? 0)));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}
