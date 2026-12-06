// Tables as Word's: the template's border, or the table's own rule (one-pixel lines, rows only or
// none), a header row repeated on each page when the template repeats it, the stored column widths
// with the rest of the text width shared among the others, merged cells, row heights, a cell's
// background, alignment across and down and text color, columns right to left in a right-to-left
// document, and the caption above or below as the template places it, numbered as the editor
// numbers it.

import { isString } from '../../../utils/value-guards.js';
import { storedBodyOf, storedCaptionOf } from '../../schema/caption-content.js';
import type { StoredNode } from '../document-format.js';
import { keepAcceptedContent } from '../left-out.js';
import { countObject } from './counting.js';
import { alignParagraphs, colorRuns } from './direct-properties.js';
import { inlines, styledRun } from './inline.js';
import { paragraph, styled } from './paragraphs.js';
import { toTwips, toWordColor } from './word-xml.js';
import type { Writing } from './writing.js';

/** How a table writes the blocks of its cells. */
type CellBlocks = (content: readonly StoredNode[] | undefined, writing: Writing) => string;

const text = <V>(value: V): string => (isString(value) ? value : '');

const span = <V>(value: V): number => {
  const count = Number(value);
  return Number.isInteger(count) && count > 1 ? Math.min(count, 1000) : 1;
};

// A cell's column widths in twips, one per column it spans; empty when it sets none.
function widthsOf(cell: StoredNode): number[] {
  const widths = cell.attrs?.colwidth;
  return Array.isArray(widths) ? widths.map((width) => Math.round(Number(width) * 15) || 0) : [];
}

/**
 * The table's column widths in twips: the stored ones kept and the rest of the text width shared
 * among the others, as the editor lays a table out across its column; 0 for a column whose width
 * is not known, when the text width is not known either.
 */
function gridOf(rows: readonly StoredNode[], textWidth: number | undefined): number[] {
  const first = rows[0]?.content ?? [];
  const stored = first.flatMap((cell) => {
    const widths = widthsOf(cell);
    return Array.from({ length: span(cell.attrs?.colspan) }, (_, index) => widths[index] ?? 0);
  });
  const columns = rows.reduce((max, row) => Math.max(max, row.content?.length ?? 0), stored.length);
  const grid = Array.from({ length: Math.max(1, columns) }, (_, index) => stored[index] ?? 0);
  const open = grid.filter((width) => !width).length;
  if (!open || !textWidth) return grid;
  const share = Math.max(
    1,
    Math.floor((textWidth - grid.reduce((sum, width) => sum + width, 0)) / open),
  );
  return grid.map((width) => width || share);
}

/** The kinds of object Word captions, each in its own paragraph and label styles. */
type CaptionKind = 'figure' | 'table' | 'codeBlock';

/** Each kind's caption paragraph style and label character style, all based on Word's caption. */
const CAPTION_STYLES: Readonly<Record<CaptionKind, readonly [string, string]>> = {
  figure: ['Caption', 'CaptionLabel'],
  table: ['TableCaption', 'TableCaptionLabel'],
  codeBlock: ['CodeCaption', 'CodeCaptionLabel'],
};

/**
 * An object's caption with its numbered label, in its kind's styles; empty when it has neither; an
 * object in a page region has no label. The
 * caption is written in its formats, with its footnotes and comments, its suggestions resolved as
 * any text's.
 */
export function captionParagraph(node: StoredNode, kind: CaptionKind, writing: Writing): string {
  const captioned = node.attrs?.captionEnabled !== false;
  // An object in a page header or footer is not counted, as the editor counts the body's only.
  const label = captioned && !writing.pageRegion ? countObject(writing.counting, kind) : '';
  const runs = captioned ? inlines(storedCaptionOf(node)?.content, writing) : '';
  if (!label && !runs) return '';
  const [style, labelStyle] = CAPTION_STYLES[kind];
  const lead = label ? styledRun(runs ? `${label} - ` : label, labelStyle) : '';
  const alignment = writing.counting.styles[kind]?.caption?.alignment;
  const justification = alignment ? `<w:jc w:val="${alignment}"/>` : '';
  return paragraph(lead + runs, styled(style, justification));
}

/** The sides each table rule draws, as stored on the table (`border`). */
const RULED_SIDES = new Map<string, readonly string[]>([
  ['table-border-none', []],
  ['table-border-horizontal', ['top', 'bottom', 'insideH']],
]);

const SIDES = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'] as const;

// The table's lines: the template's border, one pixel wide for a table set to the pixel grid, only
// between and around its rows for one ruled by rows, none for a borderless one.
function tableBorders(node: StoredNode, writing: Writing): string {
  const rule = text(node.attrs?.border);
  const border = writing.counting.styles.table?.border;
  const width = rule === 'table-border-1px' ? 15 : (toTwips(border?.width) ?? 15);
  // A border's width is in eighths of a point, from a quarter point.
  const size = Math.max(2, Math.round((width / 20) * 8));
  const color = toWordColor(border?.color) ?? '334155';
  const drawn = RULED_SIDES.get(rule) ?? SIDES;
  const side = (name: string) =>
    drawn.includes(name)
      ? `<w:${name} w:val="single" w:sz="${String(size)}" w:space="0" w:color="${color}"/>`
      : `<w:${name} w:val="nil"/>`;
  return `<w:tblBorders>${SIDES.map(side).join('')}</w:tblBorders>`;
}

// A table is as wide as its columns when all their widths are known, as the editor sets it; else
// it spans the text width, the word processor fitting the columns whose widths are not known. Its columns run right to left in a right-to-left
// document, and a header's or footer's table takes no room inside its cells.
function tableProperties(node: StoredNode, writing: Writing, grid: readonly number[]): string {
  const known = grid.every((width) => width > 0);
  const room = writing.pageRegion
    ? '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>'
    : '';
  return [
    '<w:tblPr>',
    writing.direction === 'rtl' ? '<w:bidiVisual/>' : '',
    known
      ? `<w:tblW w:w="${String(grid.reduce((sum, width) => sum + width, 0))}" w:type="dxa"/>`
      : '<w:tblW w:w="5000" w:type="pct"/>',
    tableBorders(node, writing),
    `<w:tblLayout w:type="${known ? 'fixed' : 'autofit'}"/>`,
    room,
    '</w:tblPr>',
  ].join('');
}

interface Placing {
  readonly writing: Writing;
  readonly blocks: CellBlocks;
  readonly grid: readonly number[];
  /** The remaining vertical merges, by their starting grid column. */
  readonly merged: Map<number, { columns: number; remaining: number }>;
}

const VERTICAL = new Map<string, string>([
  ['top', 'top'],
  ['middle', 'center'],
  ['bottom', 'bottom'],
]);

/** The alignments a cell sets on its paragraphs; left is the paragraphs' own. */
const ACROSS = new Map<string, string>([
  ['center', 'center'],
  ['right', 'right'],
]);

// A cell's properties: its width, spans, background and vertical alignment, in the middle when
// it sets none, as in the editor.
function cellProperties(cell: StoredNode, column: number, placing: Placing): string {
  const columns = span(cell.attrs?.colspan);
  const rows = span(cell.attrs?.rowspan);
  const header = cell.type === 'tableHeader';
  const fill =
    toWordColor(cell.attrs?.background) ??
    (header ? toWordColor(placing.writing.counting.styles.table?.header?.background) : null);
  const vertical = VERTICAL.get(text(cell.attrs?.verticalAlign) || 'middle');
  return [
    cellWidth(placing.grid, column, columns),
    columns > 1 ? `<w:gridSpan w:val="${String(columns)}"/>` : '',
    rows > 1 ? '<w:vMerge w:val="restart"/>' : '',
    fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : '',
    vertical ? `<w:vAlign w:val="${vertical}"/>` : '',
  ].join('');
}

// A cell's blocks, aligned and colored as the cell sets them.
function cellBlocks(cell: StoredNode, column: number, placing: Placing): string {
  const paragraphStyle: Writing['paragraphStyle'] =
    cell.type === 'tableHeader' ? 'TableHeader' : undefined;
  const width = placing.grid
    .slice(column, column + span(cell.attrs?.colspan))
    .reduce((sum, value) => sum + value, 0);
  const writing = { ...placing.writing, paragraphStyle, textWidth: width || undefined };
  let body = placing.blocks(cell.content, writing) || paragraph('', '', paragraphStyle);
  const across = ACROSS.get(text(cell.attrs?.align));
  if (across) body = alignParagraphs(body, across);
  const color = toWordColor(cell.attrs?.color);
  return color ? colorRuns(body, color) : body;
}

function cellOf(cell: StoredNode, column: number, placing: Placing): string {
  const columns = span(cell.attrs?.colspan);
  const rows = span(cell.attrs?.rowspan);
  if (rows > 1) placing.merged.set(column, { columns, remaining: rows - 1 });
  const body = cellBlocks(cell, column, placing);
  return `<w:tc><w:tcPr>${cellProperties(cell, column, placing)}</w:tcPr>${body}</w:tc>`;
}

function cellWidth(grid: readonly number[], column: number, columns: number): string {
  const width = grid.slice(column, column + columns).reduce((sum, value) => sum + value, 0);
  return width ? `<w:tcW w:w="${String(width)}" w:type="dxa"/>` : '<w:tcW w:w="0" w:type="auto"/>';
}

// A vertical continuation must cover the same grid columns as the cell that started it.
function writeContinuations(column: number, placing: Placing, written: string[]): number {
  for (let merge = placing.merged.get(column); merge; merge = placing.merged.get(column)) {
    const { columns } = merge;
    const size = cellWidth(placing.grid, column, columns);
    const span = columns > 1 ? `<w:gridSpan w:val="${String(columns)}"/>` : '';
    written.push(`<w:tc><w:tcPr>${size}${span}<w:vMerge/></w:tcPr><w:p/></w:tc>`);
    if (--merge.remaining === 0) placing.merged.delete(column);
    column += columns;
  }
  return column;
}

// The height a row keeps at least: the tallest its cells set, in pixels; none when none sets one.
function rowHeight(cells: readonly StoredNode[]): string {
  const tallest = Math.max(0, ...cells.map((cell) => Number(cell.attrs?.rowHeight) || 0));
  return tallest > 0
    ? `<w:trHeight w:val="${String(Math.round(tallest * 15))}" w:hRule="atLeast"/>`
    : '';
}

/** A written row, and whether it is a header row Word repeats. */
interface WrittenRow {
  readonly xml: string;
  readonly header: boolean;
}

function rowOf(row: StoredNode, placing: Placing, repeat: boolean): WrittenRow {
  const cells = keepAcceptedContent(row.content, placing.writing.suggestions);
  const written: string[] = [];
  let column = 0;
  for (const cell of cells) {
    column = writeContinuations(column, placing, written);
    written.push(cellOf(cell, column, placing));
    column += span(cell.attrs?.colspan);
  }
  writeContinuations(column, placing, written);
  const header = repeat && cells.length > 0 && cells.every((cell) => cell.type === 'tableHeader');
  const properties = rowHeight(cells) + (header ? '<w:tblHeader/>' : '');
  const xml = `<w:tr>${properties ? `<w:trPr>${properties}</w:trPr>` : ''}${written.join('')}</w:tr>`;
  return { xml, header };
}

/** A table, with its caption where the template places it. */
export function writeTable(node: StoredNode, writing: Writing, blocks: CellBlocks): string {
  const settings = writing.counting.styles.table;
  const rows = keepAcceptedContent(storedBodyOf(node), writing.suggestions);
  const grid = gridOf(rows, writing.textWidth);
  const placing: Placing = {
    writing: { ...writing, structural: false },
    blocks,
    grid,
    merged: new Map(),
  };
  const caption = captionParagraph(node, 'table', writing);
  // Header rows repeat while they lead the table.
  let leading = settings?.repeatHeader !== false;
  const body = rows.map((row) => {
    const written = rowOf(row, placing, leading);
    leading &&= written.header;
    return written.xml;
  });
  const table = [
    `<w:tbl>${tableProperties(node, writing, grid)}`,
    `<w:tblGrid>${grid.map((width) => (width ? `<w:gridCol w:w="${String(width)}"/>` : '<w:gridCol/>')).join('')}</w:tblGrid>`,
    ...body,
    '</w:tbl>',
  ].join('');
  return settings?.caption?.placement === 'below' ? table + caption : caption + table;
}
