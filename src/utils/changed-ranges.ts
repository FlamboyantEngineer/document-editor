// The ranges a change touched, so a plugin that follows changes reads only them, never the
// document's untouched sections.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  RemoveMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  type StepMap,
} from 'prosemirror-transform';
import { isNumber, requireDefined } from './value-guards.js';

/** A range of a document, from one position to another. */
export interface ChangedRange {
  readonly from: number;
  readonly to: number;
}

// The ranges a step's map replaced, in the document after it; none for a step moving nothing.
function replacedRanges(step: Step): ChangedRange[] {
  const ranges: ChangedRange[] = [];
  step.getMap().forEach((...range: number[]) => {
    // A range's start and end before the step, then after it.
    const [, , from = 0, to = 0] = range;
    ranges.push({ from, to });
  });
  return ranges;
}

/**
 * The one range a replacing or marking step spans, from its start to its end, in the document
 * after it; none for any other step, such as an attribute's.
 */
export function stepSpan(step: Step): ChangedRange[] {
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
    return [{ from: step.from, to: step.to }];
  }
  if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return [];
  const map = step.getMap();
  return [{ from: map.map(step.from, -1), to: map.map(step.to, 1) }];
}

// The ranges a step changed, in the document after it: what it replaced or inserted, or, for a
// step that moves no position, such as a mark or an attribute, where it applies.
function stepRanges(step: Step): ChangedRange[] {
  const ranges = replacedRanges(step);
  if (ranges.length > 0) return ranges;
  const from = 'from' in step && isNumber(step.from) ? step.from : undefined;
  const to = 'to' in step && isNumber(step.to) ? step.to : undefined;
  const pos = 'pos' in step && isNumber(step.pos) ? step.pos : undefined;
  if (from !== undefined && to !== undefined) return [{ from, to }];
  return pos === undefined ? [] : [{ from: pos, to: pos + 1 }];
}

// Whether a step's map moves no position: it has no range, as a mark's or an attribute's step, or
// each of its ranges replaces at most one token by as many, as a node's type or attributes changed
// with its markup do; mapping through it is the identity.
function movesNothing(map: StepMap): boolean {
  let moves = false;
  map.forEach((...range: number[]) => {
    const [oldStart = 0, oldEnd = 0, newStart = 0, newEnd = 0] = range;
    if (oldEnd - oldStart > 1 || newEnd - newStart !== oldEnd - oldStart) moves = true;
  });
  return !moves;
}

// What the moving steps from one on reach, each in the document it applies to: the least start of
// what they replace, the greatest end, and whether every one replaces a range by one of its size,
// which leaves every position outside it in place.
interface Reach {
  readonly start: number;
  readonly end: number;
  readonly sameSize: boolean;
}

function reachOf(map: StepMap): Reach {
  let start = Infinity;
  let end = -Infinity;
  let sameSize = true;
  map.forEach((...range: number[]) => {
    const [oldStart = 0, oldEnd = 0, newStart = 0, newEnd = 0] = range;
    start = Math.min(start, oldStart);
    end = Math.max(end, oldEnd);
    sameSize &&= oldEnd > oldStart && newEnd - newStart === oldEnd - oldStart;
  });
  return { start, end, sameSize };
}

// The reach of each suffix of the moving steps: a range before all of them, or after all of them
// when none changes a size, keeps its place through every one, so it is not mapped one by one. A
// layout that patches thousands of blocks from the last would map each block's range through every
// patch before it otherwise.
function suffixReaches(moving: readonly { readonly map: StepMap }[]): Reach[] {
  const reaches: Reach[] = [];
  let next: Reach = { start: Infinity, end: -Infinity, sameSize: true };
  for (let index = moving.length - 1; index >= 0; index -= 1) {
    const own = reachOf(requireDefined(moving[index], 'moving[index]').map);
    next = {
      start: Math.min(own.start, next.start),
      end: Math.max(own.end, next.end),
      sameSize: own.sameSize && next.sameSize,
    };
    reaches[index] = next;
  }
  return reaches;
}

// The first moving step after the step at `index`.
function firstAfter(moving: readonly { readonly index: number }[], index: number): number {
  let low = 0;
  let high = moving.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (requireDefined(moving[middle], 'moving[middle]').index <= index) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The ranges of the last transaction's document that a run of transactions changed: replaced,
 * inserted, marked or given attributes, one for each range a step changed (`rangesOf`, by default
 * all of these), mapped through the steps after it that move positions, so a transaction of many
 * attribute steps, as giving every element its id, is not mapped once per pair of steps.
 */
export function changedRanges(
  transactions: readonly Transaction[],
  rangesOf: (step: Step) => readonly ChangedRange[] = stepRanges,
): ChangedRange[] {
  const steps = transactions.flatMap((tr) => tr.steps);
  const moving = steps.flatMap((step, index) => {
    const map = step.getMap();
    return movesNothing(map) ? [] : [{ index, map }];
  });
  const reaches = suffixReaches(moving);
  return steps.flatMap((step, index) =>
    rangesOf(step).map((range) => {
      let { from, to } = range;
      const first = firstAfter(moving, index);
      const reach = reaches[first];
      const low = Math.min(from, to);
      const high = Math.max(from, to);
      if (!reach || high < reach.start || (reach.sameSize && low >= reach.end)) {
        return { from, to: Math.max(from, to) };
      }
      for (let at = first; at < moving.length; at += 1) {
        const { map } = requireDefined(moving[at], 'moving[at]');
        from = map.map(from, -1);
        to = map.map(to, 1);
      }
      return { from, to: Math.max(from, to) };
    }),
  );
}

/**
 * The start and end of each range a run of transactions' steps replaced (`replacedRanges`), in the
 * last one's document: mapped through the later steps of its own transaction as `changedRanges`
 * does, then through each later transaction's mapping.
 */
export function replacedEnds(transactions: readonly Transaction[]): number[] {
  return transactions.flatMap((tr, index) => {
    const later = transactions.slice(index + 1);
    const map = (pos: number) => later.reduce((at, next) => next.mapping.map(at), pos);
    return changedRanges([tr], replacedRanges).flatMap(({ from, to }) => [map(from), map(to)]);
  });
}

// Ranges sorted by start, those that overlap or touch made one: a node overlaps the union exactly
// when it overlaps one of them.
function unionOf(ranges: readonly ChangedRange[]): ChangedRange[] {
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  const union: ChangedRange[] = [];
  for (const range of sorted) {
    const last = union.at(-1);
    if (last && range.from <= last.to)
      union[union.length - 1] = { from: last.from, to: Math.max(last.to, range.to) };
    else union.push(range);
  }
  return union;
}

// Visits, in document order, each child of `parent.node` (whose content starts at `parent.start`) that overlaps
// one of `ranges`, disjoint and in order, as `nodesBetween` would for each, and the children of
// those it descends into.
function visitOverlapping(
  parent: { readonly node: ProseMirrorNode; readonly start: number },
  ranges: readonly ChangedRange[],
  visit: (node: ProseMirrorNode, pos: number) => boolean,
): void {
  const { node, start } = parent;
  let first = 0;
  let pos = start;
  for (let index = 0; index < node.childCount && first < ranges.length; index += 1) {
    const child = node.child(index);
    const end = pos + child.nodeSize;
    while (first < ranges.length && requireDefined(ranges[first], 'ranges[first]').to <= pos)
      first += 1;
    let last = first;
    while (last < ranges.length && requireDefined(ranges[last], 'ranges[last]').from < end)
      last += 1;
    if (last > first && visit(child, pos) && child.content.size > 0) {
      visitOverlapping({ node: child, start: pos + 1 }, ranges.slice(first, last), visit);
    }
    pos = end;
  }
}

/**
 * Visits the nodes a run of transactions changed in the last one's document, and the nodes holding
 * them, as `nodesBetween` does, each once, in document order. The document is walked once for all
 * the ranges, so a change of thousands of blocks does not walk from its start for each.
 */
export function changedNodes(
  doc: ProseMirrorNode,
  transactions: readonly Transaction[],
  visit: (node: ProseMirrorNode, pos: number) => boolean,
): void {
  const ranges = changedRanges(transactions).map(({ from, to }) => {
    const start = Math.max(0, Math.min(from, doc.content.size));
    return { from: start, to: Math.min(doc.content.size, Math.max(to, start + 1)) };
  });
  visitOverlapping(
    { node: doc, start: 0 },
    unionOf(ranges.filter(({ from, to }) => from < to)),
    visit,
  );
}

/**
 * Whether a step replaces inline content inside one textblock and nothing else: typing, deleting
 * or pasting text within a paragraph. `doc` is the document the step applies to.
 */
export function isTextStep(step: Step, doc: ProseMirrorNode): step is ReplaceStep {
  if (!(step instanceof ReplaceStep)) return false;
  const { slice } = step;
  if (slice.openStart > 0 || slice.openEnd > 0) return false;
  let inline = true;
  slice.content.forEach((node) => {
    inline &&= node.isInline;
  });
  if (!inline) return false;
  const $from = doc.resolve(step.from);
  return $from.parent.isTextblock && $from.sameParent(doc.resolve(step.to));
}
