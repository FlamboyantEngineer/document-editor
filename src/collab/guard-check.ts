// A guard checks each reading of a room's content against the schema (DOCE-COLLAB-7.2). A replay
// keeps every node a change leaves alone, so a reading is checked where the change made new nodes
// only: a node found valid stays valid, as nodes cannot change.

import type { Node } from 'prosemirror-model';

const valid = new WeakSet<Node>();

// A node's own attributes and marks, as `Node.check` reads them, on a node of its type and
// attributes that holds only the content its type needs.
function checkOwn(node: Node): void {
  if (node.isText || node.content.size === 0) return node.check();
  const shell = node.type.createAndFill(node.attrs, null, node.marks);
  // A type that cannot fill its content alone is checked whole.
  if (shell) shell.check();
  else node.check();
}

/** Throws as `Node.check` does where a reading breaks the schema; reads only nodes not seen valid. */
export function checkReading(node: Node): void {
  if (valid.has(node)) return;
  if (!node.type.validContent(node.content))
    throw new RangeError(`Invalid content for node ${node.type.name}.`);
  node.content.forEach(checkReading);
  checkOwn(node);
  valid.add(node);
}
