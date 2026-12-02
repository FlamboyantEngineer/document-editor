// A change between two ProseMirror documents as one Yjs delta. Unchanged children are found by
// identity, which ProseMirror keeps for every node a transaction leaves alone, so a change deep in a
// long document costs a walk down one path, not a comparison of the whole; `lib0/delta`'s `diff`
// runs only on the changed slice.

import * as delta from 'lib0/delta';
import type { Fragment, Node } from 'prosemirror-model';
import { diffFragments } from '../utils/fragment-diff.js';
import { type AnyDelta, contentToDelta, deltaAttrs, nodeToDelta } from './delta.js';
import { appendFlowChange, type FlowDiffer, type FlowPlaces } from './flow-diff.js';
import { diffInlineByRanges } from './inline-change.js';
import { isFlowContainer, ROOM_LAYOUT, type RoomLayout } from './room-layout.js';
import type { ChangedRange } from './step-ranges.js';
import { keptTextChange } from './suggested-match.js';

type Builder = delta.DeltaBuilderAny;

/**
 * Where the editor's steps changed two documents (`changedRanges`), and where a node's content
 * starts in each, so a node's change is read from the steps rather than by comparing texts.
 */
interface StepPlaces {
  readonly ranges: readonly ChangedRange[];
  readonly a: number;
  readonly b: number;
}

function diffAttrs(change: Builder, { a, b, layout }: { a: Node; b: Node; layout: RoomLayout }) {
  if (a.attrs === b.attrs) return;
  const was = deltaAttrs(nodeToDelta(a, layout));
  const is = deltaAttrs(nodeToDelta(b, layout));
  for (const [key, value] of Object.entries(is)) {
    if (JSON.stringify(was[key]) !== JSON.stringify(value)) change.setAttr(key, value);
  }
  for (const key of Object.keys(was)) if (!(key in is)) change.deleteAttr(key);
}

function insertAll(
  content: Fragment,
  { from, to, layout }: { from: number; to: number; layout: RoomLayout },
): AnyDelta {
  const inserted = delta.create();
  for (let index = from; index < to; index += 1)
    inserted.insert([nodeToDelta(content.child(index), layout)]);
  return inserted.done();
}

// Where the children at two indexes stand, for the step places of a changed child.
function placesOfChildren(a: Fragment, b: Fragment, places: StepPlaces | undefined) {
  if (!places) return () => undefined;
  const starts = (content: Fragment, from: number) => {
    const found: number[] = [];
    let pos = from;
    content.forEach((child) => {
      found.push(pos);
      pos += child.nodeSize;
    });
    return found;
  };
  const [inA, inB] = [starts(a, places.a), starts(b, places.b)];
  return (atA: number, atB: number): StepPlaces => ({
    ranges: places.ranges,
    a: inA[atA] ?? -1,
    b: inB[atB] ?? -1,
  });
}

function diffChildren(
  change: Builder,
  { a, b, layout }: { a: Fragment; b: Fragment; layout: RoomLayout },
  places?: StepPlaces,
): void {
  let start = 0;
  const shortest = Math.min(a.childCount, b.childCount);
  while (start < shortest && a.child(start) === b.child(start)) start += 1;
  let endA = a.childCount;
  let endB = b.childCount;
  while (endA > start && endB > start && a.child(endA - 1) === b.child(endB - 1)) {
    endA -= 1;
    endB -= 1;
  }
  if (start > 0) change.retain(start);
  const within = placesOfChildren(a, b, places);
  if (endA - start === 1 && endB - start === 1 && a.child(start).type === b.child(start).type) {
    change.modify(
      diffNodes(a.child(start), b.child(start), { places: within(start, start), layout }),
    );
    return;
  }
  let fromA = start;
  let fromB = start;
  const gap = (toA: number, toB: number) => {
    if (samePartsBetween(a, b, { fromA, toA, fromB, toB }))
      for (let index = 0; index < toA - fromA; index += 1) {
        const [atA, atB] = [fromA + index, fromB + index];
        if (a.child(atA) === b.child(atB)) change.retain(1);
        else
          change.modify(
            diffNodes(a.child(atA), b.child(atB), { places: within(atA, atB), layout }),
          );
      }
    else appendGap(change, { a, b, fromA, toA, fromB, toB, layout });
  };
  for (const [atA, atB] of pairedById(a, b, { start, endA, endB })) {
    gap(atA, atB);
    change.modify(diffNodes(a.child(atA), b.child(atB), { places: within(atA, atB), layout }));
    fromA = atA + 1;
    fromB = atB + 1;
  }
  gap(endA, endB);
}

// Whether the children between two kept ones are the same parts of their parent on both sides, as
// a page's content and its footnotes: as many, each of the type of its place and without an element
// id. Each is then changed in place; lib0's diff would compare their texts by character across
// them, keeping one writer's suggested character for another's equal one (DOCE-COLLAB-7.2).
function samePartsBetween(
  a: Fragment,
  b: Fragment,
  { fromA, toA, fromB, toB }: { fromA: number; toA: number; fromB: number; toB: number },
): boolean {
  if (toA - fromA !== toB - fromB || toA === fromA) return false;
  for (let index = 0; index < toA - fromA; index += 1) {
    const [x, y] = [a.child(fromA + index), b.child(fromB + index)];
    if (x.type !== y.type || x.isTextblock || idOf(x) !== null || idOf(y) !== null) return false;
  }
  return true;
}

// How many of the old children a delta passes: lib0 leaves out a retain at its end.
function passed(change: AnyDelta): number {
  const { children = [] } = change.toJSON() as {
    children?: { type?: string; retain?: number; delete?: number }[];
  };
  return children.reduce(
    (sum, op) => sum + (op.retain ?? op.delete ?? (op.type === 'modify' ? 1 : 0)),
    0,
  );
}

// The children between two kept ones, compared as lib0 compares them, passed whole so the kept
// child after them is changed where it is.
function appendGap(
  change: Builder,
  gap: {
    a: Fragment;
    b: Fragment;
    fromA: number;
    toA: number;
    fromB: number;
    toB: number;
    layout: RoomLayout;
  },
): void {
  const { a, b, fromA, toA, fromB, toB, layout } = gap;
  if (toA === fromA && toB === fromB) return;
  const between = delta.diff(
    insertAll(a, { from: fromA, to: toA, layout }),
    insertAll(b, { from: fromB, to: toB, layout }),
  );
  change.append(between);
  const left = toA - fromA - passed(between);
  if (left > 0) change.retain(left);
}

// A child's element id, or null when it has none.
function idOf(node: Node): string | null {
  const id: unknown = node.attrs['dataId'];
  return typeof id === 'string' && id !== '' ? id : null;
}

// The ids that name one child each in a range of children.
function uniqueIds(content: Fragment, from: number, to: number): Map<string, number> {
  const seen = new Map<string, number>();
  const repeated = new Set<string>();
  for (let index = from; index < to; index += 1) {
    const id = idOf(content.child(index));
    if (id === null) continue;
    if (seen.has(id)) repeated.add(id);
    seen.set(id, index);
  }
  for (const id of repeated) seen.delete(id);
  return seen;
}

/**
 * The changed children of `a` and `b` that are the same element: the same type under the same
 * element id, each id naming one child on either side, as many as keep their order. Such a child
 * is changed in place, so the shared document keeps it and what it holds; lib0's diff would pair
 * children by place, turning one block into its neighbour, and an undo of that change restores
 * the text without its marks (DOCE-COLLAB-7.7).
 */
function pairedById(
  a: Fragment,
  b: Fragment,
  { start, endA, endB }: { start: number; endA: number; endB: number },
): (readonly [number, number])[] {
  const inA = uniqueIds(a, start, endA);
  const pairs: (readonly [number, number])[] = [];
  for (const [id, atB] of uniqueIds(b, start, endB)) {
    const atA = inA.get(id);
    if (atA !== undefined && a.child(atA).type === b.child(atB).type) pairs.push([atA, atB]);
  }
  pairs.sort(([x], [y]) => x - y);
  return longestIncreasing(pairs);
}

// The longest run of pairs, in order of `a`, whose places in `b` also increase.
function longestIncreasing(
  pairs: readonly (readonly [number, number])[],
): (readonly [number, number])[] {
  const tails: number[] = [];
  const previous: number[] = [];
  pairs.forEach(([, atB], index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((pairs[tails[middle] as number] as readonly [number, number])[1] < atB) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? (tails[low - 1] as number) : -1;
    tails[low] = index;
  });
  const run: (readonly [number, number])[] = [];
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index] as number) {
    run.unshift(pairs[index] as readonly [number, number]);
  }
  return run;
}

const SURROGATE = /[\uD800-\uDFFF]/;
const isLow = (unit: string) => unit >= '\uDC00' && unit <= '\uDFFF';

// One unit of inline content at `offset`: a UTF-16 unit of text, or '' for an inline leaf.
const unitAt = (content: Fragment, offset: number) =>
  offset >= 0 && offset < content.size ? content.textBetween(offset, offset + 1, '', '') : '';

/**
 * The changed range of two inline contents, widened so that neither end falls between the two
 * halves of a character outside the basic plane, or null when nothing changed. Offsets count text
 * by UTF-16 unit and each inline leaf as one, as the shared text does.
 */
function wholeCharacterChange(a: Fragment, b: Fragment) {
  const diff = diffFragments(a, b);
  if (!diff) return null;
  let { start, endA, endB } = diff;
  if (isLow(unitAt(a, start)) || isLow(unitAt(b, start))) start -= 1;
  if (isLow(unitAt(a, endA))) {
    endA += 1;
    endB += 1;
  }
  return { start, endA, endB };
}

// lib0's diff compares text by UTF-16 unit, so it can keep one half of an emoji and replace the
// other; a peer typing between the halves then breaks the character for everyone. Where the change
// touches such a character, the changed range is replaced whole instead.
function diffInline(
  a: Fragment,
  b: Fragment,
  { places, layout }: { places?: StepPlaces | undefined; layout: RoomLayout },
): AnyDelta {
  const ranged = places && rangedInline(a, b, { ...places, layout });
  if (ranged) return ranged;
  const range = wholeCharacterChange(a, b);
  if (!range) return delta.create().done();
  const { start, endA, endB } = range;
  const touched =
    a.textBetween(Math.max(0, start - 1), Math.min(a.size, endA + 1), '', '') +
    b.textBetween(Math.max(0, start - 1), Math.min(b.size, endB + 1), '', '');
  if (!SURROGATE.test(touched))
    return (
      keptTextChange(a, b, { ...range, layout }) ??
      delta.diff(contentToDelta(a, layout), contentToDelta(b, layout))
    );
  const change = delta.create();
  if (start > 0) change.retain(start);
  if (endA > start) change.delete(endA - start);
  change.append(contentToDelta(b.cut(start, endB), layout));
  return change.done();
}

// The first of sorted ranges that ends at or after a position.
function firstEndingFrom(ranges: readonly ChangedRange[], pos: number): number {
  let [low, high] = [0, ranges.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((ranges[middle] as ChangedRange).toA < pos) low = middle + 1;
    else high = middle;
  }
  return low;
}

// The change of inline content where the steps name it, when every range the steps changed there
// lies inside it on both sides; null when one reaches past it, as a split or a join does.
function rangedInline(
  a: Fragment,
  b: Fragment,
  { ranges, a: atA, b: atB, layout }: StepPlaces & { layout: RoomLayout },
) {
  const inside: ChangedRange[] = [];
  for (let index = firstEndingFrom(ranges, atA); index < ranges.length; index += 1) {
    const range = ranges[index] as ChangedRange;
    if (range.fromA > atA + a.size) break;
    const fromA = range.fromA - atA;
    const fromB = range.fromB - atB;
    const toA = range.toA - atA;
    const toB = range.toB - atB;
    if (fromA < 0 || fromB < 0 || toA > a.size || toB > b.size) return null;
    inside.push({ fromA, toA, fromB, toB });
  }
  return diffInlineByRanges({
    a,
    b,
    ranges: inside,
    modify: (x, y) => diffNodes(x, y, { layout }),
  });
}

// The flow's diff with the tree's, reading inline content where the steps changed it.
function flowDiffer(places: StepPlaces | undefined): FlowDiffer {
  const within = (at: FlowPlaces | undefined, inner: number) =>
    places &&
    at && { ranges: places.ranges, a: places.a + at.a + inner, b: places.b + at.b + inner };
  return {
    node: (a, b, at) => diffNodes(a, b, { places: within(at, 0), layout: 'flow' }),
    inline: (a, b, at) =>
      diffInline(a.content, b.content, { places: within(at, 1), layout: 'flow' }),
  };
}

/** How to read a change: where the editor's steps made it, and the room's layout. */
interface DiffOptions {
  readonly places?: StepPlaces | undefined;
  readonly layout?: RoomLayout;
}

/**
 * The delta that turns node `a` into node `b` in a shared type that holds `a`, in a layout;
 * `places`, when given, names where the editor's steps changed them, so inline content changes
 * exactly there.
 */
export function diffNodes(a: Node, b: Node, options: DiffOptions = {}): AnyDelta {
  const { places, layout = ROOM_LAYOUT } = options;
  const change = delta.create();
  diffAttrs(change, { a, b, layout });
  if (a.content === b.content) return change.done();
  const inner = places && { ...places, a: places.a + 1, b: places.b + 1 };
  if (a.inlineContent) change.append(diffInline(a.content, b.content, { places: inner, layout }));
  else if (layout === 'flow' && isFlowContainer(a.type))
    appendFlowChange(change, { a: a.content, b: b.content }, flowDiffer(inner));
  else diffChildren(change, { a: a.content, b: b.content, layout }, inner);
  return change.done();
}
