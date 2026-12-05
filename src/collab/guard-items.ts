// Relative positions in one long shared type, from one walk of its items (DOCE-COLLAB-6.10). A flow
// holds a whole container's text, so the Yjs helpers, which walk the type's items for each position,
// would walk the room's text once per anchor; this index answers the same positions by search.

import { findRootTypeKey, type Item, type Type } from '@y/y';
import { requireDefined } from '../utils/value-guards.js';

/** Relative positions in one shared type, answered as Yjs answers them. */
export interface ItemIndex {
  /** The relative position in JSON of an index, as `Y.createRelativePositionFromTypeIndex` makes. */
  toRelativeJSON(index: number, assoc: number): unknown;
  /**
   * The index an item of the type names, as `Y.createAbsolutePositionFromRelativePosition` reads
   * it; undefined for an item the index cannot read alone, which the Yjs helper then reads.
   */
  indexOf(item: Item, offset: number, assoc: number): number | undefined;
}

// Where a relative position's type is named: by its root key, or by the item that holds it.
function typeJSON(type: Type): Record<string, unknown> {
  const item = type._item;
  if (item === null) return { tname: findRootTypeKey(type) };
  return { type: { client: item.id.client, clock: item.id.clock } };
}

const lengthOf = (item: Item) => (item.deleted || !item.countable ? 0 : item.length);

/** Indexes a shared type's items, live and deleted, in one walk. */
export function indexItems(type: Type): ItemIndex {
  const live: Item[] = [];
  const starts: number[] = [];
  const before = new Map<Item, number>();
  let last: Item | null = null;
  let length = 0;
  for (let item = type._start; item !== null; item = item.right) {
    before.set(item, length);
    if (lengthOf(item) > 0) {
      live.push(item);
      starts.push(length);
      length += item.length;
    }
    last = item;
  }
  // The live item holding unit `index`, by search.
  const holding = (index: number): Item | null => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (requireDefined(starts[mid], 'starts[mid]') <= index) low = mid + 1;
      else high = mid;
    }
    const item = live[low - 1];
    return item && index < requireDefined(starts[low - 1], 'starts[low - 1]') + item.length
      ? item
      : null;
  };
  return {
    toRelativeJSON(index, assoc) {
      const named = typeJSON(type);
      if (assoc < 0 && index === 0) return { ...named, assoc };
      const unit = assoc < 0 ? index - 1 : index;
      const item = holding(unit);
      if (item) {
        const clock = item.id.clock + unit - requireDefined(before.get(item), 'before.get(item)');
        return { ...named, item: { client: item.id.client, clock }, assoc };
      }
      if (assoc < 0 && last) {
        const { client, clock } = last.lastId;
        return { ...named, item: { client, clock }, assoc };
      }
      return { ...named, assoc };
    },
    indexOf(item, offset, assoc) {
      const at = before.get(item);
      if (at === undefined || item.redone !== null) return undefined;
      return at + (lengthOf(item) === 0 ? 0 : offset + (assoc >= 0 ? 0 : 1));
    },
  };
}
