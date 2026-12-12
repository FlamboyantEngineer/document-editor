// Shapes two honest changes can merge into that the schema refuses: a list item, a list or another
// container left with no content, as when one writer lifts the only paragraph out of an item while
// another moves one into it (DOCE-COLLAB-4.10). Every client that receives the second change finds
// the same empty container in the shared document and deletes it; deletions of the same item
// agree, so two clients repairing at once leave one result. A container whose parent cannot do
// without it is left. The shared document is read rather than the editor's, since the editor fills
// a shape the schema refuses as it replays it.

import { ContentType, Item, iterateStructsByIdSet, type Transaction, Type } from '@y/y';
import { create as createDelta, type DeltaBuilderAny } from 'lib0/delta';
import type { NodeType, Schema } from 'prosemirror-model';
import { isFlowContainer } from './room-layout.js';
import { isVisible, isWithin, parentOf, type SharedUnit, unitsOf } from './shared-units.js';

// The child types a type holds that everyone sees, in order.
function childTypes(type: Type): { unit: SharedUnit; type: Type }[] {
  return unitsOf(type)
    .filter(isVisible)
    .flatMap((unit) =>
      unit.item.content instanceof ContentType ? [{ unit, type: unit.item.content.type }] : [],
    );
}

const nodeTypeOf = (schema: Schema, type: Type): NodeType | undefined =>
  schema.nodes[String(type.name)];

// Whether a container's children, by name, make content its schema allows.
function allows(nodeType: NodeType, schema: Schema, names: readonly string[]): boolean {
  let match: ReturnType<NodeType['contentMatch']['matchType']> = nodeType.contentMatch;
  for (const name of names) {
    const child = schema.nodes[name];
    match = child && match ? match.matchType(child) : null;
  }
  return !!match?.validEnd;
}

// Whether a table's rows all hold no cell, as when writers deleted its last columns between them:
// the schema takes such rows, but no table command or layout can, so it is as empty as a table
// without rows.
function isCellless(schema: Schema, type: Type): boolean {
  if (nodeTypeOf(schema, type)?.spec.tableRole !== 'table') return false;
  const rows = childTypes(type).filter(
    (child) => nodeTypeOf(schema, child.type)?.spec.tableRole === 'row',
  );
  return rows.length > 0 && rows.every((row) => childTypes(row.type).length === 0);
}

// Whether a shared type is a container that holds nothing and may not.
function isEmptyRefused(schema: Schema, type: Type): boolean {
  const nodeType = nodeTypeOf(schema, type);
  if (!nodeType || nodeType.isTextblock || nodeType.isLeaf || nodeType.inlineContent) return false;
  // A flow holds its blocks, and its reader settles it when it holds none.
  if (isFlowContainer(nodeType)) return false;
  if (isCellless(schema, type)) return true;
  return childTypes(type).length === 0 && !allows(nodeType, schema, []);
}

// The type to check for emptiness when a type changed: a row's table, as a row without cells is
// what the schema takes but its table is not.
function checkedOf(schema: Schema, type: Type): Type {
  if (nodeTypeOf(schema, type)?.spec.tableRole !== 'row' || !type._item) return type;
  return parentOf(type._item) ?? type;
}

// The deletion that puts right an empty container: of the container itself, or of the nearest
// ancestor whose parent can do without it. A table both writers emptied of rows, or of the cells
// of every row, goes with its figure and caption, which cannot stand without it. A flow can do without any of its blocks.
function deletionOf(schema: Schema, empty: Type): { parent: Type; index: number } | null {
  for (let at: Type = empty; at._item;) {
    const parent = parentOf(at._item);
    const nodeType = parent && nodeTypeOf(schema, parent);
    // A cell is left as it is: without it the row would be shorter than the others.
    if (!parent || !nodeType || nodeType.spec.tableRole === 'row') return null;
    const children = childTypes(parent);
    const index = children.findIndex((child) => child.type === at);
    if (index < 0) return null;
    const rest = children
      .filter((_, other) => other !== index)
      .map((child) => String(child.type.name));
    const units = unitsOf(parent).filter(isVisible);
    const place = units.findIndex(({ item }) => item === children[index]?.unit.item);
    if (isFlowContainer(nodeType) || allows(nodeType, schema, rest))
      return { parent, index: place };
    at = parent;
  }
  return null;
}

/** The indexes of the units each shared type deletes. */
type Deletions = Map<Type, Set<number>>;

/** The deletions that put right the empty containers among the types a change touched. */
export function emptyContainerDeletions({
  transaction,
  schema,
  root,
}: {
  transaction: Transaction;
  schema: Schema;
  root: Type;
}): Deletions {
  const deletions: Deletions = new Map();
  const done = new Set<Type>();
  const repair = (empty: Type) => {
    const deletion = deletionOf(schema, empty);
    const unit = deletion && unitsOf(deletion.parent).filter(isVisible)[deletion.index];
    const key = unit?.item.content instanceof ContentType ? unit.item.content.type : null;
    if (!deletion || !key || done.has(key)) return;
    done.add(key);
    const indexes = deletions.get(deletion.parent) ?? new Set<number>();
    deletions.set(deletion.parent, indexes.add(deletion.index));
  };
  const changed = new Set<Type>();
  for (const type of transaction.changed.keys()) {
    if (!(type instanceof Type) || type._item?.deleted || !isWithin(type, root)) continue;
    changed.add(type);
    const checked = checkedOf(schema, type);
    if (isEmptyRefused(schema, checked)) repair(checked);
  }
  // A container the change inserted into one it changed: Yjs lists no type made in the transaction
  // that made it among the changed. Every other child a change empties is changed itself, so a
  // long flow's other blocks are not read.
  iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    if (!(struct instanceof Item) || struct.deleted) return;
    const parent = parentOf(struct);
    if (!(struct.content instanceof ContentType) || !parent || !changed.has(parent)) return;
    if (isEmptyRefused(schema, struct.content.type)) repair(struct.content.type);
  });
  return deletions;
}

/** Makes the deletions, each type's in one change of its content. */
export function deleteUnits(deletions: Deletions): void {
  for (const [type, indexes] of deletions) {
    const change = createDelta() as DeltaBuilderAny;
    let cursor = 0;
    for (const index of [...indexes].sort((a, b) => a - b)) {
      if (index > cursor) change.retain(index - cursor);
      change.delete(1);
      cursor = index + 1;
    }
    type.applyDelta(change.done());
  }
}
