// Document positions in a flow container as indexes of its shared flow, and back
// (DOCE-COLLAB-6.10, DOCE-COLLAB-1.5). A flow counts each textblock's marker, each character and
// inline node, and each embedded block as one unit. A position inside a textblock sticks to the
// unit before it, its marker at the block's start, so it stays in its block when another writer
// types at the block's end or splits the block after it; a position between blocks sticks to the
// block after it.

import type * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import { blockAt, inlineOffset, type Placed, placedBlocks } from './flow-units.js';
import { positionOfUnit } from './replay-steps.js';

/** A place in a shared type: its index, and which unit the place sticks to. */
export interface FlowIndex {
  readonly index: number;
  /** -1: the unit before; 0: the unit after. */
  readonly assoc: number;
}

/** Where a flow container starts its content in the document, with its shared flow. */
interface FlowAt {
  readonly node: Node;
  readonly start: number;
  readonly shared: Y.Type;
}

const blocksOf = ({ node, start, shared }: FlowAt): Placed[] | null =>
  placedBlocks({ node, start }, { schema: node.type.schema, shared });

/** The units inline content takes before an offset in it, each inline node one. */
export function unitsBefore(node: Node, offset: number): number {
  let units = 0;
  let at = 0;
  for (let index = 0; index < node.childCount && at < offset; index += 1) {
    const child = node.child(index);
    const take = child.isText ? Math.min(child.nodeSize, offset - at) : 1;
    units += take;
    at += child.isText ? take : child.nodeSize;
  }
  return units;
}

/** A node a flow holds as a type of its own: an embedded block or an inline node with content. */
interface FlowChild {
  readonly node: Node;
  /** Where its content starts in the document. */
  readonly start: number;
  /** Its unit in the flow. */
  readonly index: number;
}

/**
 * The inline node with content that inline content starting at `at.start`, its first unit
 * `at.unit` of its shared type, holds around a position; null when the position is in none.
 */
export function inlineChildAround(
  node: Node,
  at: { start: number; unit: number },
  pos: number,
): FlowChild | null {
  let childPos = at.start;
  let unit = at.unit;
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    if (childPos >= pos) return null;
    if (!child.isText && !child.isLeaf && pos < childPos + child.nodeSize)
      return { node: child, start: childPos + 1, index: unit };
    childPos += child.nodeSize;
    unit += child.isText ? child.nodeSize : 1;
  }
  return null;
}

/**
 * A position in a flow container: an index of its flow, or the child it falls inside, to go on in;
 * null when the shared flow does not hold the container's blocks.
 */
export function flowIndexOf(
  flow: FlowAt,
  pos: number,
): ({ readonly into: FlowChild } | FlowIndex) | null {
  const blocks = blocksOf(flow);
  if (!blocks) return null;
  const after = blocks.find((block) => block.pos + block.node.nodeSize > pos);
  if (!after || after.pos >= pos) {
    const index = after ? after.start : blocks.reduce((sum, block) => sum + block.units, 0);
    return { index, assoc: 0 };
  }
  if (!after.node.isTextblock)
    return { into: { node: after.node, start: after.pos + 1, index: after.start } };
  const at = { start: after.pos + 1, unit: after.start + Number(after.marker) };
  const inline = inlineChildAround(after.node, at, pos);
  if (inline) return { into: inline };
  const offset = unitsBefore(after.node, pos - after.pos - 1);
  return { index: after.start + Number(after.marker) + offset, assoc: -1 };
}

/** The child a flow holds as a type of its own at an index; null when none is there. */
export function flowChildAt(flow: FlowAt, index: number): FlowChild | null {
  const blocks = blocksOf(flow);
  const block = blocks && blockAt(blocks, index, false);
  if (!block) return null;
  if (!block.node.isTextblock)
    return block.start === index ? { node: block.node, start: block.pos + 1, index } : null;
  const offset = inlineOffset(block, index);
  if (offset < 0) return null;
  const pos = block.pos + 1 + positionOfUnit(block.node, offset);
  const child = block.node.nodeAt(pos - block.pos - 1);
  return child && !child.isText && !child.isLeaf ? { node: child, start: pos + 1, index } : null;
}

// The position just after an embedded block, inside the textblock with no marker that follows it.
function afterEmbedded(blocks: readonly Placed[], block: Placed): number {
  const next = blocks[blocks.indexOf(block) + 1];
  const end = block.start + block.units;
  if (next?.node.isTextblock && !next.marker && next.start === end) return next.pos + 1;
  return block.pos + block.node.nodeSize;
}

/** An index of a flow as a position in the document; null when the flow does not fit it. */
export function flowPositionOf(flow: FlowAt, { index, assoc }: FlowIndex): number | null {
  const blocks = blocksOf(flow);
  if (!blocks) return null;
  const block = blockAt(blocks, index, assoc < 0) ?? blocks[0];
  if (!block) return flow.start;
  if (index <= block.start && (assoc >= 0 || !block.node.isTextblock || block.marker))
    return block.pos;
  if (!block.node.isTextblock) return afterEmbedded(blocks, block);
  const offset = Math.min(
    Math.max(0, inlineOffset(block, index)),
    block.units - Number(block.marker),
  );
  return block.pos + 1 + positionOfUnit(block.node, offset);
}
