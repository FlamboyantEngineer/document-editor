// A change of a node's attributes from the shared document, replayed as attribute steps: the top
// node's, a block's, and a table's columns record key by key (DOCE-TABLES-1.8).

import { $setAttrOp } from 'lib0/delta';
import type { Node, Schema } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { COLUMNS_ATTR, columnsOf, withColumnChanges } from '../model/table-columns.js';
import { isString } from '../utils/value-guards.js';
import { type AnyDelta, isWholeRecordAttr, keyedAttrOf } from './delta.js';
import { checkPlacementVersion, placementKey } from './placement-plan.js';
import { replayKey } from './replay-steps.js';
import { HEADER_KEY, readRoomType, roomNameOf } from './room-layout.js';

/** Where attributes are replayed: the transform, and the node at `at` (-1 for the document). */
export interface AttrsPlace {
  readonly tr: Transform;
  readonly schema: Schema;
  readonly at: number;
}

type AttrOp = AnyDelta['attrs'] extends Iterable<infer Op> ? Op : never;

const nodeOf = ({ tr, at }: AttrsPlace): Node => {
  const node = tr.doc.nodeAt(at);
  if (!node) throw new Error(`No node at ${String(at)} to replay a change on.`);
  return node;
};

// A cell's header flag set or taken away (DOCE-TABLES-1.8): the cell becomes a header cell or a
// plain one.
function replayHeader(place: AttrsPlace, header: boolean): void {
  const node = nodeOf(place);
  const type = readRoomType(place.schema, roomNameOf(node.type), header);
  if (type && type !== node.type) place.tr.setNodeMarkup(place.at, type, node.attrs);
}

// The top node's attribute: a placement record is no attribute of the document (DOCE-COLLAB-4.9),
// a record held whole is read as nothing (DOCE-COLLAB-6.9), so both are replayed as nothing.
function replayRootAttr(tr: Transform, op: AttrOp): void {
  const key = String(op.key);
  checkPlacementVersion(key);
  if (placementKey(key) || isWholeRecordAttr(key)) return;
  const keyed = keyedAttrOf(key);
  if (keyed) replayKey(tr, keyed, $setAttrOp.check(op) ? op.value : undefined);
  else
    tr.setDocAttribute(
      key,
      $setAttrOp.check(op) ? op.value : tr.doc.type.spec.attrs?.[key]?.default,
    );
}

// A table's `columns` record changed key by key, as a change read between two readings of the
// room gives it: the record the keys leave, ordered as a table reads it.
function replayColumnKeys(place: AttrsPlace, changes: Readonly<Record<string, string | null>>) {
  if (Object.keys(changes).length === 0) return;
  const columns = withColumnChanges(columnsOf(nodeOf(place)), changes);
  place.tr.setNodeAttribute(place.at, COLUMNS_ATTR, columns);
}

/** Replays the attribute changes of `change` on the node at the place. */
export function replayAttrs(place: AttrsPlace, change: AnyDelta): void {
  if (place.at < 0) {
    for (const op of change.attrs) replayRootAttr(place.tr, op);
    return;
  }
  const columns: Record<string, string | null> = {};
  for (const op of change.attrs) {
    const key = String(op.key);
    const set = $setAttrOp.check(op);
    if (keyedAttrOf(key)?.attr === COLUMNS_ATTR) {
      columns[key.slice(COLUMNS_ATTR.length + 1)] = set && isString(op.value) ? op.value : null;
    } else if (key === HEADER_KEY) {
      replayHeader(place, set && op.value === true);
    } else {
      const reset: unknown = nodeOf(place).type.spec.attrs?.[key]?.default;
      place.tr.setNodeAttribute(place.at, key, set ? op.value : reset);
    }
  }
  replayColumnKeys(place, columns);
}
