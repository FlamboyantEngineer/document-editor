// Where the text of a replaced range went. A change of structure from the shared document, such as
// a split, a join, a change of block type or a list wrapped around a paragraph, arrives as blocks
// deleted and blocks inserted. Replayed as one replacement, every position inside maps to its
// edge, so the reader's changes held during a gesture, their selection and every position a
// plugin keeps would lose their place in text that only moved. The text both sides hold is matched
// unit by unit, and the replacement's map says where each kept unit went.

import type { Node, Slice } from 'prosemirror-model';
import { ReplaceStep, StepMap } from 'prosemirror-transform';

// The furthest two runs of units may differ for a match to be looked for: past it, the change is
// mostly new text and the replacement maps as a whole.
const MAX_EDITS = 2000;

/** A node's inline units and leaves, each with its key and its offset in the node's content. */
interface Units {
  readonly keys: string[];
  readonly offsets: number[];
}

// Each character of text, and each leaf, in document order, keyed so that equal units match. Marks
// are left out: a change that only marks text, as a contributor mark another writer's client adds
// to text it carries over, keeps that text in place.
function unitsOf(node: Node): Units {
  const keys: string[] = [];
  const offsets: number[] = [];
  node.descendants((child, pos) => {
    if (child.isText) {
      const text = child.text ?? '';
      for (let index = 0; index < text.length; index += 1) {
        keys.push(`t${text.charAt(index)}`);
        offsets.push(pos + index);
      }
      return false;
    }
    if (child.isLeaf) {
      keys.push(`n${JSON.stringify({ type: child.type.name, attrs: child.attrs })}`);
      offsets.push(pos);
      return false;
    }
    return true;
  });
  return { keys, offsets };
}

// Each round of Myers' search: the furthest point on each diagonal from -edits to edits that a
// script of `edits` edits reaches, as the walk back reads it.
type Round = { readonly edits: number; readonly reach: Int32Array };

const reachOf = (round: Round, diagonal: number): number =>
  round.reach[diagonal + round.edits] as number;

// Whether the script reaching `diagonal` in a round comes down from the diagonal above it (an
// insertion) rather than across from the one below (a deletion).
function isDown(round: Round | null, diagonal: number, edits: number): boolean {
  if (!round || diagonal === -edits) return true;
  if (diagonal === edits) return false;
  return reachOf(round, diagonal - 1) < reachOf(round, diagonal + 1);
}

function forwardRounds(a: readonly string[], b: readonly string[]): Round[] | null {
  const rounds: Round[] = [];
  const limit = Math.min(a.length + b.length, MAX_EDITS);
  for (let edits = 0; edits <= limit; edits += 1) {
    const previous = rounds.at(-1) ?? null;
    const reach = new Int32Array(2 * edits + 1);
    for (let diagonal = -edits; diagonal <= edits; diagonal += 2) {
      let x = !previous
        ? 0
        : isDown(previous, diagonal, edits)
          ? reachOf(previous, diagonal + 1)
          : reachOf(previous, diagonal - 1) + 1;
      let y = x - diagonal;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      reach[diagonal + edits] = x;
      if (x >= a.length && y >= b.length) {
        rounds.push({ edits, reach });
        return rounds;
      }
    }
    rounds.push({ edits, reach });
  }
  return null;
}

// The units two runs share, as index pairs in increasing order, by Myers' shortest edit script;
// null when they differ by more than `MAX_EDITS` edits.
function shortestMatches(a: readonly string[], b: readonly string[]): [number, number][] | null {
  const rounds = forwardRounds(a, b);
  if (!rounds) return null;
  const pairs: [number, number][] = [];
  let x = a.length;
  let y = b.length;
  for (let edits = rounds.length - 1; edits > 0; edits -= 1) {
    const previous = rounds[edits - 1] as Round;
    const diagonal = x - y;
    const down = isDown(previous, diagonal, edits);
    const before = down ? diagonal + 1 : diagonal - 1;
    const startX = reachOf(previous, before) + (down ? 0 : 1);
    while (x > startX && y > startX - diagonal) pairs.push([(x -= 1), (y -= 1)]);
    x = reachOf(previous, before);
    y = x - before;
  }
  while (x > 0 && y > 0) pairs.push([(x -= 1), (y -= 1)]);
  return pairs.reverse();
}

/**
 * The units `a` and `b` share, as index pairs in increasing order: their common start and end, and
 * between them the shortest edit script's; null when the middles differ by more than `MAX_EDITS`.
 */
export function matchUnits(a: readonly string[], b: readonly string[]): [number, number][] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end += 1;
  const middle = shortestMatches(a.slice(start, a.length - end), b.slice(start, b.length - end));
  if (!middle) return null;
  const pairs: [number, number][] = [];
  for (let index = 0; index < start; index += 1) pairs.push([index, index]);
  for (const [x, y] of middle) pairs.push([x + start, y + start]);
  for (let index = end; index > 0; index -= 1) pairs.push([a.length - index, b.length - index]);
  return pairs;
}

/**
 * The map of replacing the content of `before` by that of `after`, at `from`, which keeps each
 * unit of text or leaf the two share in place: a position beside a kept unit maps beside it, wherever
 * the change moved it. Null when they share too little to tell.
 */
function keptTextMap(before: Node, after: Node, from: number): StepMap | null {
  const a = unitsOf(before);
  const b = unitsOf(after);
  const pairs = matchUnits(a.keys, b.keys);
  if (!pairs || pairs.length === 0) return null;
  const ranges: number[] = [];
  let oldAt = 0;
  let newAt = 0;
  const gap = (oldEnd: number, newEnd: number) => {
    const same =
      oldEnd - oldAt === newEnd - newAt &&
      before.slice(oldAt, oldEnd).eq(after.slice(newAt, newEnd));
    if (!same) ranges.push(from + oldAt, oldEnd - oldAt, newEnd - newAt);
  };
  for (const [index, other] of pairs) {
    const oldUnit = a.offsets[index] as number;
    const newUnit = b.offsets[other] as number;
    gap(oldUnit, newUnit);
    oldAt = oldUnit + 1;
    newAt = newUnit + 1;
  }
  gap(before.content.size, after.content.size);
  return new StepMap(ranges);
}

/**
 * A step that replaces a range of `container`'s children whole while its map keeps each unit of text
 * the two sides share in place (DOCE-COLLAB-4.8), so positions inside text that only moved map into
 * its new block. Null when they share too little to tell.
 */
export function keptTextStep(
  container: Node,
  range: { from: number; to: number; removed: Node['content'] },
  slice: Slice,
): ReplaceStep | null {
  const map = keptTextMap(container.copy(range.removed), container.copy(slice.content), range.from);
  if (!map) return null;
  const step = new ReplaceStep(range.from, range.to, slice);
  Object.defineProperty(step, 'getMap', { value: () => map });
  return step;
}
