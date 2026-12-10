// Element ids two honest changes leave on two blocks (DOCE-COLLAB-4.11): a writer's undo bringing
// back a block whose text another writer's change had copied on, under the same id, or two copies
// of one block made at once. Every client that receives such a change finds the same blocks and
// gives the later one an id made from its shared item, the same on every client, so clients
// repairing at once write one value and the room keeps unique ids.

import { ContentType, Item, iterateStructsByIdSet, type Transaction, Type } from '@y/y';
import { isString } from '../utils/value-guards.js';
import { isVisible, isWithin, parentOf, unitsOf } from './shared-units.js';

const ID = 'dataId';

// Blocks whose content the editor renders and identifies as it renders it, and settles between
// writers itself (DOCE-TEMPLATES-9.1): their content's ids are not repaired here.
const GENERATED_CONTAINERS = new Set(['script_block', 'dynamic_template']);

// The child types a type holds that everyone sees, in order.
const childTypes = (type: Type): Type[] =>
  unitsOf(type)
    .filter(isVisible)
    .flatMap(({ item }) => (item.content instanceof ContentType ? [item.content.type] : []));

// Whether a change can have given a block an id another holds: it inserted a block or set an id.
function mayRepeat(transaction: Transaction, root: Type): boolean {
  // A room transaction can change several fields together. Only this field can trigger its scan.
  for (const [type, keys] of transaction.changed)
    if (type instanceof Type && keys.has(ID) && isWithin(type, root)) return true;
  let inserted = false;
  iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    if (inserted || !(struct instanceof Item) || !(struct.content instanceof ContentType)) return;
    const parent = parentOf(struct);
    inserted = parent !== null && isWithin(parent, root);
  });
  return inserted;
}

// An element id made from a shared item's id: eight hexadecimal digits of its FNV-1a hash.
function idOfItem(item: Item): string {
  let hash = 0x81_1c_9d_c5;
  for (const char of `${String(item.id.client)}:${String(item.id.clock)}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

// The cells of a table row that share a column with another, which two writers wrote into one
// empty read cell at once leave: the table's reading gives their blocks their ids
// (DOCE-TABLES-1.8), so they are not repaired here.
function doubledCells(row: Type): Set<Type> {
  if (String(row.name) !== 'table_row') return new Set();
  const byColumn = new Map<unknown, Type[]>();
  for (const cell of childTypes(row)) {
    const column: unknown = cell.getAttr('column');
    byColumn.set(column, [...(byColumn.get(column) ?? []), cell]);
  }
  return new Set([...byColumn.values()].filter((cells) => cells.length > 1).flat());
}

/**
 * The blocks a change left with an id an earlier block holds, in document order, with the id each
 * takes; none when the change inserted no block and set no id. A flowing block's id is on its
 * marker.
 */
export function repeatedIdRepairs(
  transaction: Transaction,
  root: Type,
): { type: Type; id: string }[] {
  if (!mayRepeat(transaction, root)) return [];
  const seen = new Set<string>();
  const repairs: { type: Type; id: string }[] = [];
  const walk = (type: Type) => {
    const id: unknown = type.getAttr(ID);
    if (isString(id) && seen.has(id) && type._item) {
      const fresh = idOfItem(type._item);
      repairs.push({ type, id: fresh });
      seen.add(fresh);
    } else if (isString(id)) seen.add(id);
    if (GENERATED_CONTAINERS.has(String(type.name))) return;
    const doubled = doubledCells(type);
    for (const child of childTypes(type)) if (!doubled.has(child)) walk(child);
  };
  walk(root);
  return repairs;
}
