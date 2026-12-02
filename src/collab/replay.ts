// A change from the shared document, replayed as ProseMirror steps. Inline content and block
// content are walked op by op, so the steps touch only what changed and positions map through
// them: a change of formatting comes back as mark steps, and text as the insertions and deletions
// its writer made (DOCE-COLLAB-4.9).

import type * as Y from '@y/y';
import * as delta from 'lib0/delta';
import {
  Fragment,
  type Mark,
  type MarkType,
  type Node,
  type Schema,
  Slice,
} from 'prosemirror-model';
import { ReplaceStep, type Transform } from 'prosemirror-transform';
import { addMarkInOrder } from '../model/schema/mark-order.js';
import { diffFragments } from '../utils/fragment-diff.js';
import {
  type AnyDelta,
  contentToDelta,
  deltaToFragment,
  deltaToNode,
  isWholeRecordAttr,
  keyedAttrOf,
} from './delta.js';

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

// Where a unit of the shared text falls in a node's inline content, which counts an inline node as
// one unit whatever it holds.
function positionOfUnit(node: Node, unit: number): number {
  let [pos, left] = [0, unit];
  for (let index = 0; index < node.childCount && left > 0; index += 1) {
    const child = node.child(index);
    const units = child.isText ? (child.text?.length ?? 0) : 1;
    const passed = Math.min(left, units);
    pos += child.isText ? passed : child.nodeSize;
    left -= passed;
  }
  return pos;
}

const KEY_SEPARATOR = '--';

// A mark of a format key's type, or null where the shared text's attributes do not make one; the
// comparison after the walk puts such a run right.
function markOf(type: MarkType, attrs: () => unknown): Mark | null {
  try {
    return type.create(attrs() as Record<string, unknown>);
  } catch {
    return null;
  }
}

// A format change on a range: each key's mark added, or taken off where its value is null, and
// every mark taken off where the whole format is cleared.
function replayFormat(place: Place, range: { from: number; to: number }, format: unknown): void {
  const { tr, schema } = place;
  if (format === null) {
    tr.removeMark(range.from, range.to);
    return;
  }
  for (const [key, value] of Object.entries(format as Record<string, unknown>)) {
    const separator = key.indexOf(KEY_SEPARATOR);
    const type = schema.marks[separator === -1 ? key : key.slice(0, separator)];
    if (!type) continue;
    if (value !== null && value !== undefined) {
      const mark = markOf(type, () => value);
      if (mark) addMarkInOrder(tr, range, mark);
    } else if (separator === -1) {
      tr.removeMark(range.from, range.to, type);
    } else {
      const mark = markOf(type, () => JSON.parse(key.slice(separator + KEY_SEPARATOR.length)));
      if (mark) tr.removeMark(range.from, range.to, mark);
    }
  }
}

// The content an insertion of the shared text brings, and how many units it holds.
function insertedContent(schema: Schema, op: delta.TextOp | delta.InsertOp<unknown>) {
  const inserted = delta.create();
  inserted.insert(op.insert as never, op.format);
  return { content: deltaToFragment(schema, inserted.done()), units: op.insert.length };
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

/** Replays a deep change of the shared document on `tr`, on the node at `at` (-1: the document). */
export function replayChange(place: Place, change: AnyDelta): void {
  replayAttrs(place, change);
  const node = nodeAt(place);
  if (node.inlineContent) replayInline(place, node, change);
  else replayBlocks(place, change);
}
