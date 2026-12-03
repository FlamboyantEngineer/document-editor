// The paragraph breaks inside another writer's suggestion. A proposal's signature reads its text
// without the breaks between its blocks, so another writer's suggested break inside it leaves it
// the same (DOCE-SUGGESTIONS-1.4); a join or split with no record of its own must not ride along
// with such a break. On the tree layout a join or split moves the suggestion's text to another
// shared type, which the guard reads as the suggestion moving (`movedWithSplit`); on the flowing
// layout the suggestion's units stay where they were, so the guard reads its breaks here too.

import type { Node } from 'prosemirror-model';
import { breakOf } from '../engine/suggested-breaks.js';
import { type Suggestion, suggestionOfPart } from '../engine/suggestion-decisions.js';

const REVIEW_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion']);

// The element ids of the blocks a document holds a suggested break on.
function blocksWithBreaks(doc: Node, into: Set<string>): void {
  doc.descendants((node) => {
    const id: unknown = node.attrs.dataId;
    if (breakOf(node) && typeof id === 'string') into.add(id);
    return !node.isTextblock;
  });
}

// Whether an inline node carries a part of a suggestion.
function holdsPart(doc: Node, node: Node, id: string): boolean {
  return node.marks.some((mark) => {
    if (!REVIEW_MARKS.has(mark.type.name)) return false;
    const part: unknown = mark.attrs.dataId;
    return typeof part === 'string' && (suggestionOfPart(doc, part) ?? part) === id;
  });
}

/**
 * A suggestion's text with a line feed before each further block it holds text in, left out
 * before a block that holds a suggested break in either reading: the breaks a change suggests,
 * takes back or decides are the one difference two readings may show.
 */
function brokenText(doc: Node, suggestion: Suggestion, breaks: ReadonlySet<string>): string {
  let text = '';
  let started = false;
  doc.nodesBetween(suggestion.from, suggestion.to, (block) => {
    if (!block.isTextblock) return true;
    let own = '';
    block.forEach((node) => {
      if (holdsPart(doc, node, suggestion.id)) own += node.text ?? '\ufffc';
    });
    if (!own) return false;
    const id: unknown = block.attrs.dataId;
    const broken = breakOf(block) !== null || (typeof id === 'string' && breaks.has(id));
    if (started && !broken) text += '\n';
    text += own;
    started = true;
    return false;
  });
  return text;
}

// Whether a suggestion holds text in more than one block, which only then has breaks inside it.
const spansBlocks = ({ inserted, deleted }: Suggestion) =>
  inserted.includes('\n') || deleted.includes('\n');

/**
 * Whether another writer's suggestion that reads the same without its breaks still breaks its
 * text where it did, but for suggested breaks: a join or split of its blocks with no record of its
 * own changes it as a change of its text does.
 */
export function keepsBreaks(before: Node, after: Node) {
  let breaks: Set<string> | null = null;
  return (held: Suggestion, now: Suggestion): boolean => {
    if (!spansBlocks(held) && !spansBlocks(now)) return true;
    if (!breaks) {
      breaks = new Set();
      blocksWithBreaks(before, breaks);
      blocksWithBreaks(after, breaks);
    }
    return brokenText(before, held, breaks) === brokenText(after, now, breaks);
  };
}
