// A change of a flow from the shared document, replayed as ProseMirror steps (DOCE-COLLAB-6.10).
// A change inside textblocks and embedded blocks, that inserts, deletes or changes no marker or
// block, is replayed inside each block it touches. Any other change, a split, a join, a change of
// type or nesting, reads the flow again and replaces the blocks that differ, with a step whose map
// keeps every unit of text in place, so carets and the reader's held steps follow text that moved.

import type * as Y from '@y/y';
import * as delta from 'lib0/delta';
import { type Fragment, type Node, type Schema, Slice } from 'prosemirror-model';
import { type AnyDelta, flowContentOf, nodeToDelta } from './delta.js';
import { isWrapper, MARKER } from './room-layout.js';

type ChildOp = NonNullable<delta.DeltaAny['children']['start']>;

/** What replaying a flow takes from the replay of the tree. */
interface FlowReplay {
  readonly schema: Schema;
  /** The flow container, as the transform holds it before the change. */
  readonly node: Node;
  /** Where its content starts in the transform's document. */
  readonly start: number;
  /** Its shared type after the change, when the replay has it. */
  readonly shared?: Y.Type | undefined;
  /** Replays a change of inline content on the textblock at `at`. */
  inline(at: number, change: AnyDelta): void;
  /** Replays a change on the embedded block at `at`, whose shared type is `shared`. */
  block(at: number, change: AnyDelta, shared: Y.Type | undefined): void;
  /** Replaces a range with content, each unit of text the two share kept in place. */
  replace(range: { from: number; to: number }, slice: Slice): void;
}

// A block of the flow with where it starts in the document and in the flow, and its units.
interface Placed {
  readonly node: Node;
  readonly pos: number;
  readonly start: number;
  readonly units: number;
}

function inlineUnits(node: Node): number {
  let units = 0;
  node.content.forEach((child) => {
    units += child.isText ? (child.text ?? '').length : 1;
  });
  return units;
}

function placedBlocks(content: Fragment, at: { pos: number; start: number }, into: Placed[]) {
  let { pos, start } = at;
  content.forEach((child) => {
    if (isWrapper(child.type)) {
      start = placedBlocks(child.content, { pos: pos + 1, start }, into);
    } else {
      const units = child.isTextblock ? 1 + inlineUnits(child) : 1;
      into.push({ node: child, pos, start, units });
      start += units;
    }
    pos += child.nodeSize;
  });
  return start;
}

// The block holding unit `unit` (for an insertion, the block it ends, so text typed at a block's
// end goes into it), by binary search; null past the flow.
function blockAt(blocks: readonly Placed[], unit: number, inserting: boolean): Placed | null {
  let low = 0;
  let high = blocks.length - 1;
  let found: Placed | null = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const block = blocks[middle] as Placed;
    const starts = inserting ? block.start < unit : block.start <= unit;
    if (starts) {
      found = block;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

const isStructural = (inserted: readonly unknown[], schema: Schema): boolean =>
  inserted.some((child) => {
    if (typeof child === 'string') return false;
    const name = String((child as AnyDelta).name);
    return name === MARKER || schema.nodes[name]?.isInline !== true;
  });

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

// A touched block and the ops of the change inside it, at their units in the flow.
interface Touch {
  readonly block: Placed;
  readonly ops: { unit: number; op: ChildOp }[];
}

type TouchAt = {
  blocks: readonly Placed[];
  schema: Schema;
  touch: (block: Placed, unit: number, op: ChildOp) => void;
};

// How many units of the flow an op passes, after giving its part to the block it touches; null
// when it changes the flow's structure, or a mark on an inline node, which Yjs may report wrongly
// and which is read from the flow instead.
function touchOp(op: ChildOp, unit: number, at: TouchAt): number | null {
  if (delta.$retainOp.check(op)) return touchRetain(op, unit, at);
  if (delta.$deleteOp.check(op)) {
    const block = blockAt(at.blocks, unit, false);
    const inside = block?.node.isTextblock && unit > block.start;
    if (!block || !inside || unit + op.delete > block.start + block.units) return null;
    at.touch(block, unit, op);
    return op.delete;
  }
  if (delta.$insertOp.check(op) || delta.$textOp.check(op)) return touchInsert(op, unit, at);
  if (!delta.$modifyOp.check(op)) return null;
  const block = blockAt(at.blocks, unit, false);
  // An inline node's change is read from the flow too: Yjs may leave out a mark given to it at the
  // same time as an attribute.
  if (!block || block.node.isTextblock) return null;
  at.touch(block, unit, op);
  return 1;
}

function touchRetain(op: delta.RetainOp, unit: number, at: TouchAt): number | null {
  if (!op.format) return op.retain;
  if (!formatsTextOnly(at.blocks, { unit, count: op.retain })) return null;
  splitRetain(at.blocks, { unit, count: op.retain, op, touch: at.touch });
  return op.retain;
}

function touchInsert(op: ChildOp, unit: number, at: TouchAt): number | null {
  if (delta.$insertOp.check(op) && isStructural(op.insert as unknown[], at.schema)) return null;
  const block = blockAt(at.blocks, unit, true);
  if (!block?.node.isTextblock) return null;
  at.touch(block, unit, op);
  return 0;
}

// The change split by the blocks it touches, or null when it changes the flow's structure.
function touchesOf(change: AnyDelta, at: { blocks: readonly Placed[]; schema: Schema }) {
  const touches = new Map<Placed, Touch>();
  const touch = (block: Placed, unit: number, op: ChildOp) => {
    const found = touches.get(block) ?? { block, ops: [] };
    found.ops.push({ unit, op });
    touches.set(block, found);
  };
  let unit = 0;
  for (let op = change.children.start; op !== null; op = op.next) {
    const passed = touchOp(op, unit, { ...at, touch });
    if (passed === null) return null;
    unit += passed;
  }
  return [...touches.values()];
}

// Whether a format over units of the flow formats only characters: a marker or an embedded block
// takes no format, and an inline node's mark is read from the flow.
function formatsTextOnly(
  blocks: readonly Placed[],
  { unit, count }: { unit: number; count: number },
) {
  for (let at = unit; at < unit + count; at += 1) {
    const block = blockAt(blocks, at, false);
    if (!block) return false;
    if (at === block.start) continue;
    if (!isTextUnit(block.node, at - block.start - 1)) return false;
  }
  return true;
}

// A format over several blocks, as one retain per block, leaving out their markers.
function splitRetain(
  blocks: readonly Placed[],
  at: {
    unit: number;
    count: number;
    op: ChildOp;
    touch: (block: Placed, unit: number, op: ChildOp) => void;
  },
): void {
  const { op } = at;
  const format = (op as { format?: Record<string, unknown> | null }).format ?? undefined;
  let unit = at.unit;
  const end = at.unit + at.count;
  while (unit < end) {
    const block = blockAt(blocks, unit, false) as Placed;
    const from = unit === block.start ? unit + 1 : unit;
    const to = Math.min(end, block.start + block.units);
    if (to > from) {
      const part = delta
        .create()
        .retain(to - from, format)
        .done().children.start as ChildOp;
      at.touch(block, from, part);
    }
    unit = to;
  }
}

// One block's ops as a change of its own content, or of the embedded block's.
function blockChange({ block, ops }: Touch): AnyDelta {
  if (!block.node.isTextblock) {
    const [{ op } = { op: null }] = ops;
    return (op as { value: AnyDelta } | null)?.value ?? delta.create().done();
  }
  const change = delta.create();
  let at = block.start + 1;
  for (const { unit, op } of ops) {
    if (unit > at) change.retain(unit - at);
    at = unit;
    if (delta.$retainOp.check(op)) {
      change.retain(op.retain, op.format ?? undefined);
      at += op.retain;
    } else if (delta.$deleteOp.check(op)) {
      change.delete(op.delete);
      at += op.delete;
    } else if (delta.$textOp.check(op)) change.insert(op.insert, op.format ?? undefined);
    else if (delta.$insertOp.check(op)) change.insert(op.insert as never, op.format ?? undefined);
    else if (delta.$modifyOp.check(op)) {
      change.modify(op.value);
      at += 1;
    }
  }
  return change.done();
}

// The container's content after the change: read from its shared type, or the change applied to
// the flow it held.
function changedContent(replay: FlowReplay, change: AnyDelta): Fragment {
  const { node, schema, shared } = replay;
  const id = typeof node.attrs['dataId'] === 'string' ? (node.attrs['dataId'] as string) : null;
  if (shared) {
    const value = shared.toDelta({ deep: true }) as unknown as AnyDelta;
    return flowContentOf(schema, value, { type: node.type, id, shared: () => shared });
  }
  const next = delta.clone(nodeToDelta(node, 'flow')) as delta.DeltaBuilderAny;
  next.apply(change, { final: true });
  return flowContentOf(schema, next.done(), { type: node.type, id });
}

// Replaces the children that differ between the container's content and the content after the
// change, read whole.
function replaceChanged(replay: FlowReplay, change: AnyDelta): void {
  const before = replay.node.content;
  const after = changedContent(replay, change);
  const same = (a: number, b: number) => before.child(a).eq(after.child(b));
  let start = 0;
  let fromA = 0;
  let fromB = 0;
  while (start < before.childCount && start < after.childCount && same(start, start)) {
    fromA += before.child(start).nodeSize;
    fromB += after.child(start).nodeSize;
    start += 1;
  }
  let endA = before.childCount;
  let endB = after.childCount;
  let toA = before.size;
  let toB = after.size;
  while (endA > start && endB > start && same(endA - 1, endB - 1)) {
    endA -= 1;
    endB -= 1;
    toA -= before.child(endA).nodeSize;
    toB -= after.child(endB).nodeSize;
  }
  if (endA === start && endB === start) return;
  const range = { from: replay.start + fromA, to: replay.start + toA };
  replay.replace(range, new Slice(after.cut(fromB, toB), 0, 0));
}

/** Replays a deep change of a flow container's flow. */
export function replayFlow(replay: FlowReplay, change: AnyDelta): void {
  const blocks: Placed[] = [];
  placedBlocks(replay.node.content, { pos: replay.start, start: 0 }, blocks);
  const touches = touchesOf(change, { blocks, schema: replay.schema });
  if (!touches) {
    replaceChanged(replay, change);
    return;
  }
  // From the last block back, so the positions of the blocks before stay where they were.
  touches.sort((a, b) => b.block.pos - a.block.pos);
  for (const touched of touches) {
    const at = touched.block.pos;
    if (touched.block.node.isTextblock) replay.inline(at, blockChange(touched));
    else {
      const child: unknown = replay.shared?.get(touched.block.start);
      const shared =
        child !== null && typeof child === 'object' && 'toDelta' in child
          ? (child as Y.Type)
          : undefined;
      replay.block(at, blockChange(touched), shared);
    }
  }
}
