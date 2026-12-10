// Text another writer typed inside a deletion this reader suggested at the same moment, before
// either change reached the other. A shared text carries a format to every unit between its
// markers, so the typed text comes to the reader under the deletion they suggested over text that
// never held it, and accepting the deletion would remove text its writer never struck. Only the
// reader who suggested the deletion knows they did not strike that text: their editor takes the
// deletion off it, withdrawing that part of their own suggestion (DOCE-COLLAB-4.15).

import {
  ContentFormat,
  ContentString,
  Doc,
  Item as YItem,
  iterateStructsByIdSet,
  type Transaction,
  Type,
} from '@y/y';
import { create as createDelta, type DeltaBuilderAny } from 'lib0/delta';
import { isString } from '../utils/value-guards.js';
import { isWithin } from './shared-units.js';

type Item = InstanceType<typeof YItem>;

/** Units of a shared type that take a deletion from markers the change that typed them did not write. */
interface InheritedDeletion {
  readonly type: Type;
  readonly key: string;
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

// The shared key of a suggested deletion's format: the mark's name and its attributes.
const isDeletionKey = (key: string) => key.startsWith('deletion--');

function formatOf(item: Item): { key: string; value: unknown } | null {
  const { content } = item;
  return content instanceof ContentFormat && isString(content.key)
    ? { key: content.key, value: content.value ?? null }
    : null;
}

// The shared types where a writer opened a suggested deletion that is still there: only text typed
// into one of them can take a deletion from that writer's markers, so the reader reads their own
// items, not every unit of a long text a letter went into.
function deletionsOpenedBy(transaction: Transaction, client: number): Set<Type> {
  const types = new Set<Type>();
  const doc: unknown = transaction.doc;
  if (!(doc instanceof Doc)) return types;
  for (const struct of doc.store.clients.get(client) ?? []) {
    if (!(struct instanceof YItem) || struct.deleted || !(struct.parent instanceof Type)) continue;
    const format = formatOf(struct);
    if (format && format.value !== null && isDeletionKey(format.key)) types.add(struct.parent);
  }
  return types;
}

// The shared types a transaction inserted text into.
function typedParents(transaction: Transaction): Set<Type> {
  const types = new Set<Type>();
  iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    if (
      struct instanceof YItem &&
      struct.content instanceof ContentString &&
      struct.parent instanceof Type
    )
      types.add(struct.parent);
  });
  return types;
}

// The shared types a transaction deleted text from.
function emptiedParents(transaction: Transaction): Set<Type> {
  const types = new Set<Type>();
  iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
    if (
      struct instanceof YItem &&
      struct.content instanceof ContentString &&
      struct.parent instanceof Type
    )
      types.add(struct.parent);
  });
  return types;
}

// Each run of text one type held under a suggested deletion that the transaction deleted, unbroken
// by text it kept, added to `moved` by the deletion's key.
function addMovedIn(type: Type, heldBefore: (item: Item) => boolean, moved: Moved) {
  const open = new Set<string>();
  const runs = new Map<string, string>();
  const end = (key: string) => {
    const run = runs.get(key);
    if (run) moved.set(key, [...(moved.get(key) ?? []), run]);
    runs.delete(key);
  };
  for (let item = type._start; item !== null; item = item.right) {
    if (!heldBefore(item)) continue;
    const format = formatOf(item);
    if (format?.value === null) {
      end(format.key);
      open.delete(format.key);
    } else if (format) open.add(format.key);
    if (!(item.content instanceof ContentString)) continue;
    const { str } = item.content;
    const keys = [...open].filter(isDeletionKey);
    if (!item.deleted) keys.forEach(end);
    else for (const key of keys) runs.set(key, (runs.get(key) ?? '') + str);
  }
  [...runs.keys()].forEach(end);
}

// The runs of text a transaction deleted under each suggested deletion, as the document held them
// before: text a change moves, as one that writes a block anew elsewhere does, comes back under the
// deletion it already had as one such run, which nobody typed inside it.
type Moved = Map<string, string[]>;

function movedUnder(transaction: Transaction, root?: Type): Moved {
  const { insertSet, deleteSet } = transaction;
  const heldBefore = (item: Item) =>
    !insertSet.has(item.id.client, item.id.clock) &&
    (!item.deleted || deleteSet.has(item.id.client, item.id.clock));
  const moved: Moved = new Map();
  for (const type of emptiedParents(transaction))
    if (!root || isWithin(type, root)) addMovedIn(type, heldBefore, moved);
  return moved;
}

// Adds a run to the list, joined to the last one when it goes on from it under the same key.
function addRun(runs: InheritedDeletion[], run: InheritedDeletion): void {
  const last = runs.at(-1);
  if (last?.type === run.type && last.key === run.key && last.to === run.from)
    runs[runs.length - 1] = { ...last, to: run.to, text: last.text + run.text };
  else runs.push(run);
}

// The parts of a run outside the runs of text the transaction moved under its deletion: a moved
// run may arrive as part of a longer one, next to text the deletion never struck: the moved run keeps
// the deletion while the rest takes it off.
function outsideMoved(run: InheritedDeletion, moved: readonly string[]): InheritedDeletion[] {
  const segment = [...moved]
    .sort((a, b) => b.length - a.length)
    .find((each) => run.text.includes(each));
  if (segment === undefined) return [run];
  const at = run.text.indexOf(segment);
  const end = at + segment.length;
  const parts = [
    { ...run, to: run.from + at, text: run.text.slice(0, at) },
    { ...run, from: run.from + end, text: run.text.slice(end) },
  ];
  return parts
    .filter((part) => part.to > part.from)
    .flatMap((part) =>
      outsideMoved(
        part,
        moved.filter((each) => each !== segment),
      ),
    );
}

// Whether text an item holds takes a deletion from a marker: which writer's text, under whose
// deletion, a reading looks for.
type Takes = (item: Item, marker: Item) => boolean;

// What one reading of a transaction looks for, and the text the transaction moved.
interface Reading {
  readonly transaction: Transaction;
  readonly takes: Takes;
  readonly moved: Moved;
}

// The text a transaction inserted into one type under a deletion whose marker the transaction did
// not write, as `takes` looks for it, less each run that is a whole run of text the transaction
// deleted under the same deletion.
function inheritedIn({ transaction, takes, moved }: Reading, type: Type) {
  const { insertSet } = transaction;
  const written = (item: Item) => insertSet.has(item.id.client, item.id.clock);
  const takenFrom = (key: string, marker: Item, item: Item) =>
    isDeletionKey(key) && !written(marker) && takes(item, marker);
  const open = new Map<string, Item>();
  const runs: InheritedDeletion[] = [];
  let unit = 0;
  for (let item = type._start; item !== null; item = item.right) {
    const format = item.deleted ? null : formatOf(item);
    if (format && format.value === null) open.delete(format.key);
    else if (format) open.set(format.key, item);
    const units = item.countable && !item.deleted ? item.length : 0;
    const { content } = item;
    const typed = units > 0 && content instanceof ContentString && written(item);
    const text = typed ? content.str : '';
    const keys = typed ? [...open].filter(([key, marker]) => takenFrom(key, marker, item)) : [];
    for (const [key] of keys) addRun(runs, { type, key, from: unit, to: unit + units, text });
    unit += units;
  }
  return runs.flatMap((run) => outsideMoved(run, moved.get(run.key) ?? []));
}

/**
 * The text a change from elsewhere inserted that takes a deletion only from the markers of one the
 * reader with `client` suggested: typed inside it before the deletion reached its writer.
 */
export function inheritedDeletions(
  transaction: Transaction,
  client: number,
  root?: Type,
): readonly InheritedDeletion[] {
  const takes: Takes = (item, marker) => item.id.client !== client && marker.id.client === client;
  const marked = deletionsOpenedBy(transaction, client);
  const typed = [...typedParents(transaction)].filter(
    (type) => marked.has(type) && (!root || isWithin(type, root)),
  );
  if (typed.length === 0) return [];
  const reading: Reading = { transaction, takes, moved: movedUnder(transaction, root) };
  return typed.flatMap((type) => inheritedIn(reading, type));
}

/**
 * Whether a change types text that takes a suggested deletion from markers it did not write: an
 * editor writes markers that end the deletion around text typed inside one it has, so such text
 * was typed before the deletion reached its writer, or restores text the deletion held.
 */
export function typesUnderUnseenDeletion(transaction: Transaction): boolean {
  const reading: Reading = { transaction, takes: () => true, moved: movedUnder(transaction) };
  return [...typedParents(transaction)].some((type) => inheritedIn(reading, type).length > 0);
}

/** Takes each run's deletion off it: a format change, which moves no unit of another run. */
function withdrawInherited(runs: readonly InheritedDeletion[]): void {
  for (const { type, key, from, to } of runs) {
    const change = createDelta() as DeltaBuilderAny;
    if (from > 0) change.retain(from);
    change.retain(to - from, { [key]: null });
    type.applyDelta(change.done());
  }
}

/**
 * Takes the deletion off text a change from elsewhere typed inside the reader's own suggested
 * deletion before it reached its writer, in one transaction of origin `by`.
 */
export function withdrawInheritedAfter(
  transaction: Transaction,
  { by, root }: { by: object; root: Type },
): void {
  if (!(transaction.doc instanceof Doc)) return;
  const inherited = inheritedDeletions(transaction, transaction.doc.clientID, root);
  if (inherited.length === 0) return;
  transaction.doc.transact(() => withdrawInherited(inherited), by);
}
