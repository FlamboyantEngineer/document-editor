// Tables: every cell laid out in its columns' width and its alignment, each row as tall as its
// tallest cell, a cell that spans rows growing them, and a table with its caption above or below
// it. Rows are measured as the table splitter reads them (DOCE-PAGINATION-10.5).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import type { BlockMeasurement, LayoutBlock } from '../../model/index.js';
import { floorUnit } from '../layout-units.js';
import type { TextAlign } from '../typography.js';
import {
  type BlockContext,
  isLaid,
  keptPlaceKey,
  type Laid,
  laid,
  layChildren,
  notLaid,
} from './context.js';
import { stackContainer } from './stack.js';
import { type TableBorders, tableBorders, tableColumns } from './table-columns.js';
import { continuedCaptionGrowth, layTextBlock } from './text-blocks.js';
import type { CellGeometry } from './types.js';

interface PlacedCell {
  readonly top: number;
  readonly bottom: number;
  /** The cell's height, its padding and the halves of its borders included. */
  readonly height: number;
}

interface CellBox {
  readonly padding: number;
  readonly borders: TableBorders;
  readonly verticalEdge: number;
}

// The alignment a cell gives its paragraphs and headings in place of their own: the one "Align
// cells" sets. The default, left, cannot be told from no alignment set, so it leaves each its own,
// and clears one a cell further out gives (DOCE-PAGINATION-10.5).
function cellAlign(cell: ProseMirrorNode): TextAlign | undefined {
  const align: unknown = cell.attrs.textAlign;
  return align === 'center' || align === 'right' || align === 'justify' ? align : undefined;
}

// A cell's height, kept by node where it holds only text (DOCE-PAGINATION-11.17).
function cellHeight(
  context: BlockContext,
  cell: ProseMirrorNode,
  at: { width: number; box: CellBox },
): CellGeometry {
  const { kept } = context.options;
  const place = kept ? keptPlaceKey(context, at.width) : null;
  if (!kept || place === null) return layCell(context, cell, at);
  return kept.cell(
    cell,
    `${place}|${String(at.box.verticalEdge)}|${String(at.box.padding)}|${String(at.box.borders.vertical)}`,
    () => layCell(context, cell, at),
  );
}

// A cell's content width: its columns' less its padding and the halves of its side borders.
function layCell(
  context: BlockContext,
  cell: ProseMirrorNode,
  { width, box }: { width: number; box: CellBox },
): CellGeometry {
  const inner = Math.max(0, width - 2 * box.padding - box.borders.vertical);
  const at = { width: inner, parent: 'cell', cellAlign: cellAlign(cell) } as const;
  const children = layChildren(context, cell, at);
  if (isLaid(children)) return children;
  const edge = box.verticalEdge;
  const stacked = stackContainer(children.blocks, {
    marginTop: 0,
    marginBottom: 0,
    top: edge,
    bottom: edge,
    contains: true,
  });
  const own = Number(cell.attrs.rowHeight);
  const minimum = Number.isFinite(own) && own > 0 ? own + 2 * edge : 0;
  return { height: Math.max(stacked.height, minimum) };
}

// Each row's height: its single-row cells' tallest, then a cell spanning rows adds what it lacks
// to the rows it spans in proportion to their heights, as Chromium spreads it, or to the last when
// they have none.
function rowHeights(cells: readonly PlacedCell[], count: number): number[] {
  const heights = Array.from({ length: count }, () => 0);
  for (const cell of cells) {
    if (cell.bottom - cell.top === 1) {
      heights[cell.top] = Math.max(heights[cell.top] ?? 0, cell.height);
    }
  }
  for (const cell of cells) {
    if (cell.bottom - cell.top <= 1) continue;
    const spanned = heights.slice(cell.top, cell.bottom).reduce((sum, height) => sum + height, 0);
    const lacking = cell.height - spanned;
    if (!(lacking > 0)) continue;
    if (spanned > 0) {
      for (let row = cell.top; row < cell.bottom; row += 1) {
        const height = heights[row] ?? 0;
        heights[row] = height + (lacking * height) / spanned;
      }
    } else heights[cell.bottom - 1] = lacking;
  }
  return heights;
}

// Index the document offsets along with the grid slots: nodeAt and findCell otherwise walk the
// rows and the preceding grid for every cell. A malformed grid keeps TableMap's actual bounds.
function* gridCells(table: ProseMirrorNode, map: TableMap) {
  const byOffset = new Map<number, ProseMirrorNode>();
  table.forEach((row, rowOffset) =>
    row.forEach((cell, offset) => byOffset.set(rowOffset + 1 + offset, cell)),
  );
  const seen = new Set<number>();
  for (const [slot, pos] of map.map.entries()) {
    if (seen.has(pos)) continue;
    seen.add(pos);
    const cell = byOffset.get(pos) ?? table.nodeAt(pos);
    if (!cell) {
      yield null;
      return;
    }
    const left = slot % map.width;
    const top = Math.floor(slot / map.width);
    const rect = map.problems
      ? map.findCell(pos)
      : {
          left,
          top,
          right: left + Number(cell.attrs.colspan),
          bottom: top + Number(cell.attrs.rowspan),
        };
    yield { cell, rect };
  }
}

// How many cells a row holds when each spans one row and one column; null when one spans more.
const plainWidths = new WeakMap<ProseMirrorNode, number | null>();

function plainRowWidth(row: ProseMirrorNode): number | null {
  const known = plainWidths.get(row);
  if (known !== undefined) return known;
  let plain = true;
  row.forEach((cell) => {
    plain &&= Number(cell.attrs.colspan) === 1 && Number(cell.attrs.rowspan) === 1;
  });
  const width = plain ? row.childCount : null;
  plainWidths.set(row, width);
  return width;
}

// The width of a table whose rows each hold that many cells spanning one row and one column, read
// without its map; null for one with spans or rows of other widths, which its map places.
function plainTableWidth(table: ProseMirrorNode): number | null {
  let width: number | null | undefined;
  table.forEach((row) => {
    const own = plainRowWidth(row);
    width = width === undefined || width === own ? own : null;
  });
  return width ?? null;
}

interface TableAt {
  readonly widths: readonly number[];
  readonly box: CellBox;
}

// The rows' heights of a table whose cells span one row and one column, each its tallest cell's,
// each row kept by node where it holds only text (DOCE-PAGINATION-11.17): typing in one row of a
// long table lays that row out alone.
function plainRowHeights(
  context: BlockContext,
  table: ProseMirrorNode,
  at: TableAt,
): number[] | Laid {
  const { kept } = context.options;
  const place = kept ? keptPlaceKey(context, context.place.width) : null;
  const key = `${place ?? ''}|${String(at.box.verticalEdge)}|${String(at.box.padding)}|${String(at.box.borders.vertical)}|${at.widths.join(',')}`;
  const layRow = (row: ProseMirrorNode): CellGeometry => {
    let height = 0;
    for (let index = 0; index < row.childCount; index += 1) {
      const result = cellHeight(context, row.child(index), {
        width: at.widths[index] ?? 0,
        box: at.box,
      });
      if ('ok' in result) return result;
      height = Math.max(height, result.height);
    }
    return { height };
  };
  const heights: number[] = [];
  for (let index = 0; index < table.childCount; index += 1) {
    const row = table.child(index);
    const result = kept && place !== null ? kept.row(row, key, () => layRow(row)) : layRow(row);
    if ('ok' in result) return result;
    heights.push(result.height);
  }
  return heights;
}

// The rows' heights of a table its map places: a cell spanning rows grows them.
function gridRowHeights(
  context: BlockContext,
  table: ProseMirrorNode,
  { map, columns, box }: { map: TableMap; columns: readonly number[]; box: CellBox },
): number[] | Laid {
  const cells: PlacedCell[] = [];
  for (const item of gridCells(table, map)) {
    if (!item) return notLaid(table, 'a table cell is missing from its map');
    const { cell, rect } = item;
    const width = columns.slice(rect.left, rect.right).reduce((sum, column) => sum + column, 0);
    const result = cellHeight(context, cell, { width, box });
    if ('ok' in result) return result;
    cells.push({ top: rect.top, bottom: rect.bottom, height: result.height });
  }
  return rowHeights(cells, map.height);
}

/** A table's height and where each row sits, in the width its place gives it. */
function layTable(context: BlockContext, table: ProseMirrorNode): Laid {
  const { metrics, place } = context;
  const plain = plainTableWidth(table);
  const map = plain === null ? TableMap.get(table) : null;
  const borders = tableBorders(table, metrics.table.border);
  const inRegion = place.region === 'header' || place.region === 'footer';
  const padding = inRegion ? 0 : metrics.table.cellPadding;
  const halfBorder = borders.horizontal / 2;
  // Each edge is a separate CSS padding value. Chromium truncates the combined edge,
  // and each outer half, to the canonical layout unit before stacking the rows.
  const box = { padding, borders, verticalEdge: floorUnit(padding + halfBorder) };
  const count = map ? map.width : (plain ?? 0);
  const columns = tableColumns(table, { available: place.width, borders, count });
  const heights = map
    ? gridRowHeights(context, table, { map, columns: columns.widths, box })
    : plainRowHeights(context, table, { widths: columns.widths, box });
  if (!Array.isArray(heights)) return heights;
  context.options.onObject?.(table, {
    kind: 'table',
    columns: columns.widths,
    rows: heights,
    edge: box.verticalEdge,
    room: place.width,
  });
  let top = 0;
  const rows = heights.map((height) => {
    const row = { top, bottom: top + height };
    top = row.bottom;
    return row;
  });
  const block: LayoutBlock = {
    node: table,
    height: top + 2 * floorUnit(halfBorder),
    marginTop: 0,
    marginBottom: 0,
    measurement: { kind: 'container', children: rows },
  };
  return laid(block);
}

/** The width a table takes in its place, its outer border included. */
function tableWidth(context: BlockContext, table: ProseMirrorNode): number {
  const borders = tableBorders(table, context.metrics.table.border);
  const count = plainTableWidth(table) ?? TableMap.get(table).width;
  return tableColumns(table, { available: context.place.width, borders, count }).width;
}

// A table's rows with its caption's box, which a later part opening with a body row does not show,
// and how much taller a later part's caption is.
function withCaption(
  measurement: BlockMeasurement | undefined,
  { caption, continuedCaption }: { caption: number; continuedCaption: number },
): BlockMeasurement | undefined {
  if (caption <= 0 || measurement?.kind !== 'container') return measurement;
  const captioned = { ...measurement, caption };
  return continuedCaption ? { ...captioned, continuedCaption } : captioned;
}

/**
 * A table with its caption: the caption above or below it, as wide as the table, measured by the
 * table's rows for the held split.
 */
export function layTableFigure(context: BlockContext, figure: ProseMirrorNode): Laid {
  const caption = figure.firstChild;
  const table = figure.lastChild;
  if (figure.childCount !== 2 || !caption || !table) {
    return notLaid(figure, 'a table figure holds a caption and a table');
  }
  const laidTable = layTable(context, table);
  if (!laidTable.ok) return laidTable;
  let captionHeight = 0;
  let continuedCaption = 0;
  if (table.attrs.captionEnabled !== false) {
    const width = tableWidth(context, table);
    const own = { ...context, place: { ...context.place, width } };
    const line = layTextBlock(own, caption);
    if (!line.ok) return line;
    captionHeight = line.block.height + 2 * context.metrics.table.captionPadding;
    continuedCaption = continuedCaptionGrowth(own, caption, line.block.height);
  }
  return laid({
    node: figure,
    height: captionHeight + laidTable.block.height,
    marginTop: 0,
    marginBottom: context.metrics.paragraphAfter,
    measurement: withCaption(laidTable.block.measurement, {
      caption: captionHeight,
      continuedCaption,
    }),
  });
}
