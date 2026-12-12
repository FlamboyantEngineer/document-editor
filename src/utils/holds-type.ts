// Whether a node holds a node of a type at any depth, kept by node: nodes do not change, and a
// document typed in is a new node whose other blocks are the nodes they were, so a walk that asks
// before it goes down a block reads only the path to the change, not every row of a long table or
// item of a long list (DOCE-PAGINATION-11.17).

import type { Node as ProseMirrorNode } from 'prosemirror-model';

// One map for each type asked about, so a node new since the last walk costs no map of its own.
const holding = new Map<string, WeakMap<ProseMirrorNode, boolean>>();

/** Whether a node holds a node of the type named, below it at any depth. */
export function holdsType(node: ProseMirrorNode, type: string): boolean {
  let known = holding.get(type);
  if (!known) {
    known = new WeakMap();
    holding.set(type, known);
  }
  return holdsIn(node, type, known);
}

function holdsIn(
  node: ProseMirrorNode,
  type: string,
  known: WeakMap<ProseMirrorNode, boolean>,
): boolean {
  if (node.isTextblock || node.isLeaf) return false;
  const found = known.get(node);
  if (found !== undefined) return found;
  let holds = false;
  for (let index = 0; index < node.childCount && !holds; index += 1) {
    const child = node.child(index);
    holds = child.type.name === type || holdsIn(child, type, known);
  }
  known.set(node, holds);
  return holds;
}
