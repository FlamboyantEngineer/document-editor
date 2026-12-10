// A writer who may decide suggestions, editing directly, beside another writer's pending insertion
// or deletion (DOCE-SUGGESTIONS-1.15): blocks pasted inside it land after it, so it stays one
// suggestion its writer still recognises, as the room keeps it (DOCE-COLLAB-7.2); and text dragged
// out of it, or out of a format change, which would carry part of it elsewhere, is not moved, and
// the editor says why.

import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { ReplaceStep } from 'prosemirror-transform';
import { refusedChange } from './suggestion-refusal.js';

const SUGGESTED_TEXT: ReadonlySet<string> = new Set(['insertion', 'deletion']);
const SUGGESTED: ReadonlySet<string> = new Set([...SUGGESTED_TEXT, 'format_change']);

// Another writer's suggestion mark among marks, of one of `kinds`: an insertion or a deletion by
// default.
const othersMark = (
  marks: readonly Mark[],
  author: string | null,
  kinds = SUGGESTED_TEXT,
): Mark | undefined =>
  marks.find(
    (mark) => kinds.has(mark.type.name) && (author === null || mark.attrs.dataAuthor !== author),
  );

// The end of the run of another writer's insertion or deletion a caret is inside, with the same
// suggestion on both sides of it; null when it is not inside one.
function othersRunEnd(doc: ProseMirrorNode, pos: number, author: string | null): number | null {
  const $pos = doc.resolve(pos);
  const before = $pos.nodeBefore && othersMark($pos.nodeBefore.marks, author);
  const after = $pos.nodeAfter && othersMark($pos.nodeAfter.marks, author);
  if (!before || !after || !before.eq(after)) return null;
  const { parent } = $pos;
  let end = $pos.start();
  for (let index = 0; index < parent.childCount; index += 1) {
    const child = parent.child(index);
    const next = end + child.nodeSize;
    if (next > pos && !before.isInSet(child.marks)) break;
    end = next;
  }
  return end;
}

// How many blocks a document holds: a paste of text alone leaves it as it was.
function blockCount(doc: ProseMirrorNode): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.isBlock) count += 1;
    return !node.isTextblock;
  });
  return count;
}

// Whether a range of a document holds another writer's insertion, deletion or format change.
function holdsOthersText(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  author: string | null,
) {
  let found = false;
  doc.nodesBetween(from, to, (node) => {
    found ||= node.isInline && othersMark(node.marks, author, SUGGESTED) !== undefined;
    return !found;
  });
  return found;
}

// Whether a drop moves text holding another writer's suggestion.
const dropsOthersText = (tr: Transaction, author: string | null): boolean =>
  tr.steps.some(
    (step, index) =>
      step instanceof ReplaceStep &&
      step.from < step.to &&
      holdsOthersText(tr.docs[index] ?? tr.doc, [step.from, step.to], author),
  );

/**
 * A decider's direct paste or drop as the room keeps other writers' suggestions: blocks pasted at
 * a caret inside another writer's insertion or deletion go after it, and a drop that moves part of
 * one, or of a format change, is refused (`othersMove`); any other change as it is.
 */
export function besideOthersSuggestions(
  tr: Transaction,
  state: EditorState,
  author: string | null,
): Transaction {
  const event: unknown = tr.getMeta('uiEvent');
  if (event === 'drop')
    return dropsOthersText(tr, author) ? refusedChange(state, 'othersMove') : tr;
  if (event !== 'paste' || !tr.docChanged || !state.selection.empty) return tr;
  const { from } = state.selection;
  const end = othersRunEnd(state.doc, from, author);
  if (end === null || blockCount(tr.doc) === blockCount(state.doc)) return tr;
  // What the paste put at the caret, open as far as it joins the text around it.
  const pasted = tr.doc.slice(tr.mapping.map(from, -1), tr.mapping.map(from, 1));
  const moved = state.tr.replace(end, end, pasted);
  const caret = moved.mapping.map(end, 1);
  return moved
    .setSelection(TextSelection.near(moved.doc.resolve(caret), -1))
    .setMeta('uiEvent', 'paste')
    .scrollIntoView();
}
