// A guard checks each reading of a room's content against the schema (DOCE-COLLAB-7.2). A replay
// keeps every node a change leaves alone, so a reading is checked where the change made new nodes
// only: a node found valid stays valid, as nodes cannot change, and every node whose content
// changed is new, its whole content checked.

import { type AttributeSpec, type Attrs, Mark, type Node } from 'prosemirror-model';

const valid = new WeakSet<Node>();

// Attributes as `Node.check` reads them: each one the type defines, with a value its validator
// takes, which creating a node or mark of the type with them runs.
function checkAttrs(
  {
    spec,
    name,
  }: { spec: { attrs?: Readonly<Record<string, AttributeSpec>> | undefined }; name: string },
  attrs: Attrs,
  create: () => void,
): void {
  for (const attr of Object.keys(attrs))
    if (!spec.attrs || !(attr in spec.attrs))
      throw new RangeError(`Unsupported attribute ${attr} on ${name}.`);
  create();
}

// A node's own attributes and marks, as `Node.check` reads them.
function checkOwn(node: Node): void {
  if (!node.isText) checkAttrs(node.type, node.attrs, () => node.type.create(node.attrs));
  let marks = Mark.none;
  for (const mark of node.marks) {
    checkAttrs(mark.type, mark.attrs, () => mark.type.create(mark.attrs));
    marks = mark.addToSet(marks);
  }
  if (!Mark.sameSet(marks, node.marks))
    throw new RangeError(`Invalid collection of marks for node ${node.type.name}.`);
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
