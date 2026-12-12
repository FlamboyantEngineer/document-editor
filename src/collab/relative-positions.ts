// Document positions as Yjs relative positions, and back. A relative position names a character or
// child of a shared type, so it stays on the same text while other people edit; each editor turns
// it back into a position in its own document. In the shared document, block content is a type's
// children and inline content its characters, where every inline node other than text counts one.

import {
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromJSON,
  createRelativePositionFromTypeIndex,
  Doc,
  getPathTo,
  relativePositionToJSON,
  Type,
} from '@y/y';
import type { Node } from 'prosemirror-model';
import { type Fields, isFields, isNumber } from '../utils/value-guards.js';
import {
  flowChildAt,
  type FlowIndex,
  flowIndexOf,
  flowPositionOf,
  inlineChildAround,
  unitsBefore,
} from './flow-positions.js';
import { sharedOrder, translate } from './placement-positions.js';
import { isFlowContainer } from './room-layout.js';

type TypeIndex = FlowIndex & { readonly type: Type };

// The child of a node at an index in its shared type, with the offset it starts at in the node;
// null when the index names text, or nothing.
function childAtTypeIndex(parent: Node, index: number): { child: number; offset: number } | null {
  let at = 0;
  let offset = 0;
  for (let child = 0; child < parent.childCount && at <= index; child += 1) {
    const node = parent.child(child);
    if (at === index) return node.isText ? null : { child, offset };
    at += parent.inlineContent && node.isText ? node.nodeSize : 1;
    offset += node.nodeSize;
  }
  return null;
}

// Where a position stands in a node with children as types: the child it falls inside, to go on
// in, or an index between children.
function treeStep(at: { node: Node; start: number }, pos: number) {
  let childPos = at.start;
  for (let index = 0; index < at.node.childCount; index += 1) {
    const child = at.node.child(index);
    if (childPos >= pos) return { index };
    if (pos < childPos + child.nodeSize) return { index, into: child, start: childPos + 1 };
    childPos += child.nodeSize;
  }
  return { index: at.node.childCount };
}

// The node a walk goes down into, the shared value that holds it and where its content starts.
interface Descent {
  readonly node: Node;
  readonly shared: unknown;
  readonly start: number;
}

// A document position as a shared type and an index in it.
function toFlowTypeIndex(root: Type, doc: Node, pos: number): TypeIndex | null {
  let [node, type, start] = [doc, root, 0];
  for (;;) {
    let next: Descent;
    if (node.inlineContent) {
      const inline = inlineChildAround(node, { start, unit: 0 }, pos);
      if (!inline) return { type, index: unitsBefore(node, pos - start), assoc: 0 };
      next = { node: inline.node, shared: type.get(inline.index), start: inline.start };
    } else if (isFlowContainer(node.type)) {
      const found = flowIndexOf({ node, start, shared: type }, pos);
      if (!found || !('into' in found)) return found && { type, ...found };
      const { into } = found;
      next = { node: into.node, shared: type.get(into.index), start: into.start };
    } else {
      const step = treeStep({ node, start }, pos);
      if (!step.into) return { type, index: step.index, assoc: 0 };
      next = { node: step.into, shared: type.get(step.index), start: step.start };
    }
    if (!(next.shared instanceof Type)) return null;
    [node, type, start] = [next.node, next.shared, next.start];
  }
}

// Whether a shared type is `root` or inside it.
function isUnder(root: Type, type: Type): boolean {
  let ancestor: Type | null = type;
  while (ancestor && ancestor !== root) ancestor = ancestor.parent;
  return ancestor !== null;
}

// The node a shared type holds, with where its content starts.
function flowNodeOf(root: Type, doc: Node, type: Type) {
  if (!isUnder(root, type)) return null;
  const path = type === root ? [] : (getPathTo(root, type) as unknown[]);
  let [node, shared, start] = [doc, root, 0];
  for (const step of path) {
    if (!isNumber(step)) return null;
    if (isFlowContainer(node.type)) {
      const child = flowChildAt({ node, start, shared }, step);
      if (!child) return null;
      [node, start] = [child.node, child.start];
    } else {
      const found = childAtTypeIndex(node, step);
      if (!found) return null;
      [node, start] = [node.child(found.child), start + found.offset + 1];
    }
    const child: unknown = shared.get(step);
    if (!(child instanceof Type)) return null;
    shared = child;
  }
  return { node, start };
}

// A shared type and an index in it as a position in the document.
export function toFlowPosition(root: Type, doc: Node, at: TypeIndex): number | null {
  const raw = sharedOrder(root, doc);
  const pos = physicalPosition(root, raw, at);
  return pos === null ? null : translate(raw, doc)(pos);
}

function physicalPosition(root: Type, doc: Node, at: TypeIndex): number | null {
  const found = flowNodeOf(root, doc, at.type);
  if (!found) return null;
  const { node, start } = found;
  if (isFlowContainer(node.type)) return flowPositionOf({ node, start, shared: at.type }, at);
  let pos = start;
  let remaining = at.index;
  for (let child = 0; child < node.childCount && remaining > 0; child += 1) {
    const inline = node.child(child);
    const take = node.inlineContent && inline.isText ? Math.min(inline.nodeSize, remaining) : 1;
    remaining -= take;
    pos += node.inlineContent && inline.isText ? take : inline.nodeSize;
  }
  return pos;
}

/** A room's shared content type. */
interface SharedRoot {
  readonly type: Type;
}

/**
 * A position in `doc`, the document the shared type holds, as a relative position in JSON; null
 * when the type does not hold the document's structure there.
 */
export function toRelativeJSON({ type: root }: SharedRoot, doc: Node, pos: number): Fields | null {
  const raw = sharedOrder(root, doc);
  const at = translate(doc, raw)(pos);
  if (at === null) return null;
  const found = toFlowTypeIndex(root, raw, at);
  if (!found) return null;
  const { type, index } = found;
  const assoc = 'assoc' in found ? found.assoc : 0;
  const json: unknown = relativePositionToJSON(
    createRelativePositionFromTypeIndex(type, index, assoc),
  );
  return isFields(json) ? json : null;
}

/**
 * A relative position in JSON as a position in `doc`, the document the shared type holds; null
 * when it names nothing in it, such as text no longer there or a value that is no relative position.
 */
export function fromRelativeJSON(
  { type: root }: SharedRoot,
  doc: Node,
  json: Fields | null | undefined,
): number | null {
  if (!json) return null;
  if (!(root.doc instanceof Doc)) return null;
  const ydoc = root.doc;
  let absolute: ReturnType<typeof createAbsolutePositionFromRelativePosition>;
  try {
    absolute = createAbsolutePositionFromRelativePosition(
      createRelativePositionFromJSON(json),
      ydoc,
    );
  } catch {
    return null;
  }
  if (!absolute || !(absolute.type instanceof Type)) return null;
  const at = { type: absolute.type, index: absolute.index };
  const pos = toFlowPosition(root, doc, { ...at, assoc: absolute.assoc });
  return pos === null || pos > doc.content.size ? null : pos;
}
