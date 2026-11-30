// A sum over a container's children, such as the words or the unchecked blocks it holds, found
// again for its next version by comparing children rather than looking each one up: the children
// it shares with the version before, at its start and its end, keep their counts, and only those
// between are counted, a single changed child against the child it replaced. Which version is
// given as the one before only changes how much is compared, never the sum.

import type { Node as ProseMirrorNode } from 'prosemirror-model';

/** Each container's counts by child, as `sumChildren` keeps them. */
export type ChildCounts = WeakMap<ProseMirrorNode, readonly number[]>;

/** Where the counts are kept, and how a child is counted, handed the child it replaced or null. */
interface ChildSum {
  readonly kept: ChildCounts;
  readonly count: (child: ProseMirrorNode, replaced: ProseMirrorNode | null) => number;
}

/** Where a node's children differ from its version before: the children between `start` and `end`
 * now, and between `start` and `endBefore` before; the children outside are the same nodes. */
interface ChangedChildren {
  readonly start: number;
  readonly end: number;
  readonly endBefore: number;
}

/**
 * Which of a node's children differ from those of its version before, found by comparing them
 * from each end, so the children it shares with that version are not read.
 */
export function changedChildren(node: ProseMirrorNode, previous: ProseMirrorNode): ChangedChildren {
  const now = node.content.content;
  const then = previous.content.content;
  let start = 0;
  let end = now.length;
  let endBefore = then.length;
  const shared = Math.min(end, endBefore);
  while (start < shared && now[start] === then[start]) start += 1;
  while (end > start && endBefore > start && now[end - 1] === then[endBefore - 1]) {
    end -= 1;
    endBefore -= 1;
  }
  return { start, end, endBefore };
}

// The counts kept for the children a node shares with the version before, written into `counts`.
function sharedEnds(
  [node, previous]: readonly [ProseMirrorNode, ProseMirrorNode],
  before: readonly number[],
  counts: number[],
): ChangedChildren {
  const changed = changedChildren(node, previous);
  const { start, end, endBefore } = changed;
  for (let index = 0; index < start; index += 1) counts[index] = before[index] ?? 0;
  for (let index = end; index < counts.length; index += 1) {
    counts[index] = before[endBefore + index - end] ?? 0;
  }
  return changed;
}

/**
 * The sum of `count` over a node's children, kept by child; the children it shares with
 * `previous` at its start and its end take that version's counts.
 */
export function sumChildren(
  node: ProseMirrorNode,
  previous: ProseMirrorNode | null | undefined,
  { kept, count }: ChildSum,
): number {
  const before = previous && previous !== node ? kept.get(previous) : undefined;
  // The children as arrays, read without a bounds check each.
  const now = node.content.content;
  const then = previous?.content.content ?? [];
  const counts = new Array<number>(now.length);
  const { start, end, endBefore } =
    before && previous
      ? sharedEnds([node, previous], before, counts)
      : { start: 0, end: now.length, endBefore: then.length };
  const replaced = before && end - start === 1 && endBefore - start === 1 ? then[start] : null;
  for (let index = start; index < end; index += 1) {
    const child = now[index];
    counts[index] = child ? count(child, replaced ?? null) : 0;
  }
  kept.set(node, counts);
  let sum = 0;
  for (const each of counts) sum += each;
  return sum;
}

/**
 * Of the documents counted lately, the one most like `doc` to compare it with: the latest with as
 * many children of the same kind, so a document and its paged projection, counted in turn, are
 * each compared with their own last version. Keeps the latest few in `recent`.
 */
export function previousVersion(
  recent: ProseMirrorNode[],
  doc: ProseMirrorNode,
): ProseMirrorNode | null {
  const found =
    recent.find(
      (each) =>
        each.childCount === doc.childCount && each.firstChild?.type === doc.firstChild?.type,
    ) ?? null;
  if (recent[0] !== doc) {
    recent.unshift(doc);
    if (recent.length > 3) recent.pop();
  }
  return found;
}
