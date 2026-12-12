// What draws a text block on its computed lines (DOCE-PAGINATION-11.2): the hooks each line puts on
// a range of the block's content, as plain data with no DOM. The editor's pages draw them as inline
// decorations, and a static render (the viewer, a print paged from a layout result) wraps the same
// ranges in the same hooks, so every output of a layout draws the same lines.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { countPrefix } from '../utils/count-prefix.js';
import type { Writable } from '../utils/writable.js';
import { clusterStart } from './graphemes.js';
import { atomAt, endsInCodeSpace, positionText } from './inline-content.js';
import { indentOf, insertedStart, px, startMark } from './line-starts.js';
import type { LineTable, TextLine, ValueWordAt } from './line-table.js';
import { shownLine, shownRanges, shownText } from './line-visibility.js';
import type { ReservedBox } from './reserved-boxes.js';

/** A range of a block's content, by offset, and the hooks drawing it on its line. */
export interface LineMark {
  readonly from: number;
  readonly to: number;
  /** The hook class: a line's end, its indented start, or its justified spaces. */
  readonly class: string;
  /** The measured property the hook class reads, as a declaration. */
  readonly style?: string | undefined;
  /**
   * Whether the mark is drawn as an element of its own inside the other marks covering its range,
   * as a reserved box is, so a line's end or indent stays outside the box.
   */
  readonly inner?: boolean | undefined;
  /**
   * For a break drawn among text inserted at `from` (`TextLine.side`), an element of its own with
   * no content: the side it is drawn at among the inserted elements there.
   */
  readonly side?: number | undefined;
  /**
   * For a break inside a word of a variable's value (`TextLine.wordOffset`): how far into the text
   * of the word's element (`side`) it is drawn, which splits that element there.
   */
  readonly split?: number | undefined;
  /** For a reserved value row, the last word's side and the width of the row's box. */
  readonly valueBox?: { readonly through: number; readonly width: number } | undefined;
}

/** A block's lines as drawn, and whether its alignment justifies them. */
export interface JustifiedLines extends LineTable {
  readonly justify: boolean;
}

// A space or a tab, which hangs at a wrapped line's end.
const HANGING = /^[ \t]$/;

// Where a line's last grapheme cluster starts, so its mark never cuts a cluster: a surrogate
// pair, a joined emoji sequence, a flag or a letter with any number of combining marks; or where
// the inline node it ends with starts.
function lastCharacter(node: ProseMirrorNode, line: TextLine): number {
  const at = clusterStart(node, line.to, line.from);
  return Math.max(line.from, atomAt(node, at)?.from ?? at);
}

// Whether a line ends at an inline node other than text, such as math, an image or a footnote
// marker, or at one and the spaces hanging after it: its end is then drawn as an element of its
// own after them, since a line feed drawn inside the node's own box, as typeset math's inline
// block, makes that box a line taller, and the browser may break between a node wider than its
// column and the spaces after it.
function endsAtAtom(node: ProseMirrorNode, line: TextLine): boolean {
  let end = line.to;
  while (end > line.from && HANGING.test(positionText(node, end - 1, end))) end -= 1;
  const atom = atomAt(node, clusterStart(node, end, line.from));
  return atom !== null && atom.to === end;
}

// The characters Chromium stretches by `word-spacing`: spaces and no-break spaces, not tabs.
const spacesIn = (text: string) => (text.trimEnd().match(/[ \u00a0]/gu) ?? []).length;

// A soft hyphen, which the browser draws as a hyphen only at a break it chose itself.
const SOFT_HYPHEN = '\u00ad';

/** How a block's lines are drawn besides their table. */
interface LineMarksOptions {
  /**
   * Whether generated content, such as a heading's number, is drawn before the block's content:
   * its first line's indent is then the block's (`firstLineIndent`), before that content.
   */
  readonly prefixed?: boolean | undefined;
}

// Whether the line after a line starts among inserted words or inside one, so the line before
// ends at that line's break or inside the word, not at an end mark of its own.
const endsAmongInserted = (next: TextLine | undefined) =>
  next !== undefined && (next.side !== undefined || next.inWord === true);

// The mark on the space in inline code that ends a line before a line starting among a value's
// words, which the stylesheet keeps fitting as a part's last space: the line's range holds the
// variable, whose first word starts the next line. None where a word of the value ends the line,
// the value is not drawn by words, or the line ends otherwise; the words are read only then.
function codeSpaceEnd(
  node: ProseMirrorNode,
  table: LineTable,
  { line, next }: { line: TextLine; next: TextLine | undefined },
): LineMark[] {
  if (next?.side === undefined) return [];
  const { from, side } = next;
  const end = atomAt(node, from - 1)?.from ?? from;
  if (!endsInCodeSpace(node, line.from, end)) return [];
  const words = table.valueWords;
  if (!words || words.some((word) => word.at === from && word.side < side)) return [];
  return [{ from: end - 1, to: end, class: 'de-forced-lines__part-end' }];
}

// Visit starts and words together in drawing order. At a value's offset, only a start between
// its elements can take the word; a start inside a word still counts at a later offset.
function valueWordsByLine({ lines, valueWords }: LineTable): ValueWordAt[][] {
  const byLine: ValueWordAt[][] = [];
  let at: number | undefined;
  let next = 0;
  let index = -1;
  for (const word of valueWords ?? []) {
    if (word.at !== at) {
      at = word.at;
      index = next - 1;
    }
    for (let line = lines[next]; line; line = lines[++next]) {
      const { from, side } = line;
      if (from > at || (from === at && side !== undefined && side >= word.side)) break;
      if (from < at || side !== undefined) index = next;
    }
    if (index >= 0) (byLine[index] ??= []).push(word);
  }
  return byLine;
}

// The room a justified line's spaces share, past its width up to the content's end edge, and the
// value words on it whose spaces it stretches: all but a last one that ends the line, nothing of
// its variable after it there, whose spaces hang at the line's end.
function justifiedRoom(
  node: ProseMirrorNode,
  table: JustifiedLines,
  { line, values }: { line: TextLine; values: readonly ValueWordAt[] },
) {
  const room = table.width - table.overhead / 2 - line.left - line.width;
  const last = values.at(-1);
  const ends = last !== undefined && (atomAt(node, last.at - 1)?.to ?? last.at) >= line.to;
  return { room, words: ends ? values.slice(0, -1) : values };
}

// Where a line's last shown tab is, or null.
function lastTab(node: ProseMirrorNode, { hidden }: LineTable, line: TextLine): number | null {
  let found: number | null = null;
  for (const [from, to] of shownRanges(hidden, line.from, line.to)) {
    const at = positionText(node, from, to).lastIndexOf('\t');
    if (at >= 0) found = from + at;
  }
  return found;
}

// The marks that stretch a justified line's spaces by one width each: its text's
// (`de-forced-lines__justified`) and, after each of its values' words, a gap as wide as that word's
// spaces stretch (`de-forced-lines__gap`), since the page draws a value's words beside its text.
function justifiedMarks(
  node: ProseMirrorNode,
  table: JustifiedLines,
  { line, text, values }: { line: TextLine; text: string; values: readonly ValueWordAt[] },
): LineMark[] {
  if (!table.justify) return [];
  const { room, words: all } = justifiedRoom(node, table, { line, values });
  // Only the spaces after a line's last tab are stretched, as a word processor does: one before it
  // would move the tab's start, which shrinks the tab or passes its stop.
  const tab = text.includes('\t') ? lastTab(node, table, line) : null;
  const from = tab === null ? line.from : tab + 1;
  const words = tab === null ? all : all.filter((word) => word.at > tab);
  const textSpaces = spacesIn(tab === null ? text : text.slice(text.lastIndexOf('\t') + 1));
  const spaces = textSpaces + words.reduce((sum, word) => sum + word.spaces, 0);
  if (spaces === 0 || room <= 0) return [];
  const each = room / spaces;
  const marks: LineMark[] = [];
  if (line.to > line.from && textSpaces > 0) {
    const end = line.to - (text.length - text.trimEnd().length);
    const style = `--de-word-spacing: ${px(each)}`;
    marks.push({ from, to: end, class: 'de-forced-lines__justified', style });
  }
  for (const word of words)
    if (word.spaces > 0)
      marks.push({
        from: word.at,
        to: word.at,
        side: word.side + 1,
        class: 'de-forced-lines__gap',
        style: `--de-word-gap: ${px(each * word.spaces)}`,
      });
  return marks;
}

// The number's box is outside the paragraph content. If it fills the line, put the break
// before the first character unless a break between inserted words already does so.
function isNumberOnlyLine(
  node: ProseMirrorNode,
  line: TextLine,
  { prefixed, next }: { prefixed: boolean; next: TextLine | undefined },
): boolean {
  return (
    prefixed &&
    node.type.name === 'paragraph' &&
    line.to === line.from &&
    !endsAmongInserted(line) &&
    next !== undefined &&
    !endsAmongInserted(next)
  );
}

// The marks that draw one line; a line followed by one that starts among inserted text ends at
// that line's break instead.
function marksOfLine(
  node: ProseMirrorNode,
  table: JustifiedLines,
  {
    line: laid,
    prefixed,
    next,
    values,
  }: {
    line: TextLine;
    prefixed: boolean;
    next: TextLine | undefined;
    values: readonly ValueWordAt[];
  },
): LineMark[] {
  const { hidden } = table;
  const line = shownLine(hidden, laid);
  // A line that starts inside an inserted word starts in no content of its own.
  const among = line.side !== undefined || line.inWord;
  const text = shownText(node, hidden, line);
  const start = prefixed || among ? null : startMark(node, table, { line, text });
  const marks: LineMark[] = start ? [start] : [];
  if (line.end !== 'wrap') return marks;
  if (isNumberOnlyLine(node, line, { prefixed, next }))
    return [{ from: line.to, to: line.to, class: 'de-forced-lines__end', side: -1 }];
  // A line inside a value draws only its value's words, which it stretches.
  if (line.to <= line.from) {
    marks.push(...justifiedMarks(node, table, { line, text: '', values }));
    return marks;
  }
  marks.push(...justifiedMarks(node, table, { line, text, values }));
  // A line that ends at a line feed, as a code block's lines do, is broken there by the browser.
  // A line followed by one that starts inside an inserted word ends inside that word's widget,
  // where no mark can break it: the browser breaks it there, inside its 8px overhang. One followed
  // by a line that starts among inserted words, such as a variable's value, is broken by that
  // line's break; where it ends with a space in inline code, the space is marked as a part's last
  // one is, so the code's end padding never wraps the line before that break, drawing an empty line.
  if (text.endsWith('\n')) return marks;
  if (endsAmongInserted(next)) return [...marks, ...codeSpaceEnd(node, table, { line, next })];
  const hyphen = text.endsWith(SOFT_HYPHEN);
  // A part's last line, which a later part continues, ends where its block ends: it needs no line
  // feed, which would draw an empty line before what a view puts after a block's last inline node
  // (DOCE-PAGINATION-3.7). It keeps its hyphen. One that ends with a space in inline code marks
  // that space, after which the stylesheet keeps it fitting, as the code's padding follows it: a
  // mark, not an empty element, so the block still ends in text and a view adds nothing after it.
  if (!next) {
    if (hyphen)
      marks.push({
        from: lastCharacter(node, line),
        to: line.to,
        class: 'de-forced-lines__hyphen',
      });
    if (endsInCodeSpace(node, line.from, line.to))
      marks.push({ from: line.to - 1, to: line.to, class: 'de-forced-lines__part-end' });
    return marks;
  }
  // A line that ends at an inline node ends with an empty element after it, before the content and
  // the cursor there, as a break among inserted words is drawn.
  if (endsAtAtom(node, line)) {
    marks.push({ from: line.to, to: line.to, side: -1, class: 'de-forced-lines__end' });
    return marks;
  }
  // A line that ends at a soft hyphen draws its hyphen, as the engine counted it.
  const end = hyphen ? 'de-forced-lines__end de-forced-lines__hyphen' : 'de-forced-lines__end';
  marks.push({ from: lastCharacter(node, line), to: line.to, class: end });
  return marks;
}

// A cluster drawn in a box of its reserved width (DOCE-PAGINATION-12.4).
const reservedMark = ({ from, to, width }: ReservedBox): LineMark => ({
  from,
  to,
  class: 'de-forced-lines__reserved',
  style: `--de-reserved-width: ${px(width)}`,
  inner: true,
});

// A mark cut only at box edges inside it, so a mark covering a whole box leaves that box's
// range on its own for the renderer to nest.
function cutAt(mark: LineMark, edges: readonly number[]): LineMark[] {
  const start = countPrefix(edges.length, (index) => (edges[index] ?? Infinity) <= mark.from);
  let from = mark.from;
  const pieces: LineMark[] = [];
  for (let index = start; index < edges.length; index += 1) {
    const to = edges[index];
    if (to === undefined || to >= mark.to) break;
    pieces.push({ ...mark, from, to });
    from = to;
  }
  if (!pieces.length) return [mark];
  pieces.push({ ...mark, from });
  return pieces;
}

/**
 * The indent of a block's first line as the block's measured property (`--de-first-indent`), for
 * a block drawn with generated content before its content (`prefixed`), which the indent must
 * come before; null when the line starts at the content edge.
 */
export function firstLineIndent(table: JustifiedLines): string | null {
  const first = table.lines[0];
  const indent = first ? indentOf(table, first) : 0;
  return indent > 0.001 ? `--de-first-indent: ${px(indent)}` : null;
}

/**
 * A block's lines' planned height as its measured property (`--de-lines-height`), the content
 * height it is drawn at at every zoom and device pixel ratio (DOCE-PAGINATION-10.10).
 */
export const linesHeight = (table: LineTable) => `--de-lines-height: ${String(table.height)}px`;

/**
 * The indent of an empty block's only line as the block's measured property (`--de-first-indent`),
 * as an empty centred or right-aligned paragraph takes it, so the caret is drawn where its first
 * character will be (DOCE-PAGINATION-11.2); null for a block with content or no indent.
 */
export function emptyLineIndent(table: JustifiedLines): string | null {
  const [only, ...rest] = table.lines;
  if (!only || rest.length || only.to > only.from) return null;
  return firstLineIndent(table);
}

/**
 * The marks that draw a block on its lines, in content order, an inner mark before the others on
 * the same range, and every other mark cut at an inner mark's edges: each wrapped line ends at its
 * last character (`de-forced-lines__end`), with `de-forced-lines__hyphen` too where that is a soft
 * hyphen, a line that starts in from the content edge starts with its indent
 * (`de-forced-lines__start`), except a prefixed block's first line, a wrapped justified line
 * stretches its spaces and no-break spaces (`de-forced-lines__justified`), and a cluster the
 * engine reserved a width for is drawn in a box of that width (`de-forced-lines__reserved`).
 */
export function lineMarks(
  node: ProseMirrorNode,
  table: JustifiedLines,
  { prefixed = false }: LineMarksOptions = {},
): LineMark[] {
  const boxes = table.reserved ?? [];
  // The lines that start in a caption's label start with its part (`labelParts`), not the content.
  const labelled = labelPartTexts(table)?.length ?? 1;
  const values = table.justify ? valueWordsByLine(table) : [];
  const marks = table.lines.flatMap((line, index) => {
    const own = marksOfLine(node, table, {
      line,
      prefixed: prefixed && index < labelled,
      next: table.lines[index + 1],
      values: values[index] ?? [],
    });
    if (line.side === undefined) return own;
    const wraps = table.lines[index - 1]?.end === 'wrap';
    const start = insertedStart(table, { line, wraps, prefixed: prefixed && index === 0 });
    return start ? [start, ...own] : own;
  });
  const edges = [...new Set(boxes.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b);
  const split = edges.length ? marks.flatMap((mark) => cutAt(mark, edges)) : marks;
  const valueBoxes: LineMark[] = (table.valueBoxes ?? []).map(({ at, side, through, width }) => ({
    from: at,
    to: at,
    side,
    class: 'de-forced-lines__reserved',
    valueBox: { through, width },
  }));
  return [...split, ...boxes.map(reservedMark), ...valueBoxes].sort(
    (a, b) => a.from - b.from || a.to - b.to || Number(!!b.inner) - Number(!!a.inner),
  );
}

/**
 * The breaks of the lines that start inside a word of a variable's value (`LineMark.split`), as
 * `lineMarks` gives them: what a drawing of the value's words breaks them at.
 */
export function valueWordBreaks(table: JustifiedLines): LineMark[] {
  return table.lines.flatMap((line, index) => {
    if (line.wordOffset === undefined || line.side === undefined) return [];
    const wraps = table.lines[index - 1]?.end === 'wrap';
    const mark = insertedStart(table, { line, wraps, prefixed: false });
    return mark ? [mark] : [];
  });
}

/** A part of a caption's label that starts a line (`LineTable.label`), as it is drawn. */
export interface LabelPart {
  readonly text: string;
  /** Its line's indent, for a part after the first, as `--de-line-indent`. */
  readonly style?: string | undefined;
  /** Whether its line ends after it, before the content. */
  readonly breaks: boolean;
  /** Its clusters drawn in a box of a reserved width, by offset in the part (DOCE-PAGINATION-12.4). */
  readonly reserved?: readonly ReservedBox[] | undefined;
}

// The label's text on each line it starts.
function labelPartTexts(table: LineTable): string[] | null {
  if (table.label === undefined) return null;
  const parts = table.label.split('\n');
  return table.label.endsWith('\n') ? parts.slice(0, -1) : parts;
}

// The reserved boxes of a label that fall in one of its parts, by offset in that part.
function partBoxes(
  boxes: readonly ReservedBox[] | undefined,
  { start, end }: { start: number; end: number },
): ReservedBox[] {
  return (boxes ?? [])
    .filter((box) => box.from >= start && box.to <= end)
    .map((box) => ({ ...box, from: box.from - start, to: box.to - start }));
}

/**
 * The parts of a caption's label on the lines they start, where a line breaks inside the label or
 * right after it (DOCE-PAGINATION-11.2), or of a label or a heading's number that holds a cluster
 * of a reserved width (DOCE-PAGINATION-12.4): what the pages draw instead of the label or number
 * the stylesheet generates, each part after the first starting its line at its indent and each
 * reserved cluster in its box; null when the stylesheet draws it.
 */
export function labelParts(table: LineTable): LabelPart[] | null {
  const texts = labelPartTexts(table);
  if (!texts) return null;
  const ends = table.label?.endsWith('\n') ?? false;
  let start = 0;
  return texts.map((text, index) => {
    const line = table.lines[index];
    const indent = index > 0 && line ? indentOf(table, line) : 0;
    const reserved = partBoxes(table.prefixReserved, { start, end: start + text.length });
    start += text.length;
    const part: Writable<LabelPart> = { text, breaks: ends || index < texts.length - 1 };
    if (indent > 0.001) part.style = `--de-line-indent: ${px(indent)}`;
    if (reserved.length) part.reserved = reserved;
    return part;
  });
}

/**
 * The block a table's lines are drawn over: the block itself, or, for one that shows text it does
 * not hold (`LineTable.text`), as a later part's caption does, a block of its type holding that text.
 */
export function drawnBlock(node: ProseMirrorNode, table: LineTable): ProseMirrorNode {
  if (table.text === undefined) return node;
  return node.type.create(null, table.text ? node.type.schema.text(table.text) : null);
}
