// What the reader's own changes deleted and formatted, unit by unit, for a while after they were
// sent. A change from elsewhere made without them may copy that text into new blocks, as a split, a
// join or a change of a block's type does (DOCE-COLLAB-4.9): Yjs keeps no trace in the room of a
// deletion of text another writer deleted too, so only the reader who made it can carry it over.

import * as Y from '@y/y';
import { matchUnits } from './kept-text.js';
import {
  isDeletedIn,
  isInsertedIn,
  parentOf,
  pathOf,
  type SharedUnit,
  unitIdOf,
  unitKeyOf,
  unitsOf,
} from './shared-units.js';

// How many units of each kind the journal remembers, the oldest forgotten first.
const MAX_UNITS = 50_000;

/**
 * A unit the reader's change deleted: what it held and, when the change copied it elsewhere, the
 * unit it copied it to and which change that was.
 */
interface DeletedUnit {
  readonly key: string;
  readonly target: string | null;
  readonly change: number;
}

/** The reader's recent deletions and formatting, by unit id. */
export interface MoveJournal {
  /** Records what one of the reader's own transactions deleted and formatted. */
  record(transaction: Y.Transaction): void;
  deleted(unitId: string): DeletedUnit | undefined;
  /**
   * The format keys the reader's changes set on a unit, each with the id of the format item that
   * set it, or null when the change only deleted format items.
   */
  formatted(unitId: string): ReadonlyMap<string, string | null> | undefined;
  /** Whether the reader's change deleted a format item, as deleting its block does. */
  formatGone(itemId: string): boolean;
}

function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_UNITS) map.delete(map.keys().next().value as string);
}

// The units of `types` that `picks` keeps, in document order.
function unitsInOrder(
  root: Y.Type,
  types: Iterable<Y.Type>,
  picks: (unit: SharedUnit) => boolean,
): SharedUnit[] {
  const ordered = [...types]
    .map((type) => ({ type, path: pathOf(type, root, () => true) }))
    .filter((entry): entry is { type: Y.Type; path: number[] } => entry.path !== null)
    .sort((a, b) => comparePaths(a.path, b.path));
  return ordered.flatMap(({ type }) => unitsOf(type).filter(picks));
}

/** Orders two paths of child indexes as their places in the document. */
export function comparePaths(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const difference = (a[index] as number) - (b[index] as number);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

// The types whose content holds an item of an id set.
function parentsIn(transaction: Y.Transaction, ids: Y.IdSet): Set<Y.Type> {
  const parents = new Set<Y.Type>();
  Y.iterateStructsByIdSet(transaction, ids, (struct) => {
    if (struct instanceof Y.Item && struct.parentSub === null) {
      const parent = parentOf(struct);
      if (parent) parents.add(parent);
    }
  });
  return parents;
}

// The units of a type each format key the transaction changed covers: a format item it inserted
// or deleted opens its key and the next such item of that key closes it, as a change of a range's
// formatting writes them, or removes a mark from a whole run.
function formattedIn(
  transaction: Y.Transaction,
  type: Y.Type,
): Map<string, [string, string | null][]> {
  const open = new Map<string, string | null>();
  const covered = new Map<string, [string, string | null][]>();
  for (let item = type._start; item !== null; item = item.right) {
    const { content } = item;
    if (content instanceof Y.ContentFormat) {
      const { client, clock } = item.id;
      const inserted = transaction.insertSet.has(client, clock);
      if (inserted === transaction.deleteSet.has(client, clock)) continue;
      if (open.has(content.key)) open.delete(content.key);
      else open.set(content.key, inserted ? `${client}:${clock}` : null);
    } else if (item.countable && !item.deleted && open.size > 0) {
      for (let offset = 0; offset < item.length; offset += 1)
        covered.set(unitIdOf({ item, offset }), [...open]);
    }
  }
  return covered;
}

// Keeps what a change of the reader's that moved text deleted from being collected: typing
// another writer made there without seeing the move still reaches the reader with its text, which
// Yjs drops on arrival in a block it has collected, so the reader can carry it to the copy.
function keepDeleted(transaction: Y.Transaction): void {
  Y.iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
    for (let item = struct instanceof Y.Item ? struct : null; item && !item.keep;) {
      item.keep = true;
      item = parentOf(item)?._item ?? null;
    }
  });
}

/** A journal of the reader's own changes to the shared content `root`. */
export function createMoveJournal(root: Y.Type): MoveJournal {
  const deleted = new Map<string, DeletedUnit>();
  const formatted = new Map<string, Map<string, string | null>>();
  const formatsGone = new Map<string, true>();
  let changes = 0;

  const recordFormatsGone = (transaction: Y.Transaction) => {
    Y.iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
      if (!(struct instanceof Y.Item) || !(struct.content instanceof Y.ContentFormat)) return;
      const unit = { item: struct, offset: 0 };
      if (!isInsertedIn(transaction, unit)) remember(formatsGone, unitIdOf(unit), true);
    });
  };

  const recordDeleted = (transaction: Y.Transaction) => {
    const gone = unitsInOrder(
      root,
      parentsIn(transaction, transaction.deleteSet),
      (unit) => isDeletedIn(transaction, unit) && !isInsertedIn(transaction, unit),
    );
    if (gone.length === 0) return;
    const added = unitsInOrder(
      root,
      parentsIn(transaction, transaction.insertSet),
      (unit) => isInsertedIn(transaction, unit) && !unit.item.deleted,
    );
    const keyOf = (unit: SharedUnit) => unitKeyOf(unit) ?? '';
    const pairs = matchUnits(gone.map(keyOf), added.map(keyOf)) ?? [];
    const targets = new Map(pairs.map(([index, other]) => [index, added[other] as SharedUnit]));
    if (targets.size > 0) keepDeleted(transaction);
    changes += 1;
    gone.forEach((unit, index) => {
      const target = targets.get(index);
      remember(deleted, unitIdOf(unit), {
        key: keyOf(unit),
        target: target ? unitIdOf(target) : null,
        change: changes,
      });
    });
  };

  const recordFormatted = (transaction: Y.Transaction) => {
    const types = new Set([
      ...parentsIn(transaction, transaction.insertSet),
      ...parentsIn(transaction, transaction.deleteSet),
    ]);
    for (const type of types) {
      for (const [id, keys] of formattedIn(transaction, type)) {
        const held = formatted.get(id) ?? new Map<string, string | null>();
        for (const [key, by] of keys) held.set(key, by);
        remember(formatted, id, held);
      }
    }
  };

  return {
    record(transaction) {
      recordDeleted(transaction);
      recordFormatsGone(transaction);
      recordFormatted(transaction);
    },
    deleted: (unitId) => deleted.get(unitId),
    formatted: (unitId) => formatted.get(unitId),
    formatGone: (itemId) => formatsGone.has(itemId),
  };
}
