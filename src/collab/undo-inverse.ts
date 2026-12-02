// An undo of the writer's own change as the steps that take it back, mapped onto the document as it
// now is, for a change the undo manager cannot revert by its items: a change of blocks another
// writer has edited in since, or a change another writer's change of blocks re-created
// (DOCE-COLLAB-6.11). What another writer inserted since stays: text is kept out of what the undo
// deletes, and a block holding it, such as a table they typed in, stays whole.

import type { Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { type Mappable, Mapping, ReplaceStep, type Step } from 'prosemirror-transform';
import type { LoggedStep, Range, StepLog } from './undo-log.js';

/** An undo made as steps: the change, and whether it kept a block for another writer's text. */
interface InverseChange {
  readonly tr: Transaction;
  readonly kept: boolean;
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

/**
 * Whether the writer's own steps `own` (log numbers, in order) need taking back as steps rather than
 * by the undo manager: another writer has since changed the blocks they changed, and either side
 * changed blocks.
 */
export function needsInverse(log: StepLog, own: readonly number[]): boolean {
  const first = own[0];
  const steps = first === undefined ? null : stepsFrom(log, first);
  if (first === undefined || !steps) return false;
  const mine = new Set(own);
  let region: Range[] = [];
  let changedBlocks = false;
  for (const [offset, step] of steps.entries()) {
    region = region.map((range) => mapRange(range, step.map));
    if (mine.has(first + offset)) {
      if (step.blocks) region.push(step.blocks);
      changedBlocks ||= step.structural;
    } else if (step.kind === 'other' && step.blocks && (changedBlocks || step.structural)) {
      const { blocks } = step;
      if (region.some((range) => overlaps(range, blocks))) return true;
    }
  }
  return false;
}

// The text inside text blocks between two positions, as ranges, without the kept ranges.
function textPieces(doc: Node, [from, to]: Range, kept: readonly Range[]): Range[] {
  const pieces: Range[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    let start = Math.max(from, pos + 1);
    const end = Math.min(to, pos + node.nodeSize - 1);
    for (const [keepFrom, keepTo] of [...kept].sort((a, b) => a[0] - b[0])) {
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
    start = blockTo;
  }
  if (to > start) gaps.push([start, to]);
  return gaps;
}

type Applied = 'applied' | 'kept' | 'failed';

const applyExactly = (tr: Transaction, step: Step): Applied =>
  tr.maybeStep(step).failed ? 'failed' : 'applied';

// Whether the pieces are the whole range, in one piece.
const isWhole = (pieces: readonly Range[], [from, to]: Range) =>
  pieces.length === 1 && pieces[0]?.[0] === from && pieces[0][1] === to;

// Applies one mapped inverse step, keeping another writer's insertions: whether it kept a block, or
// failed when the step no longer applies.
function applyKeeping(
  tr: Transaction,
  step: Step,
  { inline, kept }: { inline: boolean; kept: Range[] },
): Applied {
  if (!(step instanceof ReplaceStep) || step.from === step.to) return applyExactly(tr, step);
  const range: Range = [step.from, step.to];
  const inside = kept.filter(([from, to]) => to > from && from < range[1] && to > range[0]);
  const blocks = inline ? [] : keptBlocks(tr.doc, range, inside);
  const pieces = inline ? textPieces(tr.doc, range, inside) : between(range, blocks);
  // Nothing to keep inside, and for text, all of it in one block: the step applies as it is.
  if (inside.length === 0 && (!inline || isWhole(pieces, range))) return applyExactly(tr, step);
  // Blocks kept whole while the step puts back what they replaced would hold the text twice.
  if (blocks.length > 0 && step.slice.size > 0) return 'failed';
  for (const [from, to] of pieces.reverse()) tr.delete(from, to);
  if (step.slice.size > 0) tr.replace(step.from, step.from, step.slice);
  return blocks.length > 0 ? 'kept' : 'applied';
}

/**
 * The change that takes back the writer's own steps `own` (log numbers, in order) on `state`'s
 * document, mapped through every step since; null when the log no longer holds them or one of them
 * no longer applies, which would take back only part of the change.
 */
export function buildInverse(
  log: StepLog,
  { own, state }: { own: readonly number[]; state: EditorState },
): InverseChange | null {
  const first = own[0];
  const steps = first === undefined ? null : stepsFrom(log, first);
  if (first === undefined || !steps) return null;
  const mapping = new Mapping(steps.map((step) => step.map));
  // What other writers inserted since, where it now is.
  let kept: Range[] = steps.flatMap((step, offset) =>
    step.inserted.map(([from, to]): Range => {
      const later = mapping.slice(offset + 1);
      return [later.map(from, 1), later.map(to, -1)];
    }),
  );
  const tr = state.tr;
  let keptBlock = false;
  for (const index of [...own].reverse()) {
    const offset = index - first;
    const step = steps[offset];
    const mapped = step?.inverse?.map(mapping.slice(offset + 1));
    if (!step || !mapped) continue;
    const done = tr.steps.length;
    const result = applyKeeping(tr, mapped, { inline: !step.structural, kept });
    if (result === 'failed') return null;
    keptBlock ||= result === 'kept';
    const applied = tr.steps.slice(done).map((each) => each.getMap());
    applied.forEach((map) => mapping.appendMap(map, applied.length === 1 ? offset : undefined));
    kept = kept.map(([from, to]) => {
      const now = new Mapping(applied);
      return [now.map(from, 1), now.map(to, -1)];
    });
  }
  return { tr, kept: keptBlock };
}
