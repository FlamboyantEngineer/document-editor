// A code block's gutter of line numbers: one line per line of code, its number, then a hidden copy
// of the line's text that wraps as the code does, so a wrapped line's later rows stay blank. On
// forced lines (DOCE-PAGINATION-11.2) the copy breaks where the engine's lines wrap the code.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Decoration } from 'prosemirror-view';
import { isLineTable, type LineTable } from '../layout-engine/line-table.js';
import {
  continuesCodeLine,
  firstCodeLine,
  gutterDigits,
  gutterText,
} from '../model/pagination/code-lines.js';
import { isElement } from '../utils/is-element.js';
import { codeElements, gutterLine, gutterNumber, gutterRows } from './code-drawing.js';
import { specValueIn } from './decoration-spec.js';

/**
 * The lines the pages draw a block on, which forced lines hand its element's view with its
 * decorations (DOCE-PAGINATION-11.2); null when the browser chooses its lines.
 */
export function forcedLinesIn(decorations: readonly Decoration[]): LineTable | null {
  return specValueIn(decorations, 'forcedLines', isLineTable);
}

// Where a code text's lines wrap on the lines it is drawn on: each line's end that is not at a line
// feed or the text's end.
function wrapsOf(text: string, table: LineTable): ReadonlySet<number> {
  const wraps = table.lines
    .slice(0, -1)
    .map((line) => line.to)
    .filter((to) => text[to - 1] !== '\n');
  return new Set(wraps);
}

// What each gutter line was drawn from: its number, whether on forced lines, and its pieces.
const drawnRows = new WeakMap<Element, string>();

// The gutter's lines, one per line of code: its number, then a hidden copy of the line's text,
// which the stylesheet lays out as wide as the code so a wrapped line keeps its rows blank after
// its number. On forced lines each line is marked `data-engine-lines` and its copy breaks where
// the code's line does, and wraps nowhere else. A line drawn from the same input keeps its element.
export function drawGutter(gutter: HTMLElement, node: ProseMirrorNode, table: LineTable | null) {
  const owner = gutter.ownerDocument;
  const text = gutterText(node);
  const first = firstCodeLine(node);
  const continued = continuesCodeLine(node);
  const forced = table !== null;
  const lines = gutterRows(text, table ? wrapsOf(text, table) : null);
  const kept = [...gutter.children];
  lines.forEach((pieces, index) => {
    const number = gutterNumber(first, index, continued);
    const key = `${number}|${String(forced)}|${pieces.join('\n')}`;
    const existing = kept[index];
    if (existing && drawnRows.get(existing) === key) return;
    const [row] = codeElements(owner, [gutterLine({ number, pieces, forced })]);
    if (!isElement(row)) throw new Error('A gutter line is drawn as an element.');
    drawnRows.set(row, key);
    if (existing) existing.replaceWith(row);
    else gutter.append(row);
  });
  for (const extra of kept.slice(lines.length)) extra.remove();
  const digits = gutterDigits(node, lines.length);
  gutter.parentElement?.style.setProperty('--de-code-gutter-digits', String(digits));
}
