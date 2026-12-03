// Text another writer typed inside a deletion this reader suggested at the same moment, before
// either change reached the other. A shared text carries a format to every unit between its
// markers, so the typed text comes to the reader under the deletion they suggested over text that
// never held it, and accepting the deletion would remove text its writer never struck. Only the
// reader who suggested the deletion knows they did not strike that text: their editor takes the
// deletion off it, withdrawing that part of their own suggestion (DOCE-COLLAB-4.15).

import * as Y from '@y/y';
import * as delta from 'lib0/delta';

type Item = InstanceType<typeof Y.Item>;

/** Units of a shared type that take a deletion from markers the change that typed them did not write. */
interface InheritedDeletion {
  readonly type: Y.Type;
  readonly key: string;
  readonly from: number;
  readonly to: number;
}

// The shared key of a suggested deletion's format: the mark's name and its attributes.
const isDeletionKey = (key: string) => key.startsWith('deletion--');

function formatOf(item: Item): { key: string; value: unknown } | null {
  const content = item.content as { key?: unknown; value?: unknown };
  return item.content instanceof Y.ContentFormat && typeof content.key === 'string'
    ? { key: content.key, value: content.value ?? null }
    : null;
}

// The shared types a transaction inserted text into.
function typedParents(transaction: Y.Transaction): Set<Y.Type> {
  const types = new Set<Y.Type>();
  Y.iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    if (
      struct instanceof Y.Item &&
      struct.content instanceof Y.ContentString &&
      struct.parent instanceof Y.Type
    )
      types.add(struct.parent);
  });
  return types;
}

// The shared types a transaction deleted text from.
function emptiedParents(transaction: Y.Transaction): Set<Y.Type> {
  const types = new Set<Y.Type>();
  Y.iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
    if (
      struct instanceof Y.Item &&
      struct.content instanceof Y.ContentString &&
      struct.parent instanceof Y.Type
    )
      types.add(struct.parent);
  });
  return types;
}

// Adds to `moved` the text of one type the transaction deleted under each suggested deletion.
function addMovedIn(type: Y.Type, heldBefore: (item: Item) => boolean, moved: Map<string, string>) {
  const open = new Set<string>();
  for (let item = type._start as Item | null; item !== null; item = item.right as Item | null) {
    const format = heldBefore(item) ? formatOf(item) : null;
    if (format && format.value === null) open.delete(format.key);
    else if (format) open.add(format.key);
    const gone = heldBefore(item) && item.deleted && item.content instanceof Y.ContentString;
    const str = gone ? (item.content as InstanceType<typeof Y.ContentString>).str : '';
    for (const key of gone ? open : [])
      if (isDeletionKey(key)) moved.set(key, (moved.get(key) ?? '') + str);
  }
}

// The text a transaction deleted under each suggested deletion, as the document held it before:
// text a change moves, as a join on the tree layout writes the second block's text anew in the
// first, comes back under the deletion it already had, which nobody typed inside it.
function movedUnder(transaction: Y.Transaction): Map<string, string> {
  const { insertSet, deleteSet } = transaction;
  const heldBefore = (item: Item) =>
    !insertSet.has(item.id.client, item.id.clock) &&
    (!item.deleted || deleteSet.has(item.id.client, item.id.clock));
  const moved = new Map<string, string>();
  for (const type of emptiedParents(transaction)) addMovedIn(type, heldBefore, moved);
  return moved;
}

// Adds a run to the list, joined to the last one when it goes on from it under the same key.
function addRun(runs: InheritedDeletion[], run: InheritedDeletion): void {
  const last = runs.at(-1);
  if (last?.type === run.type && last.key === run.key && last.to === run.from)
    runs[runs.length - 1] = { ...last, to: run.to };
  else runs.push(run);
}

// Whether text an item holds takes a deletion from a marker: which writer's text, under whose
// deletion, a reading looks for.
type Takes = (item: Item, marker: Item) => boolean;

// The text a transaction inserted into one type under a deletion whose marker the transaction did
// not write, as `takes` looks for it.
function inheritedIn(transaction: Y.Transaction, type: Y.Type, takes: Takes) {
  const { insertSet } = transaction;
  const written = (item: Item) => insertSet.has(item.id.client, item.id.clock);
  const moved = movedUnder(transaction);
  const movedText = (key: string, item: Item) =>
    moved.get(key)?.includes((item.content as InstanceType<typeof Y.ContentString>).str) ?? false;
  const takenFrom = (key: string, marker: Item, item: Item) =>
    isDeletionKey(key) && !written(marker) && !movedText(key, item) && takes(item, marker);
  const open = new Map<string, Item>();
  const runs: InheritedDeletion[] = [];
  let unit = 0;
  for (let item = type._start as Item | null; item !== null; item = item.right as Item | null) {
    const format = item.deleted ? null : formatOf(item);
    if (format && format.value === null) open.delete(format.key);
    else if (format) open.set(format.key, item);
    const units = item.countable && !item.deleted ? item.length : 0;
    const typed = units > 0 && item.content instanceof Y.ContentString && written(item);
    const keys = typed ? [...open].filter(([key, marker]) => takenFrom(key, marker, item)) : [];
    for (const [key] of keys) addRun(runs, { type, key, from: unit, to: unit + units });
    unit += units;
  }
  return runs;
}

/**
 * The text a change from elsewhere inserted that takes a deletion only from the markers of one the
 * reader with `client` suggested: typed inside it before the deletion reached its writer.
 */
function inheritedDeletions(
  transaction: Y.Transaction,
  client: number,
): readonly InheritedDeletion[] {
  const takes: Takes = (item, marker) => item.id.client !== client && marker.id.client === client;
  return [...typedParents(transaction)].flatMap((type) => inheritedIn(transaction, type, takes));
}

/**
 * Whether a change types text that takes a suggested deletion from markers it did not write: an
 * editor writes markers that end the deletion around text typed inside one it has, so such text
 * was typed before the deletion reached its writer, or restores text the deletion held.
 */
export function typesUnderUnseenDeletion(transaction: Y.Transaction): boolean {
  return [...typedParents(transaction)].some(
    (type) => inheritedIn(transaction, type, () => true).length > 0,
  );
}

/** Takes each run's deletion off it: a format change, which moves no unit of another run. */
function withdrawInherited(runs: readonly InheritedDeletion[]): void {
  for (const { type, key, from, to } of runs) {
    const change = delta.create() as delta.DeltaBuilderAny;
    if (from > 0) change.retain(from);
    change.retain(to - from, { [key]: null });
    type.applyDelta(change.done() as never);
  }
}

/**
 * Takes the deletion off text a change from elsewhere typed inside the reader's own suggested
 * deletion before it reached its writer, in one transaction of origin `by` that `record` notes.
 */
export function withdrawInheritedAfter(
  transaction: Y.Transaction,
  { record, by }: { record: (repairing: Y.Transaction) => void; by: object },
): void {
  const inherited = inheritedDeletions(transaction, transaction.doc.clientID);
  if (inherited.length === 0) return;
  transaction.doc.transact((repairing: Y.Transaction) => {
    withdrawInherited(inherited);
    record(repairing);
  }, by);
}
