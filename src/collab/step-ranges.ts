// The ranges a run of steps changed, in the document they started from and in the one they led to,
// so a change can be sent where the editor made it rather than where a comparison of the two
// documents would place it.

import type { Node } from 'prosemirror-model';
import type { Step } from 'prosemirror-transform';
import { requireDefined } from '../utils/value-guards.js';

/** A range the steps replaced: `fromA`–`toA` before them, `fromB`–`toB` after them. */
export interface ChangedRange {
  readonly fromA: number;
  readonly toA: number;
  readonly fromB: number;
  readonly toB: number;
}

// A range the current step replaced, in the positions before it and after it.
interface StepRange {
  readonly from: number;
  readonly to: number;
  readonly fromAfter: number;
  readonly toAfter: number;
}

// The position before the steps of a position outside every changed range, from the ranges before
// it.
function startPosition(ranges: readonly ChangedRange[], pos: number): number {
  let shift = 0;
  for (const range of ranges) {
    if (range.toB > pos) break;
    shift += range.toB - range.fromB - (range.toA - range.fromA);
  }
  return pos - shift;
}

// The changed ranges after one more step: each step range joins the changed ranges it overlaps or
// touches, which then cover what it replaced too.
function addStep(ranges: readonly ChangedRange[], step: readonly StepRange[], map: Step) {
  const stepMap = map.getMap();
  const merged: ChangedRange[] = [];
  let index = 0;
  for (const added of step) {
    while (
      index < ranges.length &&
      requireDefined(ranges[index], 'ranges[index]').toB < added.from
    ) {
      const kept = requireDefined(ranges[index], 'ranges[index]');
      merged.push({ ...kept, fromB: stepMap.map(kept.fromB, -1), toB: stepMap.map(kept.toB, 1) });
      index += 1;
    }
    let fromA = startPosition(ranges, added.from);
    let toA = startPosition(ranges, added.to);
    let { fromAfter, toAfter } = added;
    const previous = merged.at(-1);
    if (previous && previous.toB >= fromAfter) {
      merged.pop();
      fromA = previous.fromA;
      fromAfter = previous.fromB;
      if (previous.toB > toAfter) {
        toA = previous.toA;
        toAfter = previous.toB;
      }
    }
    while (
      index < ranges.length &&
      requireDefined(ranges[index], 'ranges[index]').fromB <= added.to
    ) {
      const joined = requireDefined(ranges[index], 'ranges[index]');
      fromA = Math.min(fromA, joined.fromA);
      if (joined.fromB < added.from) fromAfter = stepMap.map(joined.fromB, -1);
      if (joined.toB > added.to) {
        toA = joined.toA;
        toAfter = stepMap.map(joined.toB, 1);
      } else toA = Math.max(toA, joined.toA);
      index += 1;
    }
    merged.push({ fromA, toA, fromB: fromAfter, toB: toAfter });
  }
  for (; index < ranges.length; index += 1) {
    const kept = requireDefined(ranges[index], 'ranges[index]');
    merged.push({ ...kept, fromB: stepMap.map(kept.fromB, -1), toB: stepMap.map(kept.toB, 1) });
  }
  return merged;
}

/**
 * The ranges `steps` replaced, in order and apart from each other, with where each lies before the
 * first step and after the last. Steps that move no position, as mark steps, replace no range.
 */
export function changedRanges(steps: readonly Step[]): ChangedRange[] {
  let ranges: ChangedRange[] = [];
  for (const step of steps) {
    const replaced: StepRange[] = [];
    step.getMap().forEach((from, to, ...[fromAfter = from, toAfter = to]: number[]) => {
      replaced.push({ from, to, fromAfter, toAfter });
    });
    if (replaced.length > 0) ranges = addStep(ranges, replaced, step);
  }
  return ranges;
}

/**
 * The parts of changed ranges whose content differs between `before` and `after`, the documents
 * before and after the steps: a range whose steps deleted text and wrote the same text again, as an
 * undo of another writer's deletion does, changed nothing there.
 */
function differingRanges(
  before: Node,
  after: Node,
  ranges: readonly ChangedRange[],
): ChangedRange[] {
  return ranges.flatMap((range) => {
    const a = before.slice(range.fromA, range.toA);
    const b = after.slice(range.fromB, range.toB);
    if (a.openStart !== b.openStart) return [range];
    const start = a.content.findDiffStart(b.content);
    if (start === null) return [];
    const end = a.content.findDiffEnd(b.content) ?? { a: a.content.size, b: b.content.size };
    const overlap = Math.max(0, start - Math.min(end.a, end.b));
    const at = (from: number, offset: number, to: number) =>
      Math.min(to, Math.max(from, from - a.openStart + offset));
    return [
      {
        fromA: at(range.fromA, start, range.toA),
        toA: at(range.fromA, end.a + overlap, range.toA),
        fromB: at(range.fromB, start, range.toB),
        toB: at(range.fromB, end.b + overlap, range.toB),
      },
    ];
  });
}

/** Where the text `steps` wrote stands after them, less what they wrote again as it was. */
export function writtenSpans(
  before: Node,
  after: Node,
  steps: readonly Step[],
): { from: number; to: number }[] {
  return differingRanges(before, after, changedRanges(steps)).map((range) => ({
    from: range.fromB,
    to: range.toB,
  }));
}
