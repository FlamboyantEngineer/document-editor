// A block atom at the end of a replacement needs a place for the next character.
import { GapCursor } from 'prosemirror-gapcursor';
import { isHistoryTransaction, redoDepth } from 'prosemirror-history';
import type { Slice } from 'prosemirror-model';
import {
  type EditorState,
  NodeSelection,
  type Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { StepMap } from 'prosemirror-transform';
import { findRegionAt, getRegionKind } from '../model/index.js';

/** Leaves an insertion point after a pasted block atom, so the next character keeps the atom. */
export function finishBodyReplacement(tr: Transaction, selection: Selection, slice: Slice): void {
  if (
    slice.size &&
    selection instanceof NodeSelection &&
    selection.node.isBlock &&
    selection.node.isAtom
  ) {
    const after = selection.$to;
    // Mapping a gap cursor through an empty map validates it against this document's neighbors.
    const cursor = new GapCursor(after).map(tr.doc, StepMap.empty);
    if (cursor instanceof GapCursor) tr.setSelection(cursor);
    else {
      tr.insert(after.pos, tr.doc.type.schema.node('paragraph'));
      tr.setSelection(TextSelection.create(tr.doc, after.pos + 1));
    }
  } else tr.setSelection(selection);
}

// The last block of the first affected body, or the atom before its fallback caret paragraph.
function atomCursor(tr: Transaction, at: number): Selection | null {
  const body = tr.doc.nodeAt(at);
  const tail = body?.lastChild;
  if (!body || !tail || getRegionKind(body) !== 'content') return null;
  const followingParagraph = tail.type.name === 'paragraph' && tail.content.size === 0;
  const atom = followingParagraph ? body.maybeChild(body.childCount - 2) : tail;
  if (!atom?.isAtom) return null;
  const end = at + 1 + body.content.size - (followingParagraph ? tail.nodeSize : 0);
  if (!tr.mapping.invert().mapResult(end - atom.nodeSize, 1).deleted) return null;
  if (followingParagraph) return TextSelection.create(tr.doc, end + 1);
  const cursor = new GapCursor(tr.doc.resolve(end)).map(tr.doc, StepMap.empty);
  return cursor instanceof GapCursor ? cursor : null;
}

// ProseMirror history reconstructs the redo caret with Selection.near, which can walk past a
// terminal atom into the following page chrome. Restore the gap only when redo inserted that atom.
export function bodyAtomAfterRedo(
  transactions: readonly Transaction[],
  before: EditorState,
  after: EditorState,
): Selection | null {
  const redo = transactions.find(isHistoryTransaction);
  if (!redo || redoDepth(before) <= redoDepth(after)) return null;
  const first = findRegionAt(before.selection.$from);
  if (first?.kind !== 'content') return null;
  const at = redo.mapping.map(first.pos);
  let cursor = atomCursor(redo, at);
  if (!cursor) return null;
  for (const tr of transactions.slice(transactions.indexOf(redo) + 1))
    cursor = cursor.map(tr.doc, tr.mapping);
  return cursor.eq(after.selection) ? null : cursor;
}
