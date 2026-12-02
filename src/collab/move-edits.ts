// The edits a repair of a move makes (DOCE-COLLAB-4.9), each at a unit's index in the content of
// the shared type it changes, and the places units of the content after a change stand at.

import type * as Y from '@y/y';
import * as delta from 'lib0/delta';
import { Fragment, type Node } from 'prosemirror-model';
import { contentToDelta } from './delta.js';
import {
  inlineUnitsOf,
  isVisible,
  nodeAtPath,
  pathOf,
  type SharedUnit,
  unitIdOf,
  unitsOf,
} from './shared-units.js';

type Edit =
  | { readonly kind: 'insert'; readonly at: number; readonly nodes: readonly Node[] }
  | { readonly kind: 'delete'; readonly at: number }
  | { readonly kind: 'format'; readonly at: number; readonly format: Record<string, unknown> };

/** The edits of a repair, by the type they change. */
export type Edits = Map<Y.Type, Edit[]>;

export function addEdit(edits: Edits, type: Y.Type, edit: Edit): void {
  const list = edits.get(type);
  if (list) list.push(edit);
  else edits.set(type, [edit]);
}

/** Where units of the content after a change stand: their index in their type, and their node. */
export interface CopyIndex {
  indexOf(type: Y.Type, unit: SharedUnit): number;
  nodeOf(type: Y.Type, unit: SharedUnit): Node | null;
}

export function createCopyIndex(after: Node, root: Y.Type): CopyIndex {
  const byType = new Map<Y.Type, { index: Map<string, number>; nodes: Node[] }>();
  const read = (type: Y.Type) => {
    let known = byType.get(type);
    if (!known) {
      const index = new Map<string, number>();
      unitsOf(type)
        .filter(isVisible)
        .forEach((unit, at) => index.set(unitIdOf(unit), at));
      const path = pathOf(type, root, isVisible);
      const held = path ? nodeAtPath(after, path) : null;
      known = { index, nodes: held?.node.inlineContent ? inlineUnitsOf(held.node) : [] };
      byType.set(type, known);
    }
    return known;
  };
  return {
    indexOf: (type, unit) => read(type).index.get(unitIdOf(unit)) ?? -1,
    nodeOf: (type, unit) => {
      const known = read(type);
      return known.nodes[known.index.get(unitIdOf(unit)) ?? -1] ?? null;
    },
  };
}

/** Builds a type's edits, sorted by place, as one delta of its content. */
export function editsToDelta(edits: readonly Edit[]): delta.DeltaAny {
  const order = { insert: 0, format: 1, delete: 2 } as const;
  const sorted = [...edits].sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
  const deletes = new Set(sorted.flatMap((edit) => (edit.kind === 'delete' ? [edit.at] : [])));
  const change = delta.create() as delta.DeltaBuilderAny;
  let cursor = 0;
  const done = new Set<number>();
  for (const edit of sorted) {
    if (edit.at > cursor) change.retain(edit.at - cursor);
    cursor = Math.max(cursor, edit.at);
    if (edit.kind === 'insert') {
      change.append(contentToDelta(Fragment.from(edit.nodes)));
    } else if (!done.has(edit.at) && (edit.kind === 'delete' || !deletes.has(edit.at))) {
      done.add(edit.at);
      if (edit.kind === 'delete') change.delete(1);
      else change.retain(1, edit.format);
      cursor += 1;
    }
  }
  return change.done();
}
