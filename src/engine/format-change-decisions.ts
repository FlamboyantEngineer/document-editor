// Deciding a format change among others on its run (DOCE-SUGGESTIONS-4.6). Rejecting one restores
// what it recorded: on the run when it is the newest change of a type, else as what the change
// over it recorded, which then changes the type from there. Accepting one settles each type it
// changes, so the older changes of that type go. A change left changing a type to what it
// recorded changes nothing and drops it; one left changing no type goes.

import type { Mark } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { addMarkInOrder } from '../model/schema/mark-order.js';
import {
  chainOf,
  changedToOf,
  changedTypesOf,
  formatChangesOf,
  type RecordedMark,
  recordedMarkOf,
  sameRecorded,
} from './format-change-marks.js';

/** The types a format change no longer changes, and what it now records for others. */
interface Rewrite {
  readonly dropped: Set<string>;
  readonly recorded: Map<string, RecordedMark | null>;
}

type Range = readonly [number, number];

// A format change rewritten: types dropped and recordings replaced; null when it changes none.
function rewritten(record: Mark, marks: readonly Mark[], rewrite: Rewrite): Mark | null {
  const types = [...changedTypesOf(record, marks)].filter((type) => !rewrite.dropped.has(type));
  if (!types.length) return null;
  const before = (record.attrs.before as RecordedMark[]).filter(
    (mark) => !rewrite.recorded.has(mark.type),
  );
  for (const mark of rewrite.recorded.values()) if (mark) before.push(mark);
  return record.type.create({ ...record.attrs, before, changed: types.sort() });
}

// Puts each rewrite on the run in place of the format change it rewrites.
function applyRewrites(
  tr: Transaction,
  { range: [from, to], marks }: { range: Range; marks: readonly Mark[] },
  rewrites: ReadonlyMap<Mark, Rewrite>,
) {
  for (const [record, rewrite] of rewrites) {
    tr.removeMark(from, to, record);
    const next = rewritten(record, marks, rewrite);
    if (next) addMarkInOrder(tr, { from, to }, next);
  }
}

const rewriteOf = (rewrites: Map<Mark, Rewrite>, record: Mark): Rewrite => {
  const found = rewrites.get(record);
  if (found) return found;
  const made = { dropped: new Set<string>(), recorded: new Map<string, RecordedMark | null>() };
  rewrites.set(record, made);
  return made;
};

// Drops from each format change on a run the types it changes to what it recorded.
function dropUnchanged(tr: Transaction, range: Range) {
  const marks = tr.doc.nodeAt(range[0])?.marks ?? [];
  const rewrites = new Map<Mark, Rewrite>();
  for (const record of formatChangesOf(marks)) {
    for (const type of changedTypesOf(record, marks)) {
      if (sameRecorded(recordedMarkOf(record, type), changedToOf(marks, record, type)))
        rewriteOf(rewrites, record).dropped.add(type);
    }
    if (!changedTypesOf(record, marks).size) rewriteOf(rewrites, record);
  }
  applyRewrites(tr, { range, marks }, rewrites);
}

/** Accepts or rejects one format change on the run at a range, as the module describes. */
export function decideFormatChange(
  tr: Transaction,
  range: Range,
  { record, reject }: { record: Mark; reject: boolean },
): void {
  const marks = tr.doc.nodeAt(range[0])?.marks ?? [];
  const { schema } = tr.doc.type;
  const rewrites = new Map<Mark, Rewrite>();
  const restored = new Map<string, RecordedMark | null>();
  for (const type of changedTypesOf(record, marks)) {
    const chain = chainOf(marks, type);
    const at = chain.indexOf(record);
    const over = chain[at + 1];
    if (!reject)
      for (const older of chain.slice(0, at)) rewriteOf(rewrites, older).dropped.add(type);
    else if (over) rewriteOf(rewrites, over).recorded.set(type, recordedMarkOf(record, type));
    else restored.set(type, recordedMarkOf(record, type));
  }
  tr.removeMark(range[0], range[1], record);
  for (const [type, was] of restored) {
    const markType = schema.marks[type];
    if (!markType) continue;
    tr.removeMark(range[0], range[1], markType);
    if (was) tr.addMark(range[0], range[1], markType.create(was.attrs));
  }
  applyRewrites(tr, { range, marks }, rewrites);
  dropUnchanged(tr, range);
}
