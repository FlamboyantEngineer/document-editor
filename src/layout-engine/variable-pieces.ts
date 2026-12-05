// A template variable's value as the pages draw and lay it out, word by word (DOCE-PAGINATION-9.5):
// each word with the white space after it is an element of its own inside the variable, so a line
// can break between two words of the value and the forced lines draw that break between their
// elements, as among a comparison's inserted words (DOCE-PAGINATION-11.11).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';
import type { BodyVariables } from './body-variables.js';
import type { LineTable, ValueWordAt } from './line-table.js';
import { type ReserveCluster, reservedClusters } from './reserved-boxes.js';

/** One word of a variable's value, as it is drawn inside the variable. */
interface VariablePiece {
  /** The word with the white space after it; a line feed that ends it is drawn and breaks its line. */
  readonly text: string;
  /** Its place among the variable's elements, as an editor widget's `side`, going up by 2. */
  readonly side: number;
}

const WORDS = /\S+\s*/gu;

/**
 * A value with each CR LF and lone CR read as a line feed, as the browser draws them: done where a
 * value enters, so the engine measures and the pages draw the same text (DOCE-PAGINATION-9.5).
 */
const withLineFeeds = (value: string) => value.replaceAll(/\r\n?/gu, '\n');

/**
 * A variable's value in its pieces: its words, each with the white space after it up to a line
 * feed, which ends its piece; a value of white space alone is one piece, and each line its line
 * feeds leave empty is a piece of its line feed alone. Line feeds that end the value are left out,
 * as the browser would draw them only before other text. A CR LF or a lone CR is a line feed.
 */
export function variablePieces(value: string): VariablePiece[] {
  const normalized = withLineFeeds(value);
  let end = normalized.length;
  while (normalized[end - 1] === '\n') end -= 1;
  const lines = normalized.slice(0, end).split('\n');
  const pieces: VariablePiece[] = [];
  const add = (text: string) => pieces.push({ text, side: 2 * pieces.length });
  lines.forEach((line, index) => {
    const words = line.match(WORDS);
    const feed = index < lines.length - 1 ? '\n' : '';
    if (!words) {
      if (line || feed) add(line + feed);
      return;
    }
    // Match the leading space once, so a white-space-only line does not retry at every space.
    const leading = /^\s*/u.exec(line)?.[0] ?? '';
    words.forEach((word, index) => {
      const before = index === 0 ? leading : '';
      const after = index === words.length - 1 ? feed : '';
      add(before + word + after);
    });
  });
  return pieces;
}

/** A word of a variable's value in its line's item: where it starts in the text, and its side. */
export interface ValueWord {
  readonly start: number;
  readonly side: number;
}

/** One line of a variable's value, between its line feeds, laid out as one item. */
interface ValueLine {
  readonly text: string;
  readonly words: readonly ValueWord[];
  /** Whether a line feed ends it, which ends its run. */
  readonly feed: boolean;
}

/**
 * A variable's value in its lines (`variablePieces` joined between line feeds), each laid out as
 * one item, as one element draws it: wrapped, inline code pays its padding once on each line it
 * reaches, as code text does, and its words say where its lines start.
 */
export function valueLines(value: string): ValueLine[] {
  const lines: ValueLine[] = [];
  let words: ValueWord[] = [];
  let text = '';
  for (const piece of variablePieces(value)) {
    const feed = piece.text.endsWith('\n');
    words.push({ start: text.length, side: piece.side });
    text += feed ? piece.text.slice(0, -1) : piece.text;
    if (!feed) continue;
    lines.push({ text, words, feed });
    [words, text] = [[], ''];
  }
  if (words.length) lines.push({ text, words, feed: false });
  return lines;
}

/** A variable's text as a line shows it, and whether it is the variable's value. */
interface VariableText {
  readonly text: string;
  readonly value: boolean;
}

/**
 * The text a variable shows, and whether it is a value: without `variables` or `body`, as where no
 * page variables draw it (a footnote area), the text it holds. A value's line ends are line feeds.
 */
export function variableText(
  child: ProseMirrorNode,
  at: {
    key: string;
    variables?: ReadonlyMap<string, string> | undefined;
    body?: BodyVariables | undefined;
  },
): VariableText {
  const { key, variables, body } = at;
  if (!variables && !body) return { text: child.textContent, value: false };
  const text = withLineFeeds((variables ? variables.get(key) : body?.text(key)) ?? '');
  return { text, value: text !== '' };
}

/** Whether a text holds a cluster of a reserved width, which keeps a value in one box. */
export const holdsReserved = (text: string, font: string, reserve: ReserveCluster | undefined) =>
  reserve !== undefined && !reservedClusters(text, { offset: 0, font, reserve }).next().done;

// The characters Chromium stretches by `word-spacing`: spaces and no-break spaces, not tabs.
const spaceCount = (text: string) => (text.match(/[ \u00a0]/gu) ?? []).length;

/** The items of a block's runs: each one's text, its content offset and its value's words. */
interface ValueRun {
  readonly items: readonly object[];
  readonly offsets: readonly number[];
  readonly words?: readonly (readonly ValueWord[] | null)[] | undefined;
}

/**
 * A line table with the words of the values its runs lay out (`LineTable.valueWords`), so a
 * justified line stretches their spaces as the page draws them (DOCE-PAGINATION-11.2).
 */
export function withValueWords(table: LineTable, runs: readonly ValueRun[]): LineTable {
  const found: ValueWordAt[] = [];
  for (const run of runs)
    run.words?.forEach((words, index) => {
      const item = run.items[index];
      const text = item && 'text' in item && isString(item.text) ? item.text : '';
      const at = run.offsets[index] ?? 0;
      words?.forEach(({ start, side }, word) => {
        const spaces = spaceCount(text.slice(start, words[word + 1]?.start ?? text.length));
        found.push({ at, side, spaces });
      });
    });
  return found.length ? { ...table, valueWords: found } : table;
}
