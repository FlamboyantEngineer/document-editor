import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import type { Node } from 'prosemirror-model';
import type { AnyDelta } from './delta.js';
import { flowBlocksOf, unitAt } from './flow.js';
import { indexItems, type ItemIndex } from './guard-items.js';
import { isFlowContainer, isWrapper, ROOM_LAYOUT, type RoomLayout } from './room-layout.js';

interface Segment {
  readonly pm: number;
  readonly y: number;
  readonly isText: boolean;
}

interface Place {
  readonly type: Y.Type;
  readonly start: number;
  readonly end: number;
  readonly size: number;
  readonly ySize: number;
  readonly segments: readonly Segment[];
  readonly parent: Place | null;
  /** A flow's items, indexed once, as a flow holds a whole container's text. */
  readonly items: ItemIndex | null;
}

function lastBefore<T>(
  values: readonly T[],
  target: number,
  valueOf: (value: T) => number,
): T | undefined {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const value = values[mid];
    if (value && valueOf(value) <= target) low = mid + 1;
    else high = mid;
  }
  return values[low - 1];
}

function childrenOf(type: Y.Type): Y.Type[] {
  const children: Y.Type[] = [];
  const value = type.toDelta() as unknown as AnyDelta;
  for (let op = value.children.start; op !== null; op = op.next) {
    if (!delta.$insertOp.check(op)) continue;
    for (const child of op.insert as unknown[]) {
      if (!(child instanceof Y.Type)) throw new Error('Unexpected shared child.');
      children.push(child);
    }
  }
  return children;
}

// A tree place: a node's children are its shared type's, where inline text counts a character each.
function treeSegments(node: Node): { segments: Segment[]; ySize: number } {
  const segments: Segment[] = [];
  let ySize = 0;
  node.forEach((child, offset) => {
    segments.push({ pm: offset, y: ySize, isText: child.isText });
    ySize += child.isText ? child.nodeSize : 1;
  });
  return { segments, ySize };
}

interface Visit {
  readonly node: Node;
  readonly type: Y.Type;
  readonly start: number;
  readonly parent: Place | null;
}

/** A nested node and the shared type that holds it. */
type Nested = Omit<Visit, 'parent'>;

// The nested nodes of a tree place, each with its own shared type.
function treeNested({ node, type, start }: Visit): Nested[] {
  const nested: Nested[] = [];
  let children: Y.Type[] | null = null;
  let next = 0;
  node.forEach((child, offset) => {
    if (child.isText) return;
    children ??= childrenOf(type);
    const shared = children[next++];
    if (!shared) throw new Error('Missing shared child.');
    if (!child.isLeaf) nested.push({ node: child, type: shared, start: start + offset + 1 });
  });
  return nested;
}

// The shared type of the unit at an index of a flow.
function typeAt(flow: Y.Type, index: number): Y.Type {
  const unit = unitAt(flow, index);
  const content = unit?.item.content;
  if (!(content instanceof Y.ContentType)) throw new Error('Missing shared child.');
  return content.type as Y.Type;
}

// A flow place (DOCE-COLLAB-6.10): every block of the container's content, through its wrappers,
// is one block of the flow, a textblock its marker (when it has one) and its inline content. A
// position before or between blocks takes the index of the block after it, and a position after a
// block's content the index after the block.
function flowSegments({ node, type, start }: Visit) {
  const blocks = flowBlocksOf(node.type.schema, type);
  const segments: Segment[] = [];
  const nested: Nested[] = [];
  const ySize = blocks.reduce((size, block) => size + block.length, 0);
  // A flow that holds no block reads as one empty paragraph, all of whose positions are its start.
  if (blocks.length === 0) return { segments: [{ pm: 0, y: 0, isText: false }], ySize, nested };
  let next = 0;
  const walk = (parent: Node, offset: number) => {
    parent.forEach((child, at) => {
      const pm = offset + at;
      if (isWrapper(child.type)) return walk(child, pm + 1);
      const block = blocks[next++];
      if (!block) throw new Error('Missing shared child.');
      segments.push({ pm, y: block.start, isText: false });
      const end = { pm: pm + child.nodeSize, y: block.start + block.length, isText: false };
      if (!child.isTextblock) {
        if (!block.type) throw new Error('Missing shared child.');
        nested.push({ node: child, type: block.type, start: start + pm + 1 });
        segments.push(end);
        return;
      }
      let y = block.start + (block.type ? 1 : 0);
      child.forEach((inline, from) => {
        segments.push({ pm: pm + 1 + from, y, isText: inline.isText });
        if (!inline.isText && !inline.isLeaf)
          nested.push({ node: inline, type: typeAt(type, y), start: start + pm + 2 + from });
        y += inline.isText ? inline.nodeSize : 1;
      });
      segments.push({ pm: end.pm - 1, y, isText: false }, end);
    });
  };
  walk(node, 0);
  if (next !== blocks.length) throw new Error('Unexpected shared child.');
  return { segments, ySize, nested };
}

function buildPlaces(root: Y.Type, doc: Node, layout: RoomLayout) {
  const ordered: Place[] = [];
  const byType = new Map<Y.Type, Place>();
  const visit = (at: Visit) => {
    const flow = layout === 'flow' && isFlowContainer(at.node.type);
    const { segments, ySize, nested } = flow
      ? flowSegments(at)
      : { ...treeSegments(at.node), nested: treeNested(at) };
    const place: Place = {
      type: at.type,
      start: at.start,
      end: at.start + at.node.content.size,
      size: at.node.content.size,
      ySize,
      segments,
      parent: at.parent,
      items: flow ? indexItems(at.type) : null,
    };
    ordered.push(place);
    byType.set(at.type, place);
    for (const child of nested) visit({ ...child, parent: place });
  };
  visit({ node: doc, type: root, start: 0, parent: null });
  return { ordered, byType };
}

type Named = { place: Place | undefined; index: number };

// The index a relative position names, found from a flow's item index when it can be, and from Yjs
// otherwise.
function resolveNamed(doc: Y.Doc, byType: ReadonlyMap<Y.Type, Place>, value: object): Named | null {
  const id = (value as { item?: { client?: unknown; clock?: unknown } }).item;
  if (id && typeof id.client === 'number' && typeof id.clock === 'number') {
    if (doc.store.getClock(id.client) <= id.clock) return null;
    const item = doc.store.getItem(Y.createID(id.client, id.clock));
    const place = item instanceof Y.Item ? byType.get(item.parent as Y.Type) : undefined;
    const assoc = (value as { assoc?: unknown }).assoc;
    const index = place?.items?.indexOf(
      item as Y.Item,
      id.clock - item.id.clock,
      typeof assoc === 'number' ? assoc : 0,
    );
    if (index !== undefined) return { place, index };
  }
  const absolute = Y.createAbsolutePositionFromRelativePosition(
    Y.createRelativePositionFromJSON(value),
    doc,
  );
  return absolute && { place: byType.get(absolute.type as Y.Type), index: absolute.index };
}

/**
 * One snapshot index translates many anchors without walking the whole document for each one. A
 * position sticks to the content after it, or with `assoc` below zero to the content before it.
 * In the flowing layout positions at one block boundary (before a list and before its first
 * paragraph, after a paragraph's text and before the next block) share one index, so an anchor is
 * compared in the shared type's indexes, not turned back into one of those positions.
 */
export function createGuardPositions(root: Y.Type, doc: Node, layout: RoomLayout = ROOM_LAYOUT) {
  const { ordered, byType } = buildPlaces(root, doc, layout);
  const indexAt = (pos: number): { place: Place; index: number } | null => {
    if (!Number.isInteger(pos) || pos < 0 || pos > doc.content.size) return null;
    let place = lastBefore(ordered, pos, (entry) => entry.start);
    while (place && place.end < pos) place = place.parent ?? undefined;
    if (!place) return null;
    const local = pos - place.start;
    const segment = lastBefore(place.segments, local, (entry) => entry.pm);
    const index =
      local === place.size
        ? place.ySize
        : segment
          ? segment.y + (segment.isText ? local - segment.pm : 0)
          : 0;
    return { place, index };
  };
  // The index a relative position names, read once for each position.
  const resolved = new WeakMap<object, Named | null>();
  const named = (value: object) => {
    if (!resolved.has(value)) resolved.set(value, resolveNamed(root.doc as Y.Doc, byType, value));
    return resolved.get(value) ?? null;
  };
  // The place a relative position in JSON names, or null where it names none.
  const placeOf = (value: unknown) => {
    if (!root.doc || typeof value !== 'object' || value === null) return null;
    try {
      return named(value) ?? null;
    } catch {
      return null;
    }
  };
  const toRelativeJSON = (pos: number, assoc = 0): unknown => {
    const found = indexAt(pos);
    if (!found) return null;
    const { place, index } = found;
    if (place.items) return place.items.toRelativeJSON(index, assoc);
    return Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(place.type, index, assoc),
    );
  };
  return {
    toRelativeJSON,
    /** Whether the unit at `pos` lies in a stretch the relative positions `from` and `to` name. */
    isWithin(pos: number, { from, to }: { from: unknown; to: unknown }): boolean {
      const found = indexAt(pos);
      if (!found || !root.doc || [from, to].some((each) => typeof each !== 'object' || !each))
        return false;
      try {
        const [start, end] = [named(from as object), named(to as object)];
        return (
          start?.place === found.place &&
          end?.place === found.place &&
          start.index <= found.index &&
          found.index < end.index
        );
      } catch {
        return false;
      }
    },
    /** The item and offset of the unit at `pos`, as a Yjs id; null past its shared type's units. */
    idAt(pos: number): { client: number; clock: number } | null {
      const relative = toRelativeJSON(pos) as { item?: { client: number; clock: number } };
      return relative?.item ?? null;
    },
    /** Whether a relative position in JSON names a place from that of `from` to that of `to`. */
    isBetween(value: unknown, { from, to }: { from: number; to: number }): boolean {
      const [absolute, start, end] = [placeOf(value), indexAt(from), indexAt(to)];
      return (
        !!absolute &&
        !!start &&
        absolute.place === start.place &&
        start.place === end?.place &&
        absolute.index >= start.index &&
        absolute.index <= end.index
      );
    },
    /** Whether a relative position in JSON names the place of `pos` in the shared content. */
    isAt(value: unknown, pos: number): boolean {
      const [absolute, found] = [placeOf(value), indexAt(pos)];
      return (
        !!absolute && !!found && absolute.place === found.place && absolute.index === found.index
      );
    },
  };
}

/** Positions in a document read against the shared content that holds it. */
export type GuardPositions = ReturnType<typeof createGuardPositions>;
