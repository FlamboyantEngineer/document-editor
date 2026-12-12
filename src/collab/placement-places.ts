// The places where an edit changed a document: text ranges inside textblocks and runs of children
// replaced in one container, found by walking two readings of the document side by side and
// pairing children by their element ids (DOCE-COLLAB-4.9).
import { Fragment, type Node } from 'prosemirror-model';
import { diffFragments } from '../utils/fragment-diff.js';
import { identity } from './placement-read.js';

/** A place the edit changed: children of one container, or text inside one textblock. */
export interface Place {
  /** The container in the visible reading. */
  readonly container: Node;
  /** The textblock the change is inside, with the changed offsets of its content. */
  readonly text?: { readonly from: number; readonly to: number };
  /** The visible children the change replaces, and those beside them. */
  readonly before: Node | null;
  readonly replaced: readonly Node[];
  readonly after: Node | null;
  /** What the edit puts there. */
  readonly content: Fragment;
  /** A whole table to write in its stored row order, for a table whose rows a record moved. */
  readonly table?: Node | undefined;
}

export const childrenOf = (node: Node) => {
  const found: Node[] = [];
  node.forEach((child) => found.push(child));
  return found;
};

// A node's element id, or for a wrapper without one, such as a page, its first stored element's.
function keyOf(node: Node): string | null {
  const id = identity(node);
  if (id) return id;
  let inner: string | null = null;
  node.descendants((child) => {
    inner ??= child.isText ? null : identity(child);
    return inner === null && !child.isTextblock;
  });
  return inner === null ? null : `in:${inner}`;
}

const sameKey = (x: string | null | undefined, y: string | null | undefined) =>
  x !== null && x !== undefined && x === y;

// The lengths of the longest common runs of keys from each pair of offsets onwards.
function commonRuns(ka: readonly (string | null)[], kb: readonly (string | null)[]) {
  const table = Array.from({ length: ka.length + 1 }, () =>
    new Array<number>(kb.length + 1).fill(0),
  );
  for (let i = ka.length - 1; i >= 0; i--) {
    const row = table[i] ?? [];
    for (let j = kb.length - 1; j >= 0; j--)
      row[j] = sameKey(ka[i], kb[j])
        ? (table[i + 1]?.[j + 1] ?? 0) + 1
        : Math.max(table[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
  }
  return (i: number, j: number) => table[i]?.[j] ?? 0;
}

// Pairs children of two lists that share an element id, in order, by their longest common run.
function pairById(a: readonly Node[], b: readonly Node[]): [number, number][] | null {
  if (a.length * b.length > 250_000) return null;
  const [ka, kb] = [a.map(keyOf), b.map(keyOf)];
  const run = commonRuns(ka, kb);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (sameKey(ka[i], kb[j])) pairs.push([i++, j++]);
    else if (run(i + 1, j) >= run(i, j + 1)) i++;
    else j++;
  }
  return pairs;
}

interface Walk {
  readonly out: Place[];
  /** Whether a table's rows were moved by a record, so that its rows are written whole. */
  readonly movedRows: (table: Node) => boolean;
}

/** Two children paired between the readings, in their visible container, and those beside them. */
interface Pair {
  readonly container: Node;
  readonly a: Node;
  readonly b: Node;
  readonly beside: readonly [Node | null, Node | null];
}

function pairChanges(walk: Walk, { container, a, b, beside }: Pair) {
  if (a.eq(b)) return;
  const movedTable = a.type.spec.tableRole === 'table' && walk.movedRows(a);
  if (!movedTable && a.sameMarkup(b) && !a.isLeaf && !a.isAtom) {
    contentChanges(walk, a, b);
    return;
  }
  walk.out.push({
    container,
    before: beside[0],
    replaced: [a],
    after: beside[1],
    content: Fragment.from(b),
    table: movedTable ? b : undefined,
  });
}

// Two children at the same places, from the start or from the end, are the same node.
function same(x: Node | undefined, y: Node | undefined): boolean {
  return !!x && !!y && x.eq(y);
}

// How many children two lists share at their start and, after those, at their end.
function sharedEnds(ca: readonly Node[], cb: readonly Node[]) {
  let start = 0;
  while (same(ca[start], cb[start])) start++;
  const most = Math.min(ca.length, cb.length) - start;
  let end = 0;
  while (end < most && same(ca[ca.length - 1 - end], cb[cb.length - 1 - end])) end++;
  return { start, end };
}

// The places where the content of two nodes of the same markup differs.
function contentChanges(walk: Walk, a: Node, b: Node): void {
  const diff = diffFragments(a.content, b.content);
  if (!diff) return;
  if (a.inlineContent) {
    walk.out.push({
      container: a,
      text: { from: diff.start, to: diff.endA },
      before: null,
      replaced: [],
      after: null,
      content: b.content.cut(diff.start, diff.endB),
    });
    return;
  }
  const [ca, cb] = [childrenOf(a), childrenOf(b)];
  const { start, end } = sharedEnds(ca, cb);
  childChanges(walk, {
    container: a,
    ma: ca.slice(start, ca.length - end),
    mb: cb.slice(start, cb.length - end),
    outside: [ca[start - 1] ?? null, ca[ca.length - end] ?? null],
  });
}

/** The children of one container that differ between the readings, and those around them. */
interface Run {
  readonly container: Node;
  readonly ma: readonly Node[];
  readonly mb: readonly Node[];
  readonly outside: readonly [Node | null, Node | null];
}

function childChanges(walk: Walk, { container, ma, mb, outside }: Run) {
  const positional = ma.length === mb.length && ma.every((node, i) => node.type === mb[i]?.type);
  const pairs = positional ? ma.map((_, i): [number, number] => [i, i]) : pairById(ma, mb);
  if (!pairs) {
    walk.out.push({
      container,
      before: outside[0],
      replaced: ma,
      after: outside[1],
      content: Fragment.from(mb),
    });
    return;
  }
  const ends: [number, number][] = [...pairs, [ma.length, mb.length]];
  let previous: readonly [number, number] = [-1, -1];
  for (const [pi, pj] of ends) {
    const [i, j] = [previous[0] + 1, previous[1] + 1];
    previous = [pi, pj];
    if (pi > i || pj > j)
      walk.out.push({
        container,
        before: ma[i - 1] ?? outside[0],
        replaced: ma.slice(i, pi),
        after: ma[pi] ?? outside[1],
        content: Fragment.from(mb.slice(j, pj)),
      });
    const [na, nb] = [ma[pi], mb[pj]];
    if (na && nb)
      pairChanges(walk, {
        container,
        a: na,
        b: nb,
        beside: [ma[pi - 1] ?? outside[0], ma[pi + 1] ?? outside[1]],
      });
  }
}

/**
 * The places where `b` differs from `visible`, with the tables whose rows a record moved, by the
 * table's id, kept whole.
 */
export function changedPlaces(
  visible: Node,
  b: Node,
  movedRows: (table: Node) => boolean,
): readonly Place[] {
  const out: Place[] = [];
  contentChanges({ out, movedRows }, visible, b);
  return out;
}
