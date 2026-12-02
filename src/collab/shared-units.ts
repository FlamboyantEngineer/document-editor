// The units of a shared type's content, item by item: each character of text and each child type
// or embed counts one, as a shared type's index does. Repairing a structure change reads which
// units a change deleted or inserted and where they stand in their blocks, which Yjs keeps in its
// items only.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';

/** One unit of a shared type: an item and the unit's offset in it. */
export interface SharedUnit {
  readonly item: Y.Item;
  readonly offset: number;
}

/** The id of a unit, the same in every copy of the shared document. */
export const unitIdOf = ({ item, offset }: SharedUnit): string =>
  `${String(item.id.client)}:${String(item.id.clock + offset)}`;

/** Whether a transaction inserted, or deleted, a unit. */
export const isInsertedIn = (transaction: Y.Transaction, { item, offset }: SharedUnit): boolean =>
  transaction.insertSet.has(item.id.client, item.id.clock + offset);

export const isDeletedIn = (transaction: Y.Transaction, { item, offset }: SharedUnit): boolean =>
  transaction.deleteSet.has(item.id.client, item.id.clock + offset);

/** Whether a unit was in the content before a transaction, and whether it is after it. */
export const wasVisible = (transaction: Y.Transaction, unit: SharedUnit): boolean =>
  !isInsertedIn(transaction, unit) && (!unit.item.deleted || isDeletedIn(transaction, unit));

export const isVisible = ({ item }: SharedUnit): boolean => !item.deleted;

/** The items of a shared type's content in order, deleted ones included. */
export function itemsOf(type: Y.Type): Y.Item[] {
  const items: Y.Item[] = [];
  for (let item = type._start; item !== null; item = item.right) items.push(item);
  return items;
}

/** The units of a shared type's content in order, deleted ones included. */
export function unitsOf(type: Y.Type): SharedUnit[] {
  const units: SharedUnit[] = [];
  for (const item of itemsOf(type)) {
    if (!item.countable) continue;
    for (let offset = 0; offset < item.length; offset += 1) units.push({ item, offset });
  }
  return units;
}

/** What a unit holds, as a key equal units share: a character, or a child's name; null when gone. */
export function unitKeyOf({ item, offset }: SharedUnit): string | null {
  const content: unknown = item.content;
  if (content instanceof Y.ContentString) return `t${content.str.charAt(offset)}`;
  if (content instanceof Y.ContentType) return `n${String(content.type.name)}`;
  if (content instanceof Y.ContentEmbed) return 'n';
  return null;
}

/** The type that holds an item, when it is a type. */
export const parentOf = (item: Y.Item): Y.Type | null =>
  item.parent instanceof Y.Type ? item.parent : null;

/**
 * The index of each ancestor of `type` among its parent's units, from the root down, counting the
 * units `counts` keeps; null when `type` is not under `root`.
 */
export function pathOf(
  type: Y.Type,
  root: Y.Type,
  counts: (unit: SharedUnit) => boolean,
): number[] | null {
  const path: number[] = [];
  let at: Y.Type = type;
  while (at !== root) {
    const own = at._item;
    const parent = own ? parentOf(own) : null;
    if (!own || !parent) return null;
    let index = 0;
    for (let item = parent._start; item !== null && item !== own; item = item.right) {
      if (item.countable && counts({ item, offset: 0 })) index += item.length;
    }
    path.unshift(index);
    at = parent;
  }
  return path;
}

/** The node at a path of child indexes in a document, with its position (-1 for the document). */
export function nodeAtPath(doc: Node, path: readonly number[]): { node: Node; pos: number } | null {
  let node = doc;
  let pos = -1;
  for (const index of path) {
    if (index >= node.childCount) return null;
    let offset = 0;
    for (let at = 0; at < index; at += 1) offset += node.child(at).nodeSize;
    pos += 1 + offset;
    node = node.child(index);
  }
  return { node, pos };
}

/** A textblock's inline units as ProseMirror nodes: one character of text or one inline node. */
export function inlineUnitsOf(node: Node): Node[] {
  const units: Node[] = [];
  node.forEach((child) => {
    if (!child.isText) units.push(child);
    else for (let at = 0; at < child.nodeSize; at += 1) units.push(child.cut(at, at + 1));
  });
  return units;
}
