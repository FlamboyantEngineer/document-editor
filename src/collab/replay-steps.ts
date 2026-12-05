// The pieces of a change of the shared text replayed as its writer's steps (DOCE-COLLAB-4.13): where
// a unit of the shared text falls in a node, a format change as mark steps, and the content an
// insertion brings.

import { create as createDelta, type InsertOp, type TextOp } from 'lib0/delta';
import type { Mark, MarkType, Node, Schema } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { addMarkInOrder } from '../model/schema/mark-order.js';
import { isFields } from '../utils/value-guards.js';
import { deltaToFragment } from './delta.js';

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
function markOf(type: MarkType, attrs: () => unknown): Mark | null {
  const value = attrs();
  try {
    return type.create(isFields(value) ? value : null);
  } catch {
    return null;
  }
}

// A format change on a range: each key's mark added, or taken off where its value is null, and
// every mark taken off where the whole format is cleared.
export function replayFormat(
  place: { readonly tr: Transform; readonly schema: Schema },
  range: { from: number; to: number },
  format: unknown,
): void {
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
export function insertedContent(schema: Schema, op: TextOp | InsertOp<unknown>) {
  const inserted = createDelta();
  inserted.insert(op.insert as never, op.format);
  return { content: deltaToFragment(schema, inserted.done()), units: op.insert.length };
}
