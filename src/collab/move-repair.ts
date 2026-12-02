// Carrying the reader's own changes over to text another writer's change copied without them
// (DOCE-COLLAB-4.9). A split, a join or a change of a block's type reaches the shared document as
// text deleted from one block and copied into another, which Yjs cannot express as a move. Text the
// reader typed in the old place at the same moment is left behind or deleted with its block; text
// they deleted, formatted or decided there is back, or plain, in the copy. The reader whose change
// it was puts it right, once: their typing moves to the same place in the copy, and their deletions
// and formatting are made again there. Nobody else can, since the room keeps no trace of a deletion
// of text that another writer deleted too.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import { markFormat } from './delta.js';
import { matchUnits } from './kept-text.js';
import { addEdit, type CopyIndex, createCopyIndex, type Edits } from './move-edits.js';
import { comparePaths } from './move-journal.js';
import { settleOverlaps, unitById } from './move-overlap.js';
import {
  hasOwnPart,
  type MoveRepairInput,
  type Placed,
  placedUnits,
  regionOf,
  sourcesOf,
} from './move-regions.js';
import { placeStrays } from './move-strays.js';
import {
  isInsertedIn,
  isVisible,
  nodeAtPath,
  parentOf,
  pathOf,
  type SharedUnit,
  unitIdOf,
  unitKeyOf,
  unitsOf,
} from './shared-units.js';

/** A unit of the content after the change, in its block. */
interface CopyUnit {
  readonly unit: SharedUnit;
  readonly type: Y.Type;
}

// The units a change inserted that are in the content after it, in document order.
function copyUnitsOf(input: MoveRepairInput): CopyUnit[] {
  const types = new Set<Y.Type>();
  Y.iterateStructsByIdSet(input.transaction, input.transaction.insertSet, (struct) => {
    if (struct instanceof Y.Item && struct.countable && !struct.deleted) {
      const parent = parentOf(struct);
      if (parent && struct.parentSub === null) types.add(parent);
    }
  });
  // Only text is copied; a block a change inserts is read through the text it holds.
  const isText = (path: number[] | null): path is number[] =>
    !!path && !!nodeAtPath(input.after, path)?.node.inlineContent;
  const ordered = [...types]
    .map((type) => ({ type, path: pathOf(type, input.root, isVisible) }))
    .filter((entry): entry is { type: Y.Type; path: number[] } => isText(entry.path))
    .sort((a, b) => comparePaths(a.path, b.path));
  return ordered.flatMap(({ type }) =>
    unitsOf(type)
      .filter((unit) => isVisible(unit) && isInsertedIn(input.transaction, unit))
      .map((unit) => ({ unit, type })),
  );
}

const keyOf = (unit: SharedUnit): string => unitKeyOf(unit) ?? '';

interface RegionRepair {
  readonly input: MoveRepairInput;
  readonly copies: readonly CopyUnit[];
  readonly at: CopyIndex;
  readonly edits: Edits;
  readonly source: Y.Type;
  /** The copy units a repair has placed a unit of the region on. */
  readonly used: Set<number>;
}

// Whether the room had not taken the reader's format item when the change reached them, so the
// change was made without it. Formatting the room had is the writer of the move's to carry over.
function isUnseenFormat(input: MoveRepairInput, by: string | null): boolean {
  const item = by && input.root.doc ? unitById(input.root.doc, by) : null;
  return !by || (!!item && input.unconfirmed(item));
}

// The reader's formatting of a taken unit that the change did not see, made again on its copy.
function formatCopy(repair: RegionRepair, placed: Placed, copy: CopyUnit): void {
  const keys = repair.input.journal.formatted(unitIdOf(placed.unit));
  const node = repair.at.nodeOf(copy.type, copy.unit);
  if (!keys || !placed.node || !node) return;
  const was = markFormat(placed.node.marks) ?? {};
  const is = markFormat(node.marks) ?? {};
  const format: Record<string, unknown> = {};
  for (const [key, by] of keys) {
    if (!isUnseenFormat(repair.input, by)) continue;
    if (JSON.stringify(was[key] ?? null) !== JSON.stringify(is[key] ?? null))
      format[key] = was[key] ?? null;
  }
  if (Object.keys(format).length === 0) return;
  addEdit(repair.edits, copy.type, {
    kind: 'format',
    at: repair.at.indexOf(copy.type, copy.unit),
    format,
  });
}

// The reader's deletions in a gap between kept units, matched with the copy's units there and
// deleted again; gives the copy index each matched one stands for.
function deleteAgain(
  repair: RegionRepair,
  gap: readonly Placed[],
  range: { from: number; to: number },
): Map<Placed, number> {
  const matched = new Map<Placed, number>();
  const deleted = gap.filter((each) => each.role === 'deleted');
  if (deleted.length === 0 || range.to <= range.from) return matched;
  const keys = deleted.map((each) => repair.input.journal.deleted(unitIdOf(each.unit))?.key ?? '');
  const candidates = repair.copies.slice(range.from, range.to);
  const pairs = matchUnits(
    keys,
    candidates.map((c) => keyOf(c.unit)),
  );
  // Only runs: a few letters of later text that match deleted ones are no copy of them.
  for (const [index, other] of inRuns(pairs ?? [], Math.min(3, keys.length))) {
    const copy = candidates[other] as CopyUnit;
    matched.set(deleted[index] as Placed, range.from + other);
    repair.used.add(range.from + other);
    addEdit(repair.edits, copy.type, {
      kind: 'delete',
      at: repair.at.indexOf(copy.type, copy.unit),
    });
  }
  return matched;
}

// The reader's typing the change took with its block, or left beside the text it took, without
// having seen it, put at its place in the copy: after the copy of the unit before it, or before
// that of the next. Typing inside text the change deleted rather than copied goes with it.
function restoreUnseen(
  repair: RegionRepair,
  gap: readonly Placed[],
  bounds: { last: number; next: number; matched: ReadonlyMap<Placed, number> },
): void {
  let after = bounds.last;
  let run: Node[] = [];
  const flush = () => {
    const anchor = repair.copies[after >= 0 ? after : bounds.next];
    if (run.length > 0 && anchor) {
      const at = repair.at.indexOf(anchor.type, anchor.unit) + (after >= 0 ? 1 : 0);
      addEdit(repair.edits, anchor.type, { kind: 'insert', at, nodes: run });
    }
    run = [];
  };
  const dropped = gap.map((each) => each.role === 'taken');
  gap.forEach((each, index) => {
    const copy = bounds.matched.get(each);
    if (copy !== undefined) {
      flush();
      after = copy;
    } else if (
      (each.role === 'unseen' || each.role === 'stranded') &&
      each.node &&
      !(dropped.slice(0, index).includes(true) && dropped.slice(index + 1).includes(true))
    ) {
      run.push(each.node);
      if (each.role === 'stranded') {
        const at = repair.at.indexOf(repair.source, each.unit);
        addEdit(repair.edits, repair.source, { kind: 'delete', at });
      }
    }
  });
  flush();
}

// The copy units a gap may hold: between the last and next kept units, or to the end of the last
// one's block, or from the start of the next one's block.
function gapRange(copies: readonly CopyUnit[], last: number, next: number) {
  if (last >= 0 && next >= 0) return { from: last + 1, to: next };
  if (last >= 0) {
    let to = last + 1;
    while (to < copies.length && copies[to]?.type === copies[last]?.type) to += 1;
    return { from: last + 1, to };
  }
  let from = next;
  while (from > 0 && copies[from - 1]?.type === copies[next]?.type) from -= 1;
  return { from, to: next };
}

// The pairs that lie in runs of at least `least` units consecutive on both sides: a shorter run is
// as likely letters that happen to match as text that moved.
function inRuns(pairs: readonly [number, number][], least: number): [number, number][] {
  const kept: [number, number][] = [];
  let run: [number, number][] = [];
  const close = () => {
    if (run.length >= least) kept.push(...run);
    run = [];
  };
  for (const pair of pairs) {
    const previous = run.at(-1);
    if (previous && (previous[0] + 1 !== pair[0] || previous[1] + 1 !== pair[1])) close();
    run.push(pair);
  }
  close();
  return kept;
}

// Where each unit of a region went in the copy. The units the change took and those the reader
// deleted are matched together when that places as many taken units as matching the taken ones
// alone, so a deleted unit is matched only with a unit no taken one stands for; otherwise the taken
// units alone are matched. None when no run of the taken units is placed.
function counterpartsOf(repair: RegionRepair, region: readonly Placed[]): Map<Placed, number> {
  const { journal } = repair.input;
  const copyKeys = repair.copies.map((copy) => keyOf(copy.unit));
  const taken = region.filter((each) => each.role === 'taken' || each.role === 'unseen');
  const least = Math.min(3, taken.length);
  const match = (units: readonly Placed[]) => {
    const keys = units.map((each) =>
      each.role === 'deleted'
        ? (journal.deleted(unitIdOf(each.unit))?.key ?? '')
        : keyOf(each.unit),
    );
    const found = new Map<Placed, number>();
    const runs = inRuns(matchUnits(keys, copyKeys) ?? [], Math.min(3, units.length));
    for (const [index, other] of runs) found.set(units[index] as Placed, other);
    return found;
  };
  const placedCount = (found: Map<Placed, number>) =>
    taken.filter((each) => found.has(each)).length;
  const both = match(region.filter((each) => ['taken', 'unseen', 'deleted'].includes(each.role)));
  const alone = match(taken);
  const found = placedCount(both) >= placedCount(alone) ? both : alone;
  // A copy holds a run of what the change took: text typed after the reader's deletion, which only
  // shares letters with the taken text or the deleted text, copies nothing.
  return placedCount(found) >= least ? found : new Map();
}

function repairRegion(repair: RegionRepair, region: readonly Placed[]): void {
  const counterpart = counterpartsOf(repair, region);
  if (counterpart.size === 0) return;
  for (const copy of counterpart.values()) repair.used.add(copy);
  let last = -1;
  let gap: Placed[] = [];
  const close = (next: number) => {
    const matched = deleteAgain(repair, gap, gapRange(repair.copies, last, next));
    restoreUnseen(repair, gap, { last, next, matched });
    gap = [];
  };
  for (const each of region) {
    const copy = counterpart.get(each);
    if (copy === undefined) {
      gap.push(each);
      continue;
    }
    close(copy);
    const unit = repair.copies[copy] as CopyUnit;
    if (each.role === 'deleted')
      addEdit(repair.edits, unit.type, {
        kind: 'delete',
        at: repair.at.indexOf(unit.type, unit.unit),
      });
    else formatCopy(repair, each, unit);
    last = copy;
  }
  close(-1);
}

/** The edits that carry the reader's own changes over to the text a change copied. */
export function findMoveRepairs(input: MoveRepairInput): Edits {
  const edits: Edits = new Map();
  const copies = copyUnitsOf(input);
  const used = new Set<number>();
  const at = createCopyIndex(input.after, input.root);
  for (const source of sourcesOf(input.transaction)) {
    const placed = placedUnits(input, source);
    const region = placed ? regionOf(placed) : [];
    if (hasOwnPart(input, region)) repairRegion({ input, copies, at, edits, source, used }, region);
  }
  if (!input.mayEdit) return edits;
  placeStrays({ ...input, schema: input.after.type.schema }, at, edits);
  if (copies.length === 0) return edits;
  const remove = (unit: SharedUnit) => {
    const type = parentOf(unit.item);
    if (type) addEdit(edits, type, { kind: 'delete', at: at.indexOf(type, unit) });
  };
  // Runs as long as the text the reader had: a few letters typed beside it are not a copy of it.
  const match = (a: readonly string[], b: readonly string[]) =>
    inRuns(matchUnits(a, b) ?? [], Math.min(3, a.length));
  settleOverlaps({ ...input, copies, used, match, keyOf, remove }, input.root);
  return edits;
}
