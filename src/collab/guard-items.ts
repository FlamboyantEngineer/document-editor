// Relative positions in one long shared type, from one walk of its items (DOCE-COLLAB-6.10). A flow
// holds a whole container's text, so the Yjs helpers, which walk the type's items for each position,
// would walk the room's text once per anchor; this index answers the same positions by search.

import {
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromJSON,
  createRelativePositionFromTypeIndex,
  type Doc,
  findRootTypeKey,
  type Item,
  relativePositionToJSON,
  Type,
} from '@y/y';
import { $insertOp } from 'lib0/delta';
import { isFields, isNumber, isString, requireDefined } from '../utils/value-guards.js';

/** An item's id in a shared document, as Yjs writes it in JSON. */
interface ItemId {
  readonly client: number;
  readonly clock: number;
}

/**
 * A relative position in JSON, as `Y.relativePositionToJSON` writes it: the shared type, by its
 * root key or the item that holds it, the item it sticks to, and the side it sticks to.
 */
export interface RelativeJSON {
  readonly tname?: string;
  readonly type?: ItemId;
  readonly item?: ItemId;
  readonly assoc?: number;
}

const isItemId = (value: unknown): value is ItemId =>
  isFields(value) && isNumber(value.client) && isNumber(value.clock);

/** Whether a value is a relative position in JSON, as Yjs writes one. */
const isRelativeJSON = (value: unknown): value is RelativeJSON =>
  isFields(value) &&
  (value.tname === undefined || isString(value.tname)) &&
  (value.type === undefined || isItemId(value.type)) &&
  (value.item === undefined || isItemId(value.item)) &&
  (value.assoc === undefined || isNumber(value.assoc));

/** The relative position in JSON of an index of a shared type, as Yjs makes it; null for none. */
export function relativeJSONOf(type: Type, index: number, assoc: number): RelativeJSON | null {
  const json: unknown = relativePositionToJSON(
    createRelativePositionFromTypeIndex(type, index, assoc),
  );
  return isRelativeJSON(json) ? json : null;
}

/** The shared type and index a relative position in JSON names in a document, as Yjs reads it. */
export const absoluteOf = (json: RelativeJSON, doc: Doc) =>
  createAbsolutePositionFromRelativePosition(createRelativePositionFromJSON(json), doc);

/** Relative positions in one shared type, answered as Yjs answers them. */
export interface ItemIndex {
  /** The relative position in JSON of an index, as `Y.createRelativePositionFromTypeIndex` makes. */
  toRelativeJSON(index: number, assoc: number): RelativeJSON;
  /**
   * The index an item of the type names, as `Y.createAbsolutePositionFromRelativePosition` reads
   * it; undefined for an item the index cannot read alone, which the Yjs helper then reads.
   */
  indexOf(item: Item, offset: number, assoc: number): number | undefined;
}

// Where a relative position's type is named: by its root key, or by the item that holds it.
function typeJSON(type: Type): Pick<RelativeJSON, 'tname' | 'type'> {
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

/** A tree type's shared children, in order. */
export function childrenOf(type: Type): Type[] {
  const children: Type[] = [];
  const value = type.toDelta();
  for (let op = value.children.start; op !== null; op = op.next) {
    if (!$insertOp.check(op)) continue;
    for (const child of op.insert as unknown[]) {
      if (!(child instanceof Type)) throw new Error('Unexpected shared child.');
      children.push(child);
    }
  }
  return children;
}
