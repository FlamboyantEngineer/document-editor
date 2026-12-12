// A search's matches, kept in document order in runs of a few hundred, each run with the distance
// it has moved since its matches were found. A change that only types text in some blocks finds
// their matches again and moves every run after them by what it added or removed, so following it
// costs the same for ten matches as for a hundred thousand (DOCE-SEARCH-1.1); the list of every
// match is made only when something reads it.

import type { Transaction } from 'prosemirror-state';
import type { SearchMatch } from './search-text.js';

/** A range of the document. */
export interface DocumentRange {
  readonly from: number;
  readonly to: number;
}

// The most matches a run holds.
const RUN = 512;

/** A run of matches. */
interface Run {
  /** The matches, where they were found. */
  readonly found: readonly SearchMatch[];
  /** How far they have moved since. */
  readonly shift: number;
}

const moved = (match: SearchMatch, shift: number): SearchMatch =>
  shift === 0 ? match : { from: match.from + shift, to: match.to + shift };

function runsOf(matches: readonly SearchMatch[]): Run[] {
  const runs: Run[] = [];
  for (let at = 0; at < matches.length; at += RUN) {
    runs.push({ found: matches.slice(at, at + RUN), shift: 0 });
  }
  return runs;
}

// The index of the first value of a sorted range for which `before` is false.
function halving(count: number, before: (index: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (before(middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** A search's matches, in document order, each in one text block, read through the functions here. */
export interface MatchList {
  readonly length: number;
  /** The runs of matches. */
  readonly runs: readonly Run[];
  /** The index of each run's first match. */
  readonly starts: readonly number[];
}

function listOf(runs: readonly Run[]): MatchList {
  const starts: number[] = [];
  let length = 0;
  for (const run of runs) {
    starts.push(length);
    length += run.found.length;
  }
  return { length, runs, starts };
}

/** No matches. */
export const NO_MATCHES: MatchList = listOf([]);

/** A list of matches found in document order. */
export const matchListOf = (matches: readonly SearchMatch[]): MatchList =>
  matches.length === 0 ? NO_MATCHES : listOf(runsOf(matches));

const listed = new WeakMap<MatchList, readonly SearchMatch[]>();

/** Every match, as one list, made on the first read. */
export function allMatches(list: MatchList): readonly SearchMatch[] {
  let all = listed.get(list);
  if (!all) {
    all = list.runs.flatMap((run) => run.found.map((match) => moved(match, run.shift)));
    listed.set(list, all);
  }
  return all;
}

/** Each match, in order, without listing them all. */
export function* eachMatch(list: MatchList): Generator<SearchMatch> {
  for (const run of list.runs) for (const match of run.found) yield moved(match, run.shift);
}

// The run holding a match, by its index.
const runOf = (list: MatchList, index: number) =>
  halving(list.runs.length, (run) => (list.starts[run + 1] ?? Infinity) <= index);

/** The match at an index. */
export function getMatchAt(list: MatchList, index: number): SearchMatch | undefined {
  if (index < 0 || index >= list.length) return undefined;
  const at = runOf(list, index);
  const run = list.runs[at];
  const match = run?.found[index - (list.starts[at] ?? 0)];
  return run && match ? moved(match, run.shift) : undefined;
}

/** The matches from one index to another, the last left out. */
export function matchesBetween(list: MatchList, start: number, end: number): SearchMatch[] {
  const between: SearchMatch[] = [];
  for (let index = Math.max(start, 0); index < Math.min(end, list.length); index += 1) {
    const match = getMatchAt(list, index);
    if (match) between.push(match);
  }
  return between;
}

// The index of the first match for which `before` is false, on matches where they are now.
function first(list: MatchList, before: (match: SearchMatch) => boolean): number {
  const passed = (run: Run | undefined, index: number) => {
    const match = run?.found[index];
    return run !== undefined && match !== undefined && before(moved(match, run.shift));
  };
  const at = halving(list.runs.length, (index) => {
    const run = list.runs[index];
    return passed(run, (run?.found.length ?? 0) - 1);
  });
  const run = list.runs[at];
  const inRun = halving(run?.found.length ?? 0, (index) => passed(run, index));
  return (list.starts[at] ?? list.length) + inRun;
}

/** The index of the first match starting at or after `pos`; the count when none does. */
export const firstStartingAt = (list: MatchList, pos: number) =>
  first(list, (match) => match.from < pos);

/** The index of the first match ending at or after `pos`; the count when none does. */
export const firstEndingAt = (list: MatchList, pos: number) =>
  first(list, (match) => match.to < pos);

/** A stretch of matches replaced: those from `head` to `tail` by `between`, those after moved. */
interface Replacement {
  readonly head: number;
  readonly tail: number;
  readonly between: readonly SearchMatch[];
  readonly shift: number;
}

/** The list with a stretch replaced: the runs before it kept, those after it moved whole. */
export function replaceMatches(list: MatchList, { head, tail, between, shift }: Replacement) {
  const firstRun = list.length === 0 ? 0 : runOf(list, Math.min(head, list.length - 1));
  const lastRun = tail >= list.length ? list.runs.length : runOf(list, tail) + 1;
  const start = list.starts[firstRun] ?? list.length;
  const end = list.starts[lastRun] ?? list.length;
  const rebuilt = [
    ...matchesBetween(list, start, head),
    ...between,
    ...matchesBetween(list, tail, end).map((match) => moved(match, shift)),
  ];
  const after = list.runs.slice(lastRun).map((run) => ({ ...run, shift: run.shift + shift }));
  const runs = [...list.runs.slice(0, firstRun), ...runsOf(rebuilt), ...after];
  return runs.length === 0 ? NO_MATCHES : listOf(runs);
}

/**
 * The indexes of the matches touching a range, from the first to the one after the last. A match
 * sits in one text block and starts after the one before it ends.
 */
export function touching(matches: MatchList, range: DocumentRange) {
  return { start: firstEndingAt(matches, range.from), end: firstStartingAt(matches, range.to + 1) };
}

/**
 * The index of the match a search goes on from: the first starting at or after `pos`, or with
 * `holding` the first ending after `pos`, which also includes a match holding it; else the first of all.
 */
export function currentFrom(
  matches: MatchList,
  pos: number,
  { holding = false }: { holding?: boolean } = {},
): number {
  if (matches.length === 0) return -1;
  const index = holding ? firstEndingAt(matches, pos + 1) : firstStartingAt(matches, pos);
  return index < matches.length ? index : 0;
}

// The text blocks a change touched, as one range of the document after it.
function spanOf(blocks: readonly DocumentRange[]): DocumentRange | null {
  if (blocks.length === 0) return null;
  return {
    from: Math.min(...blocks.map((block) => block.from)),
    to: Math.max(...blocks.map((block) => block.to)),
  };
}

/**
 * The matches after a change that only typed text in some text blocks (`blocks`, in the document
 * after it), given the matches found again in those blocks (`found`): the others kept, mapped
 * through the change, and a match the change deleted or emptied dropped.
 */
export function followTyping(
  tr: Transaction,
  {
    matches,
    blocks,
    found,
  }: {
    matches: MatchList;
    blocks: readonly DocumentRange[];
    found: readonly SearchMatch[];
  },
): MatchList {
  const span = spanOf(blocks);
  if (!span) return matches;
  // Nothing before the first block changed; everything after the last moved by the same amount.
  const shift = tr.doc.content.size - tr.before.content.size;
  const head = firstStartingAt(matches, span.from);
  const tail = firstStartingAt(matches, span.to - shift);
  // A single changed block has no untouched matches between its ends.
  if (blocks.length === 1) return replaceMatches(matches, { head, tail, between: found, shift });
  const inBlock = (pos: number) => blocks.some((block) => pos > block.from && pos < block.to);
  const between: SearchMatch[] = [...found];
  for (const match of matchesBetween(matches, head, tail)) {
    const start = tr.mapping.mapResult(match.from, 1);
    const end = tr.mapping.mapResult(match.to, -1);
    if (start.deleted || end.deleted || end.pos <= start.pos || inBlock(start.pos)) continue;
    between.push({ from: start.pos, to: end.pos });
  }
  between.sort((one, other) => one.from - other.from);
  return replaceMatches(matches, { head, tail, between, shift });
}
