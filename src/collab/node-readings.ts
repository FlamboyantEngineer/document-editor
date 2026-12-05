// Readings of immutable nodes, read once for each node: a change keeps every node it leaves alone,
// and a change's content before is the content after the change before it.

import type { Node } from 'prosemirror-model';
import { requireDefined } from '../utils/value-guards.js';

/** `read`, kept for each node it read. */
export function readOncePerNode<T>(read: (node: Node) => T): (node: Node) => T {
  const known = new WeakMap<Node, T>();
  return (node) => {
    if (known.has(node)) return requireDefined(known.get(node), 'known.get(node)');
    const value = read(node);
    known.set(node, value);
    return value;
  };
}
