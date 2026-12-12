// A change from the shared document, replayed as ProseMirror steps. Inline content and block
// content are walked op by op, so the steps touch only what changed and positions map through
// them: a change of formatting comes back as mark steps, and text as the insertions and deletions
// its writer made (DOCE-COLLAB-4.13).

import type { Type } from '@y/y';
import { $deleteOp, $insertOp, $modifyOp, $retainOp, $textOp } from 'lib0/delta';
import { Fragment, type Node, type Schema, Slice } from 'prosemirror-model';
import { ReplaceStep, type Transform } from 'prosemirror-transform';
import { diffFragments } from '../utils/fragment-diff.js';
import { type AnyDelta, childDeltas, deltaToNode, readContent } from './delta.js';
import { diffNodes } from './diff.js';
import { type FlowPlacements, replayFlow } from './flow-replay.js';
import { keptTextStep } from './kept-text.js';
import { changesPlacement, planOf } from './placement-plan.js';
import { movedContent, sharedPlaces } from './placement-positions.js';
import { replayAttrs } from './replay-attrs.js';
import {
  changedInline,
  changeRuns,
  insertedContent,
  positionOfUnit,
  replayFormat,
  sharedChild,
  snap,
} from './replay-steps.js';
import { isFlowContainer } from './room-layout.js';
import type { RoomReadingChange } from './room-reading.js';
import { changedRanges } from './step-ranges.js';
import { tablesOf } from './table-diff.js';
import { readTable, replayTable, tablePosition } from './table-replay.js';

// Where a replay works: the transform, and the node at `at` (-1 for the document). A strict
// replay, as a guard's, places content exactly as the shared document holds it, and throws where
// the schema refuses it there, rather than fitting it in with nodes of its own. `shared`, when
// given, is the shared type that holds the node after the change.
interface Place {
  readonly tr: Transform;
  readonly schema: Schema;
  readonly at: number;
  readonly strict?: boolean | undefined;
  readonly shared?: Type | undefined;
  /**
   * Whether text a replacement kept keeps its place however much else it changed, for an editor's
   * positions; a room's guard maps none and skips the cost.
   */
  readonly wide?: boolean | undefined;
  /** Where a reader that replays every change of the room keeps its flows' placements. */
  readonly placements?: FlowPlacements | undefined;
  /** Whether the replay is on the room's stored order, which the moves are not laid over. */
  readonly storedOrder?: boolean | undefined;
  /** What the change did to the room's visible reading, where the room holds moves. */
  readonly reading?: RoomReadingChange | null | undefined;
}

// Replaces a range with content: exactly, for a strict replay, or fitted to the schema.
function replaceRange(place: Place, range: { from: number; to: number }, slice: Slice): void {
  if (place.strict) place.tr.step(new ReplaceStep(range.from, range.to, slice));
  else place.tr.replace(range.from, range.to, slice);
}

const nodeAt = ({ tr, at }: Place): Node => {
  if (at < 0) return tr.doc;
  const node = tr.doc.nodeAt(at);
  if (!node) throw new Error(`No node at ${String(at)} to replay a change on.`);
  return node;
};

// Walks an inline change op by op: formatting as mark steps, deletions and insertions where the
// shared text has them. An inline node changed in place is left for the comparison after.
function replayInlineOps(place: Place, change: AnyDelta): void {
  const start = place.at + 1;
  let unit = 0;
  for (let op = change.children.start; op !== null; op = op.next) {
    const node = nodeAt(place);
    const from = start + positionOfUnit(node, unit);
    if ($retainOp.check(op)) {
      unit += op.retain;
      if (op.format !== undefined) {
        replayFormat(place, { from, to: start + positionOfUnit(node, unit) }, op.format);
      }
    } else if ($deleteOp.check(op)) {
      replaceRange(
        place,
        { from, to: start + positionOfUnit(node, unit + op.delete) },
        Slice.empty,
      );
    } else if ($textOp.check(op) || $insertOp.check(op)) {
      const { content, units } = insertedContent(place.schema, op);
      replaceRange(place, { from, to: from }, new Slice(content, 0, 0));
      unit += units;
    } else {
      unit += 1;
    }
  }
}

// Replays a change of inline content as the steps its delta names, then puts right what they leave
// unlike the content the change gives the node, as an inline node changed in place, an embed whose
// format Yjs reports as its deletion or marks out of canonical order.
function replayInline(place: Place, node: Node, change: AnyDelta): void {
  const content = changedInline(place, node, change);
  replayInlineOps(place, change);
  const current = nodeAt(place);
  const diff = diffFragments(current.content, content);
  if (!diff) return;
  const from = snap(current.content, diff.start, false);
  const endA = snap(current.content, diff.endA, true);
  const endB = snap(content, diff.endB, true);
  const start = place.at + 1;
  const range = { from: start + from, to: start + endA };
  replaceRange(place, range, new Slice(content.cut(from, endB), 0, 0));
}

// Walks the container's children by index; the container is read again after each change. A run
// of deletions and insertions is replaced at once, so a container is never left empty in between,
// which ProseMirror would fill with content of its own.
function replayBlocks(place: Place, change: AnyDelta): void {
  const { schema } = place;
  let pos = place.at + 1;
  let index = 0;
  let container = nodeAt(place);
  let deleted = 0;
  let inserted: Node[] = [];
  const advance = (count: number) => {
    for (let end = index + count; index < end; index += 1) pos += container.child(index).nodeSize;
  };
  const replace = () => {
    if (deleted === 0 && inserted.length === 0) return;
    let end = pos;
    for (let count = 0; count < deleted; count += 1) end += container.child(index + count).nodeSize;
    replaceRange(place, { from: pos, to: end }, new Slice(Fragment.from(inserted), 0, 0));
    container = nodeAt(place);
    advance(inserted.length);
    deleted = 0;
    inserted = [];
  };
  for (let op = change.children.start; op !== null; op = op.next) {
    if ($deleteOp.check(op)) {
      deleted += op.delete;
    } else if ($insertOp.check(op)) {
      inserted.push(...childDeltas(op.insert).map((child) => deltaToNode(schema, child)));
    } else {
      replace();
      if ($retainOp.check(op)) {
        advance(op.retain);
      } else if ($modifyOp.check(op)) {
        const shared = sharedChild(place.shared, index);
        replayChange({ ...place, at: pos, shared }, op.value as AnyDelta);
        container = nodeAt(place);
        advance(1);
      } else {
        throw new Error('A shared document holds text in block content.');
      }
    }
  }
  replace();
}

// Replaces a run of a container's children, from `index`, by the shared type's children there.
function replaceRun(
  place: Place,
  run: { pos: number; index: number; removed: number; added: number },
): void {
  const container = nodeAt(place);
  let to = run.pos;
  for (let count = 0; count < run.removed; count += 1)
    to += container.child(run.index + count).nodeSize;
  const added: Node[] = [];
  for (let count = 0; count < run.added; count += 1) {
    const shared = sharedChild(place.shared, run.index + count);
    if (!shared) throw new Error('The shared document lost a block it replaced.');
    const value = shared.toDelta({ deep: true });
    added.push(deltaToNode(place.schema, value, { shared: () => shared }));
  }
  const slice = new Slice(Fragment.from(added), 0, 0);
  replaceKeepingText(place, { from: run.pos, to }, slice);
}

// Walks a container's children by runs of changed children. A run of changed children only is
// replayed child by child; a run that deletes or inserts children, which a split, a join or a
// change of a block's type gives, is replaced whole with the shared type's children, its text kept
// in place (DOCE-COLLAB-4.8).
function replayBlocksKeepingText(place: Place, change: AnyDelta): void {
  let pos = place.at + 1;
  let index = 0;
  const advance = (count: number) => {
    const container = nodeAt(place);
    for (let end = index + count; index < end; index += 1) pos += container.child(index).nodeSize;
  };
  for (const { retain, ops } of changeRuns(change)) {
    advance(retain);
    if (ops.every((op) => $modifyOp.check(op))) {
      for (const op of ops) {
        const shared = sharedChild(place.shared, index);
        replayChange({ ...place, at: pos, shared }, op.value as AnyDelta);
        advance(1);
      }
      continue;
    }
    let removed = 0;
    let added = 0;
    for (const op of ops) {
      if ($deleteOp.check(op)) removed += op.delete;
      else if ($insertOp.check(op)) added += (op.insert as unknown[]).length;
      else if ($modifyOp.check(op)) {
        removed += 1;
        added += 1;
      } else throw new Error('A shared document holds text in block content.');
    }
    replaceRun(place, { pos, index, removed, added });
    advance(added);
  }
}

// Replaces a range of a flow container's children, each unit of text the two share kept in place.
function replaceKeepingText(place: Place, range: { from: number; to: number }, slice: Slice) {
  const removed = place.tr.doc.slice(range.from, range.to).content;
  const step = keptTextStep(nodeAt(place), { ...range, removed }, slice, place.wide === true);
  if (step && !place.tr.maybeStep(step).failed) return;
  replaceRange(place, range, slice);
}

// A flow container's change replayed block by block, or its changed blocks read again.
function replayFlowOf(place: Place, node: Node, change: AnyDelta): void {
  replayFlow(
    {
      schema: place.schema,
      node,
      start: place.at + 1,
      shared: place.shared,
      inline: (at, inline) => {
        const block = { ...place, at, shared: undefined };
        replayInline(block, nodeAt(block), inline);
      },
      block: (at, value, shared) => replayChange({ ...place, at, shared }, value),
      replace: (range, slice) => replaceKeepingText(place, range, slice),
      kept: place.placements && {
        placements: place.placements,
        container: () => nodeAt(place),
        nodeAt: (pos) => place.tr.doc.nodeAt(pos),
      },
    },
    change,
  );
}

// A change of a table (DOCE-TABLES-1.8): its cells' content in place, or its rows read again.
function replayTableOf(place: Place, shared: Type, change: AnyDelta): void {
  replayTable(
    {
      schema: place.schema,
      at: place.at,
      shared,
      table: () => nodeAt(place),
      row: (at, value) => replayAttrs({ ...place, at }, value),
      cell: (at, value, cell) => replayChange({ ...place, at, shared: cell }, value),
      reread: (table) => rereadTable(place, table),
    },
    change,
  );
}

// Gives the table at a place the attributes and rows of `table`, the text both hold kept in place.
function rereadTable(place: Place, table: Node): void {
  const held = nodeAt(place);
  for (const [key, value] of Object.entries(table.attrs))
    if (JSON.stringify(held.attrs[key]) !== JSON.stringify(value))
      place.tr.setNodeAttribute(place.at, key, value);
  if (held.content.eq(table.content)) return;
  const range = { from: place.at + 1, to: place.at + held.nodeSize - 1 };
  replaceKeepingText(place, range, new Slice(table.content, 0, 0));
}

/**
 * Reads the tables with the given ids again as the room holds them under `root` (DOCE-TABLES-1.8),
 * after a writer's own change left them otherwise (`misreadTables`).
 */
export function rereadTables(
  { tr, schema, root }: { tr: Transform; schema: Schema; root: Type },
  ids: readonly string[],
): void {
  const tables = tablesOf(root);
  for (const id of ids) {
    const [shared, at] = [tables(id), tablePosition(tr.doc, id)];
    if (shared && at !== null)
      rereadTable({ tr, schema, at, shared, wide: true }, readTable(schema, shared));
  }
}

// Whether the replaying shows the same reading the change starts from: the same shape, which a
// reading that missed a change of the room, or holds one the room does not, would not have.
const isShownAs = (shown: Node, reading: Node) =>
  shown.content.size === reading.content.size &&
  shown.childCount === reading.childCount &&
  shown.children.every((child, i) => child.nodeSize === reading.child(i).nodeSize);

// In a room that holds moves, the change is replayed as what it did to the visible reading: the
// change between the kept readings before and after it, which share every node it left alone, or
// else the difference between what is shown and the room read afresh (DOCE-COLLAB-4.9).
function replayVisible(place: Place, shared: Type, change: AnyDelta): boolean {
  const moves = changesPlacement(change);
  const { reading } = place;
  if (!reading && !moves && !planOf(shared)) return false;
  if (moves) movedContent.add(place.tr);
  const visible = reading && isShownAs(place.tr.doc, reading.before);
  if (visible) {
    // Comparing equal letters cannot tell which one a writer typed. Map the original ranges
    // back to their visible textblocks so the caret and queued edits follow the same letters.
    const { before, after } = reading;
    // The room guard only needs the new document. It maps no positions through the replay.
    const stored = place.wide ? reading.stored : undefined;
    const places =
      stored &&
      sharedPlaces(
        { a: stored.before, b: stored.doc },
        { a: before, b: after },
        { ranges: changedRanges(stored.steps), a: -1, b: -1 },
      );
    replayChange(
      { ...place, shared: undefined, reading: undefined },
      diffNodes(before, after, { places }),
    );
    return true;
  }
  const read = readContent(place.schema, shared);
  if (!read) return false;
  replayChange({ ...place, shared: undefined, reading: undefined }, diffNodes(place.tr.doc, read));
  return true;
}

/** Replays a deep change of the shared document on `tr`, on the node at `at` (-1: the document). */
export function replayChange(place: Place, change: AnyDelta): void {
  const { shared } = place;
  if (place.at < 0 && shared && !place.storedOrder && replayVisible(place, shared, change)) return;
  const held = place.at < 0 ? null : nodeAt(place);
  if (held?.type.spec.tableRole === 'table' && place.shared) {
    replayTableOf(place, place.shared, change);
    return;
  }
  replayAttrs(place, change);
  const node = nodeAt(place);
  if (node.inlineContent) replayInline(place, node, change);
  else if (isFlowContainer(node.type)) replayFlowOf(place, node, change);
  else if (place.shared && !place.strict) replayBlocksKeepingText(place, change);
  else replayBlocks(place, change);
}
