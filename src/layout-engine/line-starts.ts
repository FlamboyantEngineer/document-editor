// Where a block's lines start: the marks that draw a line in from the content edge, as a centred
// or right-aligned line or one after a gutter starts (DOCE-PAGINATION-11.2).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { clusterEnd } from './graphemes.js';
import { atomAt } from './inline-content.js';
import type { JustifiedLines, LineMark } from './line-marks.js';
import type { LineTable, TextLine } from './line-table.js';

/** A length as a measured property's value. */
export const px = (value: number) => `${value.toFixed(3)}px`;

// Where a line's first grapheme cluster ends, or the inline node it starts with.
function firstCharacterEnd(node: ProseMirrorNode, line: TextLine): number {
  const at = clusterEnd(node, line.from, line.to);
  return Math.min(line.to, atomAt(node, at - 1)?.to ?? at);
}

/** How far a line starts in from where the block's box draws its text: the content edge, past a
 * code block's gutter. */
export const indentOf = (table: LineTable, line: TextLine) =>
  line.left - table.overhead / 2 - (table.inset ?? 0);

// The break before a line that starts among inserted text, drawn between the inserted elements
// with the line's indent after it (`de-forced-lines__break`); after a hard break or at the block's
// start, only the indent (`de-forced-lines__indent`).
export function insertedStart(
  table: JustifiedLines,
  { line, wraps, prefixed }: { line: TextLine; wraps: boolean; prefixed: boolean },
): LineMark | null {
  const indent = indentOf(table, line);
  const style = indent > 0.001 && !prefixed ? `--de-line-indent: ${px(indent)}` : undefined;
  if (!wraps && !style) return null;
  const at = { from: line.from, to: line.from, side: line.side, split: line.wordOffset };
  return { ...at, class: wraps ? 'de-forced-lines__break' : 'de-forced-lines__indent', style };
}

// The mark that starts a line at its indent: on its first character, or, for an empty line after
// a hard break, an empty element before the position, as among inserted words
// (`de-forced-lines__indent`), so the caret is drawn where the text will start.
export function startMark(
  node: ProseMirrorNode,
  table: JustifiedLines,
  { line, text }: { line: TextLine; text: string },
): LineMark | null {
  const indent = indentOf(table, line);
  if (indent <= 0.001) return null;
  if (line.to <= line.from && line.from === 0) return null;
  // Padding on a br cannot position the caret. An empty line before a hard break needs the
  // same indent widget as the blank line after the last break.
  const onlyBreak =
    line.end === 'break' && line.to === line.from + 1 && atomAt(node, line.from)?.to === line.to;
  if (line.to <= line.from || onlyBreak)
    return insertedStart(table, { line: { ...line, side: -1 }, wraps: false, prefixed: false });
  const start = { from: line.from, style: `--de-line-indent: ${px(indent)}` };
  // The browser counts tab stops from the content edge, the engine from the line's start: a line
  // holding a tab is drawn moved in whole, up to its hard break, so its stops stay where they were.
  if (text.includes('\t')) {
    const to = line.end === 'break' ? beforeBreak(node, line, text) : line.to;
    return { ...start, to, class: 'de-forced-lines__shifted' };
  }
  return { ...start, to: firstCharacterEnd(node, line), class: 'de-forced-lines__start' };
}

// Leave a hard break or a variable that breaks inside its value out of the mark. The break
// before a comparison's deleted block takes no content offset, so all the text moves together.
function beforeBreak(node: ProseMirrorNode, line: TextLine, text: string): number {
  const last = atomAt(node, line.to - 1);
  if (last && (last.node.type.name === 'hard_break' || last.to > line.to)) return last.from;
  return text.endsWith('\n') ? line.to - 1 : line.to;
}
