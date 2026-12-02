// The changed children between two kept ones, as part of one delta (DOCE-COLLAB-6.10). Children
// are paired by their type and the first element id they hold, in order, and each pair is changed
// in place; lib0's diff would pair children of one type by place, turning one block into another
// elsewhere and keeping its characters as the other's, under suggestions they never had
// (DOCE-COLLAB-7.2).

import * as delta from 'lib0/delta';
import type { Fragment, Node, NodeType } from 'prosemirror-model';
import { type AnyDelta, nodeToDelta } from './delta.js';
import { matchUnits } from './kept-text.js';
import type { RoomLayout } from './room-layout.js';

type Builder = delta.DeltaBuilderAny;

/** The children of two contents between two kept ones, and how a pair of them changes. */
interface ChildrenGap {
  readonly a: Fragment;
  readonly b: Fragment;
  readonly fromA: number;
  readonly toA: number;
  readonly fromB: number;
  readonly toB: number;
  readonly layout: RoomLayout;
  /** The change of the child of `a` at one index into the child of `b` at another. */
  readonly change: (atA: number, atB: number) => AnyDelta;
}

const idOf = (node: Node): string | null => {
  const id: unknown = node.attrs['dataId'];
  return typeof id === 'string' && id !== '' ? id : null;
};

// What pairs a child with another: its type and the first element id it holds, or its type alone.
function pairKey(node: Node): string {
  let id = idOf(node);
  if (id === null)
    node.descendants((child) => {
      id ??= idOf(child);
      return id === null;
    });
  return `${node.type.name}:${id ?? ''}`;
}

// Whether the children of a gap are the same parts of their parent on both sides: as many, each of
// the type of its place, and either each of a type of its own, as a table's caption and the table,
// or none a textblock or with an element id, as a page's header, content and footnotes. Each is
// then changed in place, whatever its content holds or its id says: two writers replacing such a
// part at once would leave their parent with two.
function sameParts({ a, b, fromA, toA, fromB, toB }: ChildrenGap): boolean {
  if (toA - fromA !== toB - fromB) return false;
  const types = new Set<NodeType>();
  let parts = true;
  for (let index = 0; index < toA - fromA; index += 1) {
    const [x, y] = [a.child(fromA + index), b.child(fromB + index)];
    if (x.type !== y.type) return false;
    types.add(x.type);
    parts &&= !x.isTextblock && idOf(x) === null && idOf(y) === null;
  }
  return parts || types.size === toA - fromA;
}

function insertAll(
  content: Fragment,
  [from, to]: readonly [number, number],
  layout: RoomLayout,
): AnyDelta {
  const inserted = delta.create();
  for (let index = from; index < to; index += 1)
    inserted.insert([nodeToDelta(content.child(index), layout)]);
  return inserted.done();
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

// Children too different to pair one by one, compared as lib0 compares them and passed whole, so
// the kept child after them is changed where it is.
function appendLib0Gap(change: Builder, gap: ChildrenGap): void {
  const { a, b, fromA, toA, fromB, toB, layout } = gap;
  const between = delta.diff(
    insertAll(a, [fromA, toA], layout),
    insertAll(b, [fromB, toB], layout),
  );
  change.append(between);
  const left = toA - fromA - passed(between);
  if (left > 0) change.retain(left);
}

/** Appends to `change` the delta that turns the children of a gap in `a` into those in `b`. */
export function appendChildrenGap(change: Builder, gap: ChildrenGap): void {
  const { a, b, fromA, toA, fromB, toB, layout } = gap;
  if (toA === fromA && toB === fromB) return;
  const keys = (content: Fragment, from: number, to: number) =>
    Array.from({ length: to - from }, (_, index) => pairKey(content.child(from + index)));
  const pairs = sameParts(gap)
    ? Array.from({ length: toA - fromA }, (_, index) => [index, index] as const)
    : matchUnits(keys(a, fromA, toA), keys(b, fromB, toB));
  if (!pairs) {
    appendLib0Gap(change, gap);
    return;
  }
  let [atA, atB] = [fromA, fromB];
  const skip = (untilA: number, untilB: number) => {
    if (untilA > atA) change.delete(untilA - atA);
    if (untilB > atB) change.append(insertAll(b, [atB, untilB], layout));
  };
  for (const [x, y] of pairs) {
    const [pairA, pairB] = [fromA + x, fromB + y];
    skip(pairA, pairB);
    if (a.child(pairA) === b.child(pairB)) change.retain(1);
    else change.modify(gap.change(pairA, pairB));
    [atA, atB] = [pairA + 1, pairB + 1];
  }
  skip(toA, toB);
}
