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

// What a step's map changes: the least start of what it replaces, the greatest end, both in the
// document it applies to, and how much it grows the document. A position after `end` moves by
// `growth` whatever its side, and one before `start` stays.
interface Reach {
  readonly start: number;
  readonly end: number;
  readonly growth: number;
}

function reachOf(map: StepMap): Reach {
  let start = Infinity;
  let end = -Infinity;
  let growth = 0;
  map.forEach((...range: number[]) => {
    const [oldStart = 0, oldEnd = 0, newStart = 0, newEnd = 0] = range;
    start = Math.min(start, oldStart);
    end = Math.max(end, oldEnd);
    growth += newEnd - newStart - (oldEnd - oldStart);
  });
  return { start, end, growth };
}

/** A range found in the document after one of a run of maps, the one at `after` (-1 for none). */
export interface RangeAfter extends ChangedRange {
  readonly after: number;
}

/** Which way a range's ends lean where a map inserts at them. */
export interface RangeSides {
  /** Each start's side: -1 (the default) stays before an insertion there, 1 goes after it. */
  readonly from: -1 | 1;
  /** Each end's side: 1 (the default) goes after an insertion there, -1 stays before it. */
  readonly to: -1 | 1;
}

const OUTWARD: RangeSides = { from: -1, to: 1 };

// Follows the ranges found so far through each later map. They are held less a shift that every
// one of them still has to take, with the least and greatest of their ends: a map wholly before
// them all moves them all by its growth, one wholly after them moves none, and only a map among
// them maps each one.
function following(sides: RangeSides) {
  const held: { from: number; to: number }[] = [];
  let shift = 0;
  let low = Infinity;
  let high = -Infinity;
  const widen = (range: ChangedRange) => {
    low = Math.min(low, range.from, range.to);
    high = Math.max(high, range.from, range.to);
  };
  return {
    add(range: ChangedRange): void {
      held.push({ from: range.from - shift, to: range.to - shift });
      widen(range);
    },
    follow(map: StepMap): void {
      if (held.length === 0 || movesNothing(map)) return;
      const reach = reachOf(map);
      if (reach.start > high) return;
      if (reach.end < low) {
        shift += reach.growth;
        low += reach.growth;
        high += reach.growth;
        return;
      }
      low = Infinity;
      high = -Infinity;
      for (const range of held) {
        range.from = map.map(range.from + shift, sides.from);
        range.to = map.map(range.to + shift, sides.to);
        widen(range);
      }
      shift = 0;
    },
    ranges: (): ChangedRange[] =>
      held.map(({ from, to }) => ({ from: from + shift, to: to + shift })),
  };
}

/**
 * Each range, found after one of a run of maps, mapped through every map after that one, in the
 * order given. The maps are followed once for all the ranges: a range before or after everything a
 * map changes is not mapped through it, so the thousands of steps of a replace all, made from the
 * last match or from the first, map each range about once rather than once per later step.
 */
export function mapRangesToEnd(
  maps: readonly StepMap[],
  ranges: readonly RangeAfter[],
  sides: RangeSides = OUTWARD,
): ChangedRange[] {
  const order = ranges
    .map((_range, index) => index)
    .sort(
      (one, other) =>
        requireDefined(ranges[one], 'ranges[one]').after -
        requireDefined(ranges[other], 'ranges[other]').after,
    );
  const follower = following(sides);
  let next = 0;
  const addFoundAfter = (index: number) => {
    for (; next < order.length; next += 1) {
      const range = requireDefined(ranges[requireDefined(order[next], 'order[next]')], 'range');
      if (range.after > index) return;
      follower.add(range);
    }
  };
  addFoundAfter(-1);
  maps.forEach((map, index) => {
    follower.follow(map);
    addFoundAfter(index);
  });
  const mapped = follower.ranges();
  const out: ChangedRange[] = [];
  order.forEach((index, at) => {
    out[index] = requireDefined(mapped[at], 'mapped[at]');
  });
  return out;
}

/** The maps of a run of transactions' steps, in order. */
export const mapsOf = (transactions: readonly Transaction[]): StepMap[] =>
  transactions.flatMap((tr) => tr.mapping.maps);

/**
 * The ranges of the last transaction's document that a run of transactions changed: replaced,
 * inserted, marked or given attributes, one for each range a step changed (`rangesOf`, by default
 * all of these), mapped through the steps after it (`mapRangesToEnd`).
 */
export function changedRanges(
  transactions: readonly Transaction[],
  rangesOf: (step: Step) => readonly ChangedRange[] = stepRanges,
): ChangedRange[] {
  const steps = transactions.flatMap((tr) => tr.steps);
  const found = steps.flatMap((step, after) =>
    rangesOf(step).map((range) => ({ ...range, after })),
  );
  return mapRangesToEnd(mapsOf(transactions), found).map(({ from, to }) => ({
    from,
    to: Math.max(from, to),
  }));
}

/**
 * The start and end of each range a run of transactions' steps replaced (`replacedRanges`), in the
 * last one's document.
 */
export function replacedEnds(transactions: readonly Transaction[]): number[] {
  return changedRanges(transactions, replacedRanges).flatMap(({ from, to }) => [from, to]);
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

/** Where a node visited by `nodesInRanges` is: its parent, and the ranges it overlaps. */
interface NodeInRanges {
  readonly parent: ProseMirrorNode;
  /** The ranges, made one where they overlap or touch, that the node overlaps, in order. */
  readonly ranges: readonly ChangedRange[];
}

// Visits, in document order, each child of `parent.node` (whose content starts at `parent.start`)
// that overlaps one of `ranges`, disjoint and in order, as `nodesBetween` would for each, and the
// children of those it descends into.
function visitOverlapping(
  parent: { readonly node: ProseMirrorNode; readonly start: number },
  ranges: readonly ChangedRange[],
  visit: (node: ProseMirrorNode, pos: number, place: NodeInRanges) => boolean,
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
    const overlapped = last > first ? ranges.slice(first, last) : null;
    if (
      overlapped &&
      visit(child, pos, { parent: node, ranges: overlapped }) &&
      child.content.size > 0
    ) {
      visitOverlapping({ node: child, start: pos + 1 }, overlapped, visit);
    }
    pos = end;
  }
}

/**
 * Visits each node of a document that overlaps one of some ranges, and the nodes holding it, as
 * `nodesBetween` does for each range, each once, in document order, descending where `visit`
 * returns true. The document is walked once for all the ranges, so thousands of ranges, as a
 * replace all's, do not each walk from its start.
 */
export function nodesInRanges(
  doc: ProseMirrorNode,
  ranges: readonly ChangedRange[],
  visit: (node: ProseMirrorNode, pos: number, place: NodeInRanges) => boolean,
): void {
  const inside = ranges.filter(({ from, to }) => from < to);
  visitOverlapping({ node: doc, start: 0 }, unionOf(inside), visit);
}

/**
 * Visits the nodes a run of transactions changed in the last one's document, and the nodes holding
 * them, as `nodesBetween` does, each once, in document order (`nodesInRanges`).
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
  nodesInRanges(doc, ranges, (node, pos) => visit(node, pos));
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
  // A text block holds no block, so a range ending inside its content stays in it.
  return $from.parent.isTextblock && step.to <= $from.end();
}
