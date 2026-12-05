import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import type { Node } from 'prosemirror-model';
import { COLUMN_ATTR, columnOfCell } from '../model/table-columns.js';
import { type Fields, isFields, isNumber, requireDefined } from '../utils/value-guards.js';
import { deltaToNode } from './delta.js';
import { flowBlocksOf, unitAt } from './flow.js';
import { indexItems, type ItemIndex } from './guard-items.js';
import { isFlowContainer, isWrapper } from './room-layout.js';
import { readPieces } from './table-read.js';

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
  /**
   * The first position the place holds: past its start for a part of a cell read from two shared
   * cells that starts inside a block (DOCE-TABLES-1.8), whose earlier positions are the place
   * before it's, `previous`.
   */
  readonly own: number;
  readonly previous: Place | null;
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
  const value = type.toDelta();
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
  readonly own?: number;
  /** Whether it goes on from the place visited before it, as a part of one read cell does. */
  readonly continues?: boolean;
  readonly previous?: Place | null;
}

/** A nested node and the shared type that holds it. */
type Nested = Omit<Visit, 'parent' | 'previous'>;

// A table row's cells, each with the shared cell of its column (DOCE-TABLES-1.8): a cell the room
// holds none of has no place, and one read from two or more has a place for each over what it
// reads from it (`readPieces`).
function rowNested({ node, type, start }: Visit): Nested[] | null {
  if (node.type.spec.tableRole !== 'row') return null;
  const byColumn = new Map<unknown, Y.Type[]>();
  for (const cell of childrenOf(type)) {
    const column: unknown = cell.getAttr(COLUMN_ATTR);
    byColumn.set(column, [...(byColumn.get(column) ?? []), cell]);
  }
  const nested: Nested[] = [];
  node.forEach((cell, offset) => {
    const shared = byColumn.get(columnOfCell(cell)) ?? [];
    const at = start + offset + 1;
    const [only] = shared;
    if (only && shared.length === 1) nested.push({ node: cell, type: only, start: at });
    if (shared.length < 2) return;
    const read = shared.map((each) =>
      deltaToNode(cell.type.schema, each.toDelta({ deep: true }), {
        shared: () => each,
      }),
    );
    readPieces(read, at).forEach((piece, index) =>
      nested.push({
        node: cell.type.create(cell.attrs, piece.blocks),
        type: requireDefined(shared[piece.cell], 'the piece cell'),
        start: piece.start,
        own: piece.own,
        continues: index > 0,
      }),
    );
  });
  return nested;
}

// The nested nodes of a tree place, each with its own shared type.
function treeNested(visit: Visit): Nested[] {
  const { node, type, start } = visit;
  const row = rowNested(visit);
  if (row) return row;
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
  return content.type;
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

function buildPlaces(root: Y.Type, doc: Node) {
  const ordered: Place[] = [];
  const byType = new Map<Y.Type, Place>();
  const visit = (at: Visit): Place => {
    const flow = isFlowContainer(at.node.type);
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
      own: at.own ?? at.start,
      previous: at.previous ?? null,
      items: flow ? indexItems(at.type) : null,
    };
    ordered.push(place);
    byType.set(at.type, place);
    let last: Place | null = null;
    for (const child of nested)
      last = visit({ ...child, parent: place, previous: child.continues ? last : null });
    return place;
  };
  visit({ node: doc, type: root, start: 0, parent: null });
  return { ordered, byType };
}

type Named = { place: Place | undefined; index: number };

// The index a relative position names, found from a flow's item index when it can be, and from Yjs
// otherwise.
function resolveNamed(doc: Y.Doc, byType: ReadonlyMap<Y.Type, Place>, value: Fields): Named | null {
  const { item: id, assoc } = value;
  if (isFields(id) && isNumber(id.client) && isNumber(id.clock)) {
    if (doc.store.getClock(id.client) <= id.clock) return null;
    const item = doc.store.getItem(Y.createID(id.client, id.clock));
    if (item instanceof Y.Item && item.parent instanceof Y.Type) {
      const place = byType.get(item.parent);
      const at = isNumber(assoc) ? assoc : 0;
      const index = place?.items?.indexOf(item, id.clock - item.id.clock, at);
      if (place && index !== undefined) return { place, index };
    }
  }
  const absolute = Y.createAbsolutePositionFromRelativePosition(
    Y.createRelativePositionFromJSON(value),
    doc,
  );
  const place = absolute?.type instanceof Y.Type ? byType.get(absolute.type) : undefined;
  return absolute && { place, index: absolute.index };
}

// The place of a position and its index in that place's shared type, or null outside the document.
function placeIndexAt(
  ordered: readonly Place[],
  { pos, assoc, doc }: { pos: number; assoc: number; doc: Node },
): { place: Place; index: number } | null {
  if (!Number.isInteger(pos) || pos < 0 || pos > doc.content.size) return null;
  let place = lastBefore(ordered, pos, (entry) => entry.start);
  // A position before a part's own, or at it sticking to what is before it, is the part's before.
  while (place?.previous && (pos < place.own || (assoc < 0 && pos === place.own)))
    place = place.previous;
  while (place && place.end < pos) place = place.parent ?? undefined;
  if (!place) return null;
  const local = pos - place.start;
  return { place, index: indexIn(place, local) };
}

// The index in a place's shared type of a position `local` from the place's start.
function indexIn(place: Place, local: number): number {
  if (local === place.size) return place.ySize;
  const segment = lastBefore(place.segments, local, (entry) => entry.pm);
  return segment ? segment.y + (segment.isText ? local - segment.pm : 0) : 0;
}

/**
 * One snapshot index translates many anchors without walking the whole document for each one. A
 * position sticks to the content after it, or with `assoc` below zero to the content before it.
 * Positions at one block boundary (before a list and before its first
 * paragraph, after a paragraph's text and before the next block) share one index, so an anchor is
 * compared in the shared type's indexes, not turned back into one of those positions.
 */
export function createGuardPositions(root: Y.Type, doc: Node) {
  const { ordered, byType } = buildPlaces(root, doc);
  const indexAt = (pos: number, assoc = 0) => placeIndexAt(ordered, { pos, assoc, doc });
  // The index a relative position names, read once for each position.
  const resolved = new WeakMap<Fields, Named | null>();
  const named = (value: Fields) => {
    if (!resolved.has(value)) resolved.set(value, resolveNamed(root.doc as Y.Doc, byType, value));
    return resolved.get(value) ?? null;
  };
  // The place a relative position in JSON names, or null where it names none.
  const placeOf = (value: unknown) => {
    if (!root.doc || !isFields(value)) return null;
    try {
      return named(value) ?? null;
    } catch {
      return null;
    }
  };
  const toRelativeJSON = (pos: number, assoc = 0): unknown => {
    const found = indexAt(pos, assoc);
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
      if (!found || !root.doc || !isFields(from) || !isFields(to)) return false;
      try {
        const [start, end] = [named(from), named(to)];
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
      const relative = toRelativeJSON(pos);
      const item = isFields(relative) ? relative.item : undefined;
      return isFields(item) && isNumber(item.client) && isNumber(item.clock)
        ? { client: item.client, clock: item.clock }
        : null;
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
      const assoc = isFields(value) ? value.assoc : undefined;
      const [absolute, found] = [placeOf(value), indexAt(pos, isNumber(assoc) ? assoc : 0)];
      return (
        !!absolute && !!found && absolute.place === found.place && absolute.index === found.index
      );
    },
  };
}

/** Positions in a document read against the shared content that holds it. */
export type GuardPositions = ReturnType<typeof createGuardPositions>;
