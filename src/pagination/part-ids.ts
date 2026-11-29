// A number for each node a key names by identity, such as the part that continues a split
// block's part (DOCE-PAGINATION-3.7): the same while the node lives, another for any other node.

import type { Node as ProseMirrorNode } from 'prosemirror-model';

const ids = new WeakMap<ProseMirrorNode, number>();
let last = 0;

/** The node's number, the same while it lives. */
export function partId(node: ProseMirrorNode): number {
  let id = ids.get(node);
  if (id === undefined) {
    last += 1;
    id = last;
    ids.set(node, id);
  }
  return id;
}
