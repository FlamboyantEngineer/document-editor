// Where another writer's pending suggestion is held after a direct change (DOCE-SUGGESTIONS-1.15):
// the room holds its start on its first character and its end on its last, or, for a change of
// text formatting alone, on what follows it, which typing there takes (DOCE-COLLAB-7.2). A change
// that leaves it elsewhere, or over other text, as a paste inside it or at the end of a format
// change does, is one the room refuses from a writer who may not decide suggestions.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { listSuggestions, type Suggestion } from './suggestion-decisions.js';

const textOf = (doc: ProseMirrorNode, { from, to }: { from: number; to: number }) =>
  doc.textBetween(from, to, '\n', '￼');

// Whether a suggestion changes text formatting alone, inside one text block, as the room's
// anchors read it: its end then sticks to what follows.
const formatsText = (doc: ProseMirrorNode, suggestion: Suggestion) =>
  suggestion.formatted &&
  !suggestion.inserted &&
  !suggestion.deleted &&
  suggestion.objects.length === 0 &&
  doc.resolve(suggestion.to).parent.inlineContent;

// Whether a suggestion's end is where the change left the place the room holds it: at that place,
// or, for an end that sticks to what follows, before it with nothing but block boundaries between,
// as Enter right after a format change puts; a page break or any other node between is not.
function endHeld(after: ProseMirrorNode, end: number, held: number): boolean {
  if (end === held) return true;
  if (end > held) return false;
  let between = false;
  after.nodesBetween(end, held, (node, pos) => {
    between ||= node.isInline || (pos >= end && pos + node.nodeSize <= held);
    return !between;
  });
  return !between;
}

/**
 * Whether a change leaves another writer's pending suggestion away from where the room holds it,
 * or holding other text than it did.
 */
export function movesOthers(
  tr: Transaction,
  before: ProseMirrorNode,
  author: string | null,
): boolean {
  const now = new Map(listSuggestions(tr.doc).map((each) => [each.id, each]));
  return listSuggestions(before).some((suggestion) => {
    if (author !== null && suggestion.author === author) return false;
    const next = now.get(suggestion.id);
    if (!next) return false;
    if (textOf(before, suggestion) !== textOf(tr.doc, next)) return true;
    const from = tr.mapping.map(suggestion.from, 1);
    const to = tr.mapping.map(suggestion.to, formatsText(before, suggestion) ? 1 : -1);
    return next.from !== from || !endHeld(tr.doc, next.to, to);
  });
}

/**
 * Whether a suggested change puts new blocks holding text right after another writer's pending change
 * of text formatting, as pasting paragraphs at its end does: the room holds the end of the format
 * change on what follows, so it would hold the new text and the break too (DOCE-SUGGESTIONS-1.19).
 * Enter there leaves no text between the two and is kept.
 */
export function breaksOthersFormat(
  tr: Transaction,
  before: ProseMirrorNode,
  author: string | null,
): boolean {
  return listSuggestions(before).some((suggestion) => {
    if ((author !== null && suggestion.author === author) || !formatsText(before, suggestion))
      return false;
    const end = tr.mapping.map(suggestion.to, -1);
    const held = tr.mapping.map(suggestion.to, 1);
    if (tr.doc.resolve(end).parent === tr.doc.resolve(held).parent) return false;
    return !endHeld(tr.doc, end, held);
  });
}
