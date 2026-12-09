// An undo of the writer's own change as the steps that take it back, mapped onto the document as it
// now is, for a change the undo manager cannot revert by its items: a change of blocks another
// writer has edited in since, or a change another writer's change of blocks re-created
// (DOCE-COLLAB-6.11). What another writer inserted since stays: text is kept out of what the undo
// deletes, and a block holding it, such as a table they typed in, stays whole.

import type { Fragment, Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  type Mappable,
  Mapping,
  ReplaceAroundStep,
  ReplaceStep,
  replaceStep,
  type Step,
} from 'prosemirror-transform';
import { addMarkInOrder } from '../model/schema/mark-order.js';
import { isString } from '../utils/value-guards.js';
import type { LoggedStep, Range, StepLog } from './undo-log.js';
import { tableInverse, tableReads, tablesWithin, writeReads } from './undo-tables.js';

/** An undo made as steps: the change, and whether it kept a block for another writer's text. */
interface InverseChange {
  readonly tr: Transaction;
  readonly kept: boolean;
  /** The number of the logged step each step of `tr` takes back, or null (`markMirrors`). */
  readonly mirrors: readonly (number | null)[];
  /** What other writers inserted since that holds text, where it now is. */
  readonly inserted: readonly Range[];
  /** The tables inside the blocks it kept whole for another writer's text. */
  readonly keptTables: ReadonlySet<string>;
}

const mapRange = ([from, to]: Range, map: Mappable): Range => [map.map(from, -1), map.map(to, 1)];

const overlaps = (a: Range, b: Range) => a[0] <= b[1] && b[0] <= a[1];

// The logged steps from `first` on, or null when the log no longer holds one.
function stepsFrom(log: StepLog, first: number): LoggedStep[] | null {
  const steps: LoggedStep[] = [];
  for (let index = first; index < log.end; index += 1) {
    const step = log.at(index);
    if (!step) return null;
    steps.push(step);
  }
  return steps;
}

// Whether a later step leaves the shared items of the writer's change no longer standing for it:
// another writer's change of the same blocks where either side changed blocks, or an undo made as
// steps there, which put text back as new items.
const replacesItems = (step: LoggedStep, changedBlocks: boolean) =>
  step.mirror !== null || (step.kind === 'other' && (changedBlocks || step.structural));

// Whether another writer's step changed only marks over the places in `region`.
const restyles = ({ restyled }: LoggedStep, region: readonly Range[]) =>
  restyled !== null && region.some((range) => overlaps(range, restyled));

/**
 * Whether the writer's own steps `own` (log numbers, in order) need taking back as steps rather than
 * by the undo manager: another writer has since changed the blocks they changed, and either side
 * changed blocks, or an earlier undo made as steps changed them.
 */
export function needsInverse(log: StepLog, own: readonly number[]): boolean {
  const first = own[0];
  const steps = first === undefined ? null : stepsFrom(log, first);
  if (first === undefined || !steps) return false;
  const mine = new Set(own);
  let region: Range[] = [];
  let cells: Range[] = [];
  let changedBlocks = false;
  for (const [offset, step] of steps.entries()) {
    region = region.map((range) => mapRange(range, step.map));
    cells = cells.map((range) => mapRange(range, step.map));
    if (mine.has(first + offset)) {
      if (step.blocks) region.push(step.blocks);
      if (step.cells) cells.push(step.cells);
      changedBlocks ||= step.structural;
    } else if (step.inserted.some((range) => cells.some((each) => overlaps(each, range)))) {
      // Cells the writer added that another writer has typed in since: reverting the items would
      // delete the cells with their text (DOCE-TABLES-1.8).
      return true;
    } else if (restyles(step, region)) {
      // Another writer's marks over the place: text the manager put back there would take them on.
      return true;
    } else if (step.blocks && replacesItems(step, changedBlocks)) {
      const { blocks } = step;
      if (region.some((range) => overlaps(range, blocks))) return true;
    }
  }
  return false;
}

// The text inside text blocks between two positions, as ranges, without the kept ranges.
function textPieces(doc: Node, [from, to]: Range, kept: readonly Range[]): Range[] {
  const pieces: Range[] = [];
  const ordered = [...kept].sort((a, b) => a[0] - b[0]);
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    let start = Math.max(from, pos + 1);
    const end = Math.min(to, pos + node.nodeSize - 1);
    for (const [keepFrom, keepTo] of ordered) {
      if (keepTo <= start || keepFrom >= end) continue;
      if (keepFrom > start) pieces.push([start, keepFrom]);
      start = Math.max(start, keepTo);
    }
    if (end > start) pieces.push([start, end]);
    return false;
  });
  return pieces;
}

// The blocks wholly inside a range that hold another writer's insertion, which the undo keeps.
function keptBlocks(doc: Node, [from, to]: Range, kept: readonly Range[]): Range[] {
  const blocks: Range[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isInline) return false;
    const whole: Range = [pos, pos + node.nodeSize];
    if (whole[0] < from || whole[1] > to) return true;
    if (!kept.some((range) => range[0] >= whole[0] && range[1] <= whole[1])) return false;
    blocks.push(whole);
    return false;
  });
  return blocks;
}

// The ranges of a range left when blocks are taken out of it.
function between([from, to]: Range, blocks: readonly Range[]): Range[] {
  const gaps: Range[] = [];
  let start = from;
  for (const [blockFrom, blockTo] of blocks) {
    if (blockFrom > start) gaps.push([start, blockFrom]);
    start = Math.max(start, blockTo);
  }
  if (to > start) gaps.push([start, to]);
  return gaps;
}

// What a deletion across blocks leaves standing, in order: the blocks it keeps whole, and the text
// other writers typed in the blocks it joins, which the join brings together.
function keptParts([from, to]: Range, blocks: readonly Range[], inside: readonly Range[]): Range[] {
  const loose = inside.flatMap(([start, end]): Range[] =>
    blocks.some(([a, b]) => start >= a && end <= b)
      ? []
      : [[Math.max(start, from), Math.min(end, to)]],
  );
  return [...blocks, ...loose].sort((a, b) => a[0] - b[0]);
}

type Applied = 'applied' | 'kept' | 'failed';

const applyExactly = (tr: Transaction, step: Step): Applied =>
  tr.maybeStep(step).failed ? 'failed' : 'applied';

// A lift, wrap or retype taken back that no longer applies, because another writer has since
// removed or changed the blocks around it, such as the list a lifted item came out of, leaves the
// block as it now is, kept for them: reverting by items would put its text back into blocks no
// longer there.
const applyAround = (tr: Transaction, step: ReplaceAroundStep): Applied =>
  tr.maybeStep(step).failed ? 'kept' : 'applied';

// Applies a step as it is. A join or a deletion of blocks whose edges others' changes have moved
// that no longer applies deletes the same range, fitted to the blocks there; a fitted deletion that
// changes nothing, as a join into a block another writer has retyped or wrapped since, keeps that
// block for them.
function applyOrFit(tr: Transaction, step: ReplaceStep, inline: boolean): Applied {
  const exact = applyExactly(tr, step);
  if (exact !== 'failed' || inline || step.slice.size > 0) return exact;
  const fitted = replaceStep(tr.doc, step.from, step.to);
  const result = fitted?.apply(tr.doc);
  if (!fitted || !result?.doc) return 'failed';
  if (result.doc.eq(tr.doc)) return 'kept';
  tr.step(fitted);
  return 'applied';
}

// A block boundary taken back whose place another writer's change of blocks covered, put back at
// the edge of that change where blocks still meet, as between two paragraphs of a list item; null
// where the edge is inside text, which has no boundary left to put back.
function atEdge(step: Step | null, map: Mappable, doc: Node): Step | null {
  if (!(step instanceof ReplaceStep) || step.from !== step.to || step.slice.size === 0) return null;
  const $pos = doc.resolve(map.map(step.from, 1));
  const { parent, parentOffset } = $pos;
  // An edge at the very start or end of a text block meets the blocks beside it.
  let pos: number | null = $pos.pos;
  if (parent.inlineContent) {
    if (parentOffset === parent.content.size) pos = $pos.after();
    else pos = parentOffset === 0 ? $pos.before() : null;
  }
  return pos === null ? null : new ReplaceStep(pos, pos, step.slice);
}

// Puts back what a step removed. Blocks that no longer fit where they were, as a list item split
// again after another writer deleted the paragraph it held, stay as they are, kept for them: an
// item revert there would leave an empty list item.
function putBack(tr: Transaction, step: ReplaceStep, inline: boolean): Applied {
  const result = applyExactly(tr, step);
  return result === 'failed' && !inline ? 'kept' : result;
}

// Whether content holds inline content, such as text another writer wrote.
function holdsText(content: Fragment): boolean {
  let holds = false;
  content.descendants((node) => {
    holds ||= node.isInline;
    return !holds;
  });
  return holds;
}

// Whether the pieces are the whole range, in one piece.
const isWhole = (pieces: readonly Range[], [from, to]: Range) =>
  pieces.length === 1 && pieces[0]?.[0] === from && pieces[0][1] === to;

// Deletes the pieces of a step's range outside the blocks kept whole for another writer's text,
// and puts back what the step put back where no block is kept. Blocks kept whole while the step
// puts back text they replaced would hold the text twice; empty blocks they replaced, as the empty
// paragraph a table was inserted in, stay out: the kept blocks stand in their place.
function deleteAround(
  tr: Transaction,
  step: ReplaceStep,
  { blocks, pieces, keptTables }: { blocks: Range[]; pieces: Range[]; keptTables: Set<string> },
): Applied {
  if (blocks.length > 0 && holdsText(step.slice.content)) return 'failed';
  for (const block of blocks) for (const id of tablesWithin(tr.doc, block)) keptTables.add(id);
  for (const [from, to] of pieces.reverse()) tr.delete(from, to);
  if (blocks.length > 0) return 'kept';
  if (step.slice.size > 0) tr.replace(step.from, step.from, step.slice);
  return 'applied';
}

// Applies one mapped inverse step, keeping another writer's insertions: whether it kept a block, or
// failed when the step no longer applies. The tables of blocks it kept go in `keptTables`.
function applyKeeping(
  tr: Transaction,
  step: Step,
  { inline, kept, keptTables }: { inline: boolean; kept: Range[]; keptTables: Set<string> },
): Applied {
  if (step instanceof ReplaceAroundStep) return applyAround(tr, step);
  if (!(step instanceof ReplaceStep)) return applyExactly(tr, step);
  if (step.from === step.to) return putBack(tr, step, inline);
  const range: Range = [step.from, step.to];
  const inside = kept.filter(([from, to]) => to > from && from < range[1] && to > range[0]);
  const blocks = inline ? [] : keptBlocks(tr.doc, range, inside);
  const pieces = inline
    ? textPieces(tr.doc, range, inside)
    : between(range, keptParts(range, blocks, inside));
  // Nothing to keep inside, and for text, all of it in one block: the step applies as it is.
  if (inside.length === 0 && (!inline || isWhole(pieces, range)))
    return applyOrFit(tr, step, inline);
  return deleteAround(tr, step, { blocks, pieces, keptTables });
}

// The step that takes back a logged step, mapped onto the document as it now is; null when there is
// none, and 'gone' for a change of blocks whose place another writer has deleted, which is kept as
// they left it: reverting it by its items would write back what they deleted.
function inverseNow(step: LoggedStep, later: Mappable, doc: Node): Step | 'gone' | null {
  if (!step.inverse) return null;
  if (!step.structural) return step.inverse.map(later);
  return step.inverse.map(later) ?? atEdge(step.inverse, later, doc) ?? 'gone';
}

/**
 * The change that takes back the writer's own steps `own` (log numbers, in order) on `state`'s
 * document, mapped through every step since; null when the log no longer holds them or one of them
 * no longer applies, which would take back only part of the change. A table the undo changes is
 * left as the shared document reads it by its columns (DOCE-TABLES-1.8): a row put back reads an
 * empty cell in a column another writer added since, and a cell of a column the undo takes out
 * goes with it, unless another writer typed in it: such a table is kept whole as it is.
 */
export function buildInverse(
  log: StepLog,
  { own, state }: { own: readonly number[]; state: EditorState },
): InverseChange | null {
  const first = inverseKeeping(log, { own, state }, new Set());
  if (!first) return null;
  const { reads, lost } = tableReads(first, state.doc);
  // A table kept whole stays as it is: the writer's own steps inside it, such as the columns it
  // was made with, are kept with it, or the undo would rewrite what another writer typed in.
  const whole = new Set([...lost, ...first.keptTables]);
  if (whole.size === 0) return writeReads(first, reads);
  const change = inverseKeeping(log, { own, state }, whole);
  return change && writeReads(change, tableReads(change, state.doc).reads);
}

// Takes back a step that changed only marks and block attributes by its mark and attribute steps,
// mapped onto the document as it now is: a mark it puts back stays off what other writers inserted
// since and takes its place among their marks in canonical order, and a part whose place is gone
// is left out.
function applyRestyle(
  tr: Transaction,
  parts: readonly Step[],
  { later, kept }: { later: Mappable; kept: readonly Range[] },
): void {
  for (const part of parts) {
    const mapped = part.map(later);
    if (!(mapped instanceof AddMarkStep)) {
      if (mapped) tr.maybeStep(mapped);
      continue;
    }
    for (const [from, to] of textPieces(tr.doc, [mapped.from, mapped.to], kept))
      addMarkInOrder(tr, { from, to }, mapped.mark);
  }
}

// Records the steps an undo applied for one logged step: their maps go on the mapping, and a single
// step that takes the logged step back alone mirrors it (`markMirrors`).
function record(
  applied: readonly Step[],
  { mapping, mirrors }: { mapping: Mapping; mirrors: (number | null)[] },
  taken: { offset: number; index: number } | null,
): void {
  const alone = applied.length === 1 ? taken : null;
  for (const each of applied) mapping.appendMap(each.getMap(), alone?.offset);
  mirrors.push(...applied.map(() => alone?.index ?? null));
}

// The mapping through the logged steps from `first` on. A step an earlier undo took back and the
// step that did map through each other as through nothing, so a change the undo put back is found
// where it was.
function mappingFrom(steps: readonly LoggedStep[], first: number): Mapping {
  const mapping = new Mapping();
  for (const step of steps) {
    const mirror = step.mirror !== null && step.mirror >= first ? step.mirror - first : undefined;
    mapping.appendMap(step.map, mirror);
  }
  return mapping;
}

// What other writers inserted since, where it now is, that holds text: empty blocks they added,
// such as the cells of a column, go with the blocks the undo takes out.
function insertedSince(
  steps: readonly LoggedStep[],
  { mapping, doc }: { mapping: Mapping; doc: Node },
): Range[] {
  return steps
    .flatMap((step, offset) =>
      step.inserted.map(([from, to]): Range => {
        const later = mapping.slice(offset + 1);
        return [later.map(from, 1), later.map(to, -1)];
      }),
    )
    .filter(([from, to]) => to > from && holdsText(doc.slice(from, to).content));
}

function inverseKeeping(
  log: StepLog,
  { own, state }: { own: readonly number[]; state: EditorState },
  wholeTables: ReadonlySet<string>,
): InverseChange | null {
  const first = own[0];
  const steps = first === undefined ? null : stepsFrom(log, first);
  if (first === undefined || !steps) return null;
  const mapping = mappingFrom(steps, first);
  let kept = insertedSince(steps, { mapping, doc: state.doc });
  const tr = state.tr;
  const mirrors: (number | null)[] = [];
  const keptTables = new Set<string>();
  let keptBlock = false;
  for (const index of [...own].reverse()) {
    const offset = index - first;
    const step = steps[offset];
    if (!step) continue;
    const later = mapping.slice(offset + 1);
    if (step.restyle) {
      const done = tr.steps.length;
      applyRestyle(tr, step.restyle, { later, kept });
      record(tr.steps.slice(done), { mapping, mirrors }, null);
      continue;
    }
    const mapped = tableInverse(step, inverseNow(step, later, tr.doc), {
      doc: tr.doc,
      wholeTables,
    });
    keptBlock ||= mapped === 'gone' || mapped === 'kept';
    if (mapped === null || isString(mapped)) continue;
    const done = tr.steps.length;
    const result = applyKeeping(tr, mapped, { inline: !step.structural, kept, keptTables });
    if (result === 'failed') return null;
    keptBlock ||= result === 'kept';
    const applied = tr.steps.slice(done);
    record(applied, { mapping, mirrors }, { offset, index });
    const now = new Mapping(applied.map((each) => each.getMap()));
    kept = kept.map(([from, to]) => [now.map(from, 1), now.map(to, -1)]);
  }
  return { tr, kept: keptBlock, mirrors, inserted: kept, keptTables };
}
