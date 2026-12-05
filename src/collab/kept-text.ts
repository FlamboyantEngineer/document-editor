// Where the text of a replaced range went. A change of structure from the shared document, such as
// a split, a join, a change of block type or a list wrapped around a paragraph, arrives as blocks
// deleted and blocks inserted. Replayed as one replacement, every position inside maps to its
// edge, so the reader's changes held during a gesture, their selection and every position a
// plugin keeps would lose their place in text that only moved. The text both sides hold is matched
// unit by unit, and the replacement's map says where each kept unit went.

import type { Node, Slice } from 'prosemirror-model';
import { ReplaceStep, StepMap } from 'prosemirror-transform';
import { requireDefined } from '../utils/value-guards.js';
import { tableMatches } from './common-units.js';

// The furthest two runs of units may differ for a match to be looked for: past it, the change is
// mostly new text and the replacement maps as a whole.
const MAX_EDITS = 2000;

/** A node's inline units and leaves, each with its key and its offset in the node's content. */
interface Units {
  readonly keys: string[];
  readonly offsets: number[];
  /** The index of the block holding each unit, and how many units each block holds. */
  readonly blocks: number[];
  readonly sizes: number[];
}

// Each character of text, and each leaf, in document order, keyed so that equal units match. Marks
// are left out: a change that only marks text, as a contributor mark another writer's client adds
// to text it carries over, keeps that text in place.
function unitsOf(node: Node): Units {
  const units: Units = { keys: [], offsets: [], blocks: [], sizes: [] };
  const blockOf = new Map<Node, number>();
  const add = (key: string, offset: number, parent: Node | null) => {
    const holder = parent ?? node;
    let block = blockOf.get(holder);
    if (block === undefined) blockOf.set(holder, (block = units.sizes.push(0) - 1));
    units.sizes[block] = (units.sizes[block] ?? 0) + 1;
    units.keys.push(key);
    units.offsets.push(offset);
    units.blocks.push(block);
  };
  node.descendants((child, pos, parent) => {
    if (child.isText) {
      const text = child.text ?? '';
      for (let index = 0; index < text.length; index += 1)
        add(`t${text.charAt(index)}`, pos + index, parent);
      return false;
    }
    if (child.isLeaf) {
      add(`n${JSON.stringify({ type: child.type.name, attrs: child.attrs })}`, pos, parent);
      return false;
    }
    return true;
  });
  return units;
}

// Each round of Myers' search: the furthest point on each diagonal from -edits to edits that a
// script of `edits` edits reaches, as the walk back reads it.
type Round = { readonly edits: number; readonly reach: Int32Array };

function reachOf(round: Round, diagonal: number): number {
  const reach = round.reach[diagonal + round.edits];
  if (reach === undefined)
    throw new RangeError(`Diagonal ${diagonal} is out of round ${round.edits}.`);
  return reach;
}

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
    const previous = requireDefined(rounds[edits - 1], 'rounds[edits - 1]');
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
 * between them the shortest edit script's, or, when the middles differ by more than `MAX_EDITS` and
 * `wide` asks for it, those of their longest common subsequence; null otherwise.
 */
export function matchUnits(
  a: readonly string[],
  b: readonly string[],
  wide = false,
): [number, number][] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end += 1;
  const runs = [a.slice(start, a.length - end), b.slice(start, b.length - end)] as const;
  const middle = shortestMatches(...runs) ?? (wide ? tableMatches(...runs) : null);
  if (!middle) return null;
  const pairs: [number, number][] = [];
  for (let index = 0; index < start; index += 1) pairs.push([index, index]);
  for (const [x, y] of middle) pairs.push([x + start, y + start]);
  for (let index = end; index > 0; index -= 1) pairs.push([a.length - index, b.length - index]);
  return pairs;
}

// The shortest run of characters taken as text that moved: shorter runs pair letters that only
// happen to be alike, such as one letter of a word the change deleted with the same letter of
// another, where a local deletion of that word would land.
const MIN_RUN = 3;

// Whether a run of pairs, consecutive on both sides, is text that moved: long enough, holding a
// leaf, or all the text of its block on both sides, as a short paragraph moved whole.
function isKept(run: readonly [number, number][], a: Units, b: Units): boolean {
  const [first] = run;
  if (!first) return false;
  if (run.length >= MIN_RUN || run.some(([x]) => a.keys[x]?.startsWith('n'))) return true;
  const whole = (units: Units, at: number) =>
    units.sizes[requireDefined(units.blocks[at], 'units.blocks[at]')] === run.length;
  return whole(a, first[0]) && whole(b, first[1]);
}

// The pairs in runs that are text that moved (`isKept`).
function keptRuns(pairs: readonly [number, number][], a: Units, b: Units): [number, number][] {
  const kept: [number, number][] = [];
  let run: [number, number][] = [];
  const close = () => {
    if (isKept(run, a, b)) kept.push(...run);
    run = [];
  };
  for (const pair of pairs) {
    const last = run.at(-1);
    const follows =
      last &&
      pair[0] === last[0] + 1 &&
      pair[1] === last[1] + 1 &&
      a.blocks[pair[0]] === a.blocks[last[0]] &&
      b.blocks[pair[1]] === b.blocks[last[1]];
    if (!follows) close();
    run.push(pair);
  }
  close();
  return kept;
}

// The token a position of a node's content starts: a character, a leaf, a node opening or, at the
// end of a node's content, its closing; keyed so that equal tokens match.
function tokenAt(node: Node, pos: number): string {
  const $pos = node.resolve(pos);
  const next = $pos.nodeAfter;
  if (next?.isText) return `t${(next.text ?? '').charAt(0)}`;
  if (next) return `o${next.type.name}${JSON.stringify(next.attrs)}`;
  return `c${$pos.parent.type.name}${JSON.stringify($pos.parent.attrs)}`;
}

// How many tokens a gap between kept units starts and ends with on both sides, as the closings of
// the blocks before it and the openings of the blocks after it, so that a position between blocks
// the change kept on each side of a gap maps between them.
function sameEdges(
  before: Node,
  after: Node,
  gap: { oldAt: number; oldEnd: number; newAt: number; newEnd: number },
): { start: number; end: number } {
  const { oldAt, oldEnd, newAt, newEnd } = gap;
  const most = Math.min(oldEnd - oldAt, newEnd - newAt);
  let start = 0;
  while (start < most && tokenAt(before, oldAt + start) === tokenAt(after, newAt + start))
    start += 1;
  let end = 0;
  while (
    end < most - start &&
    tokenAt(before, oldEnd - 1 - end) === tokenAt(after, newEnd - 1 - end)
  )
    end += 1;
  return { start, end };
}

/**
 * The map of replacing the content of `before` by that of `after`, at `from`, which keeps each
 * unit of text or leaf the two share in place: a position beside a kept unit maps beside it, wherever
 * the change moved it. Null when they share too little to tell.
 */
function keptTextMap(
  before: Node,
  after: Node,
  { from, wide }: { from: number; wide: boolean },
): StepMap | null {
  const a = unitsOf(before);
  const b = unitsOf(after);
  const matched = matchUnits(a.keys, b.keys, wide);
  const pairs = matched && keptRuns(matched, a, b);
  if (!pairs || pairs.length === 0) return null;
  const ranges: number[] = [];
  let oldAt = 0;
  let newAt = 0;
  const gap = (oldEnd: number, newEnd: number) => {
    const same =
      oldEnd - oldAt === newEnd - newAt &&
      before.slice(oldAt, oldEnd).eq(after.slice(newAt, newEnd));
    if (same) return;
    const { start, end } = sameEdges(before, after, { oldAt, oldEnd, newAt, newEnd });
    const removed = oldEnd - oldAt - start - end;
    const added = newEnd - newAt - start - end;
    if (removed > 0 || added > 0) ranges.push(from + oldAt + start, removed, added);
  };
  for (const [index, other] of pairs) {
    const oldUnit = requireDefined(a.offsets[index], 'a.offsets[index]');
    const newUnit = requireDefined(b.offsets[other], 'b.offsets[other]');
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
 * its new block. Null when they share too little to tell. `wide` matches units however much the
 * two sides differ, for an editor's positions, at a cost a room's guard, which maps none, skips.
 */
export function keptTextStep(
  container: Node,
  range: { from: number; to: number; removed: Node['content'] },
  ...[slice, wide = false]: [Slice, boolean?]
): ReplaceStep | null {
  const [before, after] = [container.copy(range.removed), container.copy(slice.content)];
  const map = keptTextMap(before, after, { from: range.from, wide });
  if (!map) return null;
  const step = new ReplaceStep(range.from, range.to, slice);
  Object.defineProperty(step, 'getMap', { value: () => map });
  return step;
}
