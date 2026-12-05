// The blocks of a change in the order a pending join reads them (DOCE-COLLAB-6.6), which blocks are
// one element, and which read as one text with a block a join or split changes.

import type { Node } from 'prosemirror-model';
import { isString, requireDefined } from '../utils/value-guards.js';

const idOf = (node: Node): string | null => {
  const id: unknown = node.attrs.dataId;
  return isString(id) ? id : null;
};

/** Whether two blocks are one element: of one type, with one element id. */
export const isSameElement = (a: Node, b: Node): boolean =>
  a.type === b.type && idOf(a) !== null && idOf(a) === idOf(b);

// Whether a block is suggested as `kind` of a split. Split ids are compared as stored: the schema
// does not check them, so any value a writer stored names its split.
const isSplit = (node: Node, kind: string): boolean => node.attrs.suggestionSplitKind === kind;
const sameSplit = (a: Node, b: Node): boolean =>
  a.attrs.suggestionSplitId === b.attrs.suggestionSplitId;

// How many blocks right before a join's copy are, struck by that join, the blocks that stood right
// after its copy before the change, in their order.
function takenBefore(order: readonly Node[], at: number, after: readonly Node[]): number {
  const copy = requireDefined(order[at], 'order[at]');
  const struck = (node: Node | undefined) =>
    node !== undefined && isSplit(node, 'deletion') && sameSplit(node, copy);
  for (let taken = Math.min(at, after.length); taken > 0; taken -= 1) {
    const run = order.slice(at - taken, at);
    if (
      run.every(
        (node, index) =>
          struck(node) && isSameElement(requireDefined(after[index], 'after[index]'), node),
      )
    )
      return taken;
  }
  return 0;
}

/**
 * The blocks after a change, in the order they had before where a pending join took in the blocks
 * after its joined copy: those blocks, struck, move to just before the copy, as the struck blocks
 * of a join stand before it (DOCE-SUGGESTIONS-1.4), so each is read in place as the same element,
 * however long their text.
 */
export function inJoinOrder(gone: readonly Node[], come: readonly Node[]): readonly Node[] {
  const order = [...come];
  for (let at = 0; at < order.length; at += 1) {
    const copy = requireDefined(order[at], 'order[at]');
    if (!isSplit(copy, 'insertion')) continue;
    const was = gone.findIndex((node) => isSameElement(node, copy));
    const taken = was < 0 ? 0 : takenBefore(order, at, gone.slice(was + 1));
    if (taken > 0) order.splice(at - taken, taken + 1, copy, ...order.slice(at - taken, at));
  }
  return order;
}

/**
 * Whether a block's text aligns with other text blocks': a text block whose text takes suggestion
 * marks, unlike an equation's, which is suggested whole.
 */
export function alignsAsText(node: Node): boolean {
  const { deletion } = node.type.schema.marks;
  return node.isTextblock && (!deletion || node.type.allowsMarkType(deletion));
}

/**
 * How many text blocks right after a text block one side holds have no element on the other side,
 * as the blocks a join takes into it, or a split makes of it, along with other changes: read with
 * it as one text, their text is followed from block to block.
 */
export function unpaired(nodes: readonly Node[], at: number, others: readonly Node[]): number {
  if (!alignsAsText(requireDefined(nodes[at], 'nodes[at]'))) return 0;
  let count = 0;
  for (let next = at + 1; next < nodes.length; next += 1) {
    const node = requireDefined(nodes[next], 'nodes[next]');
    if (!alignsAsText(node) || others.some((other) => isSameElement(node, other))) break;
    count += 1;
  }
  return count;
}
