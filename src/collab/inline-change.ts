// Inline content changed at the ranges the editor's steps name, as a Yjs delta: each range's old
// content deleted whole and its new content inserted whole, and formatting changed in place
// elsewhere. A peer's concurrent edit beside such a range then lands where its writer put it,
// rather than where the smallest difference of two texts would weave it in (DOCE-COLLAB-4.12).

import { create as createDelta, type DeltaBuilderAny } from 'lib0/delta';
import { type Fragment, Mark, type Node } from 'prosemirror-model';
import { type AnyDelta, contentToDelta, markFormat } from './delta.js';
import type { ChangedRange } from './step-ranges.js';

type Builder = DeltaBuilderAny;

/** Two inline contents and the ranges replaced between them, as offsets into each content. */
interface RangedInline {
  readonly a: Fragment;
  readonly b: Fragment;
  readonly ranges: readonly ChangedRange[];
  /** The delta that changes an inline node with content, as inline math, in place. */
  readonly modify: (a: Node, b: Node) => AnyDelta;
}

const isLow = (unit: string | undefined) =>
  unit !== undefined && unit >= '\uDC00' && unit <= '\uDFFF';

// A position moved back (or on) out of any inline node and from between the halves of a character
// outside the basic plane, which the shared text holds as one unit and two units.
function widen(content: Fragment, pos: number, forward: boolean): number {
  let offset = 0;
  for (let index = 0; index < content.childCount && offset < pos; index += 1) {
    const child = content.child(index);
    const end = offset + child.nodeSize;
    if (pos < end) {
      if (!child.isText) return forward ? end : offset;
      return isLow(child.text?.[pos - offset]) ? pos + (forward ? 1 : -1) : pos;
    }
    offset = end;
  }
  return pos;
}

// The ranges widened to whole units on both sides, and joined where they then meet.
function wholeRanges({ a, b, ranges }: RangedInline): ChangedRange[] {
  const whole: ChangedRange[] = [];
  for (const range of ranges) {
    const back = Math.max(
      range.fromA - widen(a, range.fromA, false),
      range.fromB - widen(b, range.fromB, false),
    );
    const on = Math.max(
      widen(a, range.toA, true) - range.toA,
      widen(b, range.toB, true) - range.toB,
    );
    const next = {
      fromA: range.fromA - back,
      toA: range.toA + on,
      fromB: range.fromB - back,
      toB: range.toB + on,
    };
    const previous = whole.at(-1);
    if (previous && (previous.toA >= next.fromA || previous.toB >= next.fromB)) {
      whole[whole.length - 1] = { ...previous, toA: next.toA, toB: next.toB };
    } else whole.push(next);
  }
  return whole;
}

// The units of inline content in the shared text: a unit of text for each UTF-16 unit, one for an
// inline node.
function unitsOf(content: Fragment): number {
  let units = 0;
  content.forEach((child) => {
    units += child.isText ? (child.text?.length ?? 0) : 1;
  });
  return units;
}

// What changes one run's formatting into another's: the marks it gains, and those it loses as null.
function formatChange(was: readonly Mark[], is: readonly Mark[]): Record<string, unknown> {
  const before = markFormat(was) ?? {};
  const after = markFormat(is) ?? {};
  const change: Record<string, unknown> = {};
  for (const [key, attrs] of Object.entries(after)) {
    if (!(key in before) || JSON.stringify(before[key]) !== JSON.stringify(attrs))
      change[key] = attrs;
  }
  for (const key of Object.keys(before)) if (!(key in after)) change[key] = null;
  return change;
}

function retain(
  change: Builder,
  count: number,
  marks: { was: readonly Mark[]; is: readonly Mark[] },
) {
  if (Mark.sameSet(marks.was, marks.is)) change.retain(count);
  else change.retain(count, formatChange(marks.was, marks.is));
}

// One inline node kept, with its formatting or itself changed in place; false when both changed,
// which one unit of the shared text cannot hold.
function retainNode(
  change: Builder,
  { a, b, modify }: { a: Node; b: Node; modify: RangedInline['modify'] },
) {
  if (a.mark(b.marks).eq(b)) retain(change, 1, { was: a.marks, is: b.marks });
  else if (a.type === b.type && Mark.sameSet(a.marks, b.marks)) change.modify(modify(a, b));
  else return false;
  return true;
}

// Content outside every range: the same text and nodes on both sides, only formatted otherwise,
// kept with its formatting changed; false when it is not.
function appendKept(change: Builder, kept: RangedInline): boolean {
  const { a, b } = kept;
  if (a.size !== b.size) return false;
  let [left, right, inLeft, inRight] = [0, 0, 0, 0];
  while (left < a.childCount && right < b.childCount) {
    const x = a.child(left);
    const y = b.child(right);
    if (x.isText !== y.isText) return false;
    if (!x.isText) {
      // An inline node is one unit of the shared text, whatever its size in the document.
      if (!retainNode(change, { a: x, b: y, modify: kept.modify })) return false;
      [left, right] = [left + 1, right + 1];
      continue;
    }
    const count = Math.min(x.nodeSize - inLeft, y.nodeSize - inRight);
    const text = (node: Node, at: number) => (node.text ?? '').slice(at, at + count);
    if (text(x, inLeft) !== text(y, inRight)) return false;
    retain(change, count, { was: x.marks, is: y.marks });
    [inLeft, inRight] = [inLeft + count, inRight + count];
    if (inLeft === x.nodeSize) [left, inLeft] = [left + 1, 0];
    if (inRight === y.nodeSize) [right, inRight] = [right + 1, 0];
  }
  return left === a.childCount && right === b.childCount;
}

// A range replaced: its old content deleted and its new content inserted whole, or one inline node
// changed in place when both sides are one node of the same type and formatting.
function appendReplaced(change: Builder, replaced: RangedInline): void {
  const { a, b } = replaced;
  const [x, y] = [a.firstChild, b.firstChild];
  if (a.childCount === 1 && b.childCount === 1 && x && y && !x.isText && !y.isText) {
    if (retainNode(change, { a: x, b: y, modify: replaced.modify })) return;
  }
  const units = unitsOf(a);
  if (units > 0) change.delete(units);
  change.append(contentToDelta(b));
}

/**
 * The delta from inline content `a` to `b` that replaces exactly the given ranges, each widened to
 * whole characters and whole inline nodes, and changes only formatting elsewhere; null when the
 * contents outside the ranges differ by more than formatting, as when the ranges do not belong to
 * these contents.
 */
export function diffInlineByRanges(change: RangedInline): AnyDelta | null {
  const built = createDelta();
  let [atA, atB] = [0, 0];
  for (const range of wholeRanges(change)) {
    const gap = { ...change, a: change.a.cut(atA, range.fromA), b: change.b.cut(atB, range.fromB) };
    if (!appendKept(built, gap)) return null;
    const replaced = {
      ...change,
      a: change.a.cut(range.fromA, range.toA),
      b: change.b.cut(range.fromB, range.toB),
    };
    appendReplaced(built, replaced);
    [atA, atB] = [range.toA, range.toB];
  }
  const rest = { ...change, a: change.a.cut(atA), b: change.b.cut(atB) };
  return appendKept(built, rest) ? built.done() : null;
}
