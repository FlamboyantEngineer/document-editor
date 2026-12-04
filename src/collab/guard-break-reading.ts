// How a suggestion reads across the blocks it spans, for the room guard's anchors check: a
// suggested paragraph break added or taken back is the one change of its blocks another writer may
// make without the right to change their suggestions (DOCE-COLLAB-7.2).
import type { Node } from 'prosemirror-model';
import { breakOf } from '../engine/suggested-breaks.js';
import type { Suggestion } from '../engine/suggestion-decisions.js';
import { isString } from '../utils/value-guards.js';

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

// The suggested break of each block of a document that holds one, by the block's element id.
const breaksRead = new WeakMap<Node, Map<string, string>>();
function breaksById(content: Node): Map<string, string> {
  let breaks = breaksRead.get(content);
  if (breaks) return breaks;
  breaks = new Map();
  const found = breaks;
  content.descendants((node) => {
    const id = breakOf(node)?.id;
    if (id && isString(node.attrs.dataId)) found.set(node.attrs.dataId, id);
    return !node.isTextblock;
  });
  breaksRead.set(content, found);
  return found;
}

// Whether a block's suggested break differs from the one its block in `other` holds: a break one
// reading holds that the other does not, as a split added or a join suggested on a block that both
// readings hold (DOCE-SUGGESTIONS-1.4).
function breakDiffers(content: Node, node: Node, other: Node): boolean {
  const own = breakOf(node)?.id;
  if (own && !holdsBreak(other, own)) return true;
  const theirs = breaksById(other).get(String(node.attrs.dataId));
  return theirs !== undefined && theirs !== own && !holdsBreak(content, theirs);
}

/**
 * A suggestion's text with a line feed before each block that starts in it, left out only before a
 * block whose suggested break `other` does not hold, or that holds a break there `content` does
 * not: a break added or taken back is the one difference two readings may show, so a join or split
 * without a record still counts.
 */
export function breakReading(content: Node, range: Span, other: Node) {
  let text = '';
  content.nodesBetween(range.from, range.to, (node, pos) => {
    if (!node.isBlock || !(node.isTextblock || node.isLeaf)) return node.isBlock;
    const end = Math.min(range.to, pos + node.nodeSize);
    const piece = textMarked(content, { from: Math.max(range.from, pos), to: end, id: range.id });
    // Read by its own text, a suggestion counts only the blocks holding some of it: a block another
    // writer inserts in it, as a table, is not one of its blocks.
    if (range.id !== undefined && !piece) return false;
    if (pos >= range.from && !breakDiffers(content, node, other)) text += '\n';
    text += piece;
    return false;
  });
  return text;
}

/**
 * The text in a range, or only the text a suggestion's marks cover that no other writer's
 * insertion holds: text another writer types in it takes its marks, as a format change's, and
 * stays theirs (DOCE-COLLAB-7.2).
 */
function textMarked(content: Node, { from, to, id }: Span) {
  if (id === undefined) return content.textBetween(from, to, '', '\ufffc');
  let text = '';
  content.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    if (ownText(node, id))
      text += node.isText ? (node.text ?? '').slice(Math.max(0, from - pos), to - pos) : '\ufffc';
    return false;
  });
  return text;
}

// Whether an inline node is a suggestion's own text: under its marks, in no other insertion.
const ownText = (node: Node, id: string) =>
  node.marks.some((mark) => mark.attrs.dataId === id) &&
  !node.marks.some((mark) => mark.type.name === 'insertion' && mark.attrs.dataId !== id);

// Whether a suggestion whose ends stay put holds the same blocks, a break added or taken back aside:
// a join or split with no record of it inside another writer's suggestion moves neither end.
export const sameBlocks = (
  { before, after }: { before: Node; after: Node },
  held: Suggestion,
  now: Suggestion,
) => breakReading(before, held, after) === breakReading(after, now, before);
