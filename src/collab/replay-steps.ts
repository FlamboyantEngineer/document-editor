// The pieces of a change of the shared text replayed as its writer's steps (DOCE-COLLAB-4.13): where
// a unit of the shared text falls in a node, a format change as mark steps, and the content an
// insertion brings.

import { Type } from '@y/y';
import {
  $retainOp,
  clone as cloneDelta,
  create as createDelta,
  type DeltaAny,
  type DeltaBuilderAny,
  type InsertOp,
  type TextOp,
} from 'lib0/delta';
import type { Fragment, Mark, MarkType, Node, Schema } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { addMarkInOrder } from '../model/schema/mark-order.js';
import { type Fields, isFields, requireDefined } from '../utils/value-guards.js';
import { type AnyDelta, contentToDelta, deltaToFragment } from './delta.js';

// Where a unit of the shared text falls in a node's inline content, which counts an inline node as
// one unit whatever it holds.
export function positionOfUnit(node: Node, unit: number): number {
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
function markOf(type: MarkType, attrs: Fields | null): Mark | null {
  try {
    return type.create(attrs);
  } catch {
    return null;
  }
}

// The attributes a format key holds after its separator: null where they are not fields, undefined
// where they are not JSON.
function keyAttrs(key: string, separator: number): Fields | null | undefined {
  try {
    const parsed: unknown = JSON.parse(key.slice(separator + KEY_SEPARATOR.length));
    return isFields(parsed) ? parsed : null;
  } catch {
    return undefined;
  }
}

// A format change on a range: each key's mark added, or taken off where its value is null, and
// every mark taken off where the whole format is cleared.
export function replayFormat(
  place: { readonly tr: Transform; readonly schema: Schema },
  range: { from: number; to: number },
  format: Fields | null | undefined,
): void {
  const { tr, schema } = place;
  if (format === null) {
    tr.removeMark(range.from, range.to);
    return;
  }
  for (const [key, value] of Object.entries(format ?? {})) {
    const separator = key.indexOf(KEY_SEPARATOR);
    const type = schema.marks[separator === -1 ? key : key.slice(0, separator)];
    if (!type) continue;
    if (value !== null && value !== undefined) {
      const mark = markOf(type, isFields(value) ? value : null);
      if (mark) addMarkInOrder(tr, range, mark);
    } else if (separator === -1) {
      tr.removeMark(range.from, range.to, type);
    } else {
      const attrs = keyAttrs(key, separator);
      const mark = attrs === undefined ? null : markOf(type, attrs);
      if (mark) tr.removeMark(range.from, range.to, mark);
    }
  }
}

// The content an insertion of the shared text brings, and how many units it holds.
export function insertedContent(schema: Schema, op: TextOp | InsertOp<unknown>) {
  const inserted = createDelta();
  inserted.insert(op.insert, op.format);
  return { content: deltaToFragment(schema, inserted.done()), units: op.insert.length };
}

// A position inside inline content moved out of any inline node with content, such as a template
// variable, to its start or end, so the replaced range cuts only text.
export function snap(content: Fragment, pos: number, forward: boolean): number {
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
export function replayKey<V>(
  tr: Transform,
  name: { attr: string; key: string },
  value: V | undefined,
): void {
  const stored: unknown = tr.doc.attrs[name.attr];
  const held = Object.entries(isFields(stored) ? stored : {});
  const entries = held.flatMap(([key, text]) =>
    key !== name.key ? [[key, text] as const] : value === undefined ? [] : [[key, value] as const],
  );
  if (value !== undefined && !held.some(([key]) => key === name.key))
    entries.push([name.key, value]);
  tr.setDocAttribute(name.attr, entries.length > 0 ? Object.fromEntries(entries) : null);
}

// The shared type of a container's child at `index`, when the container's own is known.
export function sharedChild(shared: Type | undefined, index: number): Type | undefined {
  const child: unknown = shared?.get(index);
  return child instanceof Type ? child : undefined;
}

// The inline content a change gives a node. Yjs reports a format change on an inline embed, such
// as a footnote marker's suggestion mark, to the other peers as a deletion of the embed or without
// the format, though it holds the change; so where the shared type is known, its content is read.
export function changedInline(
  place: { schema: Schema; shared?: Type | undefined },
  node: Node,
  change: AnyDelta,
): Fragment {
  if (place.shared) {
    return deltaToFragment(place.schema, place.shared.toDelta({ deep: true }));
  }
  const next = cloneDelta(contentToDelta(node.content)) as DeltaBuilderAny;
  next.apply(change, { final: true });
  return deltaToFragment(place.schema, next.done());
}

type ChildOp = DeltaAny['children']['start'];

// The ops of a change of a container's children, as runs of changed children between retains.
export function changeRuns(change: AnyDelta) {
  const runs: { retain: number; ops: NonNullable<ChildOp>[] }[] = [{ retain: 0, ops: [] }];
  for (let op = change.children.start; op !== null; op = op.next) {
    if ($retainOp.check(op)) runs.push({ retain: op.retain, ops: [] });
    else requireDefined(runs.at(-1), 'runs.at(-1)').ops.push(op);
  }
  return runs;
}
