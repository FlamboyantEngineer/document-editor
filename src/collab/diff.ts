// A change between two ProseMirror documents as one Yjs delta. Unchanged children are found by
// identity, which ProseMirror keeps for every node a transaction leaves alone, so a change deep in a
// long document costs a walk down one path, not a comparison of the whole; `lib0/delta`'s `diff`
// runs only on the changed slice.

import type { Type } from '@y/y';
import { create as createDelta, type DeltaBuilderAny, diff as diffDelta } from 'lib0/delta';
import type { Fragment, Node } from 'prosemirror-model';
import type { Placement } from '../engine/placement.js';
import { diffFragments } from '../utils/fragment-diff.js';
import { requireDefined } from '../utils/value-guards.js';
import { childType, embeddedType, noteTarget, pairedById, sharedTable } from './change-targets.js';
import { appendChildrenGap } from './children-gap.js';
import { type AnyDelta, blockAttrs, contentToDelta } from './delta.js';
import { appendFlowChange, type FlowDiffer, type FlowPlaces } from './flow-diff.js';
import { diffInlineByRanges } from './inline-change.js';
import { sharedPlaces } from './placement-positions.js';
import { writePlacement } from './placement-write.js';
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
  // The attributes alone: a whole node's delta would read all it holds, a whole document for the top
  // node.
  const was = blockAttrs(a);
  const is = blockAttrs(b);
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

// The flow's diff with the children's, reading inline content where the steps changed it, and an
// embedded block's change going into its type in the flow `shared`, when known.
function flowDiffer(
  places: StepPlaces | undefined,
  { held, tables }: ChildrenContext,
  shared?: Type,
): FlowDiffer {
  const within = (at: FlowPlaces | undefined, inner: number) =>
    places &&
    at && { ranges: places.ranges, a: places.a + at.a + inner, b: places.b + at.b + inner };
  const changed = (side: 'a' | 'b', pos: number) =>
    places !== undefined &&
    places[side] >= 0 &&
    stepsChanged(places.ranges, side, places[side] + pos);
  return {
    changed,
    node: (a, b, at) =>
      diffNodes(a, b, {
        places: within(at, 0),
        held,
        tables,
        shared: embeddedType(shared, a, at?.unit),
      }),
    inline: (a, b, at) => diffInline(a.content, b.content, { places: within(at, 1), held }),
  };
}

/** How to read a change: where the editor's steps made it, and the room it goes into. */
interface DiffOptions {
  readonly move?: Placement | undefined;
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
  /**
   * Whether the writer may change the room's placement records to keep an edit where it was made,
   * as a block added at the start of a section a record made needs (DOCE-COLLAB-4.9); true when
   * unknown.
   */
  readonly mayMove?: boolean | undefined;
}

type TableTypes = (id: string) => Type | undefined;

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
export function diffNodes(before: Node, after: Node, options: DiffOptions = {}): AnyDelta {
  const change = createDelta();
  const { a, b } = writePlacement(before, after, { change, options });
  if (a !== before)
    options = {
      ...options,
      places: sharedPlaces({ a: before, b: after }, { a, b }, options.places),
    };
  const table = sharedTable(a, options);
  const placed = table ? placedTable(b) : b;
  if (placed !== b) return diffNodes(a, placed, options);
  const { places, held = heldDeletions(a), tables } = options;
  diffAttrs(change, { a, b });
  if (a.content === b.content) return change.done();
  const inner = places && { ...places, a: places.a + 1, b: places.b + 1 };
  let kept: Fragment | undefined;
  if (a.inlineContent) change.append(diffInline(a.content, b.content, { places: inner, held }));
  else if (isFlowContainer(a.type)) {
    const differ = flowDiffer(inner, { held, tables }, options.shared);
    kept = appendFlowChange(change, { a: a.content, b: b.content }, differ) ? a.content : undefined;
  } else if (!appendRowChange(change, { a, b, places: inner }, { ...options, held })) {
    // A table's rows go into the room's table only when it names its columns (`sharedTable`).
    const holder = a.type.spec.tableRole === 'table' ? table : options.shared;
    const shared = holder && ((index: number) => childType(holder, index));
    diffChildren(change, { a: a.content, b: b.content, held, tables, shared }, inner);
  }
  return noteTarget(change.done(), b, { kept, type: options.shared });
}
