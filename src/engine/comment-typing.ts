// Text typed over a selection: it keeps the comment anchors the selection was in, and never takes
// a suggested deletion. A comment's mark is not inclusive, so the text typed in place of a whole
// anchor would otherwise carry none, and the thread would lose its anchor; and text typed over
// part of another writer's deleted text would otherwise be born deleted with it.

import type { Mark } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { EditorProps } from 'prosemirror-view';
import { withoutDeletion } from './typing-marks.js';

const isComment = (mark: Mark) => mark.type.name === 'comment_highlight';

// The comment marks on the text between two positions of one text block.
function commentMarksIn(state: EditorState, from: number, to: number): Mark[] {
  const type = state.schema.marks.comment_highlight;
  if (!type) return [];
  const found: Mark[] = [];
  state.doc.nodesBetween(from, to, (node) => {
    for (const mark of node.marks) {
      if (mark.type === type && !mark.isInSet(found)) found.push(mark);
    }
    return !node.isInline;
  });
  return found;
}

/**
 * The change that types `text` in place of the text between two positions, taking the marks
 * across it without a suggested deletion and keeping the comment anchors it was in, or null when
 * the ordinary change does that already. Marks with an anchor stay stored after it, so what the
 * writer types on at the caret is part of the same replacement until the caret moves.
 */
function typeOver(
  state: EditorState,
  range: { readonly from: number; readonly to: number },
  text: string,
): Transaction | null {
  const { from, to } = range;
  if (!text) return null;
  if (from === to) return typeOn(state, from, text);
  const $from = state.doc.resolve(from);
  const $to = state.doc.resolve(to);
  if (!$from.sameParent($to)) return null;
  const across = state.storedMarks ?? $from.marksAcross($to) ?? [];
  const kept = withoutDeletion(across);
  const lost = commentMarksIn(state, from, to).filter((mark) => !mark.isInSet(kept));
  const marks = lost.reduce((set, mark) => mark.addToSet(set), kept);
  const anchored = marks.some(isComment);
  if (marks === across && !anchored) return null;
  const tr = state.tr.setStoredMarks(marks).insertText(text, from, to);
  return anchored ? tr.setStoredMarks(marks) : tr;
}

// Text typed on at the caret after a replacement that kept an anchor (`typeOver`), which takes it
// too; null for any other caret, whose stored marks hold no anchor.
function typeOn(state: EditorState, at: number, text: string): Transaction | null {
  const marks = state.storedMarks;
  if (!marks?.some(isComment)) return null;
  return state.tr.insertText(text, at).setStoredMarks(marks);
}

type TextInput = Parameters<NonNullable<EditorProps['handleTextInput']>>;

/**
 * Types text over a selection keeping its comment anchors and leaving out a suggested deletion;
 * false leaves the typing to others.
 */
export function keepCommentsTyped([view, from, to, text]: TextInput): boolean {
  const typed = typeOver(view.state, { from, to }, text);
  if (typed) view.dispatch(typed);
  return Boolean(typed);
}
