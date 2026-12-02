// The blocks of a change in the order a pending join reads them (DOCE-COLLAB-6.6), and which blocks
// are one element.

import type { Node } from 'prosemirror-model';

const idOf = (node: Node): unknown => node.attrs.dataId ?? null;

/** Whether two blocks are one element: of one type, with one element id. */
export const isSameElement = (a: Node, b: Node): boolean =>
  a.type === b.type && idOf(a) !== null && idOf(a) === idOf(b);

const splitOf = (node: Node, kind: string): unknown =>
  node.attrs.suggestionSplitKind === kind ? node.attrs.suggestionSplitId : undefined;

// How many blocks right before a join's copy are, struck by that join, the blocks that stood right
// after its copy before the change, in their order.
function takenBefore(order: readonly Node[], at: number, after: readonly Node[]): number {
  const split = splitOf(order[at] as Node, 'insertion');
  const struck = (node: Node | undefined) => node && splitOf(node, 'deletion') === split;
  for (let taken = Math.min(at, after.length); taken > 0; taken -= 1) {
    const run = order.slice(at - taken, at);
    if (run.every((node, index) => struck(node) && isSameElement(after[index] as Node, node)))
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
    const copy = order[at] as Node;
    if (splitOf(copy, 'insertion') === undefined) continue;
    const was = gone.findIndex((node) => isSameElement(node, copy));
    const taken = was < 0 ? 0 : takenBefore(order, at, gone.slice(was + 1));
    if (taken > 0) order.splice(at - taken, taken + 1, copy, ...order.slice(at - taken, at));
  }
  return order;
}
