// A change between two ProseMirror documents as one Yjs delta. Unchanged children are found by
// identity, which ProseMirror keeps for every node a transaction leaves alone, so a change deep in a
// long document costs a walk down one path, not a comparison of the whole; `lib0/delta`'s `diff`
// runs only on the changed slice.

import * as delta from 'lib0/delta';
import type { Fragment, Node } from 'prosemirror-model';
import { diffFragments } from '../utils/fragment-diff.js';
import { type AnyDelta, contentToDelta, deltaAttrs, nodeToDelta } from './delta.js';

type Builder = delta.DeltaBuilderAny;

function diffAttrs(change: Builder, a: Node, b: Node): void {
  if (a.attrs === b.attrs) return;
  const was = deltaAttrs(nodeToDelta(a));
  const is = deltaAttrs(nodeToDelta(b));
  for (const [key, value] of Object.entries(is)) {
    if (JSON.stringify(was[key]) !== JSON.stringify(value)) change.setAttr(key, value);
  }
  for (const key of Object.keys(was)) if (!(key in is)) change.deleteAttr(key);
}

function insertAll(content: Fragment, from: number, to: number): AnyDelta {
  const inserted = delta.create();
  for (let index = from; index < to; index += 1)
    inserted.insert([nodeToDelta(content.child(index))]);
  return inserted.done();
}

function diffChildren(change: Builder, a: Fragment, b: Fragment): void {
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
  if (endA - start === 1 && endB - start === 1 && a.child(start).type === b.child(start).type) {
    change.modify(diffNodes(a.child(start), b.child(start)));
    return;
  }
  let fromA = start;
  let fromB = start;
  for (const [atA, atB] of pairedById(a, b, { start, endA, endB })) {
    appendGap(change, { a, b, fromA, toA: atA, fromB, toB: atB });
    change.modify(diffNodes(a.child(atA), b.child(atB)));
    fromA = atA + 1;
    fromB = atB + 1;
  }
  appendGap(change, { a, b, fromA, toA: endA, fromB, toB: endB });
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
  gap: { a: Fragment; b: Fragment; fromA: number; toA: number; fromB: number; toB: number },
): void {
  const { a, b, fromA, toA, fromB, toB } = gap;
  if (toA === fromA && toB === fromB) return;
  const between = delta.diff(insertAll(a, fromA, toA), insertAll(b, fromB, toB));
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
function diffInline(a: Fragment, b: Fragment): AnyDelta {
  const range = wholeCharacterChange(a, b);
  if (!range) return delta.create().done();
  const { start, endA, endB } = range;
  const touched =
    a.textBetween(Math.max(0, start - 1), Math.min(a.size, endA + 1), '', '') +
    b.textBetween(Math.max(0, start - 1), Math.min(b.size, endB + 1), '', '');
  if (!SURROGATE.test(touched)) return delta.diff(contentToDelta(a), contentToDelta(b));
  const change = delta.create();
  if (start > 0) change.retain(start);
  if (endA > start) change.delete(endA - start);
  change.append(contentToDelta(b.cut(start, endB)));
  return change.done();
}

/** The delta that turns node `a` into node `b` in a shared type that holds `a`. */
export function diffNodes(a: Node, b: Node): AnyDelta {
  const change = delta.create();
  diffAttrs(change, a, b);
  if (a.content !== b.content) {
    if (a.inlineContent) {
      change.append(diffInline(a.content, b.content));
    } else {
      diffChildren(change, a.content, b.content);
    }
  }
  return change.done();
}
