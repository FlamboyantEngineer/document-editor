// The blocks of a flow container as units of its shared flow (DOCE-COLLAB-6.10): where each block
// starts in the document and in the flow, how many units it takes there, and whether a marker
// starts it. Content with no marker before it, which a writer's join can leave after an embedded
// block until a writer settles it, takes no marker unit, so the blocks after it start one unit
// earlier than the editor's own blocks say.

import type { Type } from '@y/y';
import type { Fragment, Node, Schema } from 'prosemirror-model';
import { requireDefined } from '../utils/value-guards.js';
import { flowBlocksOf } from './flow.js';
import { readOncePerNode } from './node-readings.js';
import { isWrapper, MARKER } from './room-layout.js';

/** A block of the flow with where it starts in the document and in the flow, and its units. */
export interface Placed {
  readonly node: Node;
  readonly pos: number;
  readonly start: number;
  readonly units: number;
  /** Whether a marker starts it: false for content with no marker before it. */
  readonly marker: boolean;
  /** Its shared type, for an embedded block whose flow is known. */
  readonly shared?: Type | undefined;
}

/** How many units of a flow a textblock's inline content takes: a character each, or an inline node. */
export const inlineUnits = readOncePerNode((node: Node): number => {
  let units = 0;
  node.content.forEach((child) => {
    units += child.isText ? (child.text ?? '').length : 1;
  });
  return units;
});

type Shape = {
  readonly marker: boolean;
  /** The shared type of an embedded block, null for a textblock, undefined when unknown. */
  readonly shared: Type | null | undefined;
};

function placeBlocks(
  content: Fragment,
  at: { pos: number; start: number; shapes: () => Shape; misfit: () => void },
  into: Placed[],
): number {
  let { pos, start } = at;
  content.forEach((child) => {
    if (isWrapper(child.type)) {
      start = placeBlocks(child.content, { ...at, pos: pos + 1, start }, into);
    } else {
      const shape = at.shapes();
      const marker = child.isTextblock && shape.marker;
      const units = child.isTextblock ? Number(marker) + inlineUnits(child) : 1;
      const shared = shape.shared ?? undefined;
      if (shape.shared !== undefined && child.isTextblock !== (shape.shared === null)) at.misfit();
      into.push({ node: child, pos, start, units, marker, shared });
      start += units;
    }
    pos += child.nodeSize;
  });
  return start;
}

/**
 * The blocks of a flow container at `start` in the document. With the flow's shared type, which
 * holds the same blocks as the container when the change leaves its structure alone, each block
 * takes its shape from it; null when the two hold a different number of blocks.
 */
export function placedBlocks(
  container: { readonly node: Node; readonly start: number },
  flow: { readonly schema: Schema; readonly shared?: Type | undefined },
): Placed[] | null {
  const shapes: Shape[] | null = flow.shared
    ? flowBlocksOf(flow.schema, flow.shared).map(({ type }) => {
        const marker = type !== null && String(type.name) === MARKER;
        return { marker, shared: type === null || marker ? null : type };
      })
    : null;
  let next = 0;
  let fits = true;
  const blocks: Placed[] = [];
  const shapeAt = (): Shape => shapes?.[next++] ?? { marker: true, shared: undefined };
  const at = { pos: container.start, start: 0, shapes: shapeAt, misfit: () => (fits = false) };
  placeBlocks(container.node.content, at, blocks);
  return fits && (!shapes || shapes.length === blocks.length) ? blocks : null;
}

/**
 * The block holding unit `unit` (for an insertion, the block it ends, so text typed at a block's
 * end goes into it), by binary search; null before the flow.
 */
export function blockAt(
  blocks: readonly Placed[],
  unit: number,
  inserting: boolean,
): Placed | null {
  let low = 0;
  let high = blocks.length - 1;
  let found: Placed | null = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const block = requireDefined(blocks[middle], 'blocks[middle]');
    const starts = inserting ? block.start < unit : block.start <= unit;
    if (starts) {
      found = block;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/** Where unit `unit` falls in a textblock's inline content; -1 for its marker. */
export const inlineOffset = (block: Placed, unit: number): number =>
  unit - block.start - Number(block.marker);

// Whether unit `offset` of a textblock's inline content is a character.
function isTextUnit(node: Node, offset: number): boolean {
  let at = 0;
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    const units = child.isText ? (child.text ?? '').length : 1;
    if (offset < at + units) return child.isText;
    at += units;
  }
  return false;
}

/**
 * Whether a format over units of the flow formats only characters: a marker or an embedded block
 * takes no format, and an inline node's mark is read from the flow.
 */
export function formatsTextOnly(
  blocks: readonly Placed[],
  { unit, count }: { unit: number; count: number },
): boolean {
  for (let at = unit; at < unit + count; at += 1) {
    const block = blockAt(blocks, at, false);
    if (!block) return false;
    const offset = inlineOffset(block, at);
    if (offset < 0) continue;
    if (!block.node.isTextblock || !isTextUnit(block.node, offset)) return false;
  }
  return true;
}

/** Whether the first unit from `unit` on, stepping by `step` past markers, is an inline node. */
export function bordersInlineNode(blocks: readonly Placed[], unit: number, step: number): boolean {
  for (let at = unit; at >= 0; at += step) {
    const block = blockAt(blocks, at, false);
    if (!block?.node.isTextblock || at >= block.start + block.units) return false;
    const offset = inlineOffset(block, at);
    if (offset >= 0) return !isTextUnit(block.node, offset);
  }
  return false;
}
