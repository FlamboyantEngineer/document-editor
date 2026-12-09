// A change between two ProseMirror documents as one Yjs delta. Unchanged children are found by
// identity, which ProseMirror keeps for every node a transaction leaves alone, so a change deep in a
// long document costs a walk down one path, not a comparison of the whole; `lib0/delta`'s `diff`
// runs only on the changed slice.

import { Type } from '@y/y';
import { create as createDelta, type DeltaBuilderAny, diff as diffDelta } from 'lib0/delta';
import type { Fragment, Node } from 'prosemirror-model';
import { columnsOf } from '../model/table-columns.js';
import { diffFragments } from '../utils/fragment-diff.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import { appendChildrenGap } from './children-gap.js';
import { type AnyDelta, contentToDelta, deltaAttrs, nodeToDelta } from './delta.js';
import { appendFlowChange, type FlowDiffer, type FlowPlaces } from './flow-diff.js';
import { diffInlineByRanges } from './inline-change.js';
import { isFlowContainer, roomNameOf } from './room-layout.js';
import type { ChangedRange } from './step-ranges.js';
import { type HeldDeletions, heldDeletions, keptTextChange } from './suggested-match.js';
import { appendRowByColumn, placedTable } from './table-diff.js';

type Builder = DeltaBuilderAny;

/**
 * Where the editor's steps changed two documents (`changedRanges`), and where a node's content
 * starts in each, so a node's change is read from the steps rather than by comparing texts.
 */
interface StepPlaces {
  readonly ranges: readonly ChangedRange[];
  readonly a: number;
  readonly b: number;
}

function diffAttrs(change: Builder, { a, b }: { a: Node; b: Node }) {
  if (a.attrs === b.attrs) return;
  const was = deltaAttrs(nodeToDelta(a));
  const is = deltaAttrs(nodeToDelta(b));
  for (const [key, value] of Object.entries(is)) {
    if (JSON.stringify(was[key]) !== JSON.stringify(value)) change.setAttr(key, value);
  }
  for (const key of Object.keys(was)) if (!(key in is)) change.deleteAttr(key);
}
const starts = (content: Fragment, from: number) => {
  const found: number[] = [];
  let pos = from;
  content.forEach((child) => {
    found.push(pos);
    pos += child.nodeSize;
  });
  return found;
};

// Where the children at two indexes stand, for the step places of a changed child.
function placesOfChildren(a: Fragment, b: Fragment, places: StepPlaces | undefined) {
  if (!places) return () => undefined;
  const [inA, inB] = [starts(a, places.a), starts(b, places.b)];
  return (atA: number, atB: number): StepPlaces => ({
    ranges: places.ranges,
    a: inA[atA] ?? -1,
    b: inB[atB] ?? -1,
  });
}

/** What a change of a node's children reads beside the children. */
interface ChildrenContext {
  readonly held: HeldDeletions;
  readonly tables?: TableTypes | undefined;
  /** The shared type of the child of `a` at an index, where the room holds them one by one. */
  readonly shared?: ((index: number) => Type | undefined) | undefined;
}

function diffChildren(
  change: Builder,
  { a, b, ...context }: { a: Fragment; b: Fragment } & ChildrenContext,
  places?: StepPlaces,
): void {
  const { held, tables, shared } = context;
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
  const sameName = () => roomNameOf(a.child(start).type) === roomNameOf(b.child(start).type);
  if (endA - start === 1 && endB - start === 1 && sameName()) {
    change.modify(
      diffNodes(a.child(start), b.child(start), {
        places: within(start, start),
        held,
        tables,
        shared: shared?.(start),
      }),
    );
    return;
  }
  let fromA = start;
  let fromB = start;
  const change1 = (atA: number, atB: number) =>
    diffNodes(a.child(atA), b.child(atB), {
      places: within(atA, atB),
      held,
      tables,
      shared: shared?.(atA),
    });
  const gap = (toA: number, toB: number) =>
    appendChildrenGap(change, { a, b, fromA, toA, fromB, toB, change: change1 });
  for (const [atA, atB] of pairedById(a, b, { start, endA, endB })) {
    gap(atA, atB);
    change.modify(change1(atA, atB));
    fromA = atA + 1;
    fromB = atB + 1;
  }
  gap(endA, endB);
}

// The shared type of the child at `index` of a shared type, when it is one.
function childType(type: Type, index: number): Type | undefined {
  const child: unknown = type.get(index);
  return child instanceof Type ? child : undefined;
}

// A child's element id, or null when it has none.
function idOf(node: Node): string | null {
  const id: unknown = node.attrs['dataId'];
  return isString(id) && id !== '' ? id : null;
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
      const pair = pairs[tails[middle] ?? -1];
      if (pair === undefined) throw new RangeError('A tail names no pair.');
      if (pair[1] < atB) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? requireDefined(tails[low - 1], 'tails[low - 1]') : -1;
    tails[low] = index;
  });
  const run: (readonly [number, number])[] = [];
  for (
    let index = tails.at(-1) ?? -1;
    index >= 0;
    index = requireDefined(previous[index], 'previous[index]')
  ) {
    run.push(requireDefined(pairs[index], 'pairs[index]'));
  }
  return run.reverse();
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
  { places, held }: { places?: StepPlaces | undefined; held?: HeldDeletions },
): AnyDelta {
  const ranged = places && rangedInline(a, b, places);
  if (ranged) return ranged;
  const range = wholeCharacterChange(a, b);
  if (!range) return createDelta().done();
  const { start, endA, endB } = range;
  const touched =
    a.textBetween(Math.max(0, start - 1), Math.min(a.size, endA + 1), '', '') +
    b.textBetween(Math.max(0, start - 1), Math.min(b.size, endB + 1), '', '');
  if (!SURROGATE.test(touched))
    return (
      keptTextChange(a, b, { ...range, held }) ?? diffDelta(contentToDelta(a), contentToDelta(b))
    );
  const change = createDelta();
  if (start > 0) change.retain(start);
  if (endA > start) change.delete(endA - start);
  change.append(contentToDelta(b.cut(start, endB)));
  return change.done();
}

// The first of sorted ranges that ends at or after a position.
function firstEndingFrom(ranges: readonly ChangedRange[], pos: number): number {
  let [low, high] = [0, ranges.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (requireDefined(ranges[middle], 'ranges[middle]').toA < pos) low = middle + 1;
    else high = middle;
  }
  return low;
}

// Whether the steps changed the unit at a position of one side: it lies in a range they replaced.
function stepsChanged(ranges: readonly ChangedRange[], side: 'a' | 'b', pos: number): boolean {
  const [from, to] = side === 'a' ? (['fromA', 'toA'] as const) : (['fromB', 'toB'] as const);
  let [low, high] = [0, ranges.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (requireDefined(ranges[middle], 'ranges[middle]')[to] <= pos) low = middle + 1;
    else high = middle;
  }
  const range = ranges[low];
  return range !== undefined && range[from] <= pos;
}

// The change of inline content where the steps name it, when every range the steps changed there
// lies inside it on both sides; null when one reaches past it, as a split or a join does.
function rangedInline(a: Fragment, b: Fragment, { ranges, a: atA, b: atB }: StepPlaces) {
  const inside: ChangedRange[] = [];
  for (let index = firstEndingFrom(ranges, atA); index < ranges.length; index += 1) {
    const range = requireDefined(ranges[index], 'ranges[index]');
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
    modify: (x, y) => diffNodes(x, y),
  });
}

// The flow's diff with the children's, reading inline content where the steps changed it.
function flowDiffer(places: StepPlaces | undefined, { held, tables }: ChildrenContext): FlowDiffer {
  const within = (at: FlowPlaces | undefined, inner: number) =>
    places &&
    at && { ranges: places.ranges, a: places.a + at.a + inner, b: places.b + at.b + inner };
  const changed = (side: 'a' | 'b', pos: number) =>
    places !== undefined &&
    places[side] >= 0 &&
    stepsChanged(places.ranges, side, places[side] + pos);
  return {
    changed,
    node: (a, b, at) => diffNodes(a, b, { places: within(at, 0), held, tables }),
    inline: (a, b, at) => diffInline(a.content, b.content, { places: within(at, 1), held }),
  };
}

/** How to read a change: where the editor's steps made it, and the room it goes into. */
interface DiffOptions {
  readonly places?: StepPlaces | undefined;
  /** The suggested deletions of the document the change starts from, which kept text never takes. */
  readonly held?: HeldDeletions | undefined;
  /**
   * The room's tables by element id (`tablesOf`), whose rows a change reads by column
   * (DOCE-TABLES-1.8); without it, a table's rows are read as the room holding each cell in place.
   */
  readonly tables?: TableTypes | undefined;
  /** The shared type that holds `a`, when known. */
  readonly shared?: Type | undefined;
}

type TableTypes = (id: string) => Type | undefined;

// The shared type of a table that names its columns, whose rows the room holds one by one.
function sharedTable(a: Node, { shared, tables }: DiffOptions): Type | undefined {
  if (a.type.spec.tableRole !== 'table' || !columnsOf(a)) return undefined;
  const id = idOf(a);
  return shared ?? (id === null ? undefined : tables?.(id));
}

// Appends the change of a table row's cells by column, onto the room's row; false when it cannot.
function appendRowChange(
  change: Builder,
  { a, b, places }: { a: Node; b: Node; places: StepPlaces | undefined },
  options: DiffOptions & { held: HeldDeletions },
): boolean {
  const { shared, held, tables } = options;
  if (a.type.spec.tableRole !== 'row' || !shared) return false;
  const within = placesOfChildren(a.content, b.content, places);
  return appendRowByColumn(change, { a, b, shared }, (x, y, at) =>
    diffNodes(x, y, {
      places: at.atA === undefined || at.atB === undefined ? undefined : within(at.atA, at.atB),
      held,
      tables,
      shared: at.shared,
    }),
  );
}

/**
 * The delta that turns node `a` into node `b` in a shared type that holds `a`;
 * `places`, when given, names where the editor's steps changed them, so inline content changes
 * exactly there.
 */
export function diffNodes(a: Node, b: Node, options: DiffOptions = {}): AnyDelta {
  const table = sharedTable(a, options);
  const placed = table ? placedTable(b) : b;
  if (placed !== b) return diffNodes(a, placed, options);
  const { places, held = heldDeletions(a), tables } = options;
  const change = createDelta();
  diffAttrs(change, { a, b });
  if (a.content === b.content) return change.done();
  const inner = places && { ...places, a: places.a + 1, b: places.b + 1 };
  if (a.inlineContent) change.append(diffInline(a.content, b.content, { places: inner, held }));
  else if (isFlowContainer(a.type))
    appendFlowChange(change, { a: a.content, b: b.content }, flowDiffer(inner, { held, tables }));
  else if (!appendRowChange(change, { a, b, places: inner }, { ...options, held })) {
    const shared = table && ((index: number) => childType(table, index));
    diffChildren(change, { a: a.content, b: b.content, held, tables, shared }, inner);
  }
  return change.done();
}
