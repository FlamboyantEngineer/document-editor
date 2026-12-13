// Laying a block's runs out on lines with Pretext, and the line table they make. A block keeps its
// current runs prepared even in a long document. Changing values and widths have bounded histories.

import { setLocale } from '@chenglou/pretext';
import {
  layoutNextRichInlineLineRange,
  materializeRichInlineLineRange,
  type PreparedRichInline,
  prepareRichInline,
  type RichInlineCursor,
} from '@chenglou/pretext/rich-inline';
import { countPrefix } from '../utils/count-prefix.js';
import { isMissing } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import { lineHeight } from './line-height.js';
import type { LineTable, TextLine } from './line-table.js';
import type { Strut } from './metrics.js';
import type { TextRun } from './runs.js';
import type { TextAlign } from './typography.js';

/** A run's line as Pretext broke it: where it starts in the run's items and how wide it is. */
interface RunLine {
  readonly item: number;
  readonly sourceStart: number;
  readonly width: number;
  /** The items the line holds, first to last. */
  readonly firstItem: number;
  readonly lastItem: number;
}

/** Prepared runs and their lines, kept between layouts. */
export interface LineCache {
  /**
   * Lays a run of a block out at its first line's width and the other lines' width, its tabs'
   * stops counted in the block's font when given.
   */
  readonly lines: (
    run: TextRun,
    widths: LineWidths,
    input: Pick<LineLayoutInput, 'block' | 'font' | 'runs'>,
  ) => readonly RunLine[];
  /** How many runs were found prepared, and how many had to be prepared. */
  readonly stats: () => CacheStats;
}

/** A cache's prepared-run counts since it was made. */
export interface CacheStats {
  readonly hits: number;
  readonly misses: number;
}

/** The width of a run's first line and of its other lines. */
interface LineWidths {
  readonly first: number;
  readonly rest: number;
}

/** How a block's lines are laid out. */
interface LineLayoutInput {
  readonly runs: readonly TextRun[];
  /** The content width, less the block's padding. */
  readonly width: number;
  readonly leading: number;
  /** The line box every line grows from. */
  readonly strut: Strut;
  readonly align: TextAlign;
  /** The block's padding on each side. */
  readonly padding: number;
  /** Where the block's first line starts, from the left content edge. */
  readonly firstStart: number;
  /** Where its other lines start. */
  readonly restStart: number;
  /** The block the runs are of, which keeps them prepared while it lives. */
  readonly block: WeakKey;
  /**
   * The block's font, in which Chromium counts every tab's stops and least advance, whatever the
   * font of the text holding the tab; each item's own when not given.
   */
  readonly font?: string | undefined;
  /** A caption's label: its item in the first run, and its text. */
  readonly label?: { readonly item: number; readonly text: string } | undefined;
}

// Runs shared by text, for a new node that repeats the text of another.
const RECENT_LIMIT = 4000;
// Keep at least a few variants per block, and a few wrappings per prepared run.
const MIN_BLOCK_RUNS = 4;
const WIDTHS_LIMIT = 4;

// A multi-line value can shrink to a single run. Drop the excess in one pass.
function trim(entries: Map<string, unknown>, limit: number) {
  if (entries.size <= limit) return;
  for (const key of entries.keys()) {
    entries.delete(key);
    if (entries.size <= limit) break;
  }
}

const toEnd: RichInlineCursor = { itemIndex: 0, segmentIndex: 0, graphemeIndex: 0 };

// A run's lines. Pretext hangs the spaces and tabs a wrapped line ends with and counts those a
// run's last line ends with, up to the room, as Chromium does before a hard break and at the
// block's end alike (DOCE-PAGINATION-9.4).
function walk(prepared: PreparedRichInline, widths: LineWidths): RunLine[] {
  const lines: RunLine[] = [];
  let cursor: RichInlineCursor = toEnd;
  for (;;) {
    const width = Math.max(1, lines.length ? widths.rest : widths.first);
    const range = layoutNextRichInlineLineRange(prepared, width, cursor);
    if (!range) break;
    const { fragments } = materializeRichInlineLineRange(prepared, range);
    const first = fragments[0];
    const last = fragments.at(-1);
    lines.push({
      item: first?.itemIndex ?? 0,
      sourceStart: first?.sourceStart ?? 0,
      width: range.width,
      firstItem: first?.itemIndex ?? 0,
      lastItem: last?.itemIndex ?? 0,
    });
    cursor = range.end;
  }
  return lines;
}

interface Prepared {
  readonly run: PreparedRichInline;
  readonly widths: Map<string, RunLine[]>;
}

/** A cache of prepared runs for one language, laid out in Pretext's pre-wrap white space. */
export function createLineCache(language: string | undefined): LineCache {
  const byBlock = new WeakMap<WeakKey, Map<string, Prepared>>();
  const recent = new Map<string, Prepared>();
  let hits = 0;
  let misses = 0;
  return {
    stats: () => ({ hits, misses }),
    lines(run, widths, { block, font, runs }) {
      const key = `${font ?? ''}\n${JSON.stringify(run.items)}`;
      let own = byBlock.get(block);
      if (!own) {
        own = new Map();
        byBlock.set(block, own);
      }
      let entry = own.get(key) ?? recent.get(key);
      if (entry) {
        hits += 1;
      } else {
        misses += 1;
        setLocale(language);
        entry = {
          run: prepareRichInline([...run.items], { whiteSpace: 'pre-wrap', blockFont: font }),
          widths: new Map(),
        };
      }
      // Keep every run between hard breaks, replacing old variable values and inserted words.
      if (own.size > 1) own.delete(key);
      own.set(key, entry);
      trim(own, Math.max(MIN_BLOCK_RUNS, runs.length));
      recent.delete(key);
      recent.set(key, entry);
      trim(recent, RECENT_LIMIT);
      const widthKey = `${String(widths.first)} ${String(widths.rest)}`;
      let lines = entry.widths.get(widthKey);
      if (!lines) {
        lines = walk(entry.run, widths);
        entry.widths.set(widthKey, lines);
        trim(entry.widths, WIDTHS_LIMIT);
      }
      return lines;
    },
  };
}

// Where a line starts in its room. A justified line starts at the edge, as its last line does.
function alignedLeft(align: TextAlign, room: number, width: number): number {
  if (align === 'center') return Math.max(0, (room - width) / 2);
  if (align === 'right') return Math.max(0, room - width);
  return 0;
}

interface Placed {
  readonly from: number;
  readonly side: number | undefined;
  /** Whether the line starts inside a word inserted at `from` (`TextLine.inWord`). */
  readonly inWord: boolean;
  /** How far into a value word's text the line starts (`TextLine.wordOffset`). */
  readonly wordOffset?: number | undefined;
  readonly width: number;
  readonly height: number;
  readonly start: number;
  readonly lastOfRun: boolean;
  readonly run: TextRun;
  /** Where in the label a line after the first starts, for one that starts inside it. */
  readonly labelStart?: number | undefined;
}

function runLines(
  cache: LineCache,
  input: LineLayoutInput,
  { run, first }: { readonly run: TextRun; readonly first: boolean },
): Placed[] {
  const { width, leading, firstStart, restStart } = input;
  const opening = first ? firstStart : restStart;
  const widths = { first: width - opening, rest: width - restStart };
  const lines = run.items.length ? cache.lines(run, widths, input) : [];
  if (!lines.length) {
    const empty = { from: run.start, side: undefined, inWord: false, width: 0, height: leading };
    return [{ ...empty, start: opening, lastOfRun: true, run }];
  }
  return lines.map((line, index) => {
    const inLabel = first && index > 0 && line.item === input.label?.item;
    const { from, side, inWord, wordOffset } = lineStart(run, line, index);
    const placed: Writable<Placed> = {
      from,
      side,
      inWord,
      wordOffset,
      width: line.width,
      height: lineHeight(run, line, input.strut),
      start: index === 0 ? opening : restStart,
      lastOfRun: index === lines.length - 1,
      run,
    };
    if (inLabel) placed.labelStart = line.sourceStart;
    return placed;
  });
}

// Where a run's line starts: its content offset, and its side among the elements there.
function lineStart(run: TextRun, line: RunLine, index: number): LineStart {
  const offset = run.offsets[line.item] ?? -1;
  const value = index > 0 && line.sourceStart > 0 ? valueWordAt(run, line) : undefined;
  if (value) return valueStart(offset < 0 ? run.start : offset, value);
  // A line that starts inside an inserted word starts at the word's offset, in no content.
  const inserted = (run.sides[line.item] ?? null) !== null;
  const inWord = index > 0 && line.sourceStart > 0 && inserted;
  // A run's first line starts at the run, before any hidden content its first item follows.
  // Pretext can start inside a text atom's label, after its collapsed space. Its single
  // document node still starts at its own offset.
  const atom = !isMissing(run.nodes[line.item]);
  const at = inWord || atom ? 0 : line.sourceStart;
  return {
    from: offset < 0 || index === 0 ? run.start : offset + at,
    side: inWord ? undefined : insertedSide(run, line),
    inWord,
  };
}

interface LineStart {
  readonly from: number;
  readonly side: number | undefined;
  readonly inWord: boolean;
  readonly wordOffset?: number | undefined;
}

// A line that starts among a variable's words starts before its first word's element, and one
// that starts inside a word of it, at that word's element and where in its text.
function valueStart(from: number, { side, offset }: { side: number; offset: number }): LineStart {
  if (offset === 0) return { from, side: side - 1, inWord: false };
  return { from, side, inWord: true, wordOffset: offset };
}

// The word of a variable's value inside its item where a line starts, by its element's side, and
// how far into its text; undefined for a line in no value.
function valueWordAt(run: TextRun, line: RunLine): { side: number; offset: number } | undefined {
  const words = run.words?.[line.item];
  if (!words) return undefined;
  const index = countPrefix(
    words.length,
    (at) => (words[at]?.start ?? Infinity) <= line.sourceStart,
  );
  const word = words[index - 1];
  return word && { side: word.side, offset: line.sourceStart - word.start };
}

// Where a line that starts among inserted text breaks from the line before: before its first
// inserted word, or after the last word inserted where its content starts.
function insertedSide(run: TextRun, line: RunLine): number | undefined {
  const own = run.sides[line.item];
  if (own !== null && own !== undefined) return own - 1;
  const before = run.sides[line.item - 1];
  const sameOffset = run.offsets[line.item - 1] === run.offsets[line.item];
  return before !== null && before !== undefined && sameOffset && line.sourceStart === 0
    ? before + 1
    : undefined;
}

// A caption's label as its lines draw it (`LineTable.label`), when a line starts inside it or the
// content starts on a line after it; null when the content starts on the label's line.
function drawnLabel(input: LineLayoutInput, placed: readonly Placed[]): string | null {
  if (!input.label) return null;
  const starts = placed.flatMap((line) => (line.labelStart === undefined ? [] : [line.labelStart]));
  // The line after the label's last starts at the content, so the label ends its line: at its
  // first item, after any content hidden before it.
  const run = input.runs[0];
  const content = run?.offsets.find((offset, index) => offset >= 0 && run.sides[index] === null);
  // A line starting among inserted words already has a break between their elements.
  const next = placed[starts.length + 1];
  const ends =
    next && next.side === undefined && !next.inWord && next.from === (content ?? run?.start);
  if (!starts.length && !ends) return null;
  const { text } = input.label;
  const edges = [0, ...starts, text.length];
  const parts = edges.slice(1).map((end, index) => text.slice(edges[index] ?? 0, end));
  return parts.join('\n') + (ends ? '\n' : '');
}

/** The line table of a block's runs. */
export function layoutLines(cache: LineCache, input: LineLayoutInput): LineTable {
  const placed = input.runs.flatMap((run, index) =>
    runLines(cache, input, { run, first: index === 0 }),
  );
  const lines: TextLine[] = [];
  let top = 0;
  placed.forEach((line, index) => {
    const next = placed[index + 1];
    const left = line.start + alignedLeft(input.align, input.width - line.start, line.width);
    const textLine: Writable<TextLine> = {
      from: line.from,
      to: line.lastOfRun ? line.run.end : (next?.from ?? line.run.end),
      width: line.width,
      left: input.padding + left,
      top,
      height: line.height,
      end: line.lastOfRun ? (line.run.endsWithBreak ? 'break' : 'end') : 'wrap',
    };
    if (line.side !== undefined) textLine.side = line.side;
    if (line.inWord) textLine.inWord = true;
    if (line.wordOffset !== undefined) textLine.wordOffset = line.wordOffset;
    lines.push(textLine);
    top += line.height;
  });
  const label = drawnLabel(input, placed);
  const lineTable: Writable<LineTable> = {
    width: input.width + 2 * input.padding,
    lines,
    height: top,
    overhead: 2 * input.padding,
  };
  if (label !== null) lineTable.label = label;
  return lineTable;
}
