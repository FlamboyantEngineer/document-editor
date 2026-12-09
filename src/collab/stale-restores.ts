// A writer's insertion inside a run of a format the insertion does not carry ends with a marker
// that restores the run's value after it. Another writer's removal of that run, made before the
// insertion reached them, deletes the run's opener and its closer, so the restore would carry the
// value on to the next marker of its key: a run spread over text no writer gave it
// (DOCE-COLLAB-4.14). A format change inside the run ends with such a restore too.
//
// A restore is stale in one of two transactions. One brings the insertion after the removal: the
// restore is found by its provenance, the opener and content written with it in one operation, and
// is stale when the format before that opener is no longer the value it restores. The other brings
// the removal after the restore: the restore is stale when its run now passes the closer the
// removal deleted and the opener it deleted stood before it, and the run takes the format before
// that opener. A format change's restore is found only by the second: its opener stands apart from
// its content, and the writer's previous change's closer looks just like it (DOCE-COLLAB-4.14).
import {
  ContentFormat,
  Doc,
  findIndexSS,
  type IdSet,
  Item as YItem,
  iterateStructsByIdSet,
  type Transaction,
  Type,
} from '@y/y';
import { create as createDelta, type DeltaBuilderAny } from 'lib0/delta';
import {
  isBoolean,
  isFields,
  isNumber,
  isObject,
  isString,
  requireDefined,
} from '../utils/value-guards.js';
import { isWithin } from './shared-units.js';

export type Item = InstanceType<typeof YItem>;

/** A restore marker the change made stale, and the run it governs, in units of its text. */
export interface StaleRestore {
  readonly marker: Item;
  readonly type: Type;
  readonly key: string;
  /** The format the run takes: what preceded the operation that wrote the restore. */
  readonly value: FormatValue;
  readonly from: number;
  readonly to: number;
}

// A format marker's value: a mark's attributes or a plain value, or null where it closes the run.
type FormatValue = object | string | number | boolean | null;

interface Format {
  readonly key: string;
  readonly value: FormatValue;
}

function formatOf(item: Item | null | undefined): Format | null {
  const content = item?.content;
  if (!(content instanceof ContentFormat) || !isString(content.key)) return null;
  const value: unknown = content.value;
  const known = isObject(value) || isString(value) || isNumber(value) || isBoolean(value);
  return { key: content.key, value: known ? value : null };
}

// One canonical form of a format value, so values written by different peers compare equal.
function canonical<V>(value: V): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!isFields(value)) return JSON.stringify(value ?? null);
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`).join(',')}}`;
}

const sameValue = <V>(a: V, b: V): boolean => canonical(a) === canonical(b);

// The item holding a client's clock, when the document has it as an item.
function itemAt(doc: Doc, client: number, clock: number): Item | null {
  const structs = doc.store.clients.get(client);
  if (!structs || clock < 0) return null;
  try {
    const struct: unknown = structs[findIndexSS(structs, clock)];
    return struct instanceof YItem ? struct : null;
  } catch {
    return null;
  }
}

// Whether an item was written right after the one before it in its writer's clock, in one
// operation: its left origin is that item's last unit.
const follows = (item: Item, previous: Item): boolean =>
  item.origin !== null &&
  item.origin.client === previous.id.client &&
  item.origin.clock === previous.id.clock + previous.length - 1;

// The first of a run of markers an operation wrote together, from the last one: one marker for
// each key, each written right after the one before it.
function firstMarker(doc: Doc, last: Item): Item {
  let first = last;
  const keys = new Set([formatOf(last)?.key]);
  for (;;) {
    const previous = itemAt(doc, first.id.client, first.id.clock - 1);
    const key = formatOf(previous)?.key;
    if (!previous || key === undefined || keys.has(key) || !follows(first, previous)) return first;
    keys.add(key);
    first = previous;
  }
}

// Whether a marker opens content its operation wrote right after it, as an insertion's openers
// do, rather than restoring a run after it.
function opensContent(doc: Doc, marker: Item): boolean {
  const keys = new Set<string>();
  for (let item = marker; ;) {
    const key = formatOf(item)?.key;
    if (key === undefined || keys.has(key)) return false;
    keys.add(key);
    const next = itemAt(doc, item.id.client, item.id.clock + item.length);
    if (!next || !follows(next, item)) return false;
    if (!formatOf(next)) return true;
    item = next;
  }
}

/** The items of a shared type in order, each with its index. */
function orderOf(type: Type) {
  const items: Item[] = [];
  const index = new Map<Item, number>();
  for (let item = type._start; item !== null; item = item.right) {
    index.set(item, items.length);
    items.push(item);
  }
  return { items, index };
}

type Order = ReturnType<typeof orderOf>;

// The last opener of an insertion whose content ends at `content`: the marker the content was
// written right after.
function insertionOpener(doc: Doc, content: Item): Item | null {
  let first = content;
  for (;;) {
    const earlier = itemAt(doc, first.id.client, first.id.clock - 1);
    if (!earlier || formatOf(earlier) || !follows(first, earlier)) break;
    first = earlier;
  }
  const opener = itemAt(doc, first.id.client, first.id.clock - 1);
  return opener && formatOf(opener) && follows(first, opener) ? opener : null;
}

// The last opener of the insertion whose restores start at `first`: they follow its content, with
// only deleted items between. A marker the writer wrote just before is no opener of this one: it
// may as well close the writer's previous format change.
function lastOpenerOf(doc: Doc, first: Item, order: Order): Item | null {
  const previous = itemAt(doc, first.id.client, first.id.clock - 1);
  const at = order.index.get(first);
  const before = previous ? order.index.get(previous) : undefined;
  if (!previous || formatOf(previous) || at === undefined || before === undefined) return null;
  if (before >= at) return null;
  for (let index = before + 1; index < at; index += 1)
    if (!order.items[index]?.deleted) return null;
  return insertionOpener(doc, previous);
}

// The openers of the insertion that wrote a restore; null when the marker restores no run an
// insertion interrupted.
function openersOf(doc: Doc, restore: Item, order: Order): Item[] | null {
  if (opensContent(doc, restore)) return null;
  const last = lastOpenerOf(doc, firstMarker(doc, restore), order);
  if (!last) return null;
  const openers: Item[] = [];
  for (let item: Item | null = firstMarker(doc, last); item;) {
    openers.push(item);
    if (item === last) break;
    item = itemAt(doc, item.id.client, item.id.clock + item.length);
  }
  return openers;
}

// The value of a format key in effect just before an item: the nearest live marker of the key.
function valueBefore(order: Order, at: number, key: string): FormatValue {
  for (let index = at - 1; index >= 0; index -= 1) {
    const item = order.items[index];
    const format = item && !item.deleted ? formatOf(item) : null;
    if (format?.key === key) return format.value;
  }
  return null;
}

const unitsOf = (item: Item): number => (item.countable && !item.deleted ? item.length : 0);

// The run a marker of `key` at `at` governs: the units up to the next live marker of its key, and
// whether it passes a marker of its key that `removed` holds.
function runAfter(
  order: Order,
  at: number,
  { key, removed }: { key: string; removed: (item: Item) => boolean },
) {
  let units = 0;
  let passesRemoved = false;
  for (let index = at + 1; index < order.items.length; index += 1) {
    const item = requireDefined(order.items[index], 'order.items[index]');
    if (formatOf(item)?.key === key) {
      if (!item.deleted) break;
      if (removed(item)) passesRemoved = true;
    }
    units += unitsOf(item);
  }
  return { units, passesRemoved };
}

// The format a restore an insertion wrote gives back: the one before the insertion's openers.
function insertedRun(doc: Doc, marker: Item, order: Order): { value: FormatValue } | null {
  const key = formatOf(marker)?.key;
  const openers = openersOf(doc, marker, order);
  if (!openers?.some((opener) => formatOf(opener)?.key === key)) return null;
  const first = order.index.get(requireDefined(openers[0], 'openers[0]'));
  return first === undefined || key === undefined
    ? null
    : { value: valueBefore(order, first, key) };
}

// The format a removal gave the run a restore at `at` brings back: the one before the opener of
// that run, which the removal deleted. A live opener of the run before the restore means the run
// still stands there.
function removedRun(
  order: Order,
  at: number,
  { format, removed }: { format: Format; removed: (item: Item) => boolean },
): { value: FormatValue } | null {
  for (let index = at - 1; index >= 0; index -= 1) {
    const item = requireDefined(order.items[index], 'order.items[index]');
    const each = formatOf(item);
    if (each?.key !== format.key || !sameValue(each.value, format.value)) continue;
    if (!item.deleted) return null;
    if (removed(item)) return { value: valueBefore(order, index, format.key) };
  }
  return null;
}

// Whether a change's writer held a marker: the change deleted or wrote an item of the marker's
// writer from the marker on, which no one holds without it. A removal made with the marker in hand
// removed what its writer saw, so the run is the one they left, as when a writer deletes the text
// around their own format change and the markers between it and its neighbours go with it.
function heldMarker(transaction: Transaction, { id }: Item): boolean {
  return (
    transaction.deleteSet.intersects(id.client, id.clock, Number.POSITIVE_INFINITY) ||
    transaction.insertSet.intersects(id.client, id.clock, Number.POSITIVE_INFINITY)
  );
}

// The stale restores of one shared type after a transaction.
function staleIn(transaction: Transaction, type: Type): StaleRestore[] {
  if (!(transaction.doc instanceof Doc)) return [];
  const doc = transaction.doc;
  const order = orderOf(type);
  const removed = (item: Item) => transaction.deleteSet.has(item.id.client, item.id.clock);
  const found: StaleRestore[] = [];
  let unit = 0;
  order.items.forEach((marker, at) => {
    unit += unitsOf(marker);
    const format = marker.deleted ? null : formatOf(marker);
    if (!format || format.value === null) return;
    const { units, passesRemoved } = runAfter(order, at, { key: format.key, removed });
    // Only a change made without the restore can leave it stale: one that wrote the restore, or
    // one that removed the closer of the run it restored.
    const written = transaction.insertSet.has(marker.id.client, marker.id.clock);
    if (!written && (!passesRemoved || heldMarker(transaction, marker))) return;
    // A marker the change wrote is judged by its own operation alone: a change that removes a run
    // and writes markers of its key beside it, as one moving a mark does, made them knowing it.
    const run = written
      ? insertedRun(doc, marker, order)
      : removedRun(order, at, { format, removed });
    if (!run || sameValue(run.value, format.value)) return;
    found.push({ marker, type, key: format.key, value: run.value, from: unit, to: unit + units });
  });
  return found;
}

/** Where a marker's run lies in its text, in units: from the marker to the next of its key. */
export function runOf(marker: Item): { from: number; to: number } | null {
  const format = formatOf(marker);
  if (!format || marker.deleted || !(marker.parent instanceof Type)) return null;
  const order = orderOf(marker.parent);
  const at = order.index.get(marker);
  if (at === undefined) return null;
  let from = 0;
  for (let index = 0; index < at; index += 1)
    from += unitsOf(requireDefined(order.items[index], 'order.items[index]'));
  return { from, to: from + runAfter(order, at, { key: format.key, removed: () => false }).units };
}

/**
 * The restore markers a transaction left stale in the shared types it changed, each with the run
 * it governs and the format that run takes. Read while the transaction's deleted markers still
 * hold their content: in an observer or `afterTransaction`, before Yjs collects them.
 */
export function staleRestores(transaction: Transaction, root?: Type): readonly StaleRestore[] {
  let found = detected.get(transaction);
  if (!found) {
    found = [...formatParents(transaction)].flatMap((type) => staleIn(transaction, type));
    detected.set(transaction, found);
  }
  return root ? found.filter(({ type }) => isWithin(type, root)) : found;
}

// What each transaction left stale, read once: its observers, its repair and a guard all ask.
const detected = new WeakMap<Transaction, readonly StaleRestore[]>();

// The shared types where a transaction wrote or deleted a format marker, which a stale restore
// needs.
function formatParents(transaction: Transaction): Set<Type> {
  const types = new Set<Type>();
  const visit = (set: IdSet) => {
    iterateStructsByIdSet(transaction, set, (struct) => {
      if (struct instanceof YItem && formatOf(struct) && struct.parent instanceof Type)
        types.add(struct.parent);
    });
  };
  visit(transaction.insertSet);
  visit(transaction.deleteSet);
  return types;
}

/** Gives each stale restore's run the format that preceded the operation that wrote it. */
export function repairRestores(restores: readonly StaleRestore[]): void {
  // A format change moves no unit, so each run keeps its place while the others are repaired.
  for (const { type, key, value, from, to } of restores) {
    if (to <= from) continue;
    const change = createDelta() as DeltaBuilderAny;
    if (from > 0) change.retain(from);
    change.retain(to - from, { [key]: value });
    type.applyDelta(change.done());
  }
}
