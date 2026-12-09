// A table of a shared document read by its columns (DOCE-TABLES-1.8): each row's cells are placed
// by the column each names, in the table's column order, so two changes at once never leave a row a
// cell short or long and no one writes to even it. A row with no cell in a column reads with an
// empty cell there, with an id made from the row's and the column's; a cell of a column no longer
// in the table is not read; two cells of one column in a row, which two writers who each wrote into
// that empty cell at once leave, read as one cell holding both contents in the room's order. Spans
// that two changes made cross are cut: a cell spans no column another cell of its row starts in,
// and a cell of a later row takes its place from a cell above that spans down to it.

import { Fragment, type Node } from 'prosemirror-model';
import { derivedId } from '../model/element-id.js';
import {
  columnOfCell,
  columnOrder,
  readCellId,
  type TableColumns,
} from '../model/table-columns.js';
import { isNumber, requireDefined } from '../utils/value-guards.js';
import { MARKER } from './room-layout.js';

/** The cells a row holds in one column, and the rows and columns they span as read. */
interface Placement {
  readonly row: number;
  readonly column: number;
  readonly cells: Node[];
  colspan: number;
  rowspan: number;
}

const spanOf = (cell: Node, name: 'colspan' | 'rowspan') => {
  const value = Number(cell.attrs[name]);
  return Number.isInteger(value) && value > 0 ? value : 1;
};

// Each row's cells by the index of the column they name; a cell of no column of the table is left
// out.
function placementsOf(order: readonly string[], rows: readonly Node[]): Map<number, Placement>[] {
  const index = new Map(order.map((id, at) => [id, at]));
  return rows.map((row, at) => {
    const byColumn = new Map<number, Placement>();
    row.forEach((cell) => {
      const column = columnOfCell(cell);
      const place = column === null ? undefined : index.get(column);
      if (place === undefined) return;
      const held = byColumn.get(place);
      if (held) held.cells.push(cell);
      else
        byColumn.set(place, {
          row: at,
          column: place,
          cells: [cell],
          colspan: spanOf(cell, 'colspan'),
          rowspan: spanOf(cell, 'rowspan'),
        });
    });
    return byColumn;
  });
}

// The placement that covers each slot of the grid, with the spans cut where two changes made them
// cross.
function coveredSlots(placed: readonly Map<number, Placement>[], width: number) {
  const owners: (Placement | null)[][] = placed.map(() =>
    Array.from({ length: width }, () => null),
  );
  const cut = (above: Placement, row: number) => {
    for (let at = row; at < above.row + above.rowspan; at += 1)
      for (let column = above.column; column < above.column + above.colspan; column += 1)
        if (owners[at]?.[column] === above) requireDefined(owners[at], 'owners[at]')[column] = null;
    above.rowspan = row - above.row;
  };
  placed.forEach((byColumn, row) => {
    const starts = [...byColumn.keys()].sort((a, b) => a - b);
    starts.forEach((column, index) => {
      const placement = requireDefined(byColumn.get(column), 'byColumn.get(column)');
      const next = starts[index + 1] ?? width;
      placement.colspan = Math.min(placement.colspan, next - column);
      placement.rowspan = Math.min(placement.rowspan, placed.length - row);
      for (let at = column; at < column + placement.colspan; at += 1) {
        const above = owners[row]?.[at];
        if (above) cut(above, row);
      }
      for (let at = row; at < row + placement.rowspan; at += 1)
        for (let each = column; each < column + placement.colspan; each += 1)
          requireDefined(owners[at], 'owners[at]')[each] = placement;
    });
  });
  return owners;
}

const isEmptyCell = (cell: Node) =>
  cell.childCount === 1 && cell.firstChild?.isTextblock === true && !cell.firstChild.content.size;

/** A block of a cell read from two or more cells of one column, with what each cell gave it. */
export interface ReadBlock {
  readonly block: Node;
  /** Its own element id, which it reads without when it repeats one of another element. */
  readonly id: unknown;
  /** The cells it came from, each by index, with the size of the inline content it gave. */
  readonly parts: readonly { readonly cell: number; readonly size: number }[];
}

/**
 * The blocks two or more cells of one column read as, in order: those of the cells that are not
 * empty, else the first's. A cell's first block that is a textblock of the type and id of the
 * block read before it, as the paragraph each writer typed into in the cell they both wrote at
 * once, reads as one with it, holding both texts in the cells' order; another block whose id an
 * earlier block holds reads with an id made from it and its cell's place. Both are the same for
 * every reader, and each cell's blocks stay together.
 */
export function readBlocks(cells: readonly Node[]): ReadBlock[] {
  const full = cells.filter((cell) => !isEmptyCell(cell));
  const blocks: { block: Node; id: unknown; parts: { cell: number; size: number }[] }[] = [];
  const seen = new Set<unknown>();
  (full.length > 0 ? full : cells.slice(0, 1)).forEach((cell) => {
    const at = cells.indexOf(cell);
    cell.forEach((block, _offset, index) => {
      const id: unknown = block.attrs.dataId;
      const last = blocks.at(-1);
      const part = { cell: at, size: block.content.size };
      if (
        index === 0 &&
        last &&
        last.id === id &&
        block.isTextblock &&
        last.block.type === block.type
      ) {
        last.block = last.block.copy(last.block.content.append(block.content));
        last.parts.push(part);
        return;
      }
      const own = seen.has(id) ? derivedId(`${String(id)}:${String(at)}`) : id;
      seen.add(own);
      const node =
        own === id
          ? block
          : block.type.create({ ...block.attrs, dataId: own }, block.content, block.marks);
      blocks.push({ block: node, id, parts: [part] });
    });
  });
  return blocks;
}

/**
 * Where each cell's blocks of a cell read from two or more sit, from `start`: its blocks or parts
 * of them, a part inside a block starting a position before its first unit, `own`.
 */
export function readPieces(
  cells: readonly Node[],
  start: number,
): { cell: number; start: number; own: number; blocks: Node[] }[] {
  const pieces: { cell: number; start: number; own: number; blocks: Node[] }[] = [];
  let pos = start;
  for (const { block, parts } of readBlocks(cells)) {
    let offset = 0;
    parts.forEach(({ cell, size }) => {
      const piece = parts.length > 1 ? block.copy(block.content.cut(offset, offset + size)) : block;
      const at = offset === 0 ? pos : pos + offset;
      const held = pieces.at(-1);
      if (held?.cell === cell) held.blocks.push(piece);
      else pieces.push({ cell, start: at, own: offset === 0 ? at : at + 1, blocks: [piece] });
      offset += size;
    });
    pos += block.nodeSize;
  }
  return pieces;
}

// The cell a placement reads as: its cell, or its cells' contents in one, with the spans it reads
// with.
/** Cells of one column in one row, read as the one cell the room reads them as. */
export function mergedCell(cells: readonly Node[]): Node {
  const [first] = cells;
  if (!first) throw new RangeError('A merged cell needs a cell.');
  if (cells.length === 1) return first;
  const content = Fragment.fromArray(readBlocks(cells).map(({ block }) => block));
  return first.type.create(first.attrs, content, first.marks);
}

function placedCell(placement: Placement): Node {
  const [first] = placement.cells;
  if (!first) throw new RangeError('A placement needs a cell.');
  const colspan = spanOf(first, 'colspan');
  const rowspan = spanOf(first, 'rowspan');
  if (
    placement.cells.length === 1 &&
    colspan === placement.colspan &&
    rowspan === placement.rowspan
  )
    return first;
  const content = Fragment.fromArray(readBlocks(placement.cells).map(({ block }) => block));
  const widths: unknown = first.attrs.colwidth;
  const colwidth = Array.isArray(widths) ? widths.slice(0, placement.colspan) : null;
  const attrs = { ...first.attrs, colspan: placement.colspan, rowspan: placement.rowspan };
  return first.type.create(
    'colwidth' in first.attrs ? { ...attrs, colwidth } : attrs,
    content,
    first.marks,
  );
}

// The width a column's cells give it: the first cell that starts in it and spans it alone.
function widthOf(
  owners: readonly (Placement | null)[][],
  column: number,
): readonly number[] | null {
  for (const row of owners) {
    const owner = row[column];
    const cell = owner?.column === column && owner.colspan === 1 ? owner.cells[0] : undefined;
    const widths: unknown = cell?.attrs.colwidth;
    if (isWidths(widths)) return widths;
  }
  return null;
}

// Whether a cell's `colwidth` holds widths, one per column it spans.
const isWidths = (value: unknown): value is readonly number[] =>
  Array.isArray(value) && value.every(isNumber);

// Whether a slot's cell is a header cell; null for an empty slot.
const isHeaderSlot = (owner: Placement | null | undefined): boolean | null =>
  owner ? owner.cells[0]?.type.name === 'table_header' : null;

// Whether the empty cell of a slot reads as a header cell: when the other cells of its row are all
// header cells (a header row) or those of its column are (a header column), as the editor makes a
// cell it adds to a header row or column (DOCE-TABLES-1.8).
function isHeaderGap(owners: readonly (Placement | null)[][], at: { row: number; column: number }) {
  const all = (slots: readonly (Placement | null | undefined)[]) => {
    const held = slots.flatMap((slot) => {
      const header = isHeaderSlot(slot);
      return header === null ? [] : [header];
    });
    return held.length > 0 && held.every(Boolean);
  };
  return all(owners[at.row] ?? []) || all(owners.map((row) => row[at.column]));
}

// The empty cell a row reads with where it holds none of a column, with the column's width.
function emptyCell(
  row: Node,
  { id, width, header }: { id: string; width: readonly number[] | null; header: boolean },
): Node | null {
  const schema = row.type.schema;
  const type = requireDefined(
    schema.nodes[header ? 'table_header' : 'table_cell'],
    'schema.nodes[header ? "table_header" : "table_cell"]',
  );
  const rowId = String(row.attrs.dataId ?? '');
  const cellId = readCellId(rowId, id);
  const paragraph = schema.nodes['paragraph']?.create({ dataId: derivedId(`${cellId}:${MARKER}`) });
  return type.createAndFill({ dataId: cellId, column: id, colwidth: width }, paragraph ?? null);
}

/**
 * A table's rows as a shared document reads them by the table's `columns`; the same rows when they
 * already hold each column once, in order, with no span cut.
 */
export function readTableRows(columns: TableColumns, rows: readonly Node[]): Node[] {
  const order = columnOrder(columns);
  const placed = placementsOf(order, rows);
  const owners = coveredSlots(placed, order.length);
  return rows.map((row, at) => {
    const cells: Node[] = [];
    owners[at]?.forEach((owner, column) => {
      if (owner === null) {
        const id = requireDefined(order[column], 'order[column]');
        const header = isHeaderGap(owners, { row: at, column });
        const cell = emptyCell(row, { id, width: widthOf(owners, column), header });
        if (cell) cells.push(cell);
      } else if (owner.row === at && owner.column === column) cells.push(placedCell(owner));
    });
    const same =
      cells.length === row.childCount && cells.every((cell, index) => cell === row.child(index));
    return same ? row : row.copy(Fragment.fromArray(cells));
  });
}
