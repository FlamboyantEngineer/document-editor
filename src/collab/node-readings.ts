// Readings of immutable nodes, read once for each node: a change keeps every node it leaves alone,
// and a change's content before is the content after the change before it.

import type { Node } from 'prosemirror-model';

/** `read`, kept for each node it read. */
export function readOncePerNode<T extends NonNullable<unknown>>(
  read: (node: Node) => T,
): (node: Node) => T {
  const known = new WeakMap<Node, T>();
  return (node) => {
    const kept = known.get(node);
    if (kept !== undefined) return kept;
    const value = read(node);
    known.set(node, value);
    return value;
  };
}
