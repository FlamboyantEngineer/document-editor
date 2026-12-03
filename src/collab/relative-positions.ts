// Document positions as Yjs relative positions, and back. A relative position names a character or
// child of a shared type, so it stays on the same text while other people edit; each editor turns
// it back into a position in its own document. In the shared document, block content is a type's
// children and inline content its characters, where every inline node other than text counts one.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import {
  flowChildAt,
  type FlowIndex,
  flowIndexOf,
  flowPositionOf,
  inlineChildAround,
  unitsBefore,
} from './flow-positions.js';
import { isFlowContainer, ROOM_LAYOUT, type RoomLayout } from './room-layout.js';

type TypeIndex = FlowIndex & { readonly type: Y.Type };

// A document position as a shared type and an index in it, or null when the shared document does
// not hold the document's structure there, such as before the binding has filled it.
// The index in a shared type of a node's child: in inline content, text counts a character each.
function typeIndexOf(parent: Node, childIndex: number): number {
  if (!parent.inlineContent) return childIndex;
  let index = 0;
  for (let child = 0; child < childIndex; child += 1) {
    const node = parent.child(child);
    index += node.isText ? node.nodeSize : 1;
  }
  return index;
}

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

function toTypeIndex(root: Y.Type, doc: Node, pos: number): { type: Y.Type; index: number } | null {
  const $pos = doc.resolve(pos);
  let type = root;
  for (let depth = 0; depth < $pos.depth; depth += 1) {
    const child: unknown = type.get(typeIndexOf($pos.node(depth), $pos.index(depth)));
    if (!(child instanceof Y.Type)) return null;
    type = child;
  }
  const parent = $pos.parent;
  if (!parent.inlineContent) return { type, index: $pos.index() };
  let index = 0;
  let offset = 0;
  const target = $pos.parentOffset;
  for (let child = 0; child < parent.childCount && offset < target; child += 1) {
    const node = parent.child(child);
    const take = node.isText ? Math.min(node.nodeSize, target - offset) : 1;
    index += take;
    offset += node.isText ? take : node.nodeSize;
  }
  return { type, index };
}

// A shared type and an index in it as a position in the document, or null when the document does
// not hold that type.
function toPosition(
  root: Y.Type,
  doc: Node,
  { type, index }: { type: Y.Type; index: number },
): number | null {
  if (!isUnder(root, type)) return null;
  const path = type === root ? [] : (Y.getPathTo(root, type) as unknown[]);
  let node = doc;
  let pos = 0;
  for (const step of path) {
    const found = typeof step === 'number' ? childAtTypeIndex(node, step) : null;
    if (!found) return null;
    pos += found.offset;
    node = node.child(found.child);
    pos += 1;
  }
  let at = pos;
  let remaining = index;
  for (let child = 0; child < node.childCount && remaining > 0; child += 1) {
    const inline = node.child(child);
    const take = node.inlineContent && inline.isText ? Math.min(inline.nodeSize, remaining) : 1;
    remaining -= take;
    at += node.inlineContent && inline.isText ? take : inline.nodeSize;
  }
  return at;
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

// A document position on the flowing layout as a shared type and an index in it.
function toFlowTypeIndex(root: Y.Type, doc: Node, pos: number): TypeIndex | null {
  let [node, type, start] = [doc, root, 0];
  for (;;) {
    let next: { node: Node; shared: unknown; start: number };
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
    if (!(next.shared instanceof Y.Type)) return null;
    [node, type, start] = [next.node, next.shared, next.start];
  }
}

// Whether a shared type is `root` or inside it.
function isUnder(root: Y.Type, type: Y.Type): boolean {
  let ancestor: Y.Type | null = type;
  while (ancestor && ancestor !== root) ancestor = ancestor.parent as Y.Type | null;
  return ancestor !== null;
}

// The node a shared type on the flowing layout holds, with where its content starts.
function flowNodeOf(root: Y.Type, doc: Node, type: Y.Type) {
  if (!isUnder(root, type)) return null;
  const path = type === root ? [] : (Y.getPathTo(root, type) as unknown[]);
  let [node, shared, start] = [doc, root, 0];
  for (const step of path) {
    if (typeof step !== 'number') return null;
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
    if (!(child instanceof Y.Type)) return null;
    shared = child;
  }
  return { node, start };
}

// A shared type and an index in it on the flowing layout as a position in the document.
export function toFlowPosition(root: Y.Type, doc: Node, at: TypeIndex): number | null {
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

/** A room's shared content type, on the room's layout or the one given. */
interface SharedRoot {
  readonly type: Y.Type;
  readonly layout?: RoomLayout | undefined;
}

/**
 * A position in `doc`, the document the shared type holds, as a relative position in JSON; null
 * when the type does not hold the document's structure there.
 */
export function toRelativeJSON(
  { type: root, layout = ROOM_LAYOUT }: SharedRoot,
  doc: Node,
  pos: number,
): unknown {
  const found = layout === 'flow' ? toFlowTypeIndex(root, doc, pos) : toTypeIndex(root, doc, pos);
  if (!found) return null;
  const { type, index } = found;
  const assoc = 'assoc' in found ? found.assoc : 0;
  return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(type, index, assoc));
}

/**
 * A relative position in JSON as a position in `doc`, the document the shared type holds; null
 * when it names nothing in it, such as text no longer there or a value that is no relative position.
 */
export function fromRelativeJSON(
  { type: root, layout = ROOM_LAYOUT }: SharedRoot,
  doc: Node,
  json: unknown,
): number | null {
  if (typeof json !== 'object' || json === null) return null;
  const ydoc = root.doc;
  if (!ydoc) return null;
  let absolute: ReturnType<typeof Y.createAbsolutePositionFromRelativePosition>;
  try {
    absolute = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromJSON(json),
      ydoc,
    );
  } catch {
    return null;
  }
  if (!absolute) return null;
  const at = { type: absolute.type as unknown as Y.Type, index: absolute.index };
  const pos =
    layout === 'flow'
      ? toFlowPosition(root, doc, { ...at, assoc: absolute.assoc })
      : toPosition(root, doc, at);
  return pos === null || pos > doc.content.size ? null : pos;
}
