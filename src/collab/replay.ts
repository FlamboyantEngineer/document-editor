// A change from the shared document, replayed as ProseMirror steps. Inline content and block
// content are walked op by op, so the steps touch only what changed and positions map through
// them: a change of formatting comes back as mark steps, and text as the insertions and deletions
// its writer made (DOCE-COLLAB-4.13).

import type * as Y from '@y/y';
import * as delta from 'lib0/delta';
import { Fragment, type Node, type Schema, Slice } from 'prosemirror-model';
import { ReplaceStep, type Transform } from 'prosemirror-transform';
import { diffFragments } from '../utils/fragment-diff.js';
import {
  type AnyDelta,
  contentToDelta,
  deltaToFragment,
  deltaToNode,
  isWholeRecordAttr,
  keyedAttrOf,
} from './delta.js';
import { replayFlow } from './flow-replay.js';
import { keptTextStep } from './kept-text.js';
import { insertedContent, positionOfUnit, replayFormat } from './replay-steps.js';
import { isFlowContainer } from './room-layout.js';
import { tablesOf } from './table-diff.js';
import { readTable, replayTable, tablePosition } from './table-replay.js';

type AttrOp = { key: string; value?: unknown };

// Where a replay works: the transform, and the node at `at` (-1 for the document). A strict
// replay, as a guard's, places content exactly as the shared document holds it, and throws where
// the schema refuses it there, rather than fitting it in with nodes of its own. `shared`, when
// given, is the shared type that holds the node after the change.
interface Place {
  readonly tr: Transform;
  readonly schema: Schema;
  readonly at: number;
  readonly strict?: boolean | undefined;
  readonly shared?: Y.Type | undefined;
  /**
   * Whether text a replacement kept keeps its place however much else it changed, for an editor's
   * positions; a room's guard maps none and skips the cost.
   */
  readonly wide?: boolean | undefined;
}

// The shared type of a container's child at `index`, when the container's own is known.
function sharedChild(shared: Y.Type | undefined, index: number): Y.Type | undefined {
  const child: unknown = shared?.get(index);
  return typeof child === 'object' && child !== null && 'toDelta' in child
    ? (child as Y.Type)
    : undefined;
}

// The inline content a change gives a node. Yjs reports a format change on an inline embed, such
// as a footnote marker's suggestion mark, to the other peers as a deletion of the embed or without
// the format, though it holds the change; so where the shared type is known, its content is read.
function changedInline(place: Place, node: Node, change: AnyDelta): Fragment {
  if (place.shared) {
    return deltaToFragment(
      place.schema,
      place.shared.toDelta({ deep: true }) as unknown as AnyDelta,
    );
  }
  const next = delta.clone(contentToDelta(node.content)) as delta.DeltaBuilderAny;
  next.apply(change, { final: true });
  return deltaToFragment(place.schema, next.done());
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

// A position inside inline content moved out of any inline node with content, such as a template
// variable, to its start or end, so the replaced range cuts only text.
function snap(content: Fragment, pos: number, forward: boolean): number {
  let offset = 0;
  for (let index = 0; index < content.childCount; index += 1) {
    const child = content.child(index);
    const end = offset + child.nodeSize;
    if (pos > offset && pos < end) {
      if (child.isText) return pos;
      return forward ? end : offset;
    }
    if (end > pos) break;
    offset = end;
  }
  return pos;
}

// One key of a top node's record attribute set or, without a value, taken away; a record left
// without keys is the attribute's default, null. Entries are rebuilt rather than assigned, so a key
// such as `__proto__` is a key like any other.
function replayKey(tr: Transform, name: { attr: string; key: string }, value: unknown): void {
  const held = Object.entries((tr.doc.attrs[name.attr] as Record<string, unknown> | null) ?? {});
  const entries = held.flatMap(([key, text]) =>
    key !== name.key ? [[key, text] as const] : value === undefined ? [] : [[key, value] as const],
  );
  if (value !== undefined && !held.some(([key]) => key === name.key))
    entries.push([name.key, value]);
  tr.setDocAttribute(name.attr, entries.length > 0 ? Object.fromEntries(entries) : null);
}

function replayAttrs(place: Place, change: AnyDelta): void {
  for (const op of change.attrs as Iterable<AttrOp>) {
    const set = delta.$setAttrOp.check(op);
    // A record held whole is read as nothing (DOCE-COLLAB-6.9), so it is replayed as nothing.
    if (place.at < 0 && isWholeRecordAttr(op.key)) continue;
    const keyed = place.at < 0 ? keyedAttrOf(op.key) : null;
    if (keyed) {
      replayKey(place.tr, keyed, set ? op.value : undefined);
      continue;
    }
    const value = set ? op.value : nodeAt(place).type.spec.attrs?.[op.key]?.default;
    if (place.at < 0) place.tr.setDocAttribute(op.key, value);
    else place.tr.setNodeAttribute(place.at, op.key, value);
  }
}

// Walks an inline change op by op: formatting as mark steps, deletions and insertions where the
// shared text has them. An inline node changed in place is left for the comparison after.
function replayInlineOps(place: Place, change: AnyDelta): void {
  const start = place.at + 1;
  let unit = 0;
  for (let op = change.children.start; op !== null; op = op.next) {
    const node = nodeAt(place);
    const from = start + positionOfUnit(node, unit);
    if (delta.$retainOp.check(op)) {
      unit += op.retain;
      if (op.format !== undefined) {
        replayFormat(place, { from, to: start + positionOfUnit(node, unit) }, op.format);
      }
    } else if (delta.$deleteOp.check(op)) {
      replaceRange(
        place,
        { from, to: start + positionOfUnit(node, unit + op.delete) },
        Slice.empty,
      );
    } else if (delta.$textOp.check(op) || delta.$insertOp.check(op)) {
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
    if (delta.$deleteOp.check(op)) {
      deleted += op.delete;
    } else if (delta.$insertOp.check(op)) {
      inserted.push(...(op.insert as AnyDelta[]).map((child) => deltaToNode(schema, child)));
    } else {
      replace();
      if (delta.$retainOp.check(op)) {
        advance(op.retain);
      } else if (delta.$modifyOp.check(op)) {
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
    const value = shared.toDelta({ deep: true }) as unknown as AnyDelta;
    added.push(deltaToNode(place.schema, value, { shared: () => shared }));
  }
  const slice = new Slice(Fragment.from(added), 0, 0);
  replaceKeepingText(place, { from: run.pos, to }, slice);
}

type ChildOp = delta.DeltaAny['children']['start'];

// The ops of a change of a container's children, as runs of changed children between retains.
function changeRuns(change: AnyDelta) {
  const runs: { retain: number; ops: NonNullable<ChildOp>[] }[] = [{ retain: 0, ops: [] }];
  for (let op = change.children.start; op !== null; op = op.next) {
    if (delta.$retainOp.check(op)) runs.push({ retain: op.retain, ops: [] });
    else (runs.at(-1) as { ops: NonNullable<ChildOp>[] }).ops.push(op);
  }
  return runs;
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
    if (ops.every((op) => delta.$modifyOp.check(op))) {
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
      if (delta.$deleteOp.check(op)) removed += op.delete;
      else if (delta.$insertOp.check(op)) added += (op.insert as unknown[]).length;
      else if (delta.$modifyOp.check(op)) {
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
    },
    change,
  );
}

// A change of a table (DOCE-TABLES-1.8): its cells' content in place, or its rows read again.
function replayTableOf(place: Place, shared: Y.Type, change: AnyDelta): void {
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
  { tr, schema, root }: { tr: Transform; schema: Schema; root: Y.Type },
  ids: readonly string[],
): void {
  const tables = tablesOf(root);
  for (const id of ids) {
    const [shared, at] = [tables(id), tablePosition(tr.doc, id)];
    if (shared && at !== null)
      rereadTable({ tr, schema, at, shared, wide: true }, readTable(schema, shared));
  }
}

/** Replays a deep change of the shared document on `tr`, on the node at `at` (-1: the document). */
export function replayChange(place: Place, change: AnyDelta): void {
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
