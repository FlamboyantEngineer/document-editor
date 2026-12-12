// Whether a node holds a node of a type at any depth, kept by node: nodes do not change, and a
// document typed in is a new node whose other blocks are the nodes they were, so a walk that asks
// before it goes down a block reads only the path to the change, not every row of a long table or
// item of a long list (DOCE-PAGINATION-11.17).

import type { Node as ProseMirrorNode } from 'prosemirror-model';

const holding = new WeakMap<ProseMirrorNode, Map<string, boolean>>();

/** Whether a node holds a node of the type named, below it at any depth. */
export function holdsType(node: ProseMirrorNode, type: string): boolean {
  if (node.isTextblock || node.isLeaf) return false;
  let known = holding.get(node);
  const found = known?.get(type);
  if (found !== undefined) return found;
  let holds = false;
  node.forEach((child) => {
    holds ||= child.type.name === type || holdsType(child, type);
  });
  known ??= new Map();
  known.set(type, holds);
  holding.set(node, known);
  return holds;
}
