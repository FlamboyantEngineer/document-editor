// Changed content as units, aligned between before and after (DOCE-COLLAB-6.6): a character of
// text, an inline node, or the start of a text block, so a run of changed text blocks compares as
// one text, as when deciding a suggested split joins two blocks' text into one.

import { Mark, type Node } from 'prosemirror-model';
import { isString, requireDefined } from '../utils/value-guards.js';
import { storedInline } from './room-change-footnotes.js';

/** One character of text, one inline node, or the start of a text block. */
export interface Unit {
  readonly text: string | null;
  /** The inline node, or the text block the unit starts. */
  readonly node: Node | null;
  readonly isBlock: boolean;
  readonly marks: readonly Mark[];
}

/** Which units stay, with their marks changed or not, which go and which come. */
export interface Alignment {
  readonly pairs: readonly (readonly [Unit, Unit])[];
  readonly gone: readonly Unit[];
  readonly come: readonly Unit[];
}

// The most cells an alignment may take.
const ALIGN_LIMIT = 250_000;

/** The units of a text block's content, after the unit that starts it when `withStart`. */
export function unitsOf(block: Node, withStart = false): Unit[] {
  const units: Unit[] = withStart
    ? [{ text: null, node: block, isBlock: true, marks: block.marks }]
    : [];
  block.forEach((child) => {
    if (!child.isText) units.push({ text: null, node: child, isBlock: false, marks: child.marks });
    else
      for (const text of child.text ?? '')
        units.push({ text, node: null, isBlock: false, marks: child.marks });
  });
  return units;
}

// Whether two block starts are one element whose type a suggested block formatting changes or
// restores (DOCE-SUGGESTIONS-4.2): its id is kept, and one of them holds the record.
function isReformatted(a: Node, b: Node): boolean {
  const id: unknown = a.attrs.dataId;
  return (
    isString(id) &&
    id === b.attrs.dataId &&
    Boolean(a.attrs.suggestionFormat || b.attrs.suggestionFormat)
  );
}

/**
 * Whether two units are the same but for their marks; block starts by their type, or as one
 * element whose type a suggested block formatting changes.
 */
function isSameUnit(a: Unit, b: Unit): boolean {
  if (a.isBlock || b.isBlock)
    return (
      a.isBlock &&
      b.isBlock &&
      Boolean(a.node && b.node && (a.node.type === b.node.type || isReformatted(a.node, b.node)))
    );
  if (a.node && b.node) return storedInline(a.node).eq(storedInline(b.node));
  return a.text !== null && a.text === b.text;
}

// Whether two units are the same but for their marks other than suggested insertions: a unit a
// long run keeps under the insertion it had, or under none.
const isKeptUnit = (a: Unit, b: Unit): boolean =>
  isSameUnit(a, b) && Mark.sameSet(a.marks.filter(isInsertion), b.marks.filter(isInsertion));

const isInsertion = (mark: Mark) => mark.type.name === 'insertion';

// Whether two units are the same, marks and a block's attributes included.
function isEqualUnit(a: Unit, b: Unit): boolean {
  if (!isSameUnit(a, b) || !Mark.sameSet(a.marks, b.marks)) return false;
  return !a.isBlock || Boolean(a.node && b.node && a.node.hasMarkup(b.node.type, b.node.attrs));
}

/** How many items match at the start of both lists, and then at their ends. */
export function commonEnds<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean) {
  let start = 0;
  while (
    start < a.length &&
    start < b.length &&
    same(requireDefined(a[start], 'a[start]'), requireDefined(b[start], 'b[start]'))
  )
    start += 1;
  let end = 0;
  const left = (list: readonly T[]) =>
    requireDefined(list[list.length - 1 - end], 'list[list.length - 1 - end]');
  while (end < a.length - start && end < b.length - start && same(left(a), left(b))) end += 1;
  return { start, end };
}

/** What leaving a unit out, taking one in, or keeping one as another costs an alignment. */
export interface UnitCosts {
  gone(unit: Unit): number;
  come(unit: Unit): number;
  /** Keeping `a` as `b`, which are the same but for their marks. */
  kept(a: Unit, b: Unit): number;
}

// A run of units before a change, and the run after it.
type Runs = readonly [gone: readonly Unit[], come: readonly Unit[]];

// The least cost of aligning every pair of suffixes, by dynamic programming, over the pairs within
// `band` units of each other's place: every alignment that leaves out and takes in no more than
// `band` units in all keeps to them.
function costTable([gone, come]: Runs, costs: UnitCosts, band: number) {
  const goneCost = gone.map((unit) => costs.gone(unit));
  const comeCost = come.map((unit) => costs.come(unit));
  const width = Math.min(2 * band + 1, come.length + 1);
  // The first suffix of `come` a row of the table holds.
  const first = (i: number) => Math.min(Math.max(i - band, 0), come.length + 1 - width);
  const table = new Float64Array((gone.length + 1) * width);
  const at = (i: number, j: number) =>
    Math.abs(i - j) > band ? Infinity : (table[i * width + j - first(i)] ?? 0);
  const leave = (i: number, j: number) => at(i + 1, j) + (goneCost[i] ?? 0);
  const take = (i: number, j: number) => at(i, j + 1) + (comeCost[j] ?? 0);
  const keep = (i: number, j: number) => {
    const a = requireDefined(gone[i], 'gone[i]');
    const b = requireDefined(come[j], 'come[j]');
    return isSameUnit(a, b) ? costs.kept(a, b) + at(i + 1, j + 1) : Infinity;
  };
  for (let i = gone.length; i >= 0; i -= 1)
    for (let j = Math.min(come.length, i + band); j >= Math.max(0, i - band); j -= 1) {
      if (i === gone.length && j === come.length) continue;
      const best = Math.min(
        i < gone.length ? leave(i, j) : Infinity,
        j < come.length ? take(i, j) : Infinity,
        i < gone.length && j < come.length ? keep(i, j) : Infinity,
      );
      table[i * width + j - first(i)] = best;
    }
  return { at, leave, keep };
}

// The cheapest alignment of two runs by cost, among those that leave out and take in no more than
// `band` units in all.
function alignMiddle(runs: Runs, costs: UnitCosts, band: number): Alignment {
  const [gone, come] = runs;
  const { at, leave, keep } = costTable(runs, costs, band);
  const pairs: [Unit, Unit][] = [];
  const left: Unit[] = [];
  const right: Unit[] = [];
  let i = 0;
  let j = 0;
  while (i < gone.length && j < come.length) {
    if (keep(i, j) === at(i, j)) {
      pairs.push([requireDefined(gone[i], 'gone[i]'), requireDefined(come[j], 'come[j]')]);
      i += 1;
      j += 1;
    } else if (leave(i, j) === at(i, j)) left.push(requireDefined(gone[i++], 'gone[i++]'));
    else right.push(requireDefined(come[j++], 'come[j++]'));
  }
  return { pairs, gone: [...left, ...gone.slice(i)], come: [...right, ...come.slice(j)] };
}

// The most units a long run may leave out and take in to be aligned without costs.
const SCRIPT_LIMIT = 256;

// How far each diagonal `k` of a difference script reaches along the run before, by round.
type Reach = (k: number) => number;

// The diagonal a script's round `d` reaches `k` from: the one above, taking a unit in, or the one
// below, leaving one out.
const fromDiagonal = (reach: Reach, d: number, k: number) =>
  k === -d || (k !== d && reach(k - 1) < reach(k + 1)) ? k + 1 : k - 1;

// The shortest way to read one run as the other, keeping the most units that are the same but for
// their marks (Myers' difference): for a run too long to align by cost, whose units mostly stay,
// as a long block struck whole. Null when more than `SCRIPT_LIMIT` units go or come.
function alignByScript(
  gone: readonly Unit[],
  come: readonly Unit[],
  same: (a: Unit, b: Unit) => boolean,
): Alignment | null {
  const n = gone.length;
  const m = come.length;
  const offset = SCRIPT_LIMIT + 1;
  const reach = new Int32Array(2 * offset + 1);
  const at: Reach = (k) => reach[offset + k] ?? 0;
  const rounds: Reach[] = [];
  for (let d = 0; d <= Math.min(n + m, SCRIPT_LIMIT); d += 1) {
    const kept = reach.slice(offset - d - 1, offset + d + 2);
    const base = offset - d - 1;
    rounds.push((k) => kept[offset + k - base] ?? 0);
    for (let k = -d; k <= d; k += 2) {
      const from = fromDiagonal(at, d, k);
      let x = at(from) + (from === k - 1 ? 1 : 0);
      let y = x - k;
      while (
        x < n &&
        y < m &&
        same(requireDefined(gone[x], 'gone[x]'), requireDefined(come[y], 'come[y]'))
      ) {
        x += 1;
        y += 1;
      }
      reach[offset + k] = x;
      if (x >= n && y >= m) return scriptOf(gone, come, rounds);
    }
  }
  return null;
}

// The alignment a difference script's rounds lead to, read back from the end of both runs.
function scriptOf(
  gone: readonly Unit[],
  come: readonly Unit[],
  rounds: readonly Reach[],
): Alignment {
  const pairs: [Unit, Unit][] = [];
  const left: Unit[] = [];
  const right: Unit[] = [];
  let x = gone.length;
  let y = come.length;
  for (let d = rounds.length - 1; d >= 0; d -= 1) {
    const k = x - y;
    const from = d === 0 ? 0 : fromDiagonal(requireDefined(rounds[d], 'rounds[d]'), d, k);
    const fromX = d === 0 ? 0 : requireDefined(rounds[d], 'rounds[d]')(from);
    const startX = d > 0 && from === k - 1 ? fromX + 1 : fromX;
    while (x > startX) {
      x -= 1;
      y -= 1;
      pairs.push([requireDefined(gone[x], 'gone[x]'), requireDefined(come[y], 'come[y]')]);
    }
    if (d === 0) break;
    if (from === k - 1) left.push(requireDefined(gone[fromX], 'gone[fromX]'));
    else right.push(requireDefined(come[fromX - from], 'come[fromX - from]'));
    x = fromX;
    y = fromX - from;
  }
  return { pairs: pairs.reverse(), gone: left.reverse(), come: right.reverse() };
}

// The cheaper of two alignments, or the one there is.
function cheaper(costs: UnitCosts, alignments: readonly (Alignment | null)[]): Alignment | null {
  const costOf = ({ pairs, gone, come }: Alignment) =>
    pairs.reduce((sum, [a, b]) => sum + costs.kept(a, b), 0) +
    gone.reduce((sum, unit) => sum + costs.gone(unit), 0) +
    come.reduce((sum, unit) => sum + costs.come(unit), 0);
  let best: { alignment: Alignment; cost: number } | null = null;
  for (const alignment of alignments) {
    const cost = alignment ? costOf(alignment) : Infinity;
    if (alignment && (!best || cost < best.cost)) best = { alignment, cost };
  }
  return best?.alignment ?? null;
}

/**
 * Aligns two runs of units, past the units they share at both ends, at the least cost: the
 * cheapest way to read one run as made from the other. A run too long to align so, as a long
 * block whose text is struck or formatted whole, is first read by the shortest script that keeps
 * the most units the same but for their marks, then aligned by cost among the ways that leave out
 * and take in no more units than that script, so a writer's own text that goes is never read as
 * the same text beside it kept. `null` when the script leaves out or takes in too many.
 */
export function alignUnits(
  before: readonly Unit[],
  after: readonly Unit[],
  costs: UnitCosts,
): Alignment | null {
  const ends = commonEnds(before, after, isEqualUnit);
  const gone = before.slice(ends.start, before.length - ends.end);
  const come = after.slice(ends.start, after.length - ends.end);
  if (gone.length * come.length <= ALIGN_LIMIT)
    return alignMiddle([gone, come], costs, Math.max(gone.length, come.length));
  const script = cheaper(costs, [
    alignByScript(gone, come, isKeptUnit),
    alignByScript(gone, come, isSameUnit),
  ]);
  if (!script) return null;
  const band = script.gone.length + script.come.length;
  return (gone.length + 1) * (2 * band + 1) <= ALIGN_LIMIT
    ? alignMiddle([gone, come], costs, band)
    : script;
}
