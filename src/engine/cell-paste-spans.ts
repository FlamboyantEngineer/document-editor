// Split cells at the edges of a paste and replace only the target part of each row.
// All positions here address the canonical table, including rows on other pages.

import { Fragment } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { CellSelection, TableMap, tableNodeTypes, type TableRect } from 'prosemirror-tables';
import { numbersOrNull } from './attr-values.js';
import { tableHeaders } from './table-headers.js';

/** Splits, in `tr`, each cell between columns `left` and `right` spanning across row `row`. */
function splitRowSpans(tr: Transaction, rect: TableRect, row: number): void {
  const { tableStart: start } = rect;
  const table = tr.doc.nodeAt(start - 1);
  if (!table) return;
  const map = TableMap.get(table);
  if (row <= 0 || row >= map.height) return;
  const right = Math.min(rect.right, map.width);
  const steps = tr.steps.length;
  for (let column = rect.left; column < right; column += 1) {
    const index = row * map.width + column;
    const pos = map.map[index];
    const cell = pos === undefined ? null : table.nodeAt(pos);
    if (pos === undefined || !cell || map.map[index - map.width] !== pos) continue;
    const place = map.findCell(pos);
    const mapping = tr.mapping.slice(steps);
    const span = Number(cell.attrs['rowspan']);
    tr.setNodeMarkup(mapping.map(pos + start), null, { ...cell.attrs, rowspan: row - place.top });
    const lower = cell.type.createAndFill({ ...cell.attrs, rowspan: place.top + span - row });
    if (lower) tr.insert(mapping.map(map.positionAt(row, place.left, table) + start), lower);
    column = place.right - 1;
  }
}

// Leave a split cell's text on its left, and the widths on the columns they belong to.
function splitColumnSpans(tr: Transaction, rect: TableRect, column: number): void {
  const { tableStart } = rect;
  const table = tr.doc.nodeAt(tableStart - 1);
  if (!table) return;
  const map = TableMap.get(table);
  if (column <= 0 || column >= map.width) return;
  const steps = tr.steps.length;
  for (let row = rect.top; row < Math.min(map.height, rect.bottom); row += 1) {
    const index = row * map.width + column;
    const pos = map.map[index];
    if (pos === undefined || map.map[index - 1] !== pos) continue;
    const cell = table.nodeAt(pos);
    if (!cell) continue;
    const place = map.findCell(pos);
    const at = tr.mapping.slice(steps).map(tableStart + pos);
    const count = column - place.left;
    const widths = numbersOrNull(cell.attrs.colwidth);
    tr.setNodeMarkup(at, null, {
      ...cell.attrs,
      colspan: count,
      colwidth: widths?.slice(0, count) ?? null,
    });
    const right = cell.type.createAndFill({
      ...cell.attrs,
      colspan: place.right - column,
      colwidth: widths?.slice(count) ?? null,
    });
    if (right) tr.insert(at + cell.nodeSize, right);
    row = place.bottom - 1;
  }
}

// Growing the table fills the places outside the pasted rectangle with empty cells.
function growTable(tr: Transaction, rect: TableRect): void {
  const { table, tableStart, map, bottom, right } = rect;
  if (bottom <= map.height && right <= map.width) return;
  const headers = tableHeaders(table);
  const types = tableNodeTypes(table.type.schema);
  const header = types.header_cell.createAndFill();
  const plain = types.cell.createAndFill();
  if (!header || !plain) return;
  if (bottom > map.height) {
    const cells = Array.from({ length: Math.max(right, map.width) }, (_, col) =>
      col < headers.columns ? header : plain,
    );
    const row = types.row.create(null, cells);
    tr.insert(
      tableStart + table.content.size,
      Array.from({ length: bottom - map.height }, () => row),
    );
  }
  if (right > map.width) {
    let end = tableStart + table.content.size;
    for (let row = map.height - 1; row >= 0; row -= 1) {
      const cell = row < headers.rows ? header : plain;
      tr.insert(
        end - 1,
        Array.from({ length: right - map.width }, () => cell),
      );
      end -= table.child(row).nodeSize;
    }
  }
}

// An insertion point on the last row can be after the row's last cell if a cell spans
// down over that corner. Select the actual covering cell from the final map instead.
function selectPastedCells(tr: Transaction, rect: TableRect): Transaction {
  const { tableStart, left, right, top, bottom } = rect;
  const table = tr.doc.nodeAt(tableStart - 1);
  if (!table) return tr;
  const map = TableMap.get(table);
  const anchor = map.map[top * map.width + left];
  const head = map.map[(bottom - 1) * map.width + right - 1];
  if (anchor === undefined || head === undefined) return tr;
  return tr.setSelection(CellSelection.create(tr.doc, tableStart + anchor, tableStart + head));
}

/** Apply the paste and select exactly the covered cells, all in one undoable transaction. */
export function pasteCellGrid(
  tr: Transaction,
  rect: TableRect,
  rows: readonly Fragment[],
): Transaction {
  growTable(tr, rect);
  splitRowSpans(tr, rect, rect.top);
  splitRowSpans(tr, rect, rect.bottom);
  splitColumnSpans(tr, rect, rect.left);
  splitColumnSpans(tr, rect, rect.right);
  const { tableStart } = rect;
  const table = tr.doc.nodeAt(tableStart - 1);
  if (!table) return tr;
  const map = TableMap.get(table);
  // Bottom-up replacements leave every earlier position valid in this map.
  for (let row = rect.bottom - 1; row >= rect.top; row -= 1) {
    const from = tableStart + map.positionAt(row, rect.left, table);
    const to = tableStart + map.positionAt(row, rect.right, table);
    tr.replaceWith(from, to, rows[row - rect.top] ?? Fragment.empty);
  }
  return selectPastedCells(tr, rect);
}
