// What a change of a room's content touched, read by node identity, and the guard's readings
// narrowed to it (DOCE-COLLAB-7.2). A replay keeps every node a change leaves alone, so the blocks
// that differ between the content before and after a change are found by walking down the one
// path where the two part, without reading what lies beside it. The guard then judges the change
// on readings that hold only those blocks and one block on either side, and counts element ids
// with what it kept of the content before, so one typed letter costs the same in a long document
// as in a short one. A change whose suggestions, threads or footnotes reach blocks outside it is
// judged on the whole readings.

import { Fragment, type Node } from 'prosemirror-model';
import { isDrawnRegion, isStoredElement } from '../engine/element-id-counts.js';
import { ELEMENT_ID_PATTERN } from '../model/element-id.js';
import { isStructureNode } from '../model/index.js';
import { isFields, isString } from '../utils/value-guards.js';
import { readOncePerNode } from './node-readings.js';

/** The element ids and the ids that tie parts of a document together, counted. */
interface Tally {
  /** How many nodes hold each well-formed element id. */
  readonly ids: Map<string, number>;
  /** How many stored elements hold no well-formed id of their own. */
  unnamed: number;
  /** How often each id that ties parts together appears: suggestions, threads, footnotes. */
  readonly ties: Map<string, number>;
}

const createTally = (): Tally => ({ ids: new Map(), unnamed: 0, ties: new Map() });

const add = (counts: Map<string, number>, key: string, by: number) => {
  const count = (counts.get(key) ?? 0) + by;
  if (count === 0) counts.delete(key);
  else counts.set(key, count);
};

// The ids a node's attributes and marks tie to other parts of the document: a suggestion's and a
// thread's on its marks, a block suggestion's, a suggested break's and format's, a footnote's.
function addTies(node: Node, ties: Map<string, number>): void {
  for (const mark of node.marks)
    for (const key of ['dataId', 'commentId'] as const) {
      const id: unknown = mark.attrs[key];
      if (isString(id) && id) add(ties, id, 1);
    }
  const { suggestionSplitId, suggestionBreak, suggestionFormat, footnoteId } = node.attrs;
  for (const id of [suggestionSplitId, footnoteId] as unknown[])
    if (isString(id) && id) add(ties, id, 1);
  for (const record of [suggestionBreak, suggestionFormat] as unknown[]) {
    const id: unknown = isFields(record) ? record.id : null;
    if (isString(id) && id) add(ties, id, 1);
  }
}

// Counts a node and what it holds into `tally`: ids on every node, the drawn regions' too; stored
// elements without an id only outside the drawn regions, as `forEachStoredElement` reads them.
function count(node: Node, tally: Tally, drawn: boolean): void {
  const id: unknown = node.attrs.dataId;
  const named = isString(id) && ELEMENT_ID_PATTERN.test(id);
  if (named) add(tally.ids, id, 1);
  addTies(node, tally.ties);
  if (node.isText) return;
  const inDrawn = drawn || isDrawnRegion(node);
  if (!inDrawn && !named && isStoredElement(node)) tally.unnamed += 1;
  node.forEach((child) => count(child, tally, inDrawn));
}

// A block's own count, kept for the block: a change reads only the blocks it touched.
const blockTally = readOncePerNode((block: Node): Tally => {
  const tally = createTally();
  count(block, tally, false);
  return tally;
});

/** A whole reading counted, the top node left out as `forEachStoredElement` leaves it out. */
function tallyOf(doc: Node): Tally {
  const tally = createTally();
  doc.forEach((child) => count(child, tally, false));
  return tally;
}

/** Where a change parts two readings: the blocks of one container that differ, with one beside. */
interface Span {
  /** The nodes from the top down to the container, before and after, each at its index. */
  readonly path: readonly { readonly before: Node; readonly after: Node; readonly index: number }[];
  readonly before: Node;
  readonly after: Node;
  readonly from: number;
  readonly toBefore: number;
  readonly toAfter: number;
  /** Whether the container lies in a drawn region, whose elements need no id. */
  readonly drawn: boolean;
}

const blocksOf = (container: Node, from: number, to: number) => {
  const blocks: Node[] = [];
  for (let index = from; index < to; index += 1) blocks.push(container.child(index));
  return blocks;
};

/** The children of two nodes that differ by identity: from `start` to `endA` in one, `endB` in the other. */
interface DifferingRun {
  readonly start: number;
  readonly endA: number;
  readonly endB: number;
}

function differingRun(a: Node, b: Node): DifferingRun {
  let start = 0;
  while (start < a.childCount && start < b.childCount && a.child(start) === b.child(start))
    start += 1;
  let endA = a.childCount;
  let endB = b.childCount;
  while (endA > start && endB > start && a.child(endA - 1) === b.child(endB - 1)) {
    endA -= 1;
    endB -= 1;
  }
  return { start, endA, endB };
}

/**
 * The span where two readings part: down the structure (sections, pages, regions) while one child
 * differs, then the run of blocks that differ, by identity, and one block on either side, which a
 * suggested break or a join reads with them. Null where the readings part in their own attributes,
 * or the run is empty on either side.
 */
function spanOf(before: Node, after: Node): Span | null {
  const path: { before: Node; after: Node; index: number }[] = [];
  let [a, b] = [before, after];
  let drawn = false;
  for (;;) {
    if (!a.sameMarkup(b)) return null;
    const { start, endA, endB } = differingRun(a, b);
    const one = endA === start + 1 && endB === start + 1;
    const [childA, childB] = one ? [a.child(start), b.child(start)] : [null, null];
    if (childA && childB && isStructureNode(childA) && childA.type === childB.type) {
      path.push({ before: a, after: b, index: start });
      drawn ||= isDrawnRegion(childA);
      [a, b] = [childA, childB];
      continue;
    }
    const from = Math.max(0, start - 1);
    const toBefore = Math.min(a.childCount, endA + 1);
    const toAfter = Math.min(b.childCount, endB + 1);
    if (toBefore === from || toAfter === from) return null;
    return { path, before: a, after: b, from, toBefore, toAfter, drawn };
  }
}

// A node beside the path, which the change left alone, as both narrowed readings hold it: its
// type with the least content it takes, one node for both, so the two compare equal.
const standIn = readOncePerNode((node: Node): Node => node.type.createAndFill(node.attrs) ?? node);

// A reading with only the span's blocks in its container, and each node beside the path a stand-in.
function narrowed(span: Span, side: 'before' | 'after'): Node {
  const to = side === 'before' ? span.toBefore : span.toAfter;
  const container = span[side];
  let node = container.copy(Fragment.from(blocksOf(container, span.from, to)));
  for (const step of [...span.path].reverse()) {
    const parent = step[side];
    const children: Node[] = [];
    parent.forEach((child, _offset, at) =>
      children.push(at === step.index ? node : standIn(child)),
    );
    node = parent.copy(Fragment.from(children));
  }
  return node;
}

/** A change's readings narrowed to the blocks it touched, and whether its element ids fit. */
export interface GuardNarrowing {
  /** The readings to judge the change on: narrowed, or whole where the change reaches further. */
  readonly before: Node;
  readonly after: Node;
  /**
   * Whether the change leaves the element ids worse than it found them (DOCE-COLLAB-7.5): more
   * stored elements without a well-formed id, or an id on more elements than held it.
   */
  readonly idFault: boolean;
}

// The sum of the blocks' counts.
function tallyOfBlocks(blocks: readonly Node[], drawn: boolean): Tally {
  const tally = createTally();
  for (const block of blocks) {
    const each = blockTally(block);
    each.ids.forEach((by, id) => add(tally.ids, id, by));
    each.ties.forEach((by, id) => add(tally.ties, id, by));
    if (!drawn) tally.unnamed += each.unnamed;
  }
  return tally;
}

/**
 * Narrows each change of one scope's content to the blocks it touched, keeping the counts of the
 * reading it saw last and moving them on with each change, so it reads only the blocks a change
 * touched. A change of what it did not see last, as after a check it was not asked for, is read
 * from what it kept the same way; a change it cannot narrow is counted whole.
 */
export function createGuardNarrowing() {
  let seen: { reading: Node; tally: Tally } | null = null;
  const tallyAt = (reading: Node): Tally => {
    if (seen?.reading === reading) return seen.tally;
    const span = seen ? spanOf(seen.reading, reading) : null;
    if (!seen || !span) seen = { reading, tally: tallyOf(reading) };
    else {
      move(seen.tally, span);
      seen = { reading, tally: seen.tally };
    }
    return seen.tally;
  };
  return {
    /** The change from `before` to `after`, narrowed, with its element ids checked. */
    read(before: Node, after: Node): GuardNarrowing {
      const tally = tallyAt(before);
      const span = spanOf(before, after);
      if (!span) {
        const whole = tallyOf(after);
        const idFault = worsensIds(tally, whole);
        seen = { reading: after, tally: whole };
        return { before, after, idFault };
      }
      const gone = tallyOfBlocks(blocksOf(span.before, span.from, span.toBefore), span.drawn);
      const come = tallyOfBlocks(blocksOf(span.after, span.from, span.toAfter), span.drawn);
      const idFault =
        come.unnamed > gone.unnamed ||
        [...come.ids].some(([id, now]) => {
          const was = gone.ids.get(id) ?? 0;
          return now > was && (tally.ids.get(id) ?? 0) - was + now > 1;
        });
      // Ids the change's blocks share with blocks outside it tie the change to them: it is read
      // whole.
      const outside = (id: string, by: number) => (tally.ties.get(id) ?? 0) > by;
      const tied =
        [...gone.ties].some(([id, by]) => outside(id, by)) ||
        [...come.ties].some(([id]) => outside(id, gone.ties.get(id) ?? 0));
      if (tied) return { before, after, idFault };
      return { before: narrowed(span, 'before'), after: narrowed(span, 'after'), idFault };
    },
  };
}

// Moves a reading's counts on by the blocks a change took away and brought.
function move(tally: Tally, span: Span): void {
  const gone = tallyOfBlocks(blocksOf(span.before, span.from, span.toBefore), span.drawn);
  const come = tallyOfBlocks(blocksOf(span.after, span.from, span.toAfter), span.drawn);
  gone.ids.forEach((by, id) => add(tally.ids, id, -by));
  come.ids.forEach((by, id) => add(tally.ids, id, by));
  gone.ties.forEach((by, id) => add(tally.ties, id, -by));
  come.ties.forEach((by, id) => add(tally.ties, id, by));
  tally.unnamed += come.unnamed - gone.unnamed;
}

// Whether counts after a change are worse than before it, as `hasElementIdFault` reads them.
function worsensIds(before: Tally, after: Tally): boolean {
  if (after.unnamed > before.unnamed) return true;
  for (const [id, now] of after.ids) if (now > 1 && now > (before.ids.get(id) ?? 0)) return true;
  return false;
}
