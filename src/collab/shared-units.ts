// The units of a shared type's content, item by item: each character of text and each child type
// or embed counts one, as a shared type's index does. A repair reads which child types a change
// left and where they stand, which Yjs keeps in its items only.

import { type Item, Type } from '@y/y';

/** One unit of a shared type: an item and the unit's offset in it. */
export interface SharedUnit {
  readonly item: Item;
  readonly offset: number;
}

export const isVisible = ({ item }: SharedUnit): boolean => !item.deleted;

/** The units of a shared type's content in order, deleted ones included. */
export function unitsOf(type: Type): SharedUnit[] {
  const units: SharedUnit[] = [];
  for (let item = type._start; item !== null; item = item.right) {
    if (!item.countable) continue;
    for (let offset = 0; offset < item.length; offset += 1) units.push({ item, offset });
  }
  return units;
}

/** The type that holds an item, when it is a type. */
export const parentOf = (item: Item): Type | null =>
  item.parent instanceof Type ? item.parent : null;

/** Whether a shared type is the root itself or belongs to its content. */
export function isWithin(type: Type, root: Type): boolean {
  for (let at: Type | null = type; at; at = at._item ? parentOf(at._item) : null) {
    if (at === root) return true;
  }
  return false;
}
