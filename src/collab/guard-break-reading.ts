// How a suggestion reads across the blocks it spans, for the room guard's anchors check: a
// suggested paragraph break added or taken back is the one change of its blocks another writer may
// make without the right to change their suggestions (DOCE-COLLAB-7.2).
import type { Node } from 'prosemirror-model';
import { breakOf } from '../engine/suggested-breaks.js';
import type { Suggestion } from '../engine/suggestion-decisions.js';

// A range of a document, with the suggestion whose text alone is read in it, if any.
interface Span {
  readonly from: number;
  readonly to: number;
  readonly id?: string;
}

// Whether a suggested break is still pending in a document.
export function holdsBreak(content: Node, id: string): boolean {
  let found = false;
  content.descendants((node) => {
    found ||= breakOf(node)?.id === id;
    return !found && !node.isTextblock;
  });
  return found;
}

/**
 * A suggestion's text with a line feed before each block that starts in it, left out only before a
 * block holding a suggested break that `other` does not hold: a break added or taken back is the
 * one difference two readings may show, so a join or split without a record still counts.
 */
export function breakReading(content: Node, range: Span, other: Node) {
  let text = '';
  content.nodesBetween(range.from, range.to, (node, pos) => {
    if (!node.isBlock || !(node.isTextblock || node.isLeaf)) return node.isBlock;
    const id = breakOf(node)?.id;
    if (pos >= range.from && (!id || holdsBreak(other, id))) text += '\n';
    const end = Math.min(range.to, pos + node.nodeSize);
    text += textMarked(content, { from: Math.max(range.from, pos), to: end, id: range.id });
    return false;
  });
  return text;
}

// The text in a range, or only the text a suggestion's marks cover.
function textMarked(content: Node, { from, to, id }: Span) {
  if (id === undefined) return content.textBetween(from, to, '', '\ufffc');
  let text = '';
  content.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    if (node.marks.some((mark) => mark.attrs.dataId === id))
      text += node.isText ? (node.text ?? '').slice(Math.max(0, from - pos), to - pos) : '\ufffc';
    return false;
  });
  return text;
}

// Whether a suggestion whose ends stay put holds the same blocks, a break added or taken back aside:
// a join or split with no record of it inside another writer's suggestion moves neither end.
export const sameBlocks = (
  { before, after }: { before: Node; after: Node },
  held: Suggestion,
  now: Suggestion,
) => breakReading(before, held, after) === breakReading(after, now, before);
