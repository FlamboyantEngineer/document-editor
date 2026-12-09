// The units the blocks of a flow container take in its shared flow (DOCE-COLLAB-6.10), counted
// once for each block and content: a transaction keeps every block it leaves alone, so the counts
// of a long flow's unchanged blocks carry over from one change to the next (DOCE-COLLAB-4.16).

import type { Fragment, Node } from 'prosemirror-model';
import { isWrapper } from './room-layout.js';

// The units a block takes in its flow: a textblock's marker and inline content, a wrapper's blocks'
// units, or one embedded type. Kept by node, which a transaction keeps for every block it leaves
// alone, so the units of a long flow's unchanged blocks are counted once.
const blockUnits = new WeakMap<Node, number>();

export function unitsOfBlock(node: Node): number {
  const kept = blockUnits.get(node);
  if (kept !== undefined) return kept;
  const wrapper = isWrapper(node.type);
  let units = wrapper ? 0 : 1;
  if (node.isTextblock || wrapper)
    node.content.forEach((child) => {
      if (wrapper) units += unitsOfBlock(child);
      else units += child.isText ? (child.text ?? '').length : 1;
    });
  blockUnits.set(node, units);
  return units;
}

const flowUnits = new WeakMap<Fragment, number>();

/**
 * The units a flow container's content takes in its flow. Kept by content, and found for the
 * content a change leads to from the units of the blocks it changed (`appendFlowChange`).
 */
export function flowUnitsOf(content: Fragment): number {
  let units = flowUnits.get(content);
  if (units === undefined) {
    units = unitsBetween(content, 0, content.childCount);
    flowUnits.set(content, units);
  }
  return units;
}

// The units of a range of a flow container's children.
export function unitsBetween(content: Fragment, from: number, to: number): number {
  let units = 0;
  for (let index = from; index < to; index += 1) units += unitsOfBlock(content.child(index));
  return units;
}

// The children both contents start and end with, as the same nodes: a transaction keeps every
// block it leaves alone, so a change in a long flow lists the entries of the blocks it changed only.
export function sameEnds(a: Fragment, b: Fragment) {
  const shortest = Math.min(a.childCount, b.childCount);
  let start = 0;
  let pos = 0;
  while (start < shortest && a.child(start) === b.child(start)) {
    pos += a.child(start).nodeSize;
    start += 1;
  }
  let endA = a.childCount;
  let endB = b.childCount;
  let tail = 0;
  while (endA > start && endB > start && a.child(endA - 1) === b.child(endB - 1)) {
    tail += a.child(endA - 1).nodeSize;
    endA -= 1;
    endB -= 1;
  }
  return { start, pos, endA, endB, toA: a.size - tail, toB: b.size - tail };
}

/**
 * Notes the units of content `b` a change leads to from content `a`, from the units of `a` when
 * they are known and of the children between the same ends (`sameEnds`).
 */
export function noteFlowUnits(
  contents: { a: Fragment; b: Fragment },
  ends: { start: number; endA: number; endB: number },
): void {
  const before = flowUnits.get(contents.a);
  if (before === undefined || flowUnits.has(contents.b)) return;
  const changed = unitsBetween(contents.b, ends.start, ends.endB);
  flowUnits.set(contents.b, before - unitsBetween(contents.a, ends.start, ends.endA) + changed);
}
