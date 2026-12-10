// Cells pasted into a table (DOCE-TABLES-1.9). Cells copied in this editor paste into the grid from
// the caret's cell, growing the table as they need; so do the cells of one table from elsewhere,
// such as a spreadsheet's range, which would otherwise land in the cell as a whole captioned table.
// Each pasted cell takes the header state of the place it lands in: a header cell in the table's
// header rows and columns, a plain cell elsewhere, whatever it was where it was copied.

import { Fragment, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import {
  __pastedCells as pastedCells,
  handlePaste,
  isInTable,
  selectedRect,
  TableMap,
} from 'prosemirror-tables';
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

/**
 * A slice's cells as one table whose cells take the header state of where they land in the
 * selection's table; null when the slice holds no cells, nor one table, or the selection is in
 * no table.
 */
function fitPastedCells(slice: Slice, state: EditorState): Slice | null {
  if (!isInTable(state)) return null;
  const table = onlyTable(slice);
  const cells = pastedCells(table ? new Slice(Fragment.from(table), 0, 0) : slice);
  const {
    table: tableType,
    table_row: rowType,
    table_cell: plain,
    table_header: header,
  } = state.schema.nodes;
  if (!cells || !tableType || !rowType || !plain || !header) return null;
  // The top left of the selected cells, or of the caret's cell, where the cells are pasted.
  const { table: target, top, left } = selectedRect(state);
  const headers = tableHeaders(target);
  const pasted = tableType.create(
    null,
    cells.rows.map((row) => rowType.create(null, row)),
  );
  const map = TableMap.get(pasted);
  const rows: ProseMirrorNode[] = [];
  pasted.forEach((row, rowOffset) => {
    const retyped: ProseMirrorNode[] = [];
    row.forEach((cell, cellOffset) => {
      const place = map.findCell(rowOffset + 1 + cellOffset);
      const isHeader = top + place.top < headers.rows || left + place.left < headers.columns;
      const type = isHeader ? header : plain;
      retyped.push(cell.type === type ? cell : type.create(cell.attrs, cell.content, cell.marks));
    });
    rows.push(row.copy(Fragment.fromArray(retyped)));
  });
  return new Slice(Fragment.from(pasted.copy(Fragment.fromArray(rows))), 0, 0);
}

/**
 * Pastes cells, or the cells of one table, into the grid of the table holding the selection,
 * before the table editing's own paste, which would nest a pasted table in the cell.
 */
export function createCellPaste(): Plugin {
  return new Plugin({
    key: new PluginKey('cell-paste'),
    props: {
      handlePaste(view, event, slice) {
        const cells = fitPastedCells(slice, view.state);
        if (cells === null) return false;
        return pasteOverSpannedRows(view, cells) || handlePaste(view, event, cells);
      },
    },
  });
}
