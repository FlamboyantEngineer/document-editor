// A change of a flow from the shared document, replayed as ProseMirror steps (DOCE-COLLAB-6.10).
// A change inside textblocks and embedded blocks, that inserts, deletes or changes no marker or
// block, is replayed inside each block it touches. Any other change, a split, a join, a change of
// type or nesting, reads the flow again and replaces the blocks that differ, with a step whose map
// keeps every unit of text in place, so carets and the reader's held steps follow text that moved.

import type { Type } from '@y/y';
import {
  $deleteOp,
  $deltaAny,
  $insertOp,
  $modifyOp,
  $retainOp,
  $textOp,
  clone as cloneDelta,
  create as createDelta,
  type DeltaAny,
  type DeltaBuilderAny,
  type RetainOp,
} from 'lib0/delta';
import { type Fragment, type Node, type Schema, Slice } from 'prosemirror-model';
import { isString, requireDefined } from '../utils/value-guards.js';
import { type AnyDelta, flowContentOf, nodeToDelta } from './delta.js';
import {
  blockAt,
  bordersInlineNode,
  embeddedAt,
  formatsTextOnly,
  inlineOffset,
  inlineUnits,
  type Placed,
  placedBlocks,
} from './flow-units.js';
import { IN_KEY, MARKER, TYPE_KEY } from './room-layout.js';

type ChildOp = NonNullable<DeltaAny['children']['start']>;

/** What replaying a flow takes from the replay of the tree. */
interface FlowReplay {
  readonly schema: Schema;
  /** The flow container, as the transform holds it before the change. */
  readonly node: Node;
  /** Where its content starts in the transform's document. */
  readonly start: number;
  /** Its shared type after the change, when the replay has it. */
  readonly shared?: Type | undefined;
  /** Replays a change of inline content on the textblock at `at`. */
  inline(at: number, change: AnyDelta): void;
  /** Replays a change on the embedded block at `at`, whose shared type is `shared`. */
  block(at: number, change: AnyDelta, shared: Type | undefined): void;
  /** Replaces a range with content, each unit of text the two share kept in place. */
  replace(range: { from: number; to: number }, slice: Slice): void;
  /** Where the placements of the containers a replay leaves are kept, and how it reads them. */
  readonly kept?: KeptPlacements | undefined;
}

/**
 * The blocks of each flow container a replay leaves, kept for the container node, so the next
 * change of the flow is replayed without placing every block again: a change inside its blocks
 * leaves the flow's markers and embedded blocks as they were, and moves the blocks after it by
 * what it added. Only a reader that replays every change of the shared flow, as a room's write
 * guard does, may keep them: a writer's own changes would leave them behind.
 */
export type FlowPlacements = WeakMap<Node, { readonly start: number; readonly blocks: Placed[] }>;

/** A replay's kept placements, the container it leaves and the node at a place after it. */
interface KeptPlacements {
  readonly placements: FlowPlacements;
  container(): Node;
  nodeAt(pos: number): Node | null;
}

// The blocks after a change inside some of them: each touched block's node and units read again,
// and every block after it moved by what it grew; null where a touched block is not where it was.
function movedBlocks(
  blocks: readonly Placed[],
  touched: ReadonlySet<Placed>,
  kept: KeptPlacements,
) {
  let size = 0;
  let units = 0;
  const moved: Placed[] = [];
  for (const block of blocks) {
    const pos = block.pos + size;
    const start = block.start + units;
    if (!touched.has(block)) {
      moved.push(size === 0 && units === 0 ? block : { ...block, pos, start });
      continue;
    }
    const node = kept.nodeAt(pos);
    if (node?.type !== block.node.type) return null;
    const own = node.isTextblock ? Number(block.marker) + inlineUnits(node) : block.units;
    moved.push({ ...block, node, pos, start, units: own });
    size += node.nodeSize - block.node.nodeSize;
    units += own - block.units;
  }
  return moved;
}

const isStructural = (inserted: readonly unknown[], schema: Schema): boolean =>
  inserted.some((child) => {
    if (isString(child)) return false;
    const name = $deltaAny.check(child) ? String(child.name) : '';
    return name === MARKER || schema.nodes[name]?.isInline !== true;
  });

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
  if ($retainOp.check(op)) return touchRetain(op, unit, at);
  if ($deleteOp.check(op)) {
    const block = blockAt(at.blocks, unit, false);
    const inside = block?.node.isTextblock && inlineOffset(block, unit) >= 0;
    if (!block || !inside || unit + op.delete > block.start + block.units) return null;
    at.touch(block, unit, op);
    return op.delete;
  }
  if ($insertOp.check(op) || $textOp.check(op)) return touchInsert(op, unit, at);
  if (!$modifyOp.check(op)) return null;
  // A change of an inline node, whose mark Yjs may leave out of it, is read from the flow too, and
  // so is a change of the wrappers or type an embedded block names, which moves it.
  const block = blockAt(at.blocks, unit, false);
  if (!block || block.node.isTextblock || changesShape(op.value as AnyDelta)) return null;
  at.touch(block, unit, op);
  return 1;
}

// Whether a change of a block's own attributes names other wrappers or another type for it.
function changesShape(value: AnyDelta): boolean {
  for (const op of value.attrs) if (op.key === IN_KEY || op.key === TYPE_KEY) return true;
  return false;
}

function touchRetain(op: RetainOp, unit: number, at: TouchAt): number | null {
  if (!op.format) return op.retain;
  if (!formatsTextOnly(at.blocks, { unit, count: op.retain })) return null;
  // Yjs may leave out the inline node a format reaches next to the range it reports.
  const bordered = (from: number, step: number) => bordersInlineNode(at.blocks, from, step);
  if (bordered(unit - 1, -1) || bordered(unit + op.retain, 1)) return null;
  splitRetain(at.blocks, { unit, count: op.retain, op, touch: at.touch });
  return op.retain;
}

function touchInsert(op: ChildOp, unit: number, at: TouchAt): number | null {
  if ($insertOp.check(op) && isStructural(op.insert as unknown[], at.schema)) return null;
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
  const format = 'format' in op ? (op.format ?? undefined) : undefined;
  let unit = at.unit;
  const end = at.unit + at.count;
  while (unit < end) {
    const block = requireDefined(blockAt(blocks, unit, false), 'blockAt(blocks, unit, false)');
    const from = inlineOffset(block, unit) < 0 ? unit + 1 : unit;
    const to = Math.min(end, block.start + block.units);
    if (to > from) {
      const part = requireDefined(
        createDelta()
          .retain(to - from, format)
          .done().children.start,
        'createDelta() .retain(to - from, format) .done().children...',
      );
      at.touch(block, from, part);
    }
    unit = to;
  }
}

// One block's ops as a change of its own content, or of the embedded block's.
function blockChange({ block, ops }: Touch): AnyDelta {
  if (!block.node.isTextblock) {
    const [{ op } = { op: null }] = ops;
    return op && $modifyOp.check(op) ? op.value : createDelta().done();
  }
  const change = createDelta();
  let at = block.start + Number(block.marker);
  for (const { unit, op } of ops) {
    if (unit > at) change.retain(unit - at);
    at = unit;
    if ($retainOp.check(op)) {
      change.retain(op.retain, op.format ?? undefined);
      at += op.retain;
    } else if ($deleteOp.check(op)) {
      change.delete(op.delete);
      at += op.delete;
    } else if ($textOp.check(op)) change.insert(op.insert, op.format ?? undefined);
    else if ($insertOp.check(op)) change.insert(op.insert, op.format ?? undefined);
    else if ($modifyOp.check(op)) {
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
  const id = isString(node.attrs['dataId']) ? node.attrs['dataId'] : null;
  if (shared) {
    const value = shared.toDelta({ deep: true });
    return flowContentOf(schema, value, { type: node.type, id, shared: () => shared });
  }
  const next = cloneDelta(nodeToDelta(node)) as DeltaBuilderAny;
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
  const { kept } = replay;
  const known = kept?.placements.get(replay.node);
  const blocks =
    known?.start === replay.start ? known.blocks : placedBlocks(replay, { ...replay, change });
  const touches = blocks && touchesOf(change, { blocks, schema: replay.schema });
  // Content with no marker before it takes its id from its first unit, so it is read again.
  if (!touches || touches.some(({ block }) => block.node.isTextblock && !block.marker)) {
    kept?.placements.delete(replay.node);
    replaceChanged(replay, change);
    return;
  }
  // From the last block back, so the positions of the blocks before stay where they were.
  touches.sort((a, b) => b.block.pos - a.block.pos);
  for (const touched of touches) {
    const at = touched.block.pos;
    if (touched.block.node.isTextblock) replay.inline(at, blockChange(touched));
    else replay.block(at, blockChange(touched), embeddedAt(replay.shared, change, touched.block));
  }
  if (!kept || !blocks) return;
  const moved = movedBlocks(blocks, new Set(touches.map(({ block }) => block)), kept);
  if (moved) kept.placements.set(kept.container(), { start: replay.start, blocks: moved });
}
