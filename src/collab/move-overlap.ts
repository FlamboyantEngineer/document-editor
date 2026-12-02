// A change from elsewhere that copied text the reader had already deleted or moved themselves
// (DOCE-COLLAB-4.9). Where the reader deleted it, the deletion is made again on the copy. Where the
// reader's own change copied it too, as two splits or two changes of one paragraph's type at once
// do, one copy keeps the text: the change that moved less of it, so a split inside another's moved
// part keeps its own part, and between changes that moved the same text, the one made by the lower
// Yjs client. The reader whose copy loses deletes its text from it, so both readers end alike.

import * as Y from '@y/y';
import { comparePaths, type MoveJournal } from './move-journal.js';
import {
  isDeletedIn,
  isInsertedIn,
  isVisible,
  itemsOf,
  parentOf,
  pathOf,
  type SharedUnit,
  unitIdOf,
  unitsOf,
} from './shared-units.js';

/** A unit the change inserted, in its block. */
interface CopiedUnit {
  readonly unit: SharedUnit;
  readonly type: Y.Type;
}

/** What finding overlaps reads, and where it adds the deletions it finds. */
interface OverlapInput {
  readonly transaction: Y.Transaction;
  readonly journal: MoveJournal;
  readonly client: number;
  /** The units the change inserted, in document order, and those a repair already placed. */
  readonly copies: readonly CopiedUnit[];
  readonly used: ReadonlySet<number>;
  readonly match: (a: readonly string[], b: readonly string[]) => [number, number][];
  readonly keyOf: (unit: SharedUnit) => string;
  readonly remove: (unit: SharedUnit) => void;
}

// The types an item holds, itself and all below it.
function typesUnder(item: Y.Item): Y.Type[] {
  if (!(item.content instanceof Y.ContentType)) return [];
  const type = item.content.type;
  return [type, ...itemsOf(type).flatMap(typesUnder)];
}

// The blocks beside the outermost block a change inserted around `type`, or beside `type` when
// the change inserted none: those the change or the reader deleted, and the first kept one, which
// a split keeps its head in. Text added to a kept block came from a deleted one, as a join's.
function blocksBeside(type: Y.Type, transaction: Y.Transaction): Y.Type[] {
  let top = type._item;
  while (top && isInsertedIn(transaction, { item: top, offset: 0 })) {
    const parent = parentOf(top);
    if (!parent?._item || !isInsertedIn(transaction, { item: parent._item, offset: 0 })) break;
    top = parent._item;
  }
  if (!top) return [];
  const inserted = isInsertedIn(transaction, { item: top, offset: 0 });
  const beside: Y.Item[] = [];
  const passes = (item: Y.Item) => item.deleted || isInsertedIn(transaction, { item, offset: 0 });
  for (const step of ['left', 'right'] as const) {
    let item = top[step];
    while (item && passes(item)) {
      if (item.deleted) beside.push(item);
      item = item[step];
    }
    if (item && inserted) beside.push(item);
  }
  return beside.flatMap(typesUnder);
}

// The reader's deletions in a block, made before the change, in order.
function deletedBefore(input: OverlapInput, type: Y.Type): SharedUnit[] {
  return unitsOf(type).filter(
    (unit) =>
      unit.item.deleted &&
      !isDeletedIn(input.transaction, unit) &&
      input.journal.deleted(unitIdOf(unit)) !== undefined,
  );
}

/** The unit with an id, if the document still holds it. */
export function unitById(doc: Y.Doc, id: string): SharedUnit | null {
  const [client, clock] = id.split(':').map(Number) as [number, number];
  const structs = doc.store.clients.get(client);
  if (!structs) return null;
  const struct = structs[Y.findIndexSS(structs, clock)];
  if (!(struct instanceof Y.Item)) return null;
  return { item: struct, offset: clock - struct.id.clock };
}

// The reader's copies of matched units that lose to the change's: when the change copied less text
// from the block than the reader's change moved from it, or as much and the reader's client is the
// higher one. A change that copied more keeps the reader's smaller part where the reader put it.
function losingTargets(
  input: OverlapInput,
  overlap: { block: SharedUnit[]; matched: SharedUnit[]; copied: number; theirs: number },
): string[] {
  const { block, matched, copied, theirs } = overlap;
  const byChange = new Map<number, SharedUnit[]>();
  for (const unit of matched) {
    const entry = input.journal.deleted(unitIdOf(unit));
    if (entry?.target) byChange.set(entry.change, [...(byChange.get(entry.change) ?? []), unit]);
  }
  const targets: string[] = [];
  for (const [change, units] of byChange) {
    const moved = block.filter((unit) => {
      const entry = input.journal.deleted(unitIdOf(unit));
      return entry?.target && entry.change === change;
    }).length;
    if (copied > moved || (copied === moved && input.client < theirs)) continue;
    for (const unit of units) targets.push(input.journal.deleted(unitIdOf(unit))?.target ?? '');
  }
  return targets;
}

// Whether a run the change inserted can be a copy of the reader's text: in a block it inserted, as
// a split's, or whole in a block it kept, as a join appends it. Typing beside the reader's moved
// text in a block that was already there copies nothing.
function isCopy(transaction: Y.Transaction, first: CopiedUnit, whole: boolean): boolean {
  const block = first.type._item;
  return whole || (!!block && isInsertedIn(transaction, { item: block, offset: 0 }));
}

function overlapRun(input: OverlapInput, run: readonly CopiedUnit[], doc: Y.Doc): void {
  const first = run[0] as CopiedUnit;
  const theirs = first.unit.item.id.client;
  for (const type of blocksBeside(first.type, input.transaction)) {
    const block = deletedBefore(input, type);
    if (block.length === 0) continue;
    const keys = block.map((unit) => input.journal.deleted(unitIdOf(unit))?.key ?? '');
    const pairs = input.match(
      keys,
      run.map((copy) => input.keyOf(copy.unit)),
    );
    if (pairs.length === 0 || !isCopy(input.transaction, first, pairs.length === run.length))
      continue;
    const matched: SharedUnit[] = [];
    for (const [index, other] of pairs) {
      const unit = block[index] as SharedUnit;
      if (input.journal.deleted(unitIdOf(unit))?.target) matched.push(unit);
      else input.remove((run[other] as CopiedUnit).unit);
    }
    const copied = pairs.length;
    for (const id of losingTargets(input, { block, matched, copied, theirs })) {
      const target = unitById(doc, id);
      if (target && isVisible(target)) input.remove(target);
    }
    return;
  }
}

// The units the change deleted, those it inserted too included, in document order: what it
// moved of its own or of text the reader still saw.
function takenUnits(transaction: Y.Transaction, root: Y.Type): SharedUnit[] {
  const types = new Set<Y.Type>();
  Y.iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
    const parent = struct instanceof Y.Item && struct.parentSub === null ? parentOf(struct) : null;
    if (parent && struct.countable) types.add(parent);
  });
  return [...types]
    .map((type) => ({ type, path: pathOf(type, root, () => true) }))
    .filter((entry): entry is { type: Y.Type; path: number[] } => entry.path !== null)
    .sort((a, b) => comparePaths(a.path, b.path))
    .flatMap(({ type }) => unitsOf(type).filter((unit) => isDeletedIn(transaction, unit)));
}

// The copies that stand for text the change itself deleted: a move of that text, as the repair of
// a writer whose typing a split had stranded sends, and not a second copy of the reader's.
function ownMoves(input: OverlapInput, root: Y.Type, open: readonly number[]): Set<number> {
  const taken = takenUnits(input.transaction, root).map(input.keyOf);
  if (taken.length === 0) return new Set();
  const keys = open.map((index) => input.keyOf((input.copies[index] as CopiedUnit).unit));
  return new Set(input.match(taken, keys).map(([, other]) => open[other] as number));
}

/** Finds the copies a change made of text the reader had deleted or moved, and settles them. */
export function settleOverlaps(input: OverlapInput, root: Y.Type): void {
  const doc = root.doc;
  if (!doc) return;
  const open = input.copies.map((_, index) => index).filter((index) => !input.used.has(index));
  const moved = ownMoves(input, root, open);
  const settled = (index: number) => input.used.has(index) || moved.has(index);
  let run: CopiedUnit[] = [];
  const close = () => {
    if (run.length > 0) overlapRun(input, run, doc);
    run = [];
  };
  input.copies.forEach((copy, index) => {
    if (settled(index) || (run.length > 0 && run.at(-1)?.type !== copy.type)) close();
    if (!settled(index)) run.push(copy);
  });
  close();
}
