// Shapes two honest changes can merge into that the schema refuses: a list item, a list or another
// container left with no content, as when one writer lifts the only paragraph out of an item while
// another moves one into it (DOCE-COLLAB-4.10). Every client that receives the second change finds
// the same empty container in the shared document and deletes it; deletions of the same item
// agree, so two clients repairing at once leave one result. A container whose parent cannot do
// without it is left. The shared document is read rather than the editor's, since the editor fills
// a shape the schema refuses as it replays it.

import * as Y from '@y/y';
import type { NodeType, Schema } from 'prosemirror-model';
import { addEdit, type Edits } from './move-edits.js';
import { isFlowContainer, type RoomLayout } from './room-layout.js';
import { isVisible, parentOf, type SharedUnit, unitsOf } from './shared-units.js';

// The child types a type holds that everyone sees, in order.
function childTypes(type: Y.Type): { unit: SharedUnit; type: Y.Type }[] {
  return unitsOf(type)
    .filter(isVisible)
    .flatMap((unit) =>
      unit.item.content instanceof Y.ContentType ? [{ unit, type: unit.item.content.type }] : [],
    );
}

const nodeTypeOf = (schema: Schema, type: Y.Type): NodeType | undefined =>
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

type Shapes = { readonly schema: Schema; readonly layout: RoomLayout };

// Whether a flow holds this type's blocks, which its reader settles when it holds none.
const isFlow = (shapes: Shapes, nodeType: NodeType): boolean =>
  shapes.layout === 'flow' && isFlowContainer(nodeType);

// Whether a shared type is a container that holds nothing and may not.
function isEmptyRefused(shapes: Shapes, type: Y.Type): boolean {
  const { schema } = shapes;
  const nodeType = nodeTypeOf(schema, type);
  if (!nodeType || nodeType.isTextblock || nodeType.isLeaf || nodeType.inlineContent) return false;
  if (isFlow(shapes, nodeType)) return false;
  return childTypes(type).length === 0 && !allows(nodeType, schema, []);
}

// The deletion that puts right an empty container: of the container itself, or of the nearest
// ancestor whose parent can do without it. A table both writers emptied of rows goes with its
// figure and caption, which cannot stand without it. A flow can do without any of its blocks.
function deletionOf(shapes: Shapes, empty: Y.Type): { parent: Y.Type; index: number } | null {
  const { schema } = shapes;
  for (let at: Y.Type = empty; at._item;) {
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
    if (isFlow(shapes, nodeType) || allows(nodeType, schema, rest)) return { parent, index: place };
    at = parent;
  }
  return null;
}

/** The deletions that put right the empty containers among the types a change touched. */
export function repairEmptyContainers(
  input: { transaction: Y.Transaction; schema: Schema; layout: RoomLayout },
  edits: Edits,
): void {
  const done = new Set<Y.Type>();
  const repair = (empty: Y.Type) => {
    const deletion = deletionOf(input, empty);
    const unit = deletion && unitsOf(deletion.parent).filter(isVisible)[deletion.index];
    const key = unit?.item.content instanceof Y.ContentType ? unit.item.content.type : null;
    if (!deletion || !key || done.has(key)) return;
    done.add(key);
    addEdit(edits, deletion.parent, { kind: 'delete', at: deletion.index });
  };
  for (const changed of input.transaction.changed.keys()) {
    const type = changed as Y.Type;
    if (type._item?.deleted) continue;
    if (isEmptyRefused(input, type)) repair(type);
    for (const child of childTypes(type)) if (isEmptyRefused(input, child.type)) repair(child.type);
  }
}
