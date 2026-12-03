// Element ids two honest changes leave on two blocks (DOCE-COLLAB-4.11): a writer's undo bringing
// back a block whose text another writer's change had copied on, under the same id, or two copies
// of one block made at once. Every client that receives such a change finds the same blocks and
// gives the later one an id made from its shared item, the same on every client, so clients
// repairing at once write one value and the room keeps unique ids.

import * as Y from '@y/y';
import { MARKER } from './room-layout.js';
import { isVisible, unitsOf } from './shared-units.js';

const ID = 'dataId';

// Blocks whose content the editor renders and identifies as it renders it, and settles between
// writers itself (DOCE-TEMPLATES-9.1): their content's ids are not repaired here.
const GENERATED_CONTAINERS = new Set(['script_block', 'dynamic_template']);

// The child types a type holds that everyone sees, in order.
const childTypes = (type: Y.Type): Y.Type[] =>
  unitsOf(type)
    .filter(isVisible)
    .flatMap(({ item }) => (item.content instanceof Y.ContentType ? [item.content.type] : []));

// Whether a change can have given a block an id another holds: it inserted a block or set an id.
function mayRepeat(transaction: Y.Transaction): boolean {
  for (const keys of transaction.changed.values()) if (keys.has(ID)) return true;
  let inserted = false;
  Y.iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    inserted ||= struct instanceof Y.Item && struct.content instanceof Y.ContentType;
  });
  return inserted;
}

// An element id made from a shared item's id: eight hexadecimal digits of its FNV-1a hash.
function idOfItem(item: Y.Item): string {
  let hash = 0x811c9dc5;
  for (const char of `${String(item.id.client)}:${String(item.id.clock)}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

// Whether a block is the twin of the one before it, the same id and the same content: two readers
// each putting back one block at once leave such twins, and the repair that put them back removes
// one (DOCE-SUGGESTIONS-2.10), which a fresh id would keep it from finding.
const isTwin = (type: Y.Type, previous: Y.Type | undefined): boolean =>
  previous !== undefined &&
  previous.getAttr(ID) === type.getAttr(ID) &&
  JSON.stringify(previous.toDelta({ deep: true })) === JSON.stringify(type.toDelta({ deep: true }));

const isMarker = (item: Y.Item | null): boolean =>
  item?.content instanceof Y.ContentType && String(item.content.type.name) === MARKER;

// What one item of content a flow holds says.
function signatureOf(item: Y.Item): string {
  const { content } = item;
  if (content instanceof Y.ContentString) return content.str;
  if (content instanceof Y.ContentType)
    return `\u0001${JSON.stringify(content.type.toDelta({ deep: true }))}`;
  return `\u0003${JSON.stringify(content.getContent())}`;
}

// What a marker's block holds in its flow, up to the next marker: its content, each run with the
// formats the markers since the block's start give it, so a format marker no content follows, or
// one that sets a value already set, changes nothing.
function contentSignature(marker: Y.Item): string {
  let signature = '';
  const formats = new Map<string, string>();
  let written = '';
  for (let item = marker.right; item && !isMarker(item); item = item.right) {
    if (item.deleted) continue;
    const { content } = item;
    if (content instanceof Y.ContentFormat) {
      if (content.value === null) formats.delete(content.key);
      else formats.set(content.key, JSON.stringify(content.value));
      continue;
    }
    const now = JSON.stringify([...formats].sort(([a], [b]) => (a < b ? -1 : 1)));
    if (now !== written) signature += `\u0002${now}`;
    written = now;
    signature += signatureOf(item);
  }
  return signature;
}

const attrsOf = (marker: Y.Item): string =>
  JSON.stringify((marker.content as Y.ContentType).type.getAttrs());

// The marker of the block before a marker's in its flow.
function markerBefore(marker: Y.Item): Y.Item | null {
  let item = marker.left;
  while (item && (item.deleted || !isMarker(item))) item = item.left;
  return item;
}

// Whether a marker's block is the twin of the block before it in its flow: the same id, type,
// attributes and content.
function isFlowTwin(type: Y.Type): boolean {
  const item = type._item;
  const before = item && markerBefore(item);
  if (!item || !before || attrsOf(before) !== attrsOf(item)) return false;
  return contentSignature(before) === contentSignature(item);
}

// The cells of a table row that share a column with another, which two writers wrote into one
// empty read cell at once leave: the table's reading gives their blocks their ids
// (DOCE-TABLES-1.8), so they are not repaired here.
function doubledCells(row: Y.Type): Set<Y.Type> {
  if (String(row.name) !== 'table_row') return new Set();
  const byColumn = new Map<unknown, Y.Type[]>();
  for (const cell of childTypes(row)) {
    const column: unknown = cell.getAttr('column');
    byColumn.set(column, [...(byColumn.get(column) ?? []), cell]);
  }
  return new Set([...byColumn.values()].filter((cells) => cells.length > 1).flat());
}

/**
 * The blocks a change left with an id an earlier block holds, in document order, with the id each
 * takes; none when the change inserted no block and set no id. A flowing block's id is on its marker, and a block is a twin of the one before it in its flow by what each holds up to
 * the next marker.
 */
export function repeatedIdRepairs(
  transaction: Y.Transaction,
  root: Y.Type,
): { type: Y.Type; id: string }[] {
  if (!mayRepeat(transaction)) return [];
  const seen = new Set<string>();
  const repairs: { type: Y.Type; id: string }[] = [];
  const walk = (type: Y.Type, previous?: Y.Type) => {
    const id: unknown = type.getAttr(ID);
    const twin = String(type.name) === MARKER ? isFlowTwin(type) : isTwin(type, previous);
    if (typeof id === 'string' && seen.has(id) && type._item && !twin) {
      const fresh = idOfItem(type._item);
      repairs.push({ type, id: fresh });
      seen.add(fresh);
    } else if (typeof id === 'string') seen.add(id);
    if (GENERATED_CONTAINERS.has(String(type.name))) return;
    let before: Y.Type | undefined;
    const doubled = doubledCells(type);
    for (const child of childTypes(type)) {
      if (doubled.has(child)) continue;
      walk(child, before);
      before = child;
    }
  };
  walk(root);
  return repairs;
}
