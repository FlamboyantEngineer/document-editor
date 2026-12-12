// What each change the diff makes goes into, as the diff found it (DOCE-COLLAB-4.16): the flow
// settle reads it instead of the room, and the next change of a writer's typing finds the shared
// types of the blocks it types in without a search.

import { Type } from '@y/y';
import type { Fragment, Node } from 'prosemirror-model';
import { columnsOf } from '../model/table-columns.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import type { AnyDelta } from './delta.js';

/** The shared type of the child at `index` of a shared type, when it is one. */
export function childType(type: Type, index: number): Type | undefined {
  const child: unknown = type.get(index);
  return child instanceof Type ? child : undefined;
}

/** What a change made by `diffNodes` goes into, as far as the diff knew it. */
interface ChangeTarget {
  /**
   * The content of a flow container the change was read from, when it keeps every block's
   * wrappers, type and attributes (`appendFlowChange`): such a flow needs no shape settled when it
   * holds as many units (`flowUnitsOf`), since a block whose marker the flow lacks reads with one.
   */
  readonly kept?: Fragment | undefined;
  /** The shared type it goes into, when the diff found it. */
  readonly type?: Type | undefined;
}

const targets = new WeakMap<AnyDelta, ChangeTarget>();

// The shared type each node a change led to goes into, as the diff found it: the next change starts
// from that node, so the diff of a writer's typing finds the blocks it types in without a search.
const typesOf = new WeakMap<Node, Type>();

// The shared type of the embedded block `node` at unit `unit` of a flow: the one the last change
// that led to `node` found, while it is still in the flow, else the flow's unit there.
export function embeddedType(
  flow: Type | undefined,
  node: Node,
  unit: number | undefined,
): Type | undefined {
  if (!flow || unit === undefined) return undefined;
  const known = typesOf.get(node);
  const item = known?._item;
  if (item && !item.deleted && item.parent === flow) return known;
  return childType(flow, unit);
}

/** What a change `diffNodes` made goes into (`ChangeTarget`); empty for any other delta. */
export const changeTargetOf = (change: AnyDelta): ChangeTarget => targets.get(change) ?? {};

/** Notes what `change`, which led to `node`, goes into; the change itself. */
export function noteTarget(change: AnyDelta, node: Node, target: ChangeTarget): AnyDelta {
  if (target.kept || target.type) targets.set(change, target);
  if (target.type) typesOf.set(node, target.type);
  return change;
}

/** A node's element id, or null when it has none. */
function idOf(node: Node): string | null {
  const id: unknown = node.attrs['dataId'];
  return isString(id) && id !== '' ? id : null;
}

/**
 * The shared type of a table that names its columns, whose rows the room holds one by one: the
 * type known to hold it when of its element id, else the room's table of that id (`tables`).
 */
export function sharedTable(
  a: Node,
  {
    shared,
    tables,
  }: { shared?: Type | undefined; tables?: ((id: string) => Type | undefined) | undefined },
): Type | undefined {
  if (a.type.spec.tableRole !== 'table' || !columnsOf(a)) return undefined;
  const id = idOf(a);
  if (shared && (id === null || shared.getAttr('dataId') === id)) return shared;
  return id === null ? undefined : tables?.(id);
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
export function pairedById(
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
