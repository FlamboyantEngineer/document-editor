// Stored table content from plain rows of text cells, the neutral shape other editors hand over,
// such as a range of a spreadsheet (DOCE-TABLES-4.1).

import type { StoredNode } from '../model/index.js';
import { storedCaption } from '../model/schema/caption-content.js';
import { isCssColor } from '../model/schema/css-color.js';
import { MAX_SPAN } from '../model/schema/table-nodes.js';

/**
 * One cell of a row: its text, how many columns and rows it spans (1 by default), whether its
 * text is bold, italic or struck through, and its text and background colors. A color that is not
 * a plain CSS color (`isCssColor`) is left out.
 */
export interface TableRowCell {
  text: string;
  colspan?: number | undefined;
  rowspan?: number | undefined;
  bold?: boolean | undefined;
  italic?: boolean | undefined;
  strike?: boolean | undefined;
  color?: string | undefined;
  background?: string | undefined;
}

/** How a cell's text and background look, the formatting a cell keeps. */
type CellLook = Pick<TableRowCell, 'bold' | 'italic' | 'strike' | 'color' | 'background'>;

function span(value: number | undefined, name: string): number {
  const count = value ?? 1;
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_SPAN) {
    throw new RangeError(
      `A cell's ${name} must be a whole number from 1 to ${MAX_SPAN}, not ${count}.`,
    );
  }
  return count;
}

function coverRow(
  cells: readonly TableRowCell[],
  { index, height }: { index: number; height: number },
  occupiedUntil: number[],
): void {
  let column = 0;
  for (const cell of cells) {
    const colspan = span(cell.colspan, 'colspan');
    const rowspan = span(cell.rowspan, 'rowspan');
    if (rowspan > height - index) throw new RangeError('A cell spans beyond the final row.');
    while ((occupiedUntil[column] ?? 0) > index) column += 1;
    const end = column + colspan;
    for (; column < end; column += 1) {
      if ((occupiedUntil[column] ?? 0) > index) throw new RangeError('Table cell spans overlap.');
      occupiedUntil[column] = index + rowspan;
    }
  }
}

function validateGrid(rows: readonly (readonly TableRowCell[])[]): void {
  const occupiedUntil: number[] = [];
  const widths: number[] = [];
  for (const [index, cells] of rows.entries()) {
    coverRow(cells, { index, height: rows.length }, occupiedUntil);
    if (!occupiedUntil.length || occupiedUntil.some((until) => until <= index))
      throw new RangeError('Every table row must be completely covered by cells.');
    widths.push(occupiedUntil.length);
  }
  if (widths.some((width) => width !== occupiedUntil.length))
    throw new RangeError('Table rows must have consistent widths.');
}

// The marks a cell's text takes from how it looks, in the schema's order.
function textMarks({ bold, italic, strike }: CellLook): StoredNode['marks'] {
  const marks = [
    ...(italic === true ? [{ type: 'italic' }] : []),
    ...(bold === true ? [{ type: 'bold' }] : []),
    ...(strike === true ? [{ type: 'strike' }] : []),
  ];
  return marks.length > 0 ? marks : undefined;
}

// A cell's text as paragraphs, one a line, marked as it looks; an empty cell holds one empty
// paragraph.
function paragraphs(text: string, look: CellLook): StoredNode[] {
  const marks = textMarks(look);
  return text.split(/\r\n|\r|\n/).map((line) => {
    const paragraph: StoredNode = { type: 'paragraph' };
    if (line) {
      const run: StoredNode = { type: 'text', text: line };
      if (marks) run.marks = marks;
      paragraph.content = [run];
    }
    return paragraph;
  });
}

// Sets the colors of a cell that are plain CSS colors, which a stored cell may hold.
function addColors(attrs: NonNullable<StoredNode['attrs']>, { color, background }: CellLook): void {
  if (isCssColor(color)) attrs.color = color;
  if (isCssColor(background)) attrs.background = background;
}

function storedCell(cell: TableRowCell, rowspan: number): StoredNode {
  const { text, colspan = 1 } = cell;
  const attrs: NonNullable<StoredNode['attrs']> = {};
  if (colspan > 1) attrs.colspan = colspan;
  if (rowspan > 1) attrs.rowspan = rowspan;
  addColors(attrs, cell);
  const node: StoredNode = { type: 'tableCell' };
  if (Object.keys(attrs).length > 0) node.attrs = attrs;
  node.content = paragraphs(text, cell);
  return node;
}

/**
 * A stored table of `rows`, each a list of the cells that start in it; a cell another cell's span
 * covers is left out of its row. The table carries no element ids: the editor and the stored-edit
 * functions give them as they insert it. Throws a `RangeError` for empty tables, invalid spans,
 * or nonrectangular, overlapping or out-of-bounds grids.
 */
export function createStoredTable(rows: readonly (readonly TableRowCell[])[]): StoredNode {
  validateGrid(rows);
  if (!rows.length) throw new RangeError('A table needs at least one cell.');
  // A cell spans exactly the retained rows between its original start and end.
  const kept = [0];
  let count = 0;
  for (const row of rows) {
    if (row.length) count += 1;
    kept.push(count);
  }
  const content = [storedCaption('')];
  rows.forEach((row, index) => {
    if (!row.length) return;
    const cells = row.map((cell) => {
      const end = index + (cell.rowspan ?? 1);
      return storedCell(cell, (kept[end] ?? count) - (kept[index] ?? 0));
    });
    content.push({ type: 'tableRow', content: cells });
  });
  return { type: 'table', content };
}
