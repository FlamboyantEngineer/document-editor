// Cells pasted into a table (DOCE-TABLES-1.9). Cells copied in this editor paste into the grid from
// the caret's cell, growing the table as they need; so do the cells of one table from elsewhere,
// such as a spreadsheet's range, which would otherwise land in the cell as a whole captioned table.
// Each pasted cell takes the header state of the place it lands in: a header cell in the table's
// header rows and columns, a plain cell elsewhere, whatever it was where it was copied.

import { Fragment, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import {
  type __Area as Area,
  __clipCells as clipCells,
  __pastedCells as pastedCells,
  CellSelection,
  isInTable,
  selectedRect,
  tableNodeTypes,
  type TableRect,
} from 'prosemirror-tables';
import { requireDefined } from '../utils/value-guards.js';
import { pasteOverSpannedRows } from './cell-paste-spans.js';
import { tableHeaders } from './table-headers.js';

// The table a slice holds as its only block, captioned or not; null for any other slice.
function onlyTable(slice: Slice): ProseMirrorNode | null {
  const { content } = slice;
  if (content.childCount !== 1) return null;
  const block = content.child(0);
  if (block.type.spec.tableRole === 'table') return block;
  if (block.type.name !== 'table_figure') return null;
  let table: ProseMirrorNode | null = null;
  block.forEach((child) => {
    if (child.type.spec.tableRole === 'table') table = child;
  });
  return table;
}

// The top-left corner determines the type. A cell spanning rows consumes its columns on
// later rows too, even though the row fragments hold it only once.
function fitCells(cells: Area, target: TableRect, selected: boolean) {
  const headers = tableHeaders(target.table);
  const { cell: plain, header_cell: header } = tableNodeTypes(target.table.type.schema);
  // Clip columns first. Repeating rows here lets each copy take its own header state and
  // limits each row span to the rows still available below its actual starting row.
  const width = selected ? target.right - target.left : cells.width;
  const height = selected ? target.bottom - target.top : cells.height;
  const source = clipCells(cells, width, cells.height);
  const coveredUntil = new Array<number>(width).fill(0);
  let cornerSpan = 1;
  let lower: ProseMirrorNode | null = null;
  const rows = Array.from({ length: height }, (_, index) => {
    const row = requireDefined(source.rows[index % source.height], 'pasted row');
    let column = 0;
    const retyped = row.content.map((cell) => {
      while ((coveredUntil[column] ?? 0) > index) column++;
      const isHeader = target.top + index < headers.rows || target.left + column < headers.columns;
      const type = isHeader ? header : plain;
      const colspan = Number(cell.attrs.colspan);
      const end = column + colspan;
      let span = Math.min(Number(cell.attrs.rowspan), height - index);
      // insertCells needs a cell starting on the final row at its selection head. Split
      // just that corner until the transaction is ready to dispatch (restoreCorner).
      if (span > 1 && end === width && index + span === height) {
        cornerSpan = span;
        span -= 1;
        lower = requireDefined(type.createAndFill({ colspan }), 'lower corner');
      }
      if (span > 1) coveredUntil.fill(index + span, column, end);
      column = end;
      return cell.type === type && span === cell.attrs.rowspan
        ? cell
        : type.create({ ...cell.attrs, rowspan: span }, cell.content, cell.marks);
    });
    if (lower && index === height - 1) retyped.push(lower);
    return Fragment.fromArray(retyped);
  });
  return { width, height, rows, cornerSpan };
}

/**
 * Pastes cells, or the cells of one table, into the grid of the table holding the selection,
 * before the table editing's own paste, which would nest a pasted table in the cell.
 */
export function createCellPaste(): Plugin {
  return new Plugin({
    key: new PluginKey('cell-paste'),
    props: {
      handlePaste(view, _event, slice) {
        if (!isInTable(view.state)) return false;
        const table = onlyTable(slice);
        const cells = pastedCells(table ? new Slice(Fragment.from(table), 0, 0) : slice);
        if (!cells) return false;
        const target = selectedRect(view.state);
        const fitted = fitCells(cells, target, view.state.selection instanceof CellSelection);
        pasteOverSpannedRows(view, target, fitted);
        return true;
      },
    },
  });
}
